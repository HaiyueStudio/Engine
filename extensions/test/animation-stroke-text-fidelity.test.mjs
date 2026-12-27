import assert from 'node:assert/strict';
import test from 'node:test';
import clipping from 'polygon-clipping';
import { tessellateVectorStrokePath } from '../dist-test/animation/AnimationPathTessellator.js';
import { AnimationTextRasterizer } from '../dist-test/animation/AnimationTextRasterizer.js';
import { extendedPairAdvance } from '../dist-test/animation/AnimationPairPosition.js';
import { paintOutlineCoverage } from '../dist-test/animation/AnimationOutlineCoverage.js';
import { AnimationVectorCoverage } from '../dist-test/animation/AnimationVectorCoverage.js';

test('expression stroke masks track local path changes, clear at zero width and retain in-flight textures', () => {
  const previous = ['document','OffscreenCanvas'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  const strokes = [];
  const ctx = {setTransform(){},beginPath(){},moveTo(){},lineTo(){},stroke(){
    strokes.push([this.lineWidth,this.lineCap,this.lineJoin]);
  }};
  let mask, quad;
  try {
    globalThis.document = {createElement:()=>({getContext:()=>ctx})};
    globalThis.OffscreenCanvas = class {
      getContext(){return {drawImage(){}};}
      transferToImageBitmap(){return {closed:false,close(){this.closed=true;}};}
    };
    mask = new AnimationVectorCoverage('ML',[0,1,4,1],false,false,positions=>{quad=positions;},2,
      {cap:'square',join:'bevel',miter:4,roundedBorder:false});
    const render = () => mask.setOutputDensity(2,2,[.25,.5]);
    render();
    const snapshot = mask.acquireTextureSnapshot();
    mask.setPath([0,1,4,1]);
    render();
    assert.equal(mask.textureVersion,1);
    mask.setPath([0,1,4,2]);
    render();
    assert.equal(snapshot.value.closed,false);
    snapshot.release();
    assert.equal(snapshot.value.closed,true);
    mask.setPath([0,1,4,2],0);
    render();
    assert.equal(mask.textureVersion,3);
    assert.deepEqual(strokes,[[2,'square','bevel'],[2,'square','bevel']]);
    // A translated, rotated and skewed quad must land on integer output pixels.
    mask.setOutputTransform(.5,2,-1,.25,4.125,7.75);
    const corners = [];
    for (let i=0;i<8;i+=2) {
      const x=quad[i], y=-quad[i+1];
      corners.push([.5*x-y+4.125,2*x+.25*y+7.75]);
    }
    for (const v of corners.flat()) assert.ok(Math.abs(v-Math.round(v))<1e-5);
    assert.deepEqual(corners.map(([x,y])=>[Math.round(x),Math.round(y)]),[[1,18],[7,18],[7,7],[1,7]]);
    mask.setOutputTransform(.5,2,-1,.25,5.125,8.75);
    assert.equal(mask.textureVersion,4,'integer translations reuse the same coverage');
    mask.setOutputTransform(0,0,0,1,0,0);
    assert.ok(quad.every(Number.isFinite));
  } finally {
    mask?.destroy();
    for (const [key,descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis,key,descriptor);
      else delete globalThis[key];
    }
  }
});

function renderStroke(commands,round=true,corner,width=4,matrix={a:1,b:0,c:0,d:1,e:0,f:0}) {
  let image, origin;
  const scratch = {getContext:() => ({
    createImageData:(width,height) => ({width,data:new Uint8ClampedArray(width*height*4)}),
    putImageData:value => {image=value;},
  })};
  paintOutlineCoverage({canvas:{width:32,height:32,ownerDocument:{createElement:()=>scratch}},
    getTransform:()=>matrix,save(){},restore(){},resetTransform(){},
    drawImage(_,x,y){origin=[x,y];}
  },commands,[1,1,1,1],false,width,round,undefined,corner);
  return (x,y)=>image.data[4*((y-origin[1])*image.width+x-origin[0])+3] ?? 0;
}

test('independent butt segments preserve projected end coverage under scale and shear', () => {
  const path=[{type:'M',x:1,y:2},{type:'L',x:5,y:2},{type:'M',x:2,y:1},{type:'L',x:2,y:6}];
  const matrix={a:2,b:0,c:0,d:4,e:0,f:0}, style={join:'round',miter:4};
  const flat=renderStroke(path,false,style,2,matrix);
  assert.deepEqual([9,10,11].map(x=>flat(x,8)),[255,128,0]);
  assert.deepEqual([23,24,25].map(y=>flat(4,y)),[255,128,0]);
  const sheared=renderStroke(path,false,style,2,{...matrix,b:1});
  assert.deepEqual([9,10,11].map(x=>sheared(x,13)),[255,149,0]);
  assert.deepEqual([25,26,27].map(y=>sheared(4,y)),[255,191,0]);
});

test('pixel coverage distinguishes open round caps, interior joins and an explicit closing edge', () => {
  const render=renderStroke;
  const path=[{type:'M',x:6,y:8},{type:'L',x:22,y:8},{type:'L',x:22,y:24}];
  const open=render(path), closed=render([...path,{type:'Z'}]);
  assert.equal(open(14,16),0);
  assert.equal(closed(14,16),255);
  assert.ok(open(5,8)>200 && open(22,24)>200 && open(22,7)>200);
  assert.equal(render(path.slice(0,2),false)(5,8),0);
  const mixed=render([...path,{type:'Z'},{type:'M',x:8,y:26},{type:'L',x:18,y:26}],
    false,{join:'miter',miter:4});
  assert.equal(mixed(14,16),255,'the closed contour keeps its closing segment');
  assert.deepEqual([6,7,8,17,18,19].map(x=>mixed(x,26)),[0,128,255,255,128,0]);
});

function diagonalAlpha(radius, stroke, pixel) {
  const k = radius * 4 * (Math.SQRT2 - 1) / 3;
  const path = [{type:'M', x:radius, y:0}];
  for (const [x,y] of [[1,0],[0,1],[-1,0],[0,-1]]) {
    path.push({type:'C', x1:x*radius-y*k, y1:y*radius+x*k,
      x2:-y*radius+x*k, y2:x*radius+y*k, x:-y*radius, y:x*radius});
  }
  path.push({type:'Z'});
  // Put the outer 45-degree edge exactly through the selected pixel center.
  const offset = pixel + 0.5 - (radius + stroke/2) / Math.SQRT2;
  let image, alpha;
  const scratch = {getContext:()=>({
    createImageData:(width,height)=>({width,data:new Uint8ClampedArray(width*height*4)}),
    putImageData:value=>{image=value;},
  })};
  paintOutlineCoverage({
    canvas:{width:600,height:600,ownerDocument:{createElement:()=>scratch}},
    getTransform:()=>({a:1,b:0,c:0,d:1,e:offset,f:offset}),save(){},restore(){},resetTransform(){},
    drawImage(_,x,y){alpha=image.data[4*((pixel-y)*image.width+pixel-x)+3];},
  },path,[1,1,1,1],true,stroke,true);
  return alpha;
}

test('large filled cubics share the exact endpoint between outer patches', () => {
  // A single 19-segment Wang subdivision cuts inside the diagonal.
  assert.ok(Math.abs(diagonalAlpha(260,0,470) - 127.5) <= 1);
});

test('polar stroke subdivisions sample a turn between parametric vertices', () => {
  // Seven parametric segments miss the midpoint. Two equal turns include it.
  assert.ok(Math.abs(diagonalAlpha(32,2,38) - 127.5) <= 1);
});

test('extended kern pair and class tables use 32-bit offsets and apply a selected lookup once', () => {
  // One SFNT table, one ExtensionPos lookup, and a PairPos subtable beyond 64 KiB.
  for (const format of [1, 2]) {
    const bytes = new ArrayBuffer(66064), view = new DataView(bytes), gpos = 28;
    const words = (offset, ...values) => values.forEach((v, i) => view.setUint16(offset + i*2, v));
    view.setUint32(0, 0x10000); words(4,1);
    view.setUint32(12, 0x47504f53); view.setUint32(20,gpos); view.setUint32(24,bytes.byteLength-gpos);
    words(gpos+8,10,1,4,9,0,1,8,1,2); // lookup list, extension lookup, extension header
    view.setUint32(gpos+26,65536);
    const pair=gpos+22+65536;
    if (format===1) {
      words(pair,1,18,4,0,1,12,1,6,-80,1,1,5);
    } else {
      words(pair,2,24,4,0,30,38,2,2,0,0,0,-80,1,1,5,1,5,1,1,1,6,1,1);
    }
    const advance=extendedPairAdvance(bytes,[0,0]);
    assert.equal(advance(5,6),-80);
    assert.equal(advance(6,5),0);
    assert.equal(advance(5,7),0);
    assert.equal(extendedPairAdvance(bytes,[]),undefined);
  }
});

test('collapsed connector between rounded arcs keeps its antialiased stroke at the pixel boundary', () => {
  const commands=[
    {type:'M',x:0,y:30},{type:'L',x:112.5,y:30},
    {type:'C',x1:116.6421356,y1:30,x2:120,y2:33.3578644,x:120,y:37.5},
    {type:'L',x:120,y:37.5},
    {type:'C',x1:120,y1:41.6421356,x2:116.6421356,y2:45,x:112.5,y:45},
    {type:'L',x:0,y:45},{type:'Z'},
  ];
  let image, samples;
  const scratch={getContext:()=>({createImageData:(width,height)=>({width,data:new Uint8ClampedArray(width*height*4)}),
    putImageData:value=>{image=value;}})};
  paintOutlineCoverage({canvas:{width:200,height:100,ownerDocument:{createElement:()=>scratch}},
    getTransform:()=>({a:1.44,b:0,c:0,d:1.44,e:0,f:0}),save(){},restore(){},resetTransform(){},
    drawImage(_source,left,top){samples=[52,53,54,55].map(y=>image.data[((y-top)*image.width+173-left)*4+3]);}
  },commands,[1,0,1,1],false,1);
  for(const [i,alpha] of [68,133,89,52].entries()) assert.ok(Math.abs(samples[i]-alpha)<=1);
});

test('a round cap connects exactly to both tangent edges on a short vertical stroke', () => {
  const x = -0.00002193450927734375,
    y = -0.000009417533874511719;
  const component = {
    type: 'org.haiyue.vector-stroke@1',
    commands: 'ML',
    values: [x, y + 0.39037227630615234, x, y],
    width: 1,
    lineCap: 'round',
    lineJoin: 'round',
    color: [1, 1, 1, 1],
  };
  const mesh = tessellateVectorStrokePath(component, false, {
    union(contours) {
      const polygons = contours.map((r) => [r.map((p) => [p.x, p.y])]);
      const body = contours[0],
        cap = contours.at(-1);
      for (const vertex of [body[1], body[2]])
        assert.ok(cap.some((p) => p.x === vertex.x && p.y === vertex.y));
      return clipping
        .union(...polygons)
        .map((rings) => ({ rings: rings.map((r) => r.slice(0, -1).map(([x, y]) => ({ x, y }))) }));
    },
  });
  assert.ok(mesh.indices.length >= 12);
  assert.ok(mesh.positions.every(Number.isFinite));
});

const measure = (text, style) => ({
  width: [...text].length * style.fontSize,
  ascent: style.fontSize * 0.8,
  descent: style.fontSize * 0.2,
});

test('state layout overrides survive a separately sought core text track and release back to it',()=>{
  const component={type:'text2d',text:'a\nb',size:[200,100],verticalAlign:'top',fontSize:14,color:[1,1,1,1],
    styleRuns:[{start:0,end:3,fontSize:14,tracking:0}],paragraphSpacing:4,
    paragraphSpacingTrack:{times:[0,2],values:[4,40],valueSize:1,interpolation:'linear'}};
  const raster=new AnimationTextRasterizer(component,{rasterize:false});
  try {
    const sample=t=>raster.evaluateGlyphLayout(t,measure).lines;
    const authored=sample(2);
    raster.setStateDocument({paragraphSpacing:4,'run.0.fontSize':10});
    assert.deepEqual(sample(2),sample(0));
    assert.ok(sample(2)[1].top<authored[1].top);
    raster.setStateDocument({});
    assert.deepEqual(sample(2),authored);
  } finally {raster.destroy();}
});
function layout(overrides) {
  const player = new AnimationTextRasterizer(
    {
      type: 'text2d',
      text: 'A\nB',
      fontFamily: 'test',
      fontSize: 20,
      size: [200, 30],
      color: [1, 1, 1, 1],
      verticalAlign: 'top',
      styleRuns: [{ start: 0, end: 3, fontSize: 20 }],
      ...overrides,
    },
    { rasterize: false },
  );
  try {
    return player.evaluateGlyphLayout(0, measure);
  } finally {
    player.destroy();
  }
}
test('uniform text fit preserves authored line breaks and optionally anchors the first baseline', () => {
  const full = layout({ size: [200, 100] });
  const fixed = layout({ fit: 'scale', fitFromBaseline: true });
  const scaled = layout({ fit: 'scale', fitFromBaseline: false });
  assert.equal(fixed.lines.length, 2);
  assert.ok(Math.abs(fixed.lines[0].baseline - full.lines[0].baseline) < 1e-8);
  assert.ok(scaled.lines[0].baseline < fixed.lines[0].baseline);
  assert.ok(fixed.lines[1].top + fixed.lines[1].height <= 30 + 1e-8);
  assert.equal(layout({ size: [200, 5], fit: 'scale', fitFromBaseline: true }).lines.length, 0);
  const wrapped = layout({ text: 'AA AA', size: [45, 20], fit: 'scale', wrap: 'word' });
  assert.ok(wrapped.lines.length >= 2);
});
test('styled text includes paragraph spacing between paragraphs only', () => {
  const single = layout({ text: 'A', paragraphSpacing: 40 });
  const noGap = layout({ text: 'A', paragraphSpacing: 0 });
  assert.deepEqual(single.contentSize, noGap.contentSize);
  const two = layout({ paragraphSpacing: 4 });
  assert.equal(two.contentSize[1], layout({ paragraphSpacing: 0 }).contentSize[1] + 4);
});

test('rect coverage accepts both diagonals, rejects overlapping or partial triangles and observes geometry revisions', async () => {
  const {rectCoverageBounds} = await import('../dist-test/animation/AnimationRectCoverage.js');
  const geometry = {positions:new Float32Array([1,2,5,2,5,7,1,7]), indices:[0,1,2,0,2,3], version:0};
  assert.deepEqual(rectCoverageBounds(geometry),[1,2,4,5]);
  geometry.indices = [0,1,3,1,2,3]; geometry.version++;
  assert.deepEqual(rectCoverageBounds(geometry),[1,2,4,5]);
  geometry.indices = [0,1,2,0,1,3]; geometry.version++;
  assert.equal(rectCoverageBounds(geometry),null);
  geometry.indices = [0,1,2]; geometry.version++;
  assert.equal(rectCoverageBounds(geometry),null);
});
