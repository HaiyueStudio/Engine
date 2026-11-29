import test from 'node:test';
import assert from 'node:assert/strict';
import {validateGuiFocusPixels} from './gui-focus-visible-native-pixels.mjs';
test('native focus pixel validation rejects mouse rings and missing Tab rings independently of input state',()=>{
  const image={width:640,height:480,data:new Uint8Array(640*480*4)},focus={x:60,y:40,width:200,height:40};
  assert.deepEqual(validateGuiFocusPixels(image,{focus,phase:'pointer'}),[]);
  assert.equal(validateGuiFocusPixels(image,{focus,phase:'keyboard'}).length,1);
  for(let y=42;y<78;y++)image.data.set([224,0,208,255],(y*640+56)*4);
  assert.equal(validateGuiFocusPixels(image,{focus,phase:'pointer'}).length,1);
  assert.deepEqual(validateGuiFocusPixels(image,{focus,phase:'keyboard'}),[]);
});
test('native focus pixel validation preserves interior selection and validation colors',()=>{
  const image={width:640,height:480,data:new Uint8Array(640*480*4)},focus={x:60,y:40,width:200,height:40};
  for(let y=40;y<80;y++)for(let x=60;x<260;x++)image.data.set([224,0,208,255],(y*640+x)*4);
  assert.deepEqual(validateGuiFocusPixels(image,{focus,phase:'pointer'}),[]);
});
