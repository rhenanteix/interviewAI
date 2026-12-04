import type {LlmProvider} from './pipeline.js';
import {groundedSources,parseCaution,answerCoverage, type CautionLevel} from './pipeline.js';
import {ProviderError,providerFailure} from './provider-errors.js';

type Job={id:number;text:string;lang:string;context:string;speaker?:number};

// Etapa 3 do piloto — métricas por turno: o chamador (audio-stream)
// recebe a latência de tradução e de resposta de cada turno para o
// relatório da sessão. Sem texto: só ids e milissegundos.
export interface LiveTurnMetrics {turnId:number;translationLatencyMs?:number;answerLatencyMs?:number;}
// Etapa 4 — o nível de cautela da sessão chega aqui e é repassado ao
// provider; a resposta carrega suas fontes (`sources`), cobertura e
// verificação — antes `sources` era fixo vazio no evento `answer`.
export interface LiveTurnsOptions {onMetrics?:(m:LiveTurnMetrics)=>void;caution?:CautionLevel;}

// Stable segments are translated independently of answers. Bounded queues keep
// a slow provider from creating an ever-growing number of concurrent requests.
export function createLiveTurns(provider:LlmProvider,send:(event:Record<string,unknown>)=>void,options:LiveTurnsOptions={}){
 let utterance='',sequence=0,answered=0,closed=false,disabled=false;
 let translations=0,answering=false,lastTranslationSent=0;
 let pendingTranslation:Job|undefined,pendingAnswer:Job|undefined;
 // Speaker dominante da utterance em curso (contagem por segmento; o
 // speaker de cada segmento já é o dominante daquele trecho no provider).
 const utteranceSpeakers=new Map<number,number>();
 const tasks=new Set<Promise<void>>();
 const track=(task:Promise<void>)=>{tasks.add(task);void task.finally(()=>tasks.delete(task));};
 const fail=(error:unknown,fallback:string)=>{
  if(closed||disabled)return;
  // Só um erro permanente desabilita o turno. Um erro transitório apenas
  // emite o erro; o próximo turno pode tentar de novo.
  if(error instanceof ProviderError&&error.permanent){disabled=true;pendingTranslation=undefined;pendingAnswer=undefined;}
  send(providerFailure(error,fallback));
 };
 function translate(job:Job){
  translations++;
  const start=performance.now();
  track(provider.translate(job.text,job.lang).then(text=>{
   if(closed||disabled||job.id<lastTranslationSent)return;
   lastTranslationSent=job.id;
   options.onMetrics?.({turnId:job.id,translationLatencyMs:Math.round(performance.now()-start)});
   send({type:'translation',text,final:true,...(job.speaker!==undefined?{speaker:job.speaker}:{})});
  }).catch(error=>fail(error,'TRANSLATION_FAILED')).finally(()=>{
   translations--;
   if(!closed&&!disabled&&pendingTranslation){const next=pendingTranslation;pendingTranslation=undefined;translate(next);}
  }));
 }
 function answer(job:Job){
  answering=true;const start=performance.now();
  const caution=parseCaution(options.caution);
  track(provider.answer(job.text,job.context,{caution}).then(text=>{
   if(closed||disabled||job.id<answered)return;
   answered=job.id;options.onMetrics?.({turnId:job.id,answerLatencyMs:Math.round(performance.now()-start)});const sources=groundedSources(job.text,job.context);const coverage=answerCoverage(job.text,job.context);send({type:'answer',id:job.id,text,latency_ms:Math.round(performance.now()-start),sources,coverage,verified:coverage==='covered',caution,...(job.speaker!==undefined?{speaker:job.speaker}:{})});
  }).catch(error=>fail(error,'ANSWER_FAILED')).finally(()=>{
   answering=false;
   if(!closed&&!disabled&&pendingAnswer){const next=pendingAnswer;pendingAnswer=undefined;answer(next);}
  }));
 }
 return {
  close(){closed=true;utterance='';utteranceSpeakers.clear();pendingTranslation=undefined;pendingAnswer=undefined;},
  async drain(){while(tasks.size)await Promise.all([...tasks]);},
  accept(text:string,final:boolean,speechFinal:boolean,lang:string,context:string,mode:'assist'|'translate',speaker?:number){
   if(closed||disabled||!final)return;
   const id=++sequence;
   if(text){
    utterance=[utterance,text].filter(Boolean).join(' ').slice(-12000);
    if(typeof speaker==='number')utteranceSpeakers.set(speaker,(utteranceSpeakers.get(speaker)??0)+1);
    send({type:'processing',at:Date.now()});
    const job={id,text,lang,context,speaker};
    if(translations<6)translate(job);
    else pendingTranslation=job;
   }
   if(speechFinal&&utterance){
    const question=utterance;utterance='';
    let dominant:number|undefined;let best=0;
    for(const [sp,count] of utteranceSpeakers){if(count>best){best=count;dominant=sp;}}
    utteranceSpeakers.clear();
    if(mode!=='assist')return;
    const job={id,text:question,lang,context,speaker:dominant};
    if(answering)pendingAnswer=job;else answer(job);
   }
  }
 };
}
