import assert from 'node:assert/strict';
import test from 'node:test';
import {readShapedRuns, matchShapedRun, shapedMetrics, shapedCommands, shapedWinding} from '../dist-test/animation/AnimationShapedText.js';
import {AnimationTextRasterizer} from '../dist-test/animation/AnimationTextRasterizer.js';

const run = {resource:'r',weight:700,key:1,text:'fiA',ascender:1536,descender:-512,
  positions:[[0,1024,128,-64,0],[0,512,0,0,2]],
  paths:[[['M',0,0],['L',128,256],['Q',0,256,0,0],['Z']]]};
const style={key:1,fontResource:'r',fontWeight:700};
test('only empty resolved text without an independently painted background is elidable', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = {createElement: () => ({getContext: () => null})};
  try {
    for (const background of [{}, {backgroundColor:[0,0,0,1]}, {lineBackground:{color:[1,0,0,1]}}]) {
      const raster = new AnimationTextRasterizer({type:'text2d', text:'AB', size:[64,24],
        color:[1,1,1,1], styleRuns:[{start:0,end:1},{start:1,end:2}], ...background});
      try {
        raster.setStateDocument({'run.0.value':''});
        await raster.whenReady();
        assert.equal(raster.hasEmptyTextBitmap, false);
        raster.setStateDocument({value:''});
        await raster.whenReady();
        assert.equal(raster.hasEmptyTextBitmap, Object.keys(background).length === 0);
        raster.setStateDocument({});
        await raster.whenReady();
        assert.equal(raster.hasEmptyTextBitmap, false);
      } finally {raster.destroy();}
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  }
});

test('shaped text keeps ligatures together and applies horizontal and vertical offsets once',()=>{
  const plans=readShapedRuns([run]);
  assert.equal(matchShapedRun(plans,'fiA',style),run);
  for(const patch of [{key:2},{fontWeight:400},{fontResource:'replacement'}])
    assert.equal(matchShapedRun(plans,'fiA',{...style,...patch}),undefined);
  assert.equal(matchShapedRun(plans,'ABC',style),undefined);
  const metrics=shapedMetrics(run,16,2);
  assert.deepEqual([...metrics.clusterAdvances],[[0,8],[2,6]]);
  const commands=shapedCommands(run,1,20,16,2);
  assert.deepEqual(commands[0],{type:'M',x:2,y:20.5});
  assert.deepEqual(commands[2],{type:'Q',x:2,y:20.5,x1:2,y1:18.5});
  assert.deepEqual(commands[4],{type:'M',x:11,y:20});
});

test('pre-shaped metrics survive resize and tracking changes and release on dynamic edits',()=>{
  const raster=new AnimationTextRasterizer({type:'text2d',text:run.text,size:[200,50],verticalAlign:'top',
    fontFamily:'Probe',fontResource:'r',fontSize:16,fontWeight:700,color:[1,1,1,1],
    styleRuns:[{start:0,end:3,tracking:2}]},{rasterize:false,outlineCoverage:true,shapedText:[run]});
  try {
    raster.setOutlineFont('Probe','normal',700,{unitsPerEm:1024,ascender:768,descender:-256,
      getAdvanceWidth:text=>text.length*3},'r');
    const line=()=>raster.evaluateOutlineGlyphLayout(0).lines[0];
    assert.equal(line().width,14);
    assert.equal(line().baseline,12);
    raster.setStateDocument({'run.0.fontSize':32,'run.0.tracking':1});
    assert.equal(line().width,25);
    raster.setStateDocument({'run.0.value':'ABC'});
    assert.equal(line().width,13);
    raster.setStateDocument({});
    assert.equal(line().width,14);
  } finally {raster.destroy();}
});

test('malformed outlines, mismatched dictionaries and unbounded expansion do not reach painting',()=>{
  for (const invalid of [[run,run],[null],[{...run,paths:[[['L',1,Infinity]]]}],
      [{...run,positions:[[3,1,2,3,0]]}],[{...run,paths:[[['M',0,0],['Z',1]]]}],
      [{...run,positions:Array(2000).fill(run.positions[0]),paths:[Array(40).fill(['M',0,0])]}]])
    assert.equal(readShapedRuns(invalid),undefined);
});

test('dynamic decimal outlines keep pair advances and reject unsupported or unbounded values',()=>{
  const alphabet='0123456789-,.', n=alphabet.length;
  const numeric={alphabet,paths:Array(n).fill([['M',0,0],['L',128,256],['L',256,0],['Z']]),
    positions:Array.from(alphabet,(_,i)=>[i,512,0,0,i]),pairs:Array(n*n).fill(512)};
  numeric.pairs[1*n+2]=448;
  const plans=readShapedRuns([{...run,numeric}]);
  const shaped=matchShapedRun(plans,'-12,304.00',style);
  assert.equal(shaped.glyphWinding,1);
  assert.equal(shaped.positions[1][1],448);
  assert.equal(shaped.positions.at(-1)[1],512);
  assert.equal(matchShapedRun(plans,'-12,304.00',style),shaped);
  assert.equal(matchShapedRun(plans,'0',style).positions.length,1);
  for (const value of ['12-4','9,3','2.','NaN','0'.repeat(97)])
    assert.equal(matchShapedRun(plans,value,style),undefined);
  for(const bad of [{pairs:[]},{pairs:Array(n*n).fill(Infinity)},{paths:[]},{alphabet:'012'}])
    assert.equal(readShapedRuns([{...run,numeric:{...numeric,...bad}}]),undefined);
});

test('outline prefix measurements are reused until the font revision or size changes',()=>{
  const raster=new AnimationTextRasterizer({type:'text2d',text:'ABC',size:[200,50],verticalAlign:'top',
    fontFamily:'Probe',fontResource:'r',fontSize:16,fontWeight:700,color:[1,1,1,1]},
    {rasterize:false,outlineCoverage:true});
  let calls=0, step=512;
  try {
    raster.setOutlineFont('Probe','normal',700,{unitsPerEm:2048,ascender:1536,descender:-512,
      getAdvanceWidth(){throw Error('unexpected fallback');},
      forEachGlyph(text,x,y,size,options,visit) {
        calls++;
        for(let i=0;i<text.length;i++) visit({index:i},i*step);
        return text.length*step;
      }},'r');
    const width=()=>raster.evaluateOutlineGlyphLayout(0).lines[0].width;
    assert.equal(width(),12);
    const cold=calls;
    assert.ok(cold>0);
    assert.equal(width(),12);
    assert.equal(calls,cold);
    step=1024;
    raster.invalidateFont();
    assert.equal(width(),24);
    assert.ok(calls>cold);
    raster.setStateDocument({fontSize:32});
    assert.equal(width(),48);
  } finally {raster.destroy();}
});

test('static glyphs round the font-space scale before translating the outline',()=>{
  const glyph={...run,paths:[[['M',114.68800354,0],['Z']]],positions:[[0,0,0,0,0]]};
  const x=shapedCommands(glyph,34.140048,0,20,0)[0].x;
  assert.equal(x,34.140048+Math.fround(114.68800354*20/2048));
});

test('winding is translation invariant and mixed glyph outlines keep both directions',()=>{
  const a=[['M',70,10],['L',70,20],['L',80,20],['Z']];
  const b=[['M',70,10],['L',80,20],['L',70,20],['Z']];
  assert.equal(shapedWinding({...run,paths:[a,[]]}),1);
  assert.equal(shapedWinding({...run,paths:[b]}),-1);
  assert.equal(shapedWinding({...run,paths:[a,b]}),0);
});
