import type {AnimationAudioComponent,AnimationAudioResource,AnimationNode} from '@haiyue/animation-spec';
import {AnimationAudioResources,AudioDecodeBusy,type AnimationAudioBufferLease} from './AnimationAudioResources.js';
import type {ScheduledAudioHandle} from './audio/runtime-types.js';
/** Composition transport over the existing WebAudio backend; independent clips share one decoded lease owner. */
export class AnimationBufferedAudioClip {
 private lease:AnimationAudioBufferLease|undefined;private voice:ScheduledAudioHandle|undefined;private dead=false;
 private stateMode=false;private stateStamp=0;
 private started=0;private offset=0;private rate=1;private lastTime=0;private lastPlaying=false;private lastOpacity=1;private lastSpeed=1;
 private loading = false;
 private failed = false;
 private capacity: AbortSignal | undefined;
 private readonly retry = () => this.sync(this.lastTime,this.lastPlaying,this.lastSpeed,this.lastOpacity);
 constructor(private readonly host:AnimationAudioResources, private readonly resource:Readonly<AnimationAudioResource>,private readonly component:AnimationAudioComponent,private readonly node:Readonly<AnimationNode>,private readonly duration:number,private readonly onFailure?:()=>void) {
   this.acquire();
 }
 private acquire(): void {
   if (this.loading || this.failed || this.dead) return;
   if (this.capacity && !this.capacity.aborted) {
     this.capacity.addEventListener('abort', this.retry, {once:true});
     return;
   }
   this.capacity = undefined;
   this.loading = true;
   void this.host.acquire(this.resource).then(lease => {
     this.loading = false;
     if (this.dead) { lease.release(); return; }
     this.lease = lease;
     if (this.stateMode) this.advanceStateClock();
     this.sync(this.lastTime,this.lastPlaying,this.lastSpeed,this.lastOpacity);
   }, error => {
     this.loading = false;
     if (this.dead) return;
     if (error instanceof AudioDecodeBusy) {
       this.capacity = error.available;
       this.retry();
     } else {
       this.failed = true;
       this.onFailure?.();
       this.host.report(error);
     }
   });
 }

 sync(time:number,playing:boolean,speed:number,opacity:number):void{if(this.dead)return;this.lastTime=time;this.lastPlaying=playing;this.lastOpacity=opacity;this.lastSpeed=speed;const previousRate=this.rate,start=this.node.start??0,end=start+(this.node.duration??this.duration-start),rate=Math.max(.0625,Math.min(16,(this.component.playbackRate??1)*speed));this.rate=rate;if(!playing||time<start||time>end||speed<=0){this.stop();return;}if(!this.lease){this.acquire();return;}const buffer=this.lease.handle,seconds=buffer.frameLength/buffer.sampleRate;let target=(this.component.startOffset??0)+(time-start)*(this.component.playbackRate??1);if(this.component.loop)target%=seconds;if(target>=seconds){this.stop();return;}const elapsed=this.offset+(this.host.currentFrame()-this.started)/this.host.sampleRate*previousRate,actual=this.component.loop?elapsed%seconds:elapsed,gain=Math.max(0,Math.min(1,(this.component.volume??1)*opacity));if(this.voice&&Math.abs(actual-target)>.12)this.stop();if(!this.voice){this.offset=target;this.started=this.host.currentFrame();try{this.voice=this.host.schedule(this.lease,target,rate,gain,this.component.loop??false,()=>{this.voice=undefined;});}catch(error){this.host.report(error);}}else{if(rate!==previousRate){this.offset=actual;this.started=this.host.currentFrame();}this.host.updateVoice(this.voice,rate,gain);}}
 enterStateMachine(playing:boolean,speed:number,opacity:number,_rejected?:(e:unknown)=>void):void{this.pause();this.stateMode=true;this.stateStamp=this.host.currentFrame();this.sync(this.node.start??0,playing,speed,opacity);}
 restartStateMachine(playing:boolean,speed:number,opacity:number,rejected?:(e:unknown)=>void):void{this.enterStateMachine(playing,speed,opacity,rejected);}
 setStateMachinePlaying(playing:boolean,speed:number,_rejected?:(e:unknown)=>void):void{this.advanceStateClock();this.sync(this.lastTime,playing,speed,this.lastOpacity);}
 updateStateMachineProperties(speed:number,opacity:number):void{this.advanceStateClock();this.sync(this.lastTime,this.lastPlaying,speed,opacity);}
 exitStateMachine():void{this.stateMode=false;this.pause();}
 private advanceStateClock():void{const now=this.host.currentFrame();if(this.stateMode&&this.lastPlaying)this.lastTime+=(now-this.stateStamp)/this.host.sampleRate*this.lastSpeed;this.stateStamp=now;}
 pause():void{this.advanceStateClock();this.lastPlaying=false;this.stop();}
 private stop():void{this.capacity?.removeEventListener('abort',this.retry);if(this.voice)this.host.stopVoice(this.voice);this.voice=undefined;}
 destroy():void{if(this.dead)return;this.dead=true;this.pause();this.lease?.release();this.lease=undefined;}
}
