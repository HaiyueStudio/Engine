import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {rigList} from './fixtures/rig-list.mjs';
import {sourceDigest} from '../scripts/capability-scan.mjs';
import {lowerBoundCore} from '../scripts/bound-properties.mjs';
import {convert,sha256} from '../scripts/conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../dist/convert/index.js';

test('both list axes preserve isolated styles, geometry and replay identity',async()=>{
  const proof=JSON.parse(readFileSync(new URL('./evidence/rig-list.json',import.meta.url)));
  assert.equal(proof.sourceDigest,sourceDigest());
  assert.equal(proof.runner,sha256(readFileSync(new URL('../editor-kit/script-runner.mjs',import.meta.url))));
  for(const name of ['vertical','horizontal']){
    const input=rigList(name==='vertical');
    const out=await convert(input,{},'NOASSERTION','2.57.1','candidate','webgl2',false,3);
    assert.deepEqual(out.report.diagnostics,[]);
    assert.deepEqual(proof.inputs[name],{source:sha256(input),archive:sha256(out.packageBytes)});
    const file=decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS).find(e=>e.path==='composition.json');
    const parts=JSON.parse(new TextDecoder().decode(file.bytes)).parts;
    const nodes=parts.find(p=>p.id==='core').document.nodes;
    const bindings=parts.find(p=>p.id==='data-binding').document.bindings;
    const paths=key=>bindings.filter(b=>b.source.path.at(-1)===key).map(b=>b.targetPath.join('.'));
    assert.deepEqual(paths('gap'),['layout.gap'+(name==='vertical'?'Vertical':'Horizontal')]);
    for(const [key,field] of [['ink','color'],['size','fontSize']])
      assert.deepEqual(paths(key),[0,2,0,2,0,2].map(i=>'components.0.text.run.'+i+'.'+field));
    assert.deepEqual(paths('reach'),Array(3).fill('transform.position.0'));
    const slots=nodes.find(n=>n.extensions?.listSlots).extensions.listSlots;
    assert.deepEqual(nodes.flatMap(n=>n.extensions?.flowClipOwner??[]),slots.map(s=>s.node));
    const {frames,leases,cacheEntries,errors}=proof.rows[name];
    assert.deepEqual([frames.length,leases,cacheEntries,errors],[11,0,0,[]]);
    assert.equal(frames[0].hash,frames.at(-1).hash);
    assert.equal(frames[7].pixels,108);
    assert.equal(frames[7].overlay.count,3);
    assert.equal(frames[10].overlay.count,2);
  }
});

test('FK length binds all direct children or none when the pose is ambiguous',()=>{
  const slots=new Map(['RootBone','Bone','Bone'].map((sourceName,i)=>[i,{
    sourceName,sourceObjectId:'b'+i,objectId:'n'+i,fields:i?{parentId:0}:{},transformTarget:true,
  }]));
  const entry=(owner,key)=>({kind:'number',key,property:'length',owner:{visit:{neutralObjectId:owner}},
    record:{visit:{neutralObjectId:'bind'+owner}}});
  const length=entry('b0',89);
  function lower(entries){
    const calls=[];
    lowerBoundCore({entries,bind:(id,key,target)=>calls.push([id,target])},slots,new Map(),new Map(),true);
    return calls;
  }
  assert.deepEqual(lower([length]),[['bindb0','n1'],['bindb0-part-1','n2']]);
  assert.deepEqual(lower([length,entry('b1',13)]),[]);
  for(const sourceName of ['IKConstraint','Skin']){
    slots.set(4,{sourceName,fields:{}});
    assert.deepEqual(lower([length]),[]);
  }
});
