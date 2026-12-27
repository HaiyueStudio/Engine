// Each entry describes an authored draw. A package can also contain unused shader assets.
export async function createShaderSchedule(delivery, device, draws, target, signal) {
  signal.throwIfAborted();
  if (!Array.isArray(draws) || !draws.length || draws.length>1024) throw RangeError('Invalid shader draw count');
  const modules=new Map(),pipelines=new Map(),commands=[];
  function stage(entries,kind,logical) {
    const matches=entries.filter(entry=>entry.stage===kind && (logical===undefined || entry.logical===logical));
    if (matches.length!==1) throw Error('Expected one '+kind+' shader entry');
    return matches[0].physical;
  }
  for (const draw of draws) {
    if (!Number.isSafeInteger(draw.vertexCount) || draw.vertexCount<=0 || draw.vertexCount>0xffffffff)
      throw RangeError('Invalid shader vertex count');
    if (!modules.has(draw.asset)) modules.set(draw.asset,await delivery.createShaderModule(draw.asset,device,signal));
    const {module,entries,pairs}=modules.get(draw.asset);
    const vertex=stage(entries,'vertex',draw.vertex),fragment=stage(entries,'fragment',draw.fragment);
    const firstVertex=draw.firstVertex??0;
    if(!Number.isSafeInteger(firstVertex)||firstVertex<0||firstVertex+draw.vertexCount>0x100000000)
      throw RangeError('Invalid shader vertex range');
    const streams=draw.vertexBuffers??[];
    if(!Array.isArray(streams)||streams.length>(device.limits.maxVertexBuffers??0))
      throw RangeError('Invalid vertex streams');
    const layouts=streams.map(({layout,buffer})=>{
      if(!buffer || !Number.isSafeInteger(layout?.arrayStride) || layout.arrayStride<=0 ||
        layout.arrayStride%4 || (firstVertex+draw.vertexCount)*layout.arrayStride>buffer.size)
        throw RangeError('Shader vertex buffer too small');
      return layout;
    });
    const key=JSON.stringify([draw.asset,vertex,fragment,layouts]);
    if (!pipelines.has(key)) pipelines.set(key,await device.createRenderPipelineAsync({
      label:draw.asset,layout:'auto',vertex:{module,entryPoint:vertex,buffers:layouts},
      fragment:{module,entryPoint:fragment,targets:[{format:target.format}]},
      multisample:{count:target.sampleCount??1}, primitive:{topology:'triangle-list'}
    }));
    signal.throwIfAborted();
    const pipeline=pipelines.get(key),groups=new Map();
    for (const {group,binding,resource} of draw.bindings??[]) {
      if (!Number.isInteger(group) || group<0 || group>=device.limits.maxBindGroups ||
          !Number.isInteger(binding) || binding<0 || !resource) throw Error('Invalid shader binding');
      if (!groups.has(group)) groups.set(group,new Map());
      if (groups.get(group).has(binding)) throw Error('Duplicate shader binding');
      groups.get(group).set(binding,resource);
    }
    for (const pair of pairs) {
      if (!groups.get(pair.textureGroup)?.has(pair.textureBinding) || !groups.get(pair.samplerGroup)?.has(pair.samplerBinding))
        throw Error('Missing reflected texture or sampler');
    }
    const bindGroups=[];
    device.pushErrorScope('validation');
    try {
      for (const [index,resources] of groups) bindGroups.push([index,device.createBindGroup({
        layout:pipeline.getBindGroupLayout(index),entries:[...resources].map(([binding,resource])=>({binding,resource}))
      })]);
    } finally {
      const error=await device.popErrorScope();
      if (error) throw Error(error.message);
    }
    commands.push({pipeline,bindGroups,vertexCount:draw.vertexCount,firstVertex,streams:streams.map(s=>s.buffer)});
  }
  signal.throwIfAborted();
  return {
    record(pass) {
      signal.throwIfAborted();
      for (const {pipeline,bindGroups,vertexCount,firstVertex,streams} of commands) {
        pass.setPipeline(pipeline);
        for(let i=0;i<streams.length;i++) pass.setVertexBuffer(i,streams[i]);
        for (const [index,group] of bindGroups) pass.setBindGroup(index,group);
        pass.draw(vertexCount,1,firstVertex);
      }
    }
  };
}
