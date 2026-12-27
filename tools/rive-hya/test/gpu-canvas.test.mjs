import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createShaderSchedule} from '../editor-kit/shader-schedule.mjs';
import {lowerCanvas,canvasResources} from '../scripts/gpu-canvas.mjs';

test('vertex streams preserve offsets, share a pipeline and stop recording after cancellation',async()=>{
  const ctl=new AbortController(),runs=[],buffer={size:96};
  const layout={arrayStride:12,attributes:[{offset:0,format:'float32x2',shaderLocation:0}]};
  const draw={asset:'quads',vertexCount:4,vertexBuffers:[{layout,buffer}]};
  let compiled=0;
  const delivery={async createShaderModule(){return {module:{},entries:[{stage:'vertex',physical:'vs'},{stage:'fragment',physical:'fs'}],pairs:[]};}};
  const device={limits:{maxVertexBuffers:1},pushErrorScope(){},popErrorScope(){},
    async createRenderPipelineAsync(desc){compiled++;assert.deepEqual(desc.vertex.buffers,[layout]);return {};}};
  const make=draws=>createShaderSchedule(delivery,device,draws,{format:'rgba8unorm'},ctl.signal);
  const plan=await make([draw,{...draw,firstVertex:4}]);
  assert.equal(compiled,1);
  const pass={setPipeline(){},setVertexBuffer(i,b){assert.equal(i,0);assert.equal(b,buffer);},draw(...args){runs.push(args);}};
  plan.record(pass);
  assert.deepEqual(runs,[[4,1,0],[4,1,4]]);
  for (const firstVertex of [-1,0.5,5,2**32]) await assert.rejects(make([{...draw,firstVertex}]),RangeError);
  await assert.rejects(make([{...draw,vertexBuffers:[{layout:{...layout,arrayStride:11},buffer}]}]),RangeError);
  ctl.abort();
  assert.throws(()=>plan.record(pass),{name:'AbortError'});
  assert.equal(runs.length,2);
});

test('GPU admission requires the complete reviewed module, shader, entry and static host',async()=>{
  const report={scriptModuleReferences:[{entry:'main',scriptObjectId:'s',moduleObjectId:'m'}],
    objects:[{neutralObjectId:'sh'},{neutralObjectId:'m'},{neutralObjectId:'s',sourceName:'ScriptAsset'}]};
  const assets=[
    {neutralResourceObjectId:'sh',sourceName:'ShaderAsset',sourceAssetName:'quads',contentSha256:'7f105a712413b7e0e2241e07f924033ef7c12537f538a6cd6eefb3e0d23586a7'},
    {neutralResourceObjectId:'m',sourceName:'ScriptModuleAsset',contentSha256:'da05131006fabfdcba8dd5d9221d9ebea38056d60c4afbacae85fd3aabadd000'},
  ];
  const records=[{visit:{sourceName:'Artboard'}},{visit:{sourceName:'LayoutComponent'},fields:{width:256,height:256,parentId:0}},
    {visit:{sourceName:'ScriptedLayout',neutralObjectId:'l'},fields:{scriptAssetId:2}}];
  const input=[report,records,assets,{width:256,height:256}];
  const {feature}=lowerCanvas(...input);
  assert.equal(feature,'gpu-canvas.grid-v1');
  for(const change of [
    ([r])=>r.scriptModuleReferences[0].entry='other',
    ([,r])=>r[2].fields.scriptAssetId=0,
    ([,r])=>r[1].fields.x=10,
    ([,,a])=>a[0].contentSha256='0'.repeat(64),
    ([,,a])=>a[1].contentSha256='0'.repeat(64),
    ([,,,c])=>c.width=512,
  ]) {
    const bad=structuredClone(input);change(bad);
    assert.equal(lowerCanvas(...bad),undefined);
  }
  const manifest={featureLedger:[{feature}],assets:assets.map(a=>({sha256:a.contentSha256,path:a.neutralResourceObjectId}))};
  await assert.rejects(canvasResources(manifest,new Map([['m',{bytes:new Uint8Array(32)}]])),/asset mismatch/);
  await assert.rejects(canvasResources({...manifest,featureLedger:[{feature},{feature}]},new Map()),/Unknown GPU/);
  assert.equal(await canvasResources({featureLedger:[]},new Map()),undefined);
});

test('original script captures cover dynamic, sampled and nested frames without relaxing pixel limits',()=>{
  const r=JSON.parse(readFileSync(new URL('./evidence/gpu-canvas.json',import.meta.url)));
  const scan=JSON.parse(readFileSync(new URL('./evidence/format-76.json',import.meta.url)));
  assert.equal(r.revision,scan.registry.publicCommit);
  for(const c of scan.cases.filter(c=>c.canvas))assert.equal(r.files[c.file],c.inputSha256);
  assert.equal(r.tolerance,2);
  assert.deepEqual(r.result.errors,[]);
  assert.match(r.checks.legacy,/unlinked import function rive_gpu_v1.shader_module_new/);
  assert.equal(r.checks.raw.at(-1),'raw shader op returned 0');
  assert.deepEqual(r.result.rows.map(r=>[r.id,r.frames,r.changed]),[['grid',60,59],['texture',12,0],['nested',12,0]]);
  for(const row of r.result.rows)assert(row.released&&row.visibleFrames>=2&&row.max<=2&&row.failed===0);
});
