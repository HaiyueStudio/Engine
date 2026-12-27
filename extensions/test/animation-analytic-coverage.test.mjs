import test from 'node:test';
import assert from 'node:assert/strict';
import { applyInnerFeather } from '../dist-test/animation/AnimationFeatherCoverage.js';
import { paintOutlineCoverage, paintGlyphCoverage } from '../dist-test/animation/AnimationOutlineCoverage.js';
import { strokeSpaceBasis } from '../dist-test/animation/AnimationStrokeSpace.js';
import { AnimationVectorCoverage } from '../dist-test/animation/AnimationVectorCoverage.js';

test('artboard pen follows an animated local path while preserving fixed width under shear', () => {
  const local = [0.5,0,0,0,-0.25,2,0,0,0,0,1,0,20,30,0,1];
  const quarterTurn = [0,1,0,0,-1,0,0,0,0,0,1,0,40,50,0,1];
  const basis = strokeSpaceBasis([local,quarterTurn]);
  assert.deepEqual(basis,[0.5,0.25,2]);
  const original = globalThis.document;
  try {
    globalThis.document = {createElement: () => ({})};
    const mask = new AnimationVectorCoverage('ML',[0,0,4,2],false,false,()=>{},3,
      {cap:'round',join:'round',miter:4,roundedBorder:false});
    mask.setStrokeSpace(...basis);
    assert.deepEqual(mask.commands[1],{type:'L',x:2.5,y:4});
    assert.equal(mask.component.size[1],3.5); // Two local units plus three board units / 2.
    mask.setPath([0,0,8,4],4);
    assert.deepEqual(mask.commands[1],{type:'L',x:5,y:8});
    mask.setStrokeSpace(1,0,1);
    assert.deepEqual(mask.commands[1],{type:'L',x:8,y:4});
    assert.equal(mask.component.size[1],8);
  } finally {
    if (original===undefined) delete globalThis.document;
    else globalThis.document=original;
  }
});

const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

test('GPU tangents round each cubic control independently across a float precision boundary', () => {
  let vertices;
  const noop = () => {};
  const gl = new Proxy({
    getParameter: () => 4096, getProgramParameter: () => true, getExtension: () => ({}),
    FRAMEBUFFER_COMPLETE: 1, checkFramebufferStatus: () => 1,
    bufferData: (_, data) => { vertices = data; },
  }, { get: (target, key) => target[key] ?? noop });
  const doc = { createElement: () => ({ getContext: () => gl }) };
  const ctx = { canvas: { width: 600, height: 80, ownerDocument: doc },
    getTransform: () => ({...identity, a: 1.25, e: 0.375}), save: noop, restore: noop,
    resetTransform: noop, drawImage: noop };
  const start = 255.617015, control = start + 0.448;
  const previous = globalThis.WebGL2RenderingContext;
  try {
    globalThis.WebGL2RenderingContext = class {};
    paintOutlineCoverage(ctx, [
      {type:'M', x:start, y:10},
      {type:'C', x1:control, y1:10, x2:control, y2:20, x:start, y:20},
      {type:'L', x:250, y:15}, {type:'Z'},
    ], [1,1,1,1]);
  } finally {
    if (previous === undefined) delete globalThis.WebGL2RenderingContext;
    else globalThis.WebGL2RenderingContext = previous;
  }
  const delta = Math.fround(control) - Math.fround(start);
  assert.notEqual(delta, Math.fround(Math.fround(start) + 0.448) - Math.fround(start));
  const horizontal = [];
  for (let i = 0; i < vertices.length; i += 6) {
    if (vertices[i+4] && !vertices[i+3]) horizontal.push(vertices[i+2]);
  }
  assert.deepEqual(new Set(horizontal), new Set([delta,-delta]));
});

const box = [
  [10.5, 10.5],
  [42.5, 10.5],
  [42.5, 42.5],
  [10.5, 42.5],
];
function sample(rings, radius, offset, matrix = identity, alpha = 255) {
  const image = { width: 52, height: 52, data: new Uint8ClampedArray(52 * 52 * 4).fill(alpha) };
  applyInnerFeather(rings, matrix, 0, 0, image, { radius, offset });
  return (x, y) => image.data[(y * 52 + x) * 4 + 3];
}

test('diagonal feather matches the integrated Gaussian across a half-pixel path offset', () => {
  const edge = [[-39.5,-40], [-19.5,-40], [70.5,50], [-39.5,50]];
  const at = sample([edge], [2,2], [0,0]);
  // Independent reference: integrate two unit normal densities truncated
  // to [-3,3] against x > y + 20.5, then quantize once to 8-bit coverage.
  assert.deepEqual(Array.from({length:11}, (_, i) => at(25+i, 10)),
    [0,0,1,9,36,92,163,219,246,254,255]);
});

test('subpixel feather keeps at least one device pixel of support on each orthogonal axis', () => {
  const shifted = box.map(([x,y]) => [x - 0.25,y - 0.25]);
  const scaled = { ...identity, a: 0.25, d: 2 };
  const at = sample([shifted], [1, 1], undefined, scaled);
  const expected = sample([shifted], [2/3, 2]);
  assert.equal(at(10, 26), 58);
  assert.equal(at(26, 10), expected(26, 10));
  const rotated = sample([shifted], [1, 1], undefined, { ...identity, a:0, b:0.25, c:-2, d:0 });
  assert.equal(rotated(26, 10), at(10, 26));
  assert.equal(rotated(10, 26), at(26, 10));
});

test('bounded inner feather subtracts the displaced hole from the unshifted outer rectangle', () => {
  const measure = (bounds, offset) => {
    const image = {width:52,height:52,data:new Uint8ClampedArray(52*52*4).fill(255)};
    applyInnerFeather([box],identity,0,0,image,{radius:[0.2,0.2],offset},1,bounds);
    return y=>image.data[(y*52+25)*4+3];
  };
  const rect=[10.5,10.5,42.5,42.5], off=[0,0.3];
  const bounded=measure(rect,off), infinite=measure(undefined,off);
  // Hole and outer bottom edge coincide. An unbounded inverse leaks at this edge.
  assert.equal(bounded(42),0);
  assert.ok(infinite(42)>40);
  assert.ok(bounded(10)>130);
  assert.equal(bounded(26),0);
});

test('inner feather integrates straight edges, corners and opposite winding holes into existing alpha', () => {
  const at = sample([box], [4, 4]);
  assert.equal(at(26, 26), 0);
  assert.ok(Math.abs(at(10, 26) - 128) <= 1);
  assert.ok(Math.abs(at(10, 10) - 191) <= 1);
  assert.equal(at(12, 26), 40);
  const hole = [
    [18, 18],
    [18, 35],
    [35, 35],
    [35, 18],
  ];
  assert.equal(sample([box, hole], [4, 4], undefined, identity, 96)(26, 26), 96);
  assert.equal(sample([[...box].reverse()], [4, 4])(12, 26), at(12, 26));
});

test('inner feather intersects fractional path coverage before applying paint opacity', () => {
  const image = { width:52, height:52, data:new Uint8ClampedArray(52*52*4).fill(96) };
  applyInnerFeather([box],identity,0,0,image,{radius:[4,4]},0.5);
  const at = x => image.data[(26*52+x)*4+3];
  assert.equal(at(9), 88);
  assert.equal(at(10), 64);
  assert.equal(at(12), 20);
  assert.equal(at(8), 96);
});

test('inner feather projects anisotropic radii and offset through rotation, skew and reflection', () => {
  const turn = sample([box], [8, 4], [2, 0], { ...identity, a: 0, b: 1, c: -1, d: 0 });
  assert.equal(turn(12, 26), 40);
  assert.ok(Math.abs(turn(26, 12) - 128) <= 1);
  assert.equal(turn(26, 16), 40);
  const skew = sample([box], [4, 4], [1, 0], { ...identity, a: -1, c: 1 });
  assert.ok(Math.abs(skew(12, 26) - 37) < 3);
  assert.equal(sample([box], [0, 4])(26, 26), 255);
});

function draw(join, miter = 4, m = identity, curve = false, feather, path, width = 8, kind = 'path') {
  const commands = path ?? [
    { type: 'M', x: 10, y: 10 },
    { type: 'L', x: 40, y: 10 },
    curve ? { type: 'C', x1: 42, y1: 20, x2: 42, y2: 30, x: 40, y: 40 } : { type: 'L', x: 40, y: 40 },
    { type: 'L', x: 10, y: 40 },
    { type: 'Z' },
  ];
  const painter = {
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData(image) {
      this.image = image;
    },
  };
  let at;
  const ctx = {
    canvas: {
      width: 50,
      height: 50,
      ownerDocument: { createElement: () => ({ getContext: () => painter }) },
    },
    save() {},
    restore() {},
    resetTransform() {},
    getTransform: () => m,
    drawImage(_, left, top) {
      const { data, width } = painter.image;
      at = (x, y) => x < left || x >= left + width || y < top || y >= top + painter.image.height
        ? 0 : data[4 * ((y - top) * width + x - left) + 3];
    },
  };
  paintOutlineCoverage(ctx, commands, [1, 1, 1, 1], false, feather ? 0 : width, join === 'round', feather, join ? { join, miter } : undefined, false, 0, kind);
  return at;
}

test('coincident cubic endpoints keep the stroke rim on a subpixel diagonal', () => {
  const scale=Math.fround(2.4);
  const path=[
    {type:'M',x:5,y:5},
    {type:'C',x1:8,y1:5,x2:10,y2:7,x:10,y:10},
    {type:'L',x:10,y:10},
    {type:'C',x1:10,y1:13,x2:8,y2:15,x:5,y:15},
    {type:'Z'},
  ];
  const at=draw('miter',4,{...identity,a:scale,d:scale},false,undefined,path,1);
  assert.equal(at(25,22),51);
  assert.equal(at(26,22),0);
  const smooth = commands => draw(undefined,4,{...identity,a:scale,d:scale},false,undefined,commands,1,'smooth');
  const withLine = smooth(path), withoutLine = smooth(path.filter(p=>p.type!=='L'));
  for(let y=21;y<=26;y++) for(let x=22;x<=26;x++) assert.equal(withLine(x,y),withoutLine(x,y));
});

test('broad inner feather follows the curved boundary inside the original silhouette', () => {
  const at = draw('miter',4,identity,true,{radius:[6,6],offset:[0,0]});
  // Independent dense evaluation of the right-hand cubic, away from the AA fringe.
  const edge = Array.from({length:257},(_,i)=>{
    const t=i/256;
    return [40+6*t*(1-t),10+30*t];
  });
  const reference=sample([[[10,10],...edge,[10,40]]],[6,6],[0,0]);
  for (let y=13;y<38;y++) for(let x=35;x<39;x++)
    assert.ok(Math.abs(at(x,y)-reference(x,y))<=1, 'curved edge '+x+','+y);
  assert.equal(at(42,25),0);
  assert.equal(at(25,25),0);
});

test('hard inner feather clips the translated hole to the authored shape', () => {
  const hard = (x, y, matrix = identity) => draw('miter', 4, matrix, false,
    {radius:[1e-8,1e-8], offset:[x,y]});
  const right = hard(3,0), up = hard(0,-3), same = hard(0,0);
  assert.deepEqual([9,10,12,13,39,40].map(x => right(x,25)), [0,255,255,0,0,0]);
  assert.deepEqual([36,37,39,40].map(y => up(25,y)), [0,255,255,0]);
  const reflected = hard(3,0,{...identity,a:-1,e:50});
  for (let x = 8; x <= 41; x++) {
    assert.equal(reflected(49-x,25), right(x,25));
    assert.equal(same(x,25), 0);
  }
});

test('closed stroke preserves miter tips and bevels over-limit corners on either winding', () => {
  const sharp = draw('miter'),
    clipped = draw('miter', 1),
    bevel = draw('bevel');
  assert.equal(sharp(6, 6), 255);
  assert.equal(bevel(6, 6), 0);
  assert.equal(clipped(6, 6), 0);
  assert.equal(sharp(25, 25), 0);
  assert.equal(sharp(5, 6), 0);
  const reflected = draw('miter', 4, { ...identity, a: -1, e: 50 });
  for (let y = 5; y < 45; y++)
    for (let x = 5; x < 45; x++) {
      assert.equal(reflected(49 - x, y), sharp(x, y));
      assert.equal(clipped(x, y), bevel(x, y));
    }
});

test('cubic stroke reaches both adjacent joins with no break through its tangent samples', () => {
  for (const join of ['miter', 'bevel', 'round']) {
    const at = draw(join, 4, identity, true);
    for (let y = 10; y < 40; y++) assert.equal(at(40, y), 255);
    assert.equal(at(47, 25) ?? 0, 0);
  }
});

test('inner feather projects rounded corners before clipping and retains the general path fallback',()=>{
  const commands=[{type:'M',x:10,y:0}];
  const k=10*0.55228475;
  for(const [x,y,x1,y1,x2,y2,ex,ey] of [
    [86,0,86+k,0,96,10-k,96,10],[96,86,96,86+k,86+k,96,86,96],
    [10,96,10-k,96,0,86+k,0,86],[0,10,0,10-k,10-k,0,10,0],
  ]) commands.push({type:'L',x,y},{type:'C',x:ex,y:ey,x1,y1,x2,y2});
  commands.push({type:'Z'});
  const matrix={a:2/3,b:0,c:0,d:2/3,e:2/3,f:0};
  const draw=(shape,alpha=1,clip=255)=>{
    const image={width:64,height:64,data:new Uint8ClampedArray(64*64*4).fill(clip)};
    applyInnerFeather([[[2/3,0],[64+2/3,0],[64+2/3,64],[2/3,64]]],matrix,0,0,image,
      {radius:[6,6],offset:[0,2]},alpha,[0,0,96,96],'inner',shape);
    return (x,y)=>image.data[(y*64+x)*4+3];
  };
  const value=draw(commands);
  // Reference inverse coverage before intersection with the original path.
  for(const [x,y,v] of [[4,1,159],[3,2,147],[2,3,139],[1,5,121]])
    assert.ok(Math.abs(value(x,y)-v)<=2, [x,y,value(x,y),v].join(','));
  assert.equal(draw(commands,1,63)(4,1),63);
  assert.ok(Math.abs(draw(commands,0.5)(4,1)-value(4,1)/2)<=1);
  const altered=commands.map((c,i)=>i===2?{...c,x1:c.x1-1}:c);
  assert.equal(draw(altered)(4,1),draw(undefined)(4,1));
});

test('large GPU fills split the AA strip at half coverage on the path', () => {
  let vertices;
  const noop = () => {};
  const gl = new Proxy({
    getParameter: () => 4096, getProgramParameter: () => true, getExtension: () => ({}),
    FRAMEBUFFER_COMPLETE: 1, checkFramebufferStatus: () => 1,
    bufferData: (_, data) => { vertices = data; },
  }, { get: (target, key) => target[key] ?? noop });
  const doc = { createElement: () => ({ getContext: () => gl }) };
  const ctx = { canvas: { width: 1024, height: 1024, ownerDocument: doc },
    getTransform: () => ({...identity, a: 1.25, e: 0.375}), save: noop, restore: noop,
    resetTransform: noop, drawImage: noop };
  const previous = globalThis.WebGL2RenderingContext;
  try {
    globalThis.WebGL2RenderingContext = class {};
    paintOutlineCoverage(ctx, [
      {type:'M', x:10, y:10}, {type:'L', x:650, y:10},
      {type:'L', x:650, y:650}, {type:'L', x:10, y:650}, {type:'Z'},
    ], [1,1,1,1]);
  } finally {
    if (previous === undefined) delete globalThis.WebGL2RenderingContext;
    else globalThis.WebGL2RenderingContext = previous;
  }
  const weights = new Set();
  for (let i = 0; i < vertices.length; i += 6) {
    weights.add(vertices[i+5]);
    if (vertices[i+5] === 0.5) assert.equal(vertices[i+4], 0);
  }
  assert.deepEqual(weights, new Set([0,0.5,1]));
});

test('only coherent five-argument local storage uses two winding passes for glyphs',()=>{
  const previous=globalThis.WebGL2RenderingContext;
  try {
    globalThis.WebGL2RenderingContext=class {};
    for(const mode of ['missing','old','incoherent','coherent']){
      const calls=[], noop=()=>{};
      const ext={
        isCoherent:()=>mode!=='incoherent',
        framebufferTexturePixelLocalStorageWEBGL:mode==='old'?noop:function(a,b,c,d,e){calls.push('plane');},
        beginPixelLocalStorageWEBGL:()=>calls.push('start'),
        endPixelLocalStorageWEBGL:()=>calls.push('end'),
      };
      const gl=new Proxy({
        getExtension:name=>name==='WEBGL_shader_pixel_local_storage'?(mode==='missing'?null:ext):{},
        BACK:'back',FRONT:'front',FRAMEBUFFER_COMPLETE:1,checkFramebufferStatus:()=>1,
        getParameter:()=>4096,getProgramParameter:()=>true,createTexture:()=>({}),
        cullFace:side=>calls.push(side),drawArrays:()=>calls.push('draw'),
      },{get:(target,key)=>target[key]??noop});
      const doc={createElement:()=>({getContext:()=>gl})};
      const ctx={canvas:{width:60,height:60,ownerDocument:doc},getTransform:()=>identity,
        save:noop,restore:noop,resetTransform:noop,drawImage:noop};
      const commands=[{type:'M',x:1,y:1},{type:'L',x:25,y:4},{type:'L',x:4,y:16},{type:'Z'}];
      paintGlyphCoverage(ctx,commands,[1,1,1,1]);
      assert.deepEqual(calls.splice(0),mode==='coherent'
        ? ['plane','start','back','draw','front','draw','end','draw'] : ['draw','draw']);
      paintOutlineCoverage(ctx,commands,[1,1,1,1]);
      assert.deepEqual(calls,['draw','draw']);
    }
  } finally {
    if(previous===undefined)delete globalThis.WebGL2RenderingContext;
    else globalThis.WebGL2RenderingContext=previous;
  }
});

test('square feather joins reflect and preserve intersection when resolved after rasterization', () => {
  const forward = sample([box], [4,4]);
  const reverse = sample([[...box].reverse()], [4,4]);
  const clipped = sample([box], [4,4], undefined, identity, 97);
  for (let y=5; y<=15; ++y) for (let x=5; x<=15; ++x) {
    const inverse = forward(x,y);
    assert.equal(reverse(x,y), inverse);
    assert.equal(forward(y,x), inverse);
    assert.equal(clipped(x,y), Math.min(97,inverse));
  }
});

test('an unpainted vector allocates no drawing surface, including on disposal', () => {
  const previous = globalThis.document;
  try {
    let allocations=0;
    globalThis.document = {createElement:()=>{++allocations;return {};}};
    const material = new AnimationVectorCoverage('MLLZ',[0,0,20,0,0,20],false,false,()=>{});
    material.destroy();
    assert.equal(allocations,0);
  } finally {globalThis.document=previous;}
});

test('minimum feather support stays flat on the straight side of a rounded tangent', () => {
  const k = 10 * 0.55228475;
  const shape = [{type:'M', x:10, y:0}];
  for (const [x,y,x1,y1,x2,y2,ex,ey] of [
    [38,0,38+k,0,48,10-k,48,10], [48,38,48,38+k,38+k,48,38,48],
    [10,48,10-k,48,0,38+k,0,38], [0,10,0,10-k,10-k,0,10,0],
  ]) shape.push({type:'L',x,y},{type:'C',x:ex,y:ey,x1,y1,x2,y2});
  shape.push({type:'Z'});
  // The flattened chord bends away from the top at x=10.4. The sample
  // center x=10.5 is still on the flat portion of the projected strip.
  const ring = [[10,0],[38,0],[43,1.34],[48,10],[48,38],[38,48],[10,48],[0,38],[0,10],[5,1.34]]
    .map(([x,y])=>[x+.4,y]);
  const matrix = {...identity,e:.4};
  const draw = (points, commands) => {
    const image = {width:50,height:50,data:new Uint8ClampedArray(50*50*4).fill(255)};
    applyInnerFeather([points],matrix,0,0,image,{radius:[.5,.5],offset:[0,.4]},1,[0,0,48,48],'inner',commands);
    return x=>image.data[4*x+3];
  };
  const strip=draw(ring,shape), reversed=draw([...ring].reverse(),shape), general=draw(ring);
  assert.equal(strip(10),strip(24));
  assert.equal(reversed(10),strip(10));
  assert.ok(general(10)>strip(10));
});
