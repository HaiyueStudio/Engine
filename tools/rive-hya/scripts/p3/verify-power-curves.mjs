import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {convert,sha256} from '../conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {buildPlayerPreview} from '../p2/player-preview.mjs';

const [engineArg,assetsArg]=process.argv.slice(2);
const engine=resolve(engineArg??'../../../Engine'),assets=resolve(assetsArg??'artifacts/official-rive-3e488f0');
await mkdir('artifacts',{recursive:true});
const out=await mkdtemp(resolve('artifacts/power-curves-'));
console.log(out);
const revision='3e488f072ff3047f61e22b42b398f244978157bb';
const pins={
  transition_converter:'fc8144f645f78cfd7f4adcc0b68be2883daa8b98546274f45af20eb8f0a10a40',
  converter_inputs:'4d1a8b489cbe431d67122366757783cfbac238e8be11d7ca47e21ae02db52a6a',
  layout_inherit:'c953a147ca635fe1906c63c1a2921c6e74bfbb7e3757acf730c4a3c1e8c5710f'
};
async function upstream(path,hash) {
  const bytes=await readFile(join(assets,path)).catch(e=>{
    if(e.code!=='ENOENT') throw e;
    return readFile(join(assets,'tests/unit_tests',path.replace('--','/').replace('scripting/','runtime/scripting/')));
  });
  assert.equal(sha256(bytes),hash,path);
  return bytes;
}
const cpp=(await upstream('scripting--scripting_interpolator_test.cpp','6bacafe5eae6736dac6a1aff173cf50bde33195fcbc9e62084b2e6cea520a23f')).toString();
const steps=name=>cpp.split(name+'[] = {')[1].split('}')[0].split(',').map(s=>parseFloat(s));
const quadratic=steps('kQuadSteps'),cubic=steps('cubicSteps');
assert.equal(quadratic.length,5);
assert.equal(cubic.length,5);
const preview=await buildPlayerPreview(engine,out);
// Export a read-only test observation point on a private copy. Production
// player surfaces, extracted packages and evaluation results are unchanged.
const probe=join(out,'observe.mjs');
await writeFile(probe,await readFile(preview.file,'utf8')+'\nexport {ProductionCoreCompositionEvaluation as Evaluation};\n');
const {createHyaPlayer,Evaluation}=await import(pathToFileURL(probe));
let last, rejectFrame=false;
const prepare=Evaluation.prototype.prepare;
Evaluation.prototype.prepare=function(...args){
  const frame=prepare.apply(this,args);
  if(rejectFrame) throw new Error('injected geometry rejection');
  last={owner:this,nodes:frame.evaluation};
  return frame;
};
const checks={},packages={};
function check(name,actual,expected){
  console.log(name,JSON.stringify(actual));
  assert.equal(actual.length,expected.length);
  actual.forEach((n,i)=>assert(Math.abs(n-expected[i])<=1e-4,name+' '+i+' expected '+expected[i]+', got '+n));
  checks[name]={actual,expected};
}
async function load(key){
  const bytes=await upstream('assets--scripted_interpolator_'+key+'.riv',pins[key]);
  const selection=key==='layout_inherit'?{artboard:'Host'}:{artboard:'Main',stateMachine:'Machine'};
  const output=await convert(bytes,selection,'NOASSERTION','2.57.1','candidate','webgl2',false,0);
  const archive=decodeRiveHyaArchive(output.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const doc=JSON.parse(new TextDecoder().decode(archive.find(a=>a.path==='composition.json').bytes));
  packages[key]={sha256:sha256(output.packageBytes),diagnostics:output.report.diagnostics.map(d=>d.message)};
  assert.deepEqual(packages[key].diagnostics,[]);
  const core=doc.parts.find(p=>p.id==='core').document;
  const viewport=[core.canvas.width,core.canvas.height];
  const player=await createHyaPlayer(doc,{mode:'evaluate',viewport,host:{
    capabilities:new Set(doc.parts.map(p=>p.extension)),invalidate(){},diagnostic(e){throw e;}
  }});
  const data=player.data;
  const node=name=>core.nodes.find(n=>n.name===name).id;
  let sequence=0;
  const frame=(dt=.25)=>{
    last=undefined;
    const result=player.advance({sequence:sequence+1,deltaSeconds:dt,viewport,dpr:1});
    sequence++;
    assert(result.ready,JSON.stringify(result.diagnostics));
    assert(last);
    const snapshot=last;
    return {x:name=>snapshot.nodes.find(n=>n.id===node(name)).transform[0],
      width:name=>snapshot.owner.layoutSize(node(name))[0]};
  };
  const set=(instance,key,value)=>data.run(tx=>tx.set(instance,[key],value));
  return {frame,set,node,data,close:()=>player.dispose()};
}

const a=await load('transition_converter'),b=await load('transition_converter');
try {
  const move=quadratic.map(()=>a.frame().x('Mover'));
  check('transition',move,quadratic);
  check('independent',[b.frame().x('Mover'),b.frame().x('Mover')],quadratic.slice(0,2));
  b.set('Default','value',100);
  check('converter',quadratic.map(()=>b.frame().x('Bound')),quadratic);
} finally {a.close();b.close();}
const input=await load('converter_inputs');
try {
  input.frame();input.frame();
  input.set('Cubic','value',100);
  check('bound-init',cubic.map(()=>input.frame().x('Eased')),cubic);
  input.data.rebind(input.node('Main'),'Quad');
  input.frame();input.frame();
  input.set('Quad','value',100);
  check('rebound',quadratic.map(()=>input.frame().x('Eased')),quadratic);
  input.set('Quad','power',3);
  input.set('Quad','value',0);
  check('capture-on-init',quadratic.map(()=>input.frame().x('Eased')),quadratic.map(n=>100-n));
  input.data.rebind(input.node('Main'),'Quad');
  input.frame();input.frame();
  input.set('Quad','value',100);
  check('repeat-init',cubic.map(()=>input.frame().x('Eased')),cubic);
  input.set('Quad','value',0);
  input.frame();
  rejectFrame=true;
  try {assert.throws(()=>input.frame(),/injected geometry rejection/);}
  finally {rejectFrame=false;}
  check('retry-after-rollback',[input.frame().x('Eased')],[100-cubic[1]]);
} finally {input.close();}
const range=await load('converter_inputs');
try{
  range.frame(0);
  range.set('Cubic','value',10);
  check('snap-before-warmup',[range.frame(0).x('Eased')],[10]);
  check('range',[25,50,75].map(n=>{range.set('Cubic','value',n);return range.frame(0).x('Mapped');}),[6.25,25,56.25]);
} finally {range.close();}
const host=await load('layout_inherit'),other=await load('layout_inherit');
try{
  check('initial-width',[host.frame(0).width('Child')],[300]);
  other.frame(0);
  host.set(host.node('Host')+'-size','width',600);
  host.frame();
  const sizes=quadratic.map(()=>{const f=host.frame();return [f.width('Child'),f.x('Inner'),f.width('InnerChild')];});
  check('child-width',sizes.map(r=>r[0]),quadratic.map(n=>300+2*n));
  check('nested-offset',sizes.map(r=>r[1]),quadratic.map(n=>300+2*n));
  check('nested-width',sizes.map(r=>r[2]),quadratic.map(()=>100));
  check('isolated-host',[other.frame().width('Child')],[300]);
}finally{host.close();other.close();}
await writeFile(join(out,'result.json'),JSON.stringify({revision,pins,packages,checks,preview:preview.evidence.sha256},null,2)+'\n');
