// The GPU observations bracket real draw commands on the runtime's own device.
export function frameTiming(plan, origin) {
  const frames = [], missing = new Set();
  let count = 0, gl, parseMs, firstFrameMs, peakHeapBytes;
  const sampled = () => count >= plan.warmupIterations && count < plan.warmupIterations + plan.measuredIterations;
  const tick = ms => new Promise(resolve=>setTimeout(resolve,ms));
  function finish(start, cpuEnd, gpuMs) {
    const end = performance.now();
    firstFrameMs ??= end-origin;
    if (performance.memory) peakHeapBytes = Math.max(peakHeapBytes ?? 0,performance.memory.usedJSHeapSize);
    if (count++ >= plan.warmupIterations) frames.push({cpuMs:cpuEnd-start,settleMs:end-start,gpuMs});
  }
  return {
    // Preserve the simple render profile and request only the extra feature used by this probe.
    gpuProvider(native) {
      return {
        getPreferredCanvasFormat: () => native.getPreferredCanvasFormat(),
        async requestAdapter(options) {
          const adapter = await native.requestAdapter(options);
          if (!adapter || !adapter.features.has('timestamp-query')) return adapter;
          return new Proxy(adapter, {get(target, key) {
            if (key === 'requestDevice') return (descriptor = {}) => target.requestDevice({
              ...descriptor, requiredFeatures:[...new Set([...(descriptor.requiredFeatures ?? []),'timestamp-query'])]
            });
            const value = Reflect.get(target,key,target);
            return typeof value === 'function' ? value.bind(target) : value;
          }});
        }
      };
    },
    captureWebglContext() {
      const saved = [];
      for (const proto of [globalThis.HTMLCanvasElement?.prototype,globalThis.OffscreenCanvas?.prototype]) {
        if (!proto) continue;
        const original = proto.getContext;
        proto.getContext = function(kind,...args) {
          const result = original.call(this,kind,...args);
          if (kind === 'webgl2' && result) gl = result;
          return result;
        };
        saved.push(() => { proto.getContext = original; });
      }
      return () => { for (const restore of saved) restore(); };
    },
    parsed(start) { parseMs=performance.now()-start; },
    async webgl(render,start) {
      // Discover the official renderer's actual context on a warmup draw.
      const proto=globalThis.WebGL2RenderingContext?.prototype;
      const restore=[];
      if (!gl && proto) for (const name of ['drawArrays','drawElements','drawElementsInstanced','drawArraysInstanced']) {
        const original=proto[name];
        proto[name]=function(...args){gl=this;return original.apply(this,args);};
        restore.push(()=>{proto[name]=original;});
      }
      const ext=gl?.getExtension('EXT_disjoint_timer_query_webgl2');
      const query=sampled() && ext ? gl.createQuery() : null;
      let gpuMs=null;
      try {
        if(query) gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
        try { render(); } finally { if(query) gl.endQuery(ext.TIME_ELAPSED_EXT); }
        const cpuEnd=performance.now();
        gl?.finish();
        if(query) {
          const deadline=performance.now()+3000;
          while(!gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE) && performance.now()<deadline) await tick(2);
          if(gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(ext.GPU_DISJOINT_EXT)) {
            const ns=gl.getQueryParameter(query,gl.QUERY_RESULT);
            if(ns>0) gpuMs=ns/1e6;
          }
        }
        if(sampled() && !gpuMs) missing.add('WebGL2 draw timer missing, zero or disjoint');
        if(!gl) missing.add('WebGL2 draw queue unobserved');
        finish(start,cpuEnd,gpuMs);
      } finally {if(query)gl.deleteQuery(query);for(const undo of restore)undo();}
    },
    async webgpu(device,render,start) {
      let gpuMs=null, slots=0, conflict=false, query,buffer,readback;
      const restore=[];
      try {
        if(sampled() && device.features.has('timestamp-query')) {
          query=device.createQuerySet({type:'timestamp',count:256});
          const proto=GPUCommandEncoder.prototype;
          for(const name of ['beginRenderPass','beginComputePass']) {
            const original=proto[name];
            proto[name]=function(desc={}) {
              if(slots>=256 || desc.timestampWrites) {conflict=true;return original.call(this,desc);}
              const index=slots; slots+=2;
              return original.call(this,{...desc,timestampWrites:{querySet:query,beginningOfPassWriteIndex:index,endOfPassWriteIndex:index+1}});
            };
            restore.push(()=>{proto[name]=original;});
          }
        }
        try {render();} finally { for(const undo of restore)undo(); }
        const cpuEnd=performance.now();
        if(query && slots && !conflict) {
          buffer=device.createBuffer({size:slots*8,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC});
          readback=device.createBuffer({size:slots*8,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
          const cmd=device.createCommandEncoder();
          cmd.resolveQuerySet(query,0,slots,buffer,0);cmd.copyBufferToBuffer(buffer,0,readback,0,slots*8);
          device.queue.submit([cmd.finish()]);
          await readback.mapAsync(GPUMapMode.READ);
          const values=new BigUint64Array(readback.getMappedRange());
          let total=0n;
          for(let i=0;i<slots;i+=2) total+=values[i+1]-values[i];
          if(total>0n) gpuMs=Number(total)/1e6;
        }
        await device.queue.onSubmittedWorkDone();
        if(sampled() && !gpuMs) missing.add('WebGPU draw pass timestamps missing, zero or incomplete');
        finish(start,cpuEnd,gpuMs);
      } finally {readback?.destroy();buffer?.destroy();query?.destroy();}
    },
    result() {return {frames,actualWarmup:count-frames.length,gpuSamples:frames.filter(f=>f.gpuMs>0).length,
      parseMs,firstFrameMs,peakHeapBytes,memoryScope:'browser JS heap',missing:[...missing]};}
  };
}
