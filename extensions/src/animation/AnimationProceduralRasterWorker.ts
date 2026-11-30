/** Self-contained, source-neutral worker; no imports, DOM, fetch, Gallery or effect identifiers. */
export function animationProceduralRasterWorkerMain():void {
  const scope=self as unknown as {onmessage:((event:MessageEvent)=>void)|null;postMessage(message:unknown,transfer?:Transferable[]):void};
  let exports:WebAssembly.Exports|undefined,width=0,height=0,fps=30;
  let clockFrame = 0, clockTime = 0;
  function checkMemory(bytes:Uint8Array):void {
    let offset=8,memoryCount=0;
    function u32():number{let v=0,shift=0;for(let n=0;n<5;n++){if(offset>=bytes.length)throw Error('E_PROCEDURAL_WASM_SECTION');const b=bytes[offset++]!;v|=(b&127)<<shift;if(!(b&128))return v>>>0;shift+=7;}throw Error('E_PROCEDURAL_WASM_LEB');}
    while(offset<bytes.length){const id=bytes[offset++]!,length=u32(),end=offset+length;if(end>bytes.length)throw Error('E_PROCEDURAL_WASM_SECTION');
      if(id===5){memoryCount=u32();if(memoryCount!==1)throw Error('E_PROCEDURAL_MEMORY_COUNT');const flags=u32(),min=u32(),max=flags===1?u32():Infinity;if(flags!==1||min>256||max>256||min>max)throw Error('E_PROCEDURAL_MEMORY_BUDGET');}
      // Tables are bounded by the compiled module; reject unbounded or growable imports below.
      if(id===4){const count=u32();if(count>1)throw Error('E_PROCEDURAL_TABLE_BUDGET');for(let i=0;i<count;i++){const type=bytes[offset++]!,flags=u32(),min=u32(),max=flags===1?u32():min;if(type!==0x70||flags!==1||min>4096||max>4096)throw Error('E_PROCEDURAL_TABLE_BUDGET');}}
      offset=end;
    }if(memoryCount!==1)throw Error('E_PROCEDURAL_MEMORY_MISSING');
  }
  function fn(name:string):(...args:number[])=>number {const value=exports?.[name];if(typeof value!=='function')throw Error('E_PROCEDURAL_ABI_EXPORT:'+name);return value as (...args:number[])=>number;}
  function memory():WebAssembly.Memory{const value=exports?.memory;if(!(value instanceof WebAssembly.Memory)||value.buffer.byteLength>16*1024*1024)throw Error('E_PROCEDURAL_MEMORY_BUDGET');return value;}
  function address(value:number,bytes:number,alignment:number):number{if(!Number.isSafeInteger(value)||value<0||value%alignment||value+bytes>memory().buffer.byteLength)throw Error('E_PROCEDURAL_ABI_RANGE');return value;}
  scope.onmessage=event=>{void (async()=>{
    const message=event.data as {version:1;kind:string;id:number;module?:string;parameters?:number[];width?:number;height?:number;fps?:number;frame?:number;buffer?:ArrayBuffer};
    if(message.version!==1)throw Error('E_PROCEDURAL_PROTOCOL');
    if(message.kind==='init'){
      clockFrame = clockTime = 0;
      const data=atob(message.module!),bytes=Uint8Array.from(data,c=>c.charCodeAt(0));checkMemory(bytes);const module=await WebAssembly.compile(bytes);
      const allowed=new Set(['sin','cos','atan2','pow','exp','hypot']);
      for(const entry of WebAssembly.Module.imports(module))if(entry.kind!=='function'||!(entry.module==='math'&&allowed.has(entry.name)||entry.module==='env'&&entry.name==='abort'))throw Error('E_PROCEDURAL_IMPORT');
      const instance=await WebAssembly.instantiate(module,{math:{sin:Math.sin,cos:Math.cos,atan2:Math.atan2,pow:Math.pow,exp:Math.exp,hypot:Math.hypot},env:{abort:()=>{throw Error('E_PROCEDURAL_PROGRAM_ABORT');}}});exports=instance.exports;width=message.width!;height=message.height!;fps=message.fps!;
      if(fn('dimensions')()!==((width|(height<<16))>>>0))throw Error('E_PROCEDURAL_DIMENSIONS');
      const parameters=message.parameters!;new Float64Array(memory().buffer,address(fn('parameters')(),parameters.length*8,8),parameters.length).set(parameters);
      address(fn('output')(),width*height*4,1);scope.postMessage({version:1,kind:'ready',id:message.id});return;
    }
    if(message.kind!=='render'||!exports||!Number.isSafeInteger(message.frame)||message.frame!<0)throw Error('E_PROCEDURAL_PROTOCOL');
    // Reproduce an absolute fixed-step clock, including accumulated IEEE-754 timing at seek targets.
    const frame = message.frame!;
    const prefix = Math.min(frame, 36000);
    if (prefix < clockFrame) clockFrame = clockTime = 0;
    for (; clockFrame < prefix; clockFrame++) clockTime += 1/fps;
    const time = clockTime + (frame - prefix)/fps;
    const started=performance.now();fn('render')(time);const elapsedMs=performance.now()-started;
    const result=message.buffer?.byteLength===width*height*4?message.buffer:new ArrayBuffer(width*height*4);
    new Uint8Array(result).set(new Uint8Array(memory().buffer,address(fn('output')(),result.byteLength,1),result.byteLength));
    if(typeof exports.__collect==='function')exports.__collect();
    scope.postMessage({version:1,kind:'frame',id:message.id,frame:message.frame,time,elapsedMs,memoryBytes:memory().buffer.byteLength,buffer:result},[result]);
  })().catch(error=>scope.postMessage({version:1,kind:'error',id:event.data?.id,message:String(error)}));};
}
