import type {AnimationProceduralRasterComponent} from '@haiyue/animation-spec';
import {animationProceduralRasterWorkerMain} from './AnimationProceduralRasterWorker.js';

/** Instance-owned bounded asynchronous raster program, sampled by composition time. */
export class AnimationProceduralRaster {
  readonly width:number;readonly height:number;
  pixels:Uint8Array<ArrayBuffer>|null=null;version=0;frame=-1;requestedFrame=-1;elapsedMs=0;memoryBytes=0;error:string|null=null;
  private worker:Worker|null=null;private ready=false;private busy=false;private dead=false;private sequence=0;private timeout:ReturnType<typeof setTimeout>|undefined;
  private spare:ArrayBuffer|undefined;
  constructor(private readonly component:AnimationProceduralRasterComponent,private readonly duration:number){
    [this.width,this.height]=component.size;
    if(typeof Worker==='undefined'){this.error='E_PROCEDURAL_WORKER_UNAVAILABLE';return;}
    const url=URL.createObjectURL(new Blob(['('+animationProceduralRasterWorkerMain.toString()+')()'],{type:'text/javascript'}));
    try{this.worker=new Worker(url,{name:'Haiyue procedural raster'});}catch(error){this.fail(String(error));return;}finally{URL.revokeObjectURL(url);}
    this.worker.onmessage=event=>{
      if(this.dead)return;
      const message=event.data as {version:number;kind:string;id:number;message?:string;frame:number;elapsedMs:number;memoryBytes:number;buffer:ArrayBuffer};
      if(message.version!==1||message.id!==this.sequence){this.fail('E_PROCEDURAL_PROTOCOL');return;}
      clearTimeout(this.timeout);this.busy=false;
      if(message.kind==='error'){this.fail(message.message??'E_PROCEDURAL_PROGRAM');return;}
      if(message.kind==='ready')this.ready=true;
      else if(message.kind==='frame'){
        if(!(message.buffer instanceof ArrayBuffer)||message.buffer.byteLength!==this.width*this.height*4){this.fail('E_PROCEDURAL_FRAME_SIZE');return;}
        // During continuous playback, present completed work; seek readiness is reported independently.
        if(this.pixels)this.spare=this.pixels.buffer;
        this.pixels=new Uint8Array(message.buffer);this.frame=message.frame;this.elapsedMs=message.elapsedMs;this.memoryBytes=message.memoryBytes;this.version++;
      }else{this.fail('E_PROCEDURAL_PROTOCOL');return;}
      this.pump();
    };
    this.worker.onerror=event=>{event.preventDefault();this.fail(event.message||'E_PROCEDURAL_WORKER');};
    this.busy=true;this.sequence++;this.arm();this.worker.postMessage({version:1,kind:'init',id:this.sequence,module:component.module,parameters:component.parameters,width:this.width,height:this.height,fps:component.frameRate});
  }
  get pending():boolean{return !this.error&&(this.frame<0||this.frame!==this.requestedFrame);}
  get time():number{return this.frame<0?-1:this.frame/this.component.frameRate;}
  apply(time:number):void{if(this.dead||this.error)return;this.requestedFrame=Math.min(Math.ceil(this.duration*this.component.frameRate)-1,Math.max(0,Math.floor(time*this.component.frameRate+1e-6)));this.pump();}
  destroy():void{if(this.dead)return;this.dead=true;clearTimeout(this.timeout);if(this.worker){this.worker.onmessage=null;this.worker.onerror=null;this.worker.terminate();this.worker=null;}this.pixels=null;this.spare=undefined;}
  private pump():void{if(!this.worker||!this.ready||this.busy||this.dead||this.error||this.requestedFrame<0||this.frame===this.requestedFrame)return;this.busy=true;this.sequence++;this.arm();const buffer=this.spare;this.spare=undefined;this.worker.postMessage({version:1,kind:'render',id:this.sequence,frame:this.requestedFrame,...(buffer?{buffer}:{})},buffer?[buffer]:[]);}
  private arm():void{clearTimeout(this.timeout);this.timeout=setTimeout(()=>this.fail('E_PROCEDURAL_DEADLINE'),5000);}
  private fail(message:string):void{this.error=message;this.destroy();}
}
