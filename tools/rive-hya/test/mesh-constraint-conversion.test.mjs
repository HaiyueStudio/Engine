import assert from 'node:assert/strict';
import test from 'node:test';
import {compileImageComponents} from '../scripts/evaluate.mjs';
import {attachBoneConstraints} from '../scripts/bone-constraints.mjs';

const entry=(componentIndex,sourceName,fields)=>({componentIndex,objectId:'n'+componentIndex,sourceName,scopeKey:'one',fields});
const encoded=bytes=>({type:'bytes',base64:Buffer.from(bytes).toString('base64')});
function image(bytes, count=3, configure=()=>{}){
  const entries=[entry(0,'Artboard',{width:24,height:24}),entry(1,'Image',{parentId:0,assetId:0}),
    entry(2,'Mesh',{parentId:1,triangleIndexBytes:encoded(bytes)}),
    ...Array.from({length:count},(_,i)=>entry(i+3,'MeshVertex',{parentId:2,x:i,y:1,u:0,v:1}))];
  configure(entries);
  const assets=new Map([[0,{resourceId:'tex',width:8,height:8,detectedMimeType:'image/png'}]]);
  const warnings=[];
  const output=compileImageComponents({entries},assets,true,warnings);
  return {mesh:entries[1].imageMesh,output,warnings};
}

test('an unmeshed image retains its authored pivot when clipped or mirrored',()=>{
  const assets = new Map([[0,{resourceId:'tex',width:20,height:10,detectedMimeType:'image/png'}]]);
  const sprite = (board,fields) => compileImageComponents({entries:[
    entry(0,'Artboard',board),entry(1,'Image',{parentId:0,assetId:0,...fields}),
  ]},assets,true).get('n1')[0];
  assert.deepEqual(sprite({clip:false},{originX:0,originY:1}).position,[10,-5]);
  assert.deepEqual(sprite({clip:false},{}).position,[0,0]);
  const clipped=sprite({width:10,height:10},{x:10,y:5,originX:0,scaleX:-1});
  assert.deepEqual(clipped.position,[5,0]);
  assert.deepEqual(clipped.size,[10,10]);
  assert.deepEqual(clipped.uvRect,[0,0,0.5,1]);
});

test('textured mesh decodes multi-byte vertex indices and preserves authored UVs',()=>{
  const {mesh,output,warnings}=image([0,128,1,1],129);
  assert.deepEqual(warnings,[]);
  assert.deepEqual(mesh.indices,[0,128,1]);
  assert.deepEqual(mesh.uvs.slice(256),[0,1]);
  assert.equal(output.get('n1')[0].resource,'tex');
});
test('malformed triangle streams produce diagnostics and omit the image',()=>{
  for(const bytes of [[0,1,128],[0,1],[0,1,3],[0,1,128,128,4],[]]){
    const {mesh,output,warnings}=image(bytes);
    assert.equal(mesh,undefined);assert.equal(output.size,0);
    assert.equal(warnings.length,1);
  }
});
test('an unsupported member rejects the entire shared constraint group',()=>{
  const slots=new Map([entry(0,'Artboard',{}),entry(1,'RootBone',{parentId:0,length:8}),entry(2,'Bone',{parentId:1,length:8}),
    entry(3,'Node',{parentId:0}),entry(4,'IKConstraint',{parentId:2,parentBoneCount:1,targetId:3}),
    entry(5,'DistanceConstraint',{parentId:1})].map(e=>[e.componentIndex,e]));
  attachBoneConstraints(slots);
  assert.equal(slots.get(4).projectedAim,undefined);
  assert.equal(slots.get(1).boneAimProgram,undefined);
});

test('overlapping IK follows parent-before-child order with forward component references',()=>{
  const rows=[entry(0,'Artboard',{}),entry(1,'RootBone',{parentId:0,length:16}),
    entry(2,'Bone',{parentId:1,length:12}),entry(3,'Bone',{parentId:2,length:8}),
    entry(4,'Node',{parentId:0}),entry(5,'Node',{parentId:0}),
    entry(6,'IKConstraint',{parentId:3,parentBoneCount:1,targetId:5}),
    entry(7,'IKConstraint',{parentId:2,parentBoneCount:1,targetId:4})];
  attachBoneConstraints(new Map(rows.map(row=>[row.componentIndex,row])));
  assert.deepEqual(rows[1].boneAimProgram.map(c=>[c.root,c.child,c.target]),
    [['n1','n2','n4'],['n2','n3','n5']]);
  assert.ok(rows[6].projectedAim && rows[7].projectedAim);
});

test('animated mesh positions retain the original index and split independently keyed axes',()=>{
  const {mesh,warnings}=image([0,1,2],3,rows=>{
    Object.assign(rows[4],{liveFields:true,vertexPositionKeys:true,splitVertexAxes:true});
    Object.assign(rows[5],{liveFields:true,vertexPositionKeys:true});
  });
  assert.deepEqual(warnings,[]);
  assert.deepEqual(mesh.positionNodes,[[1,'n4','n4-mesh-position-y'],[2,'n5']]);
  assert.deepEqual(mesh.indices,[0,1,2]);
  const unsupported=image([0,1,2],3,rows=>{rows[4].liveFields=true;});
  assert.equal(unsupported.mesh,undefined);
  assert.equal(unsupported.warnings.length,1);
});

test('a long IK stops at the root and keeps authored order and lengths',()=>{
  const rows=[entry(0,'Artboard',{}),entry(1,'RootBone',{parentId:0,length:13}),
    entry(2,'Bone',{parentId:1,length:11}),entry(3,'Bone',{parentId:2,length:7}),
    entry(4,'Node',{parentId:0}),entry(5,'IKConstraint',{parentId:3,targetId:4,parentBoneCount:100,strength:.5,invertDirection:true})];
  const slots=new Map(rows.map(r=>[r.componentIndex,r]));
  attachBoneConstraints(slots);
  assert.deepEqual(rows[1].boneAim,{target:'n4',strength:.5,invert:true,
    chain:[{id:'n1',length:13},{id:'n2',length:11},{id:'n3',length:7}]});
  delete rows[1].boneAim;
  delete rows[5].projectedAim;
  rows[2].fields.length=0;
  attachBoneConstraints(slots);
  assert.equal(rows[1].boneAim,undefined);
  assert.equal(rows[5].projectedAim,undefined);
});

test('a contour vertex shares mesh topology and UV order with ordinary vertices',()=>{
  const {mesh,warnings}=image([0,1,2],3,rows=>{rows[4].sourceName='ContourMeshVertex';rows[4].fields.u=.5;});
  assert.deepEqual(warnings,[]);
  assert.deepEqual(mesh.indices,[0,1,2]);
  assert.deepEqual(mesh.uvs,[0,1,.5,1,0,1]);
});
