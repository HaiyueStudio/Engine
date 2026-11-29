import test from 'node:test';
import assert from 'node:assert/strict';
import {validateGuiMotionPixels} from './gui-motion-native-pixels.mjs';
const image=()=>({width:640,height:480,data:Buffer.alloc(640*480*4,255)});
const fill=(image,x,y,width,height,color)=>{for(let py=y;py<y+height;py++)for(let px=x;px<x+width;px++)image.data.set([...color,255],(py*image.width+px)*4);};
function fixtures(){
 const shots={};
 for(const id of ['tree-expand','tree-collapse']){const shot=shots[id]={image:image(),state:{tree:{band:{x:20,y:48,width:240,height:20}}}};fill(shot.image,20,48,240,20,[255,200,200]);}
 for(const id of ['select-hover','select-disabled','select-leave'])shots[id]={image:image(),state:{select:{popup:{x:340,y:64,width:240,height:84},itemHeight:28}}};
 fill(shots['select-hover'].image,342,94,236,24,[0,208,48]);shots['wheel-settled']={image:image(),state:{}};fill(shots['wheel-settled'].image,220,280,30,40,[170,68,221]);
 for(const [id,progress]of [['modal-full',1],['modal-enter',0.5],['modal-leave',0.5]]){
  const shot=shots[id]={image:image(),state:{modal:{progress,message:{x:194,y:210,width:252,height:56}}}};
  fill(shot.image,600,440,30,30,[255-128*progress,255-128*progress,255-128*progress]);
  fill(shot.image,200,216,30,16,[255*(1-progress),255*(1-progress),255*(1-progress)]);
 }
 shots['modal-closed']={image:image(),state:{}};return shots;
}
test('motion pixels accept clipped branches, hover, shifted content and group text/backdrop fading',()=>assert.deepEqual(validateGuiMotionPixels(fixtures()),[]));
test('motion pixels reject subtree selection leaking below its moving clip',()=>{const shots=fixtures();fill(shots['tree-collapse'].image,230,69,10,10,[255,200,200]);assert(validateGuiMotionPixels(shots).some(error=>error.includes('clips the selected child')));});
test('motion pixels reject a disabled item hover',()=>{const shots=fixtures();fill(shots['select-disabled'].image,342,122,236,24,[0,208,48]);assert(validateGuiMotionPixels(shots).some(error=>error.includes('select-disabled')));});
test('motion pixels reject opaque secondary-font text during the fade',()=>{const shots=fixtures();fill(shots['modal-enter'].image,200,216,30,16,[0,0,0]);assert(validateGuiMotionPixels(shots).some(error=>error.includes('fades secondary-font text')));});
test('motion pixels reject stale wheel pixels and a leftover modal backdrop',()=>{const shots=fixtures();fill(shots['wheel-settled'].image,220,280,30,40,[255,255,255]);fill(shots['modal-closed'].image,600,440,30,30,[127,127,127]);const failures=validateGuiMotionPixels(shots);assert(failures.some(error=>error.includes('wheel scrolling')));assert(failures.some(error=>error.includes('no backdrop')));});
