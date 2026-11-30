import {decodeHyaDataUri,hyaResourceSha256,normalizeHyaResourceIntegrity,type AnimationAudioResource} from '@haiyue/animation-spec';
import {WebAudioBackend} from './audio/WebAudioBackend.js';
import type {DecodedAudioHandle,ScheduledAudioHandle} from './audio/runtime-types.js';

export interface AnimationAudioResourcesOptions {
 readonly context?:AudioContext;readonly ownsContext?:boolean;
 readonly maxEncodedBytes?:number;readonly maxDecodedBytes?:number;readonly maxDecodeJobs?:number;readonly maxVoices?:number;
 readonly resolve?:(resource:Readonly<AnimationAudioResource>,signal:AbortSignal)=>Promise<ArrayBuffer|Uint8Array>;
 readonly onError?:(message:string)=>void;
}
export class AudioDecodeBusy extends Error {
  constructor(readonly available: AbortSignal) { super('Audio decode queue budget exceeded'); }
}

interface Entry {handle:DecodedAudioHandle;bytes:number;refs:number;last:number;reserved:boolean;}
export interface AnimationAudioBufferLease {readonly handle:DecodedAudioHandle;release():void;}
/** Shared short-effect buffers, using the existing audio backend and bounded leases. Long tracks use media clips. */
export class AnimationAudioResources {
 private backend:WebAudioBackend|undefined;private context:AudioContext|undefined;private readonly controller=new AbortController();
 private readonly buffers=new Map<string,Entry>();private readonly jobs=new Map<string,Promise<Entry>>();
 private capacity: AbortController | undefined;
 private slotFreed(): void {
   const waiting = this.capacity;
   this.capacity = undefined;
   waiting?.abort();
 }
 private readonly decodingByHash=new Map<string,Promise<Entry>>();
 private readonly voices=new Map<ScheduledAudioHandle,number>();private dead=false;private decodedBytes=0;private serial=0;private gain=1;
 constructor(private readonly options:AnimationAudioResourcesOptions={}){for(const [name,value]of Object.entries(options))if(name.startsWith('max')&&(!Number.isSafeInteger(value)||Number(value)<=0))throw Error('Invalid audio budget: '+name);this.context=options.context;}
 get volume():number{return this.gain;}
 set volume(value:number){if(!Number.isFinite(value)||value<0||value>1)throw Error('Audio volume must be within 0..1');this.gain=value;for(const [voice,base]of this.voices)voice.setGain(base*value,this.currentFrame());}
 unlock():Promise<void>{return this.getBackend().resume();}
 currentFrame():number{return this.backend?.currentFrame()??0;}
 get sampleRate():number{return this.context?.sampleRate??48000;}
 private getBackend():WebAudioBackend{if(this.dead)throw Error('Animation audio resources disposed');if(!this.backend){this.context??=new AudioContext();this.backend=new WebAudioBackend(this.context,{ownsContext:this.options.ownsContext??!this.options.context});}return this.backend;}
 async acquire(resource:Readonly<AnimationAudioResource>):Promise<AnimationAudioBufferLease>{
  if(this.dead)throw Error('Animation audio resources disposed');const key=resource.integrity?normalizeHyaResourceIntegrity(resource.integrity).digest:resource.uri;let job=this.jobs.get(key),entry=this.buffers.get(key);
  if (!entry && !job) {
    if (this.jobs.size >= (this.options.maxDecodeJobs ?? 4)) {
      this.capacity ??= new AbortController();
      throw new AudioDecodeBusy(this.capacity.signal);
    }
    job = this.decode(resource,key);
    this.jobs.set(key,job);
    const finish = () => { this.jobs.delete(key); this.slotFreed(); };
    void job.then(finish,finish);
  }
  entry??=await job!;if(this.dead)throw Error('Late audio decode after disposal');if(entry.reserved)entry.reserved=false;else entry.refs++;entry.last=++this.serial;let released=false;return Object.freeze({handle:entry.handle,release:()=>{if(released)return;released=true;entry!.refs=Math.max(0,entry!.refs-1);entry!.last=++this.serial;}});
 }
 private async decode(resource:Readonly<AnimationAudioResource>,key:string):Promise<Entry>{
  const max=this.options.maxEncodedBytes??16*1024*1024;let bytes:Uint8Array;
  if(resource.uri.startsWith('data:')){const data=decodeHyaDataUri(resource.uri,max);if(resource.mimeType&&resource.mimeType.toLowerCase()!==data.mediaType)throw Error('Audio MIME mismatch');bytes=data.bytes;}
  else if(this.options.resolve){const value=await this.options.resolve(resource,this.controller.signal);if(value.byteLength>max)throw Error('Encoded audio budget exceeded');bytes=value instanceof ArrayBuffer?new Uint8Array(value):value;}
  else{const response=await fetch(resource.uri,{signal:this.controller.signal});if(!response.ok)throw Error('Audio request failed: '+response.status);const declared=Number(response.headers.get('content-length')??0);if(declared>max)throw Error('Encoded audio budget exceeded');if(response.body){const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>max){await reader.cancel();throw Error('Encoded audio budget exceeded');}chunks.push(part.value);}}finally{reader.releaseLock();}bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}}else bytes=new Uint8Array(await response.arrayBuffer());}
  if(bytes.length>max)throw Error('Encoded audio budget exceeded');const digest=hyaResourceSha256(bytes);if(resource.integrity&&normalizeHyaResourceIntegrity(resource.integrity).digest!==digest)throw Error('Audio SHA-256 mismatch');const existing=this.buffers.get(digest);if(existing){this.buffers.set(key,existing);return existing;}
  let pending=this.decodingByHash.get(digest);if(!pending){pending=this.decodeBytes(resource,bytes,digest);this.decodingByHash.set(digest,pending);void pending.finally(()=>this.decodingByHash.delete(digest)).catch(()=>{});}const entry=await pending;if(!this.dead)this.buffers.set(key,entry);return entry;
 }
 private async decodeBytes(resource:Readonly<AnimationAudioResource>,bytes:Uint8Array,digest:string):Promise<Entry>{
  const backend=this.getBackend(),handle=await backend.decode({resource:{id:resource.id,codec:'wav',mediaType:resource.mimeType??'audio/wav',integrity:{algorithm:'sha256',digest},sampleRate:this.sampleRate,channels:1,frameLength:1,source:{kind:'embedded',data:''}},bytes:bytes.slice().buffer},this.controller.signal);
  if(this.dead){handle.release();throw Error('Late audio decode after disposal');}const size=handle.frameLength*handle.channels*4,maxDecoded=this.options.maxDecodedBytes??32*1024*1024;if(!Number.isSafeInteger(size)||size>maxDecoded){handle.release();throw Error('Decoded audio exceeds budget; use stream playback for long music');}
  for(const victim of [...new Set(this.buffers.values())].filter(e=>!e.refs).sort((a,b)=>a.last-b.last)){if(this.decodedBytes+size<=maxDecoded)break;for(const [id,e]of this.buffers)if(e===victim)this.buffers.delete(id);this.decodedBytes-=victim.bytes;victim.handle.release();}
  if(this.decodedBytes+size>maxDecoded){handle.release();throw Error('Decoded audio cache budget exceeded');}const entry={handle,bytes:size,refs:1,reserved:true,last:++this.serial};this.buffers.set(digest,entry);this.decodedBytes+=size;return entry;
 }
 schedule(lease:AnimationAudioBufferLease,offset:number,rate:number,gain:number,loop:boolean,onEnded:()=>void):ScheduledAudioHandle{
  if(this.voices.size>=(this.options.maxVoices??32))throw Error('Audio voice budget exceeded');let voice:ScheduledAudioHandle;voice=this.getBackend().schedule({voiceId:'animation-clip-'+(++this.serial),decoded:lease.handle,whenFrame:this.currentFrame(),offsetFrame:Math.max(0,Math.floor(offset*lease.handle.sampleRate)),rate,gain:gain*this.gain,...(loop?{loop:{startFrame:0,endFrame:lease.handle.frameLength}}:{}),onEnded:()=>{this.voices.delete(voice);onEnded();}});this.voices.set(voice,gain);return voice;
 }
 updateVoice(voice:ScheduledAudioHandle,rate:number,gain:number):void{if(!this.voices.has(voice))return;this.voices.set(voice,gain);const frame=this.currentFrame();voice.setGain(gain*this.gain,frame);voice.setRate(rate,frame);}
 stopVoice(voice:ScheduledAudioHandle):void{this.voices.delete(voice);voice.dispose();}
 report(error:unknown):void{this.options.onError?.(String(error));}
 get stats(){return Object.freeze({buffers:new Set(this.buffers.values()).size,decodedBytes:this.decodedBytes,pending:this.jobs.size,voices:this.voices.size,volume:this.gain,disposed:this.dead});}
 dispose():void{if(this.dead)return;this.dead=true;this.controller.abort();this.jobs.clear();this.slotFreed();this.decodingByHash.clear();for(const voice of this.voices.keys())voice.dispose();this.voices.clear();for(const e of new Set(this.buffers.values()))e.handle.release();this.buffers.clear();this.decodedBytes=0;this.backend?.dispose();}
}
