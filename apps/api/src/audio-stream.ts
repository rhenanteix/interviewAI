import type {FastifyInstance} from 'fastify';
import WebSocket from 'ws';
import {randomUUID} from 'node:crypto';
import jwt from 'jsonwebtoken';
import type {LlmProvider} from './pipeline.js';
import {AnthropicProvider} from './provider.js';
import {ProviderError} from './provider-errors.js';
import {createLiveTurns} from './live-turns.js';
import type {LiveTurnMetrics} from './live-turns.js';
import {parseCaution,type CautionLevel} from './pipeline.js';
// Etapa 3 do piloto — métricas por turno/sessão (só latências, contagens
// e códigos; nunca texto/transcrição/áudio). Aqui a latência de STT por
// turno não é medida (o Deepgram não expõe o instante por utterance);
// tradução/resposta, reconexões e áudio perdido são registrados.
import {SessionMetrics,type TurnLatencies} from './session-metrics.js';
// Piloto EN→PT-BR (Etapa 2) — gate de consentimento: sem aceite válido de
// captura de áudio (lgpd.ts) não se emite ticket nem se aceita conexão WS.
import {hasValidAudioConsent} from './lgpd.js';
// Etapa 5 do piloto — limites de plano: minutos de áudio/mês validados
// antes de emitir o ticket e re-verificados na aceitação da conexão; os
// minutos medidos (bytes recebidos) são registrados no fechamento.
import {checkPlanLimit,planLimitExceededBody,recordAudioMinutes} from './billing.js';

type Options={
 provider?:LlmProvider;
 connect?:(url:string,options:WebSocket.ClientOptions)=>WebSocket;
 // Gate de consentimento (Etapa 2 do piloto): injetável para testes;
 // por padrão usa o registro real da API.
 checkAudioConsent?:(userId:string)=>Promise<boolean>;
 // Intervalo da re-verificação de consentimento em sessões ativas
 // (revogação no meio da sessão encerra com CONSENT_REVOKED). Padrão 10 s.
 consentRecheckMs?:number;
};
const sourceLanguages=new Set(['multi','pt-BR','en','es','zh-CN']);
const targetLanguages=new Set(['pt-BR','en','es','zh-CN']);
const missingProvider: LlmProvider={
 async translate(){throw new ProviderError('LLM_NOT_CONFIGURED','Configure ANTHROPIC_API_KEY no servidor para traduzir. A transcrição continua disponível.',true);},
 async answer(){throw new ProviderError('LLM_NOT_CONFIGURED','Configure ANTHROPIC_API_KEY no servidor para gerar respostas.',true);}
};

// --- Reconexão do upstream Deepgram ---
// Até 2 tentativas por queda, com backoff exponencial de 1s e 2s. O contador
// zera a cada conexão bem-sucedida. Erros de autenticação/créditos
// (401/403/402) nunca são retentados: são fatais na hora. Qualquer outra
// falha (erro de rede, 5xx no handshake, mensagem Error, queda no meio da
// sessão) tenta reconectar; esgotadas as tentativas, a sessão falha com o
// código/mensagem da última falha. Timeout de conexão: 15s por tentativa
// (stopTimer, rearmado a cada tentativa). Áudio que chega enquanto o
// upstream reconecta é bufferizado (até RECONNECT_BUFFER_MAX_BYTES) e
// enviado quando a conexão volta, em vez de derrubar a sessão.
const MAX_RECONNECT_ATTEMPTS=2;
const RECONNECT_BACKOFF_MS=[1000,2000];
const CONNECTION_TIMEOUT_MS=15000;
const RECONNECT_BUFFER_MAX_BYTES=256000;

// Speaker dominante de uma utterance: o speaker com mais palavras no
// resultado do Deepgram (a partir de speakers[]/words do provider).
function dominantSpeaker(words:Array<{speaker?:number}>|undefined):number|undefined{
 const counts=new Map<number,number>();
 for(const word of words??[]){
  if(typeof word.speaker==='number')counts.set(word.speaker,(counts.get(word.speaker)??0)+1);
 }
 let best:number|undefined;let bestCount=0;
 for(const [speaker,count] of counts){if(count>bestCount){bestCount=count;best=speaker;}}
 return best;
}

// Dedicated PCM16/16kHz streaming bridge. Credentials never reach the browser.
export function registerAudioStream(app:FastifyInstance,options:Options={}){
 const tickets=new Map<string,{expires:number,userId:string,language:string}>();
 const llm=options.provider||(process.env.ANTHROPIC_API_KEY?new AnthropicProvider():missingProvider);
 app.post('/v1/audio-ticket',async(req,reply)=>{
  let userId:string;
  try{
   const token=req.headers.authorization?.replace(/^Bearer\s+/i,'');
   if(!token)throw Error();
   const payload=jwt.verify(token,process.env.JWT_SECRET||'MISSING_SECRET') as {sub?:string,kind?:string};
   if(!payload.sub||payload.kind==='refresh')throw Error();
   userId=payload.sub;
  }catch{return reply.code(401).send({error:'LOGIN_REQUIRED'});}
  if(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)return reply.code(503).send({error:'JWT_SECRET_REQUIRED'});
  // Gate de consentimento (Etapa 2 do piloto): sem aceite válido da
  // política atual de captura de áudio, nenhum ticket é emitido — e
  // nenhuma captura começa. O aceite é registrado em
  // POST /api/v1/consent/audio e listado em GET /api/v1/consent.
  const checkConsent=options.checkAudioConsent??hasValidAudioConsent;
  if(!(await checkConsent(userId)))return reply.code(403).send({
   error:'CONSENT_REQUIRED',
   message:'Para capturar áudio, aceite a política atual de captura de áudio (POST /api/v1/consent/audio).',
  });
  // Etapa 5 — limite de minutos de áudio do plano, antes de emitir o
  // ticket: sem saldo de minutos (free: 30 min/mês), 402
  // PLAN_LIMIT_EXCEEDED. Vem depois do consentimento (403) e antes da
  // checagem de DEEPGRAM_API_KEY (503): sem saldo, nem o modo demo é
  // oferecido como alternativa — o bloqueio é do plano, não do provedor.
  const audioCheck=await checkPlanLimit(userId,'audioMinutes');
  if(!audioCheck.allowed)return reply.code(402).send(planLimitExceededBody(audioCheck));
  if(!process.env.DEEPGRAM_API_KEY)return reply.code(503).send({
   error:'DEEPGRAM_NOT_CONFIGURED',
   message:'DEEPGRAM_API_KEY não configurada no servidor. O modo demo continua disponível em /v1/stream.',
   demo_stream:'/v1/stream',
  });
  const language=(req.body as {source_lang?:string}|undefined)?.source_lang||'multi';
  if(!sourceLanguages.has(language))return reply.code(400).send({error:'INVALID_LANGUAGE'});
  for(const [key,value] of tickets)if(value.expires<Date.now())tickets.delete(key);
  if(tickets.size>=1000)return reply.code(429).send({error:'TOO_MANY_TICKETS'});
  const ticket=randomUUID();
  tickets.set(ticket,{expires:Date.now()+30000,userId,language});
  return {ticket,expires_in:30,translation:!!process.env.ANTHROPIC_API_KEY};
 });
 app.get('/v1/audio-stream',{websocket:true},async(client,req)=>{
  const ticket=(req.query as {ticket?:string}).ticket;
  const entry=ticket?tickets.get(ticket):undefined;
  if(!ticket||!entry||entry.expires<Date.now()){client.close(1008,'Invalid ticket');return;}
  tickets.delete(ticket);
  const query=new URLSearchParams({
   model:'nova-3',language:entry.language,encoding:'linear16',sample_rate:'16000',channels:'1',
   interim_results:'true',punctuate:'true',smart_format:'true',diarize:'true',endpointing:'300',utterance_end_ms:'1000'
  });
  const connect=options.connect||((url,opts)=>new WebSocket(url,opts));
  let upstream:WebSocket;
  let stopping=false,failed=false,configured=false,totalBytes=0,lastAck=0,lastAudio=Date.now();
  // Etapa 5 — os minutos de áudio são registrados uma única vez, no
  // fechamento da sessão. Medidos dos bytes recebidos.
  let audioUsageRecorded=false;
  let targetLang='pt-BR',context='',mode:'assist'|'translate'='assist';
  // Estado da reconexão (ver comentário no topo do arquivo).
  let reconnectAttempts=0;
  let reconnectPending=false;
  let reconnectTimer:ReturnType<typeof setTimeout>|undefined;
  let stopTimer:ReturnType<typeof setTimeout>|undefined;
  let closeTimer:ReturnType<typeof setTimeout>|undefined;
  let everOpened=false;
  let attemptOpened=false;
  let reconnectBuffer:Buffer[]=[];
  let reconnectBufferedBytes=0;
  // Re-verificação de consentimento (Etapa 2) e KeepAlive: criados após
  // a verificação inicial, junto com connectUpstream() (ver abaixo).
  let consentTimer:ReturnType<typeof setInterval>|undefined;
  let keepAlive:ReturnType<typeof setInterval>|undefined;
  const send=(event:unknown)=>{if(client.readyState===WebSocket.OPEN)client.send(JSON.stringify(event));};
  // Etapa 3 — métricas da sessão. Latências de tradução/resposta chegam
  // por turno via live-turns; o turno só fecha na resposta (assist) ou
  // na primeira tradução (translate, sem resposta). Sem texto.
  const sessionMetrics=new SessionMetrics(!process.env.ANTHROPIC_API_KEY);
  const pendingTurns=new Map<number,TurnLatencies>();
  const recordedTurns=new Set<number>();
  const sendSessionMetrics=()=>{send({type:'session_metrics',metrics:sessionMetrics.toReport(),at:Date.now()});};
  // Etapa 4 — nível de cautela da sessão (padrão strict); o `configure`
  // do cliente pode ajustar — o objeto é lido a cada resposta, então a
  // mutação abaixo vale para os turnos seguintes.
  const liveTurnsOptions:{onMetrics:(m:LiveTurnMetrics)=>void;caution?:CautionLevel}={onMetrics:(m)=>{
    const pending=pendingTurns.get(m.turnId)??{};
    if(m.translationLatencyMs!==undefined)pending.translationLatencyMs=m.translationLatencyMs;
    if(m.answerLatencyMs!==undefined)pending.answerLatencyMs=m.answerLatencyMs;
    pendingTurns.set(m.turnId,pending);
    // Em modo translate não há resposta: o turno fecha na tradução.
    // Em assist, fecha na resposta (que chega depois da tradução).
    if(recordedTurns.has(m.turnId))return;
    if(mode==='translate'&&m.translationLatencyMs!==undefined){recordedTurns.add(m.turnId);sessionMetrics.recordTurn(pending);pendingTurns.delete(m.turnId);}
    else if(m.answerLatencyMs!==undefined){recordedTurns.add(m.turnId);sessionMetrics.recordTurn(pending);pendingTurns.delete(m.turnId);}
  }};
  const turns=createLiveTurns(llm,send,liveTurnsOptions);
  const fail=(code:string,message:string)=>{
   if(failed)return;
   failed=true;clearTimeout(stopTimer);clearTimeout(reconnectTimer);
   if(consentTimer)clearInterval(consentTimer);
   sessionMetrics.recordFailure(code,'upstream');
   send({type:'error',code,message,fatal:true});
   sendSessionMetrics();
   client.close(1011,code);
  };
  const scheduleReconnect=(code:string,message:string)=>{
   if(stopping||failed||reconnectPending)return;
   if(reconnectAttempts>=MAX_RECONNECT_ATTEMPTS){fail(code,message);return;}
   const delay=RECONNECT_BACKOFF_MS[reconnectAttempts]??2000;
   reconnectAttempts++;
   reconnectPending=true;
   clearTimeout(stopTimer);
   sessionMetrics.recordReconnect(reconnectAttempts);
   send({type:'reconnecting',attempt:reconnectAttempts,retry_in_ms:delay,at:Date.now()});
   reconnectTimer=setTimeout(()=>{reconnectPending=false;connectUpstream();},delay);
  };
  const flushReconnectBuffer=()=>{
   if(!reconnectBuffer.length)return;
   for(const buf of reconnectBuffer)if(upstream.readyState===WebSocket.OPEN)upstream.send(buf,{binary:true});
   reconnectBuffer=[];reconnectBufferedBytes=0;
  };
  const connectUpstream=()=>{
   if(stopping||failed)return;
   clearTimeout(stopTimer);
   attemptOpened=false;
   stopTimer=setTimeout(()=>scheduleReconnect('AUDIO_CONNECTION_TIMEOUT','A conexão de áudio não iniciou. Verifique sua rede e tente novamente.'),CONNECTION_TIMEOUT_MS);
   const ws=connect('wss://api.deepgram.com/v1/listen?'+query,{
    headers:{Authorization:'Token '+process.env.DEEPGRAM_API_KEY},handshakeTimeout:10000
   });
   upstream=ws;
   ws.on('open',()=>{
    if(ws!==upstream)return;
    clearTimeout(stopTimer);
    reconnectAttempts=0;
    attemptOpened=true;
    const resumed=everOpened;
    everOpened=true;
    flushReconnectBuffer();
    send({type:'audio_ready',sample_rate:16000,translation:!!process.env.ANTHROPIC_API_KEY,resumed,at:Date.now()});
   });
   ws.on('unexpected-response',(_request,response)=>{
    if(ws!==upstream)return;
    response.resume();
    const status=response.statusCode;
    clearTimeout(stopTimer);
    if(status===401||status===403){
     fail('STT_AUTH_FAILED','A chave Deepgram não foi aceita. Verifique DEEPGRAM_API_KEY no servidor.');
    }else if(status===402){
     fail('STT_CREDITS_REQUIRED','A conta Deepgram precisa de créditos para transcrever.');
    }else{
     // 5xx e outros erros de handshake são transitórios: tenta reconectar.
     scheduleReconnect('STT_PROVIDER_ERROR','O serviço de transcrição recusou a conexão. Verifique a configuração e tente novamente.');
    }
    ws.terminate();
   });
   ws.on('message',raw=>{
    if(ws!==upstream)return;
    try{
     const data=JSON.parse(raw.toString());
     if(data.type==='Error'){
      scheduleReconnect('STT_PROVIDER_ERROR','O serviço de transcrição retornou um erro. Reinicie a captura.');
      ws.terminate();
      return;
     }
     if(data.type==='UtteranceEnd'){
      turns.accept('',true,true,targetLang,context,mode);
      return;
     }
     if(data.type!=='Results')return;
     const alternative=data.channel?.alternatives?.[0];
     const text=String(alternative?.transcript||'');
     const words=alternative?.words||[];
     const speakers=[...new Set(words.map((word:{speaker?:number})=>word.speaker).filter((speaker:unknown)=>typeof speaker==='number'))];
     const speaker=dominantSpeaker(words);
     if(text)send({type:'transcript',text,final:!!data.is_final,speech_final:!!data.speech_final,speakers,speaker,at:Date.now()});
     turns.accept(text,!!data.is_final,!!(data.speech_final||data.from_finalize),targetLang,context,mode,speaker);
    }catch{
     scheduleReconnect('UPSTREAM_INVALID_MESSAGE','Recebemos uma resposta inválida da transcrição. Reinicie a captura.');
     ws.terminate();
    }
   });
   ws.on('error',()=>{
    if(ws!==upstream)return;
    // Falha de conexão desta tentativa (antes do open): o 'close' seguinte
    // também tentaria reconectar; o guard de reconnectPending evita duplicar.
    // Se a tentativa já tinha aberto, deixa o 'close' conduzir com
    // STT_DISCONNECTED.
    if(!attemptOpened)scheduleReconnect('STT_CONNECTION_FAILED','Não foi possível conectar ao Deepgram. Verifique sua rede e a configuração do serviço.');
   });
   ws.on('close',async(code)=>{
    if(ws!==upstream)return;
    clearTimeout(stopTimer);clearTimeout(closeTimer);
    if(failed)return;
    if(stopping){
     // Fechamento esperado (stop do cliente): drenar os turns (traduções e
     // respostas pendentes) antes de fechar o cliente.
     turns.accept('',true,true,targetLang,context,mode);
     await turns.drain();
     clearInterval(keepAlive);
     sendSessionMetrics();
     send({type:'audio_closed',code});
     if(client.readyState===WebSocket.OPEN)client.close(1000,'Session complete');
     return;
    }
    // Queda não esperada do upstream: tenta reconectar (até 2x, 1s/2s).
    scheduleReconnect('STT_DISCONNECTED','A transcrição foi desconectada. Inicie uma nova sessão.');
   });
  };
  // Os listeners do cliente são registrados ANTES da verificação de
  // consentimento (abaixo): o cliente envia `configure` no onopen, e sem
  // o listener a mensagem se perderia durante o await. O upstream só é
  // conectado depois da verificação — até lá, `upstream` é undefined e
  // o áudio binário é descartado (o cliente só envia áudio após
  // `audio_ready` + `configured`, que ainda não foram emitidos).
  client.on('message',(raw,isBinary)=>{
   if(isBinary){
    if(stopping||failed)return;
    const buffer=Buffer.isBuffer(raw)?raw:Buffer.from(raw as ArrayBuffer);
    if(buffer.length>64000||buffer.length%2||totalBytes+buffer.length>96000000){
     fail('AUDIO_QUOTA_EXCEEDED','O limite de áudio da sessão foi atingido ou o formato é inválido. Inicie outra sessão.');return;
    }
    if(!configured){fail('AUDIO_NOT_READY','O áudio chegou antes de a conexão estar pronta. Reinicie a captura.');return;}
    if(!upstream)return;
    if(upstream.readyState===WebSocket.OPEN){
     if(upstream.bufferedAmount>256000){fail('AUDIO_BACKPRESSURE','A rede está lenta demais para enviar áudio ao vivo. Verifique sua conexão e reinicie.');return;}
     totalBytes+=buffer.length;lastAudio=Date.now();
     sessionMetrics.recordFrame(buffer.length);
     upstream.send(buffer,{binary:true});
    }else if(reconnectPending||upstream.readyState===WebSocket.CONNECTING){
     // Upstream reconectando: bufferiza (com limite) em vez de derrubar a sessão.
     if(reconnectBufferedBytes+buffer.length<=RECONNECT_BUFFER_MAX_BYTES){
      reconnectBuffer.push(buffer);reconnectBufferedBytes+=buffer.length;
     }else{
      // Etapa 3: o áudio descartado por buffer cheio é registrado como
      // perda (bytes), nunca descartado em silêncio.
      sessionMetrics.recordAudioLost(buffer.length,'reconnect-buffer-full');
     }
     totalBytes+=buffer.length;lastAudio=Date.now();
    }else{
     fail('AUDIO_NOT_READY','O áudio chegou antes de a conexão estar pronta. Reinicie a captura.');return;
    }
    if(!lastAck||Date.now()-lastAck>=1000){
     lastAck=Date.now();send({type:'audio_received',bytes:totalBytes,seconds:totalBytes/32000});
    }
    return;
   }
   try{
    const data=JSON.parse(raw.toString());
    // Etapa 3: o cliente pede o relatório da sessão até aqui.
    if(data.type==='metrics'){sendSessionMetrics();return;}
    if(data.type==='configure'&&!configured){
     targetLang=targetLanguages.has(data.target_lang)?data.target_lang:'pt-BR';
     context=String(data.context||'').slice(0,12000);
     mode=data.mode==='translate'?'translate':'assist';
     // Etapa 4 — cautela da sessão (padrão strict quando ausente).
     liveTurnsOptions.caution=parseCaution(data.caution);
     configured=true;send({type:'configured'});
    }
    if(data.type==='stop'&&!stopping){
     stopping=true;
     clearTimeout(stopTimer);clearTimeout(reconnectTimer);reconnectPending=false;
     if(upstream&&upstream.readyState===WebSocket.OPEN){
      upstream.send(JSON.stringify({type:'CloseStream'}));
      closeTimer=setTimeout(()=>upstream.close(),3000);
     }else if(upstream)upstream.terminate();
    }
   }catch{fail('INVALID_MESSAGE','A configuração da captura é inválida. Reinicie a sessão.');}
  });

  // Gate de consentimento na aceitação da conexão (Etapa 2 do piloto):
  // o aceite pode ter sido revogado nos até 30 s entre a emissão do
  // ticket (POST /v1/audio-ticket, que já verifica) e a conexão. Sem
  // consentimento válido a conexão é recusada (1008) antes de qualquer
  // captura — o upstream Deepgram nem é conectado.
  const checkConsent=options.checkAudioConsent??hasValidAudioConsent;
  if(!(await checkConsent(entry.userId))){client.close(1008,'Consent required');return;}
  // Etapa 5 — limite de minutos de áudio re-verificado na aceitação da
  // conexão (o ticket vive até 30 s; o saldo pode ter acabado no
  // intervalo). Sem saldo, a conexão é recusada (1008) antes de qualquer
  // captura — o upstream Deepgram nem é conectado.
  const acceptAudioCheck=await checkPlanLimit(entry.userId,'audioMinutes');
  if(!acceptAudioCheck.allowed){client.close(1008,'Plan limit exceeded');return;}
  if(client.readyState===WebSocket.CLOSED||client.readyState===WebSocket.CLOSING)return;
  connectUpstream();
  keepAlive=setInterval(()=>{
   if(upstream.readyState===WebSocket.OPEN&&Date.now()-lastAudio>3000&&!stopping)upstream.send(JSON.stringify({type:'KeepAlive'}));
  },3000);
  // Re-verificação periódica: revogação no meio da sessão encerra com
  // erro fatal CONSENT_REVOKED, em vez de seguir capturando.
  consentTimer=setInterval(()=>{
   if(stopping||failed)return;
   void checkConsent(entry.userId).then((ok)=>{
    if(ok||stopping||failed)return;
    fail('CONSENT_REVOKED','O consentimento de captura de áudio foi revogado. A sessão foi encerrada.');
   });
  },options.consentRecheckMs??10_000);
  if(typeof consentTimer.unref==='function')consentTimer.unref();
  client.on('close',()=>{
   clearTimeout(stopTimer);clearTimeout(closeTimer);if(keepAlive)clearInterval(keepAlive);clearTimeout(reconnectTimer);if(consentTimer)clearInterval(consentTimer);turns.close();
   // Etapa 5 — registra os minutos de áudio medidos (0 bytes = nada
   // registrado). Falha de registro não derruba o fechamento.
   if(!audioUsageRecorded){
    audioUsageRecorded=true;
    void recordAudioMinutes(entry.userId,totalBytes).catch((err)=>
     app.log.warn({err},'falha ao registrar minutos de áudio da sessão'));
   }
   if(upstream&&upstream.readyState===WebSocket.OPEN)upstream.close();
   else if(upstream&&upstream.readyState===WebSocket.CONNECTING)upstream.terminate();
  });
 });
}
