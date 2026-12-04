export const API=(import.meta.env.VITE_API_URL||(typeof location!=='undefined'?`${location.protocol}//${location.hostname}:3001`:'http://localhost:3001')).replace(/\/$/,'');
export const socketUrl=(path:string)=>API.replace(/^http/,'ws')+path;

let refreshing:Promise<string>|null=null;
async function refreshToken(){
 if(!refreshing)refreshing=(async()=>{
  const token=localStorage.getItem('interviewia-refresh');
  if(!token)throw Error('Sua sessão expirou. Saia da conta e entre novamente.');
  const response=await fetch(API+'/api/v1/auth/refresh',{
   method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({refreshToken:token}),
   signal:AbortSignal.timeout(10000)
  });
  if(!response.ok)throw Error('Sua sessão expirou. Saia da conta e entre novamente.');
  const data=await response.json();
  localStorage.setItem('interviewia-token',data.accessToken);
  return data.accessToken as string;
 })().finally(()=>{refreshing=null;});
 return refreshing;
}
export async function authenticatedFetch(path:string,init:RequestInit={}){
 const request=(token:string)=>fetch(API+path,{...init,headers:{...init.headers,Authorization:'Bearer '+token}});
 let response=await request(localStorage.getItem('interviewia-token')||'');
 if(response.status===401)response=await request(await refreshToken());
 return response;
}

// Piloto EN→PT-BR (Etapa 2) — gate de consentimento de captura de áudio.
// Versão atual da política — espelha CURRENT_POLICY_VERSION em
// apps/api/src/lgpd.ts. O servidor é a autoridade final (403
// CONSENT_REQUIRED); este valor só evita pedir o microfone quando o
// aceite registrado já está desatualizado.
export const CURRENT_POLICY_VERSION='1.0';

// Compara versões "x.y" por segmento numérico: '1.0' < '1.1' < '2.0'.
export function isPolicyVersionCurrent(version:string,current=CURRENT_POLICY_VERSION):boolean{
 const parse=(v:string):number[]=>v.split('.').map((p)=>Number.parseInt(p,10)||0);
 const a=parse(version),b=parse(current);
 for(let i=0;i<Math.max(a.length,b.length);i++){const d=(a[i]??0)-(b[i]??0);if(d!==0)return d>0;}
 return true;
}

/** Consentimento válido na API: aceite ativo de audio_capture na política atual ou mais recente. */
export async function hasValidAudioConsent():Promise<boolean>{
 const res=await authenticatedFetch('/api/v1/consent');
 if(!res.ok)return false;
 const data=await res.json();
 const items=Array.isArray(data.items)?data.items:[];
 return items.some((c:any)=>c.scope==='audio_capture'&&c.granted&&!c.revokedAt&&isPolicyVersionCurrent(String(c.policyVersion??'')));
}

/** Antes de qualquer getUserMedia/getDisplayMedia: sem consentimento válido na API, não captura. */
export async function ensureAudioConsent():Promise<void>{
 if(!(await hasValidAudioConsent()))throw new Error('CONSENT_REQUIRED');
}

/** Registra o aceite da política atual de captura de áudio na API. */
export async function grantAudioConsent():Promise<boolean>{
 const res=await authenticatedFetch('/api/v1/consent/audio',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})});
 return res.ok;
}
