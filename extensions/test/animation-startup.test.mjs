import test from 'node:test';
import assert from 'node:assert/strict';
import {importAnimationSource} from './helpers/private-animation-source.mjs';

const {snapshotPlainTextData} = await importAnimationSource('animation/text/PlainTextData.ts');
const copy = (value, maxBytes = 1024) => snapshotPlainTextData(value,'$',(path,message)=>{
  throw Error(path+' '+message);
},{strict:true,maxBytes});

test('startup metadata rejects non-JSON descriptors and sparse arrays without invoking getters', () => {
  let read = false;
  for (const input of [{}, []]) {
    const key = Array.isArray(input) ? '0' : 'value';
    assert.throws(()=>copy(Object.defineProperty(input,key,{get(){read=true;},enumerable:true})),/metadata/);
    assert.throws(()=>copy(Object.defineProperty(Array.isArray(input)?[]:{},key,{value:1})),/metadata/);
    assert.throws(()=>copy(Object.assign(Array.isArray(input)?[]:{},{[Symbol()]:true})),/metadata/);
  }
  assert.equal(read,false);
  for (const value of [Array(2), Object.assign(Array(1),{extra:2}), Object.assign([1],{extra:2}),
    {prototype:2}, {constructor:1}, JSON.parse('{"__proto__":{}}')]) assert.throws(()=>copy(value),/metadata/);
});

test('startup snapshot keeps canonical ordering, exact byte ceiling and independent frozen records',()=>{
  const source = {z:['日',2],a:true};
  const size = Buffer.byteLength(JSON.stringify(source));
  assert.throws(()=>copy(source,size-1),/byte ceiling/);
  const snapshot = copy(source,size);
  source.z[1]=3;
  assert.equal(JSON.stringify(snapshot),'{"a":true,"z":["日",2]}');
  assert.equal(Object.getPrototypeOf(snapshot),null);
  assert(Object.isFrozen(snapshot) && Object.isFrozen(snapshot.z));
});
test('paint pipeline startup reuses the exact variants per device and target without submitting a frame', async () => {
  const {primeAnimationPaintPipelines} = await importAnimationSource('animation/Animation2DRenderSystem.ts');
  const labels = [], submissions = [];
  const make = () => ({
    getDepthFormat: ()=>'depth24plus',
    device: {
      createTexture: ()=>({createView:()=>({}),destroy(){}}),
      createBindGroupLayout: ()=>({}),createPipelineLayout: ()=>({}),createShaderModule: ()=>({}),
      createBindGroup: ()=>({}),createSampler: ()=>({}),
      createRenderPipeline: descriptor=>{labels.push(descriptor.label);return {};},
      queue: {writeTexture(){},submit(commands){submissions.push(commands);}},
    },
  });
  const engine = make();
  primeAnimationPaintPipelines(engine,'rgba16float',false,true);
  assert.equal(labels.length,0);
  const prior = [globalThis.GPUShaderStage,globalThis.GPUTextureUsage];
  try {
    globalThis.GPUShaderStage ??= {VERTEX:1,FRAGMENT:2};
    globalThis.GPUTextureUsage ??= {TEXTURE_BINDING:4,COPY_DST:2};
    primeAnimationPaintPipelines(engine,'bgra8unorm',false,true);
    const count = labels.length;
    assert.equal(new Set(labels).size,count);
    assert.equal(labels.filter(v=>v.includes(':backdrop:')).length,2);
    primeAnimationPaintPipelines(engine,'bgra8unorm',false,true);
    assert.equal(labels.length,count);
    assert.deepEqual(submissions,[[]]);
    const masks = make();
    primeAnimationPaintPipelines(masks,'bgra8unorm',false,false);
    assert(!labels.slice(count).some(v=>v.includes('effectPipeline') || v.includes('presentPipeline')));
    assert(labels.slice(count).some(v=>v.includes('rgba8unorm:1:none:0:normal:premultiplied')));
    labels.length=count;
    primeAnimationPaintPipelines(make(),'bgra8unorm',false,true);
    assert.equal(labels.length,2*count);
    primeAnimationPaintPipelines(engine,'rgba8unorm',false,true);
    assert(labels.length>2*count && labels.length<3*count);
    assert.deepEqual(submissions,[[],[],[],[]]);
  } finally {
    for (const [i,key] of ['GPUShaderStage','GPUTextureUsage'].entries()) {
      if(prior[i]===undefined) delete globalThis[key];
    }
  }
});

test('negotiated parts retain their aggregate snapshot limits and immutable records',async()=>{
  const {copyNegotiatedPart} = await importAnimationSource('animation/text/PlainTextData.ts');
  const raw = {z:['日\n"😀',2],a:true};
  const part = copyNegotiatedPart(raw);
  raw.z[1]=4;
  const wrapper = {parts:[{document:part},{document:part}]};
  const bytes = Buffer.byteLength(JSON.stringify(wrapper));
  assert.equal(copy(wrapper,bytes).parts[0].document,part);
  assert.equal(Object.getPrototypeOf(part),null);
  assert(Object.isFrozen(part) && Object.isFrozen(part.z));
  assert.equal(part.z[1],2);
  assert.deepEqual(Object.keys(part),['a','z']);
  assert.throws(()=>copy(wrapper,bytes-1),/byte ceiling/);
  let nested = 1;
  for(let i=0;i<128;i++) nested=[nested];
  assert.throws(()=>copy([copyNegotiatedPart(nested)]),/depth ceilings/);
  assert.throws(()=>copy(Object.freeze({constructor:1})),/metadata/);
});

test('stroke templates isolate writable arrays and respect parameters, ports and eviction',async()=>{
  const {shareStrokeTemplates,tessellateVectorStrokePath: mesh} =
    await importAnimationSource('animation/AnimationPathTessellator.ts');
  let calls = 0;
  const port = {union(contours){calls++;return contours.map(ring=>({rings:[ring]}));}};
  const path = {type:'org.haiyue.vector-stroke@1',commands:'ML',values:[0,0,20,0],width:2,
    lineCap:'butt',lineJoin:'miter',miterLimit:4,color:[1,1,1,1]};
  const draw = (fields={},p=port)=>mesh({...path,...fields},true,p);
  shareStrokeTemplates(port);
  const first=draw(), positions=first.positions.slice(), indices=first.indices.slice();
  first.positions.fill(123);
  first.indices.fill(0);
  const second=draw({color:[0,1,0,1],values:new Float32Array(path.values)});
  assert.deepEqual(second.positions,positions);
  assert.deepEqual(second.indices,indices);
  assert.equal(calls,1);
  for(const fields of [{width:3},{values:[-0,0,20,0]},{tolerance:1},{lineCap:'round'},
      {lineJoin:'round'},{miterLimit:5},{dash:[4,1]},{dash:[4,1],dashOffset:3}]) draw(fields);
  assert.equal(calls,9);
  const other={...port};
  draw({},other);
  draw({},other);
  assert.equal(calls,11);
  for(let width=4;width<516;width++) draw({width});
  draw();
  assert.equal(calls,524);
});


test('startup variant hints stay bounded and never invoke document getters', async()=>{
  const {earlyPaintVariant:hint}=await importAnimationSource('animation/production/EarlyPaintVariant.ts');
  const wrap=nodes=>({format:'haiyue-composition',version:1,parts:[
    {required:true,extension:'org.haiyue.animation-core@1',document:{nodes}}]});
  const dither={extensions:{riveDither:true}},mask={extensions:{compositeCoverage:true}};
  assert.equal(hint(wrap([dither,mask])),'mask');
  assert.equal(hint(wrap([mask])),undefined);
  assert.equal(hint(wrap([dither,mask,{extensions:{riveFeather:true}}])),'feather');
  assert.equal(hint(JSON.stringify(wrap([dither,mask]))),undefined);
  let reads=0;
  const hints={outline:false};
  const accessor={extensions:{get outlineCoverage(){reads++;return true;}}};
  assert.equal(hint(wrap([dither,mask,accessor]),hints),'mask');
  assert.equal(hints.outline,false);
  assert.equal(hint(wrap([dither,{extensions:{outlineCoverage:true,riveFeather:true}}]),hints),'feather');
  assert.equal(hints.outline,true);
  const trap={get extensions(){reads++;return mask.extensions;}};
  assert.equal(hint(wrap([dither,trap])),undefined);
  const huge=[dither,mask];
  Object.defineProperty(huge,8192,{get(){reads++;return dither;}});
  assert.equal(hint(wrap(huge)),undefined);
  assert.equal(hint(wrap(new Proxy([dither,mask],{get(){reads++;}}))),'mask');
  assert.equal(reads,0);
});

test('size-only flow measurement matches the glyph plan before and after font replacement',async()=>{
  const {AnimationTextRasterizer}=await importAnimationSource('animation/AnimationTextRasterizer.ts');
  for(const styled of [true,false]){
    const source={type:'text2d',text:'AB',fontSize:20,fontFamily:'Probe',fontWeight:400,fontStyle:'normal',
      size:[80,1_000_000],color:[1,1,1,1],...(styled?{styleRuns:[{start:0,end:1,fontSize:16}]}:{})};
    const raster=new AnimationTextRasterizer(source,{rasterize:false});
    try{
      let width=0;
      for(const scale of [.4,.7]){
        raster.setOutlineFont('Probe','normal',400,{unitsPerEm:1000,ascender:800,descender:-200,
          getAdvanceWidth:(text,size)=>text.length*size*scale});
        const size=raster.measureFlow(0,false,80);
        assert.deepEqual(size,raster.evaluateOutlineGlyphLayout(0).contentSize);
        assert(Object.isFrozen(size));
        assert(size[0]>width);
        width=size[0];
      }
    }finally{raster.destroy();}
  }
});


test('split inner masks only share identical inputs within one surface and a bounded working set',async()=>{
  const {innerMaskImage}=await importAnimationSource('animation/AnimationOutlineCoverage.ts');
  const owner={}, matrix={a:1,b:0,c:0,d:1,e:0,f:0};
  let builds=0;
  const make=()=>({data:new Uint8ClampedArray(64),id:++builds});
  const draw=({host=owner,x=1,e=0,left=0,width=4,radius=2,offset=0}={})=>
    innerMaskImage(host,[{type:'M',x,y:3}],{...matrix,e},left,0,width,4,{radius:[radius,2],offset:[0,offset]},make);
  const first=draw();
  assert.equal(draw(),first);
  for(const change of [{host:{}},{x:2},{e:-0},{e:.125},{left:1},{width:5},{radius:1},{offset:.2}])
    assert.notEqual(draw(change),first);
  assert.equal(draw(),first);
  for(let x=8;x<72;x++) draw({x});
  assert.notEqual(draw(),first);
  assert.notEqual(draw({width:20000}),draw({width:20000}));
});

test('inner feather reads a fixed number of matrix fields regardless of coverage area',async()=>{
  const {applyInnerFeather}=await importAnimationSource('animation/AnimationFeatherCoverage.ts');
  const run=width=>{
    let reads=0;
    const matrix=new Proxy({a:1,b:0,c:0,d:1,e:0,f:0},{get(t,k){reads++;return t[k];}});
    const image={width,height:32,data:new Uint8ClampedArray(width*32*4).fill(255)};
    applyInnerFeather([[[0,0],[width,0],[width,32],[0,32]]],matrix,0,0,image,{radius:[4,4]},1,[0,0,width,32]);
    assert(image.data[3]>0);
    assert.equal(image.data[4*(width*16+width/2)+3],0);
    return reads;
  };
  assert.equal(run(24),run(128));
});


test('hidden masks decode commands on demand and invalidate them for pen and path changes',async()=>{
  const {AnimationVectorCoverage}=await importAnimationSource('animation/AnimationVectorCoverage.ts');
  const raw=[0,0,10.00000001,0,0,10];
  const mask=new AnimationVectorCoverage('MLLZ',raw,false,false,()=>{});
  raw[2]=99;
  assert.equal(mask.decoded,undefined);
  assert.equal(mask.commands[1].x,10.00000001);
  const prior=mask.commands;
  mask.setStrokeSpace(2,1,3);
  assert.equal(mask.decoded,undefined);
  assert.notEqual(mask.commands,prior);
  assert.equal(mask.commands[2].x,10);
  assert.equal(mask.commands[2].y,30);
  mask.setPath([1,2,3,4],0,'ML');
  assert.equal(mask.commands.length,2);
  assert.equal(mask.commands[1].x,10);
  mask.setPath([],0,'');
  assert.deepEqual(mask.commands,[]);
  mask.destroy();
});

test('outline prelink shares one pending batch and retires cancelled and failed surfaces',async()=>{
  const {primeOutlineSurface,acquireOutlineSurface,releaseOutlineSurface}=await importAnimationSource('animation/AnimationOutlineSurface.ts');
  const original=globalThis.WebGL2RenderingContext;
  const calls=[];
  const gl={createProgram:()=>({}),createShader:()=>({}),shaderSource(){},compileShader(){},attachShader(){},
    deleteShader(){},linkProgram(){calls.push('link');},flush(){calls.push('flush');},deleteProgram(){},
    getProgramParameter(){calls.push('check');return false;},
    getExtension(name){return name==='WEBGL_lose_context'?{loseContext(){calls.push('lose');}}:{};}};
  const doc={createElement:()=>({getContext:()=>gl})};
  try {
    globalThis.WebGL2RenderingContext=class {};
    const a=primeOutlineSurface(doc),b=primeOutlineSurface(doc);
    a();a();
    assert.deepEqual(calls,['link','link','link','link','flush']);
    b();
    assert.equal(calls.at(-1),'lose');
    calls.length=0;
    const release=primeOutlineSurface(doc),canvas={ownerDocument:doc};
    assert.equal(acquireOutlineSurface({canvas}),null);
    assert.equal(acquireOutlineSurface({canvas}),null);
    release();
    releaseOutlineSurface(canvas);
    assert.deepEqual(calls,['link','link','link','link','flush','check','lose']);
  }finally{
    if(original===undefined)delete globalThis.WebGL2RenderingContext;
    else globalThis.WebGL2RenderingContext=original;
  }
});

test('repeated fill templates isolate geometry and a released paint restores only its own slot',async()=>{
  const {Entity}=await import('@haiyue/engine/ecs');
  const {parseAnimation}=await import('@haiyue/animation-spec');
  const {ProductionCoreStateVisualRuntime}=await importAnimationSource('animation/production/ProductionCoreStateVisualRuntime.ts');
  const type='org.haiyue.vector-shape@1';
  const shape={type,commands:'MLLZ',values:[0,0,10,0,0,10],fillRule:'nonzero',fill:{kind:'solid',color:[1,0,0,1]}};
  const nodes=Array.from({length:130},(_,i)=>({id:'n'+i,components:[{...shape,values:i===2?[0,0,12,0,0,10]:shape.values}]}));
  const animation=parseAnimation({format:'haiyue-animation',version:'1.0',canvas:{width:64,height:64,coordinateSystem:'screen-y-down'},duration:1,nodes,tracks:[],extensionsUsed:[type]});
  const owner=new Entity('root');
  const runtime=new ProductionCoreStateVisualRuntime(owner,animation,[]);
  try{
    const [a,b,c]=runtime._nodes.map(n=>n.visuals[0].component);
    assert.deepEqual(a.geometry.positions,b.geometry.positions);
    assert.notDeepEqual(a.geometry.positions,c.geometry.positions);
    assert.notEqual(a.geometry.positions.buffer,b.geometry.positions.buffer);
    assert.notEqual(a.geometry.indices.buffer,b.geometry.indices.buffer);
    const channel={binding:{id:'color',targetId:'n0',path:'components.0.paint.fill.color',strategy:'continuous'},value:new Float32Array([0,1,0,1])};
    runtime.applyPose({sequence:1,mixerTime:0,channels:[channel],effects:[]});
    assert.equal(a.color[1],1);
    assert.equal(b.color[1],0);
    runtime.applyPose({sequence:2,mixerTime:0,channels:[],effects:[]});
    assert.equal(a.color[0],1);
    assert.equal(a.color[1],0);
  }finally{runtime.destroy();owner.destroy();}
});

test('flow shares measurements within one collection only for identical documents, width and font identity',async()=>{
  const {AnimationTextRasterizer,FlowTextMeasurements}=await importAnimationSource('animation/AnimationTextRasterizer.ts');
  const shared=new FlowTextMeasurements();
  let calls=0;
  const face=scale=>({unitsPerEm:1000,ascender:800,descender:-200,
    getAdvanceWidth(text,size){calls++;return text.length*size*scale;}});
  const font=face(.4);
  const measure=(font,width=80,value='AB',cache=shared,tracking=0)=>{
    const source={type:'text2d',text:'AB',fontSize:20,fontFamily:'Probe',fontWeight:400,fontStyle:'normal',
      size:[80,100],color:[1,1,1,1],styleRuns:[{start:0,end:2,tracking}]};
    const raster=new AnimationTextRasterizer(source,{rasterize:false});
    try {
      raster.setOutlineFont('Probe','normal',400,font);
      raster.setStateDocument({value});
      return raster.measureFlow(0,false,width,cache);
    }finally{raster.destroy();}
  };
  const initial=measure(font),count=calls;
  assert.ok(count>0 && Object.isFrozen(initial));
  assert.equal(measure(font),initial);
  assert.equal(calls,count);
  assert.notEqual(measure(font,42),initial);
  assert.notEqual(measure(font,80,'CD'),initial);
  assert.notEqual(measure(font,80,'AB',shared,2),initial);
  assert.notEqual(measure(font,80,'AB',new FlowTextMeasurements()),initial);
  assert.ok(measure(face(.7))[0]>initial[0]);
  const bounded=new FlowTextMeasurements();
  for(let i=0;i<300;i++)bounded.put(font,String(i),initial);
  assert.equal(bounded.get(font,'256'),undefined);
  const large=new FlowTextMeasurements();
  large.put(font,'A'.repeat(262145),initial);
  assert.equal(large.get(font,'A'.repeat(262145)),undefined);
});

test('negotiated byte cost matches UTF-8 JSON across controls, lone surrogates, punctuation and exponents', async()=>{
  const {copyNegotiatedPart}=await importAnimationSource('animation/text/PlainTextData.ts');
  const value={'標題"':{label:'🪐\ud800\u0000\r\n\t"\\',z:'\u007f',planet:'\u{1fa90}',a:[true,false,null,{},[],1e-18,1e30,-0,0.125]},a:[]};
  const part=copyNegotiatedPart(value), bytes=Buffer.byteLength(JSON.stringify([part,part]));
  assert.equal(copy([part,part],bytes)[0],part);
  assert.throws(()=>copy([part,part],bytes-1),/byte ceiling/);
  assert.deepEqual(Object.keys(part),['a','標題"']);
});

test('a draw shares identical mask pixels but owns independent placements and outstanding uploads',async()=>{
  const {AnimationVectorCoverage,CoverageFrame}=await importAnimationSource('animation/AnimationVectorCoverage.ts');
  const frame=new CoverageFrame();
  let built=0,closed=0;
  const mask=(even=false,delta=0,feather=undefined)=>{
    const path=new AnimationVectorCoverage('MLLZ',[0,0,10+delta,0,0,10],even,false,xy=>path.quad=xy,0,undefined,feather);
    path.rasterize=(width,height)=>({width,height,id:++built,close(){closed++;}});
    return path;
  };
  const paint=(item,x=0,group=frame)=>{item.setOutputTransform(1,0,0,1,x,0,group);return item;};
  const a=paint(mask()),b=paint(mask(),4);
  assert.equal(built,1);
  assert.equal(a.texture,b.texture);
  assert.notEqual(a.quad,b.quad);
  const old=b.acquireTextureSnapshot();
  for(const item of [paint(mask(true)),paint(mask(),.25),paint(mask(false,.01)),paint(mask(),0,new CoverageFrame()),
      paint(mask(false,0,{radius:[3,3]}))]){
    assert.notEqual(item.texture,a.texture);
    item.destroy();
  }
  assert.equal(closed,5);
  a.destroy();
  b.setPath([0,0,9,0,0,8]);
  paint(b);
  b.destroy();b.destroy();
  assert.equal(closed,6);
  old.release();old.release();
  assert.equal(closed,7);
  const next=paint(mask());
  assert.notEqual(next.texture,old.value);
  next.destroy();
  assert.equal(closed,8);
});

test('collection paints wait for ancestor visibility and restore their order, style and opacity on reveal',async()=>{
  const {Entity}=await import('@haiyue/engine/ecs');
  const {parseAnimation}=await import('@haiyue/animation-spec');
  const {ProductionCollectionVisualRuntime}=await importAnimationSource('animation/production/ProductionCoreStateVisualRuntime.ts');
  const type='org.haiyue.vector-shape@1';
  const shape={type,commands:'MLLZ',values:[0,0,10,0,0,10],fillRule:'nonzero',fill:{kind:'solid',color:[1,0,0,1]}};
  const nodes=[{id:'parent',transform:{opacity:0.5}},
    {id:'child',parent:'parent',extensions:{outlineCoverage:true},components:[shape,shape]},
    {id:'sibling',components:[shape]}];
  const doc=parseAnimation({format:'haiyue-animation',version:'1.0',canvas:{width:64,height:64,coordinateSystem:'screen-y-down'},
    duration:1,nodes,tracks:[],extensionsUsed:[type]});
  const owner=new Entity('collection');
  const visible={id:'show',target:'parent',path:'visibility',family:'visibility',valueKind:'boolean',policy:'discrete',defaultValue:true};
  const color={id:'tint',target:'child',path:'components.0.paint.fill.color',family:'paint-path',valueSize:4,valueKind:'color',policy:'override',defaultValue:[1,0,0,1]};
  const runtime=new ProductionCollectionVisualRuntime(owner,doc,[visible,color]);
  try{
    const child=runtime._nodesById.get('child');
    const apply=(value,tint)=>runtime.applyAuthoredMixedChannels([{channel:visible,value},...(tint?[{channel:color,value:tint}]:[])],0);
    assert.equal(child.visuals.length,0);
    apply(false,[0,0,1,1]);apply(false);
    assert.equal(child.visuals.length,0);
    assert.equal(child.deferredVisuals.length,2);
    apply(true,[0,1,0,1]);
    assert.deepEqual(child.visuals.map(v=>v.component.order),[0,1]);
    assert.equal(runtime._nodesById.get('sibling').visuals[0].component.order,2);
    const first=child.visuals[0];
    assert.deepEqual([...first.color],[0,1,0,.5]);
    apply(false);apply(true);
    assert.equal(child.visuals[0],first);
    assert.deepEqual([...first.color],[1,0,0,.5]);
    assert.equal(child.deferredVisuals.length,0);
    assert.equal(runtime.stats.unsupportedComponentCount,0);
  }finally{runtime.destroy();owner.destroy();}
});

test('compiled collection templates remap masks and parents for every host, rejecting foreign targets',async()=>{
  const {instantiateCollections}=await importAnimationSource('animation/production/CollectionRuntime.ts');
  const nodes=[{id:'mask'},{id:'child',parent:'mask',composite:{kind:'mask',source:'mask'}}];
  const input={nodes:[{id:'library',extensions:{collectionTemplates:[nodes]}},
    ...['one','two'].map(id=>({id,extensions:{collectionTemplate:0}}))]};
  const expanded=instantiateCollections(input);
  for(const host of ['one','two']){
    const child=expanded.nodes.find(n=>n.id===host+'::child');
    assert.equal(child.parent,host+'::mask');
    assert.equal(child.composite.source,host+'::mask');
    assert.equal(expanded.nodes.find(n=>n.id===child.parent).parent,host);
  }
  nodes[1].composite.source='one';
  assert.throws(()=>instantiateCollections(input),/external template reference/);
  assert.equal(expanded.nodes[3].composite.source,'one::mask');
});

test('an unaffected independent flow root reuses its own baseline without dropping a live width override',async()=>{
  const {CoreFlowLayout}=await importAnimationSource('animation/production/CoreFlowLayout.ts');
  const nodes=['left','right'].map(id=>({source:{id,extensions:{flowBoxV1:{style:{width:10,height:5},size:[10,5]}}},visuals:[],transform:{}}));
  const layout=new CoreFlowLayout(nodes),calls=[];
  const solve=layout.solve;
  layout.solve=function(root,initial,...rest){calls.push([root.node.source.id,initial]);return solve.call(this,root,initial,...rest);};
  try{
    layout.apply(nodes,0,new Map([['left',{width:20}]]),()=>{});
    assert.deepEqual(calls,[['left',true],['left',false],['right',true]]);
    assert.deepEqual(layout.size('left'),[20,5]);
    assert.deepEqual(layout.size('right'),[10,5]);
    layout.apply(nodes,0,new Map(),()=>{});
    assert.deepEqual(layout.size('left'),[10,5]);
  }finally{layout.dispose();}
});
