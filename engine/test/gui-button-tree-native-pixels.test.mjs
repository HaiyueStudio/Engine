import test from 'node:test';
import assert from 'node:assert/strict';
import {validateButtonTreePixels} from './gui-button-tree-native-pixels.mjs';

function fixture(){
  const image={width:640,height:360,data:new Uint8Array(640*360*4)},geometry={closed:{x:20,y:30,width:250,height:28},open:{x:20,y:180,width:250,height:28},button:{x:330,y:40,width:160,height:40},outlines:[{x:330,y:140,width:160,height:40},{x:330,y:230,width:160,height:40}]};
  const fill=(x,y,width,height,color)=>{for(let row=y;row<y+height;row++)for(let column=x;column<x+width;column++)image.data.set([...color,255],(row*640+column)*4);};
  fill(0,0,640,360,[246,248,251]);
  for(const row of [geometry.closed,geometry.open]){fill(row.x,row.y,250,100,[255,255,255]);fill(row.x+8,row.y+13,10,2,[23,33,47]);}
  fill(32,39,2,10,[23,33,47]);
  for(const [index,r]of geometry.outlines.entries()){
    fill(310,r.y-10,200,60,[220,238,255]);const w=index?3:1;
    fill(r.x,r.y,r.width,w,[255,0,0]);fill(r.x,r.y+r.height-w,r.width,w,[255,0,0]);fill(r.x,r.y,w,r.height,[255,0,0]);fill(r.x+r.width-w,r.y,w,r.height,[255,0,0]);
  }
  return{image,geometry,fill};
}
test('pixel checks accept aligned symbols, transparent outlines and explicit widths',()=>{
  const f=fixture();assert.deepEqual(validateButtonTreePixels(f.image,{geometry:f.geometry,phase:'pointer'}),[]);
});
test('pixel checks reject a two-pixel shifted plus independently of GUI state',()=>{
  const f=fixture();f.fill(24,43,18,2,[255,255,255]);f.fill(26,43,10,2,[23,33,47]);
  assert.ok(validateButtonTreePixels(f.image,{geometry:f.geometry,phase:'pointer'}).includes('Tree plus/minus horizontal extents differ'));
});
test('pixel checks distinguish mouse and keyboard rings',()=>{
  const f=fixture();assert.ok(validateButtonTreePixels(f.image,{geometry:f.geometry,phase:'keyboard'}).includes('Keyboard focus ring is missing'));
  f.fill(326,45,2,30,[224,0,208]);assert.deepEqual(validateButtonTreePixels(f.image,{geometry:f.geometry,phase:'keyboard'}),[]);
  assert.ok(validateButtonTreePixels(f.image,{geometry:f.geometry,phase:'pointer'}).includes('Pointer focus painted an extra outer border'));
});
test('pixel checks reject a covered center and a missing outline edge',()=>{
  const f=fixture();f.fill(350,150,100,20,[255,255,255]);f.fill(330,140,160,1,[220,238,255]);
  const errors=validateButtonTreePixels(f.image,{geometry:f.geometry,phase:'pointer'});
  assert.ok(errors.includes('Outline center is not transparent: 0'));assert.ok(errors.includes('Outline edge is faint or discontinuous: 0/top'));
});
test('pixel checks reject straight-alpha interpolation that darkens a transparent red border',()=>{
  const f=fixture();f.fill(330,140,160,1,[160,119,128]);
  assert.ok(validateButtonTreePixels(f.image,{geometry:f.geometry,phase:'pointer'}).some(error=>error.startsWith('Transparent border has a dark color fringe')));
});
