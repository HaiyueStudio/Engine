// Deterministic, host-driven sequences. No Rive runtime or browser is required.
const kinds = new Set(['number','string','boolean','enum','color']);
function validValue(kind, value) {
  if (kind === 'color') return Array.isArray(value) && value.length === 4 && Array.from(value).every(v=>Number.isFinite(v) && v>=0 && v<=1);
  if (kind === 'enum') return Number.isSafeInteger(value) && value>=0;
  return typeof value === kind && (kind !== 'number' || Number.isFinite(value));
}
// Adapt the public HYA data port without owning the player or its resources.
export function createHyaScriptHost(data, instance, emit) {
  if (!data || typeof data.read!=='function' || typeof data.run!=='function') throw TypeError('Expected a HYA data port');
  return Object.freeze({
    read(kind,path) {
      const value=data.read(instance,path);
      if (!validValue(kind,value)) throw TypeError('Unexpected HYA value');
      return value;
    },
    write(kind,path,value) {
      if (!validValue(kind,value)) throw TypeError('Invalid HYA value');
      data.run(tx=>tx.set(instance,path,value));
    },
    ...(emit && {emit}),
  });
}
function modelPath(path) {
  if (!Array.isArray(path) || !path.length || path.length>64 ||
      Array.from(path).some(k=>!(typeof k==='string' && k && !k.includes('/') || Number.isSafeInteger(k) && k>=0)))
    throw TypeError('Invalid model path');
  return Object.freeze([...path]);
}
const operations=new Map([
  ['+', (a,b)=>a+b], ['-', (a,b)=>a-b], ['*', (a,b)=>a*b], ['/', (a,b)=>a/b],
  ['min',Math.min], ['max',Math.max],
]);
const comparisons=new Map([
  ['<',(a,b)=>a<b],['<=',(a,b)=>a<=b],['==',(a,b)=>a===b],
  ['!=',(a,b)=>a!==b],['>=',(a,b)=>a>=b],['>',(a,b)=>a>b],
]);
// Compile a closed expression tree. Count both operands, including unused branches.
function expressions(host) {
  let budget=16384;
  function checked(value) {
    if (!Number.isFinite(value)) throw RangeError('Non-finite script number');
    return value;
  }
  function number(expr,depth=0) {
    if (--budget<0 || depth>24) throw RangeError('Expression limit exceeded');
    if (Number.isFinite(expr)) return ()=>expr;
    if (expr?.read) {
      const path=modelPath(expr.read);
      return ()=>checked(host.read('number',path));
    }
    const op=operations.get(expr?.op);
    if (!op) throw TypeError('Invalid numeric expression');
    const a=number(expr.left,depth+1), b=number(expr.right,depth+1);
    return ()=>checked(op(a(),b()));
  }
  function condition(expr) {
    const op=comparisons.get(expr?.op);
    if (!op) throw TypeError('Invalid comparison');
    const a=number(expr.left), b=number(expr.right);
    return ()=>op(a(),b());
  }
  return {number,condition};
}
export function createScriptRunner(program, host) {
  if (!Array.isArray(program) || program.length>4096 || !host || typeof host.read!=='function' || typeof host.write!=='function')
    throw TypeError('Expected a bounded program and model host');
  const {number,condition}=expressions(host);
  const steps=[];
  let budget=4096;
  function block(list,depth=0) {
    if(!Array.isArray(list) || list.length>budget || depth>24) throw RangeError('Instruction limit exceeded');
    for(const step of list){
      if(--budget<0) throw RangeError('Instruction limit exceeded');
      if(step?.op!=='if'){steps.push(instruction(step));continue;}
      const branch={op:'if',test:condition(step.test)};
      steps.push(branch);
      block(step.then,depth+1);
      const end={op:'jump'};
      steps.push(end);
      branch.to=steps.length;
      if(step.else!==undefined) block(step.else,depth+1);
      end.to=steps.length;
    }
  }
  function instruction(step) {
    if (!step || typeof step!=='object') throw TypeError('Invalid instruction');
    if (step.op==='wait' && Number.isFinite(step.seconds) && step.seconds>=0) return {op:'wait',seconds:step.seconds};
    if (step.op==='emit' && typeof step.name==='string' && step.name && typeof host.emit==='function') return {op:'emit',name:step.name};
    const path=modelPath(step.path);
    if (step.op==='compute') return {op:'compute',kind:'number',path,calculate:number(step.value)};
    if (!kinds.has(step.kind)) throw TypeError('Invalid model instruction');
    if (step.op==='set' && validValue(step.kind,step.value)) return {op:'set',kind:step.kind,path,value:Array.isArray(step.value)?[...step.value]:step.value};
    if (step.op==='copy') return {op:'copy',kind:step.kind,path,from:modelPath(step.from)};
    throw TypeError('Invalid model instruction');
  }
  block(program);
  let index=0, remaining=0, state='ready';
  return Object.freeze({
    get state(){return state;},
    advance(seconds) {
      if (!Number.isFinite(seconds) || seconds<0) throw RangeError('Invalid elapsed time');
      if (state==='disposed' || state==='failed') throw Error('Script runner is '+state);
      if (state==='complete') return state;
      state='running';
      try {
        while (true) {
          if (remaining>seconds) {remaining-=seconds; return state;}
          seconds-=remaining; remaining=0;
          if (index===steps.length) {state='complete'; return state;}
          const step=steps[index++];
          if (step.op==='jump') index=step.to;
          else if (step.op==='if') {if(!step.test())index=step.to;}
          else if (step.op==='compute') host.write('number',step.path,step.calculate());
          else if (step.op==='wait') remaining=step.seconds;
          else if (step.op==='emit') host.emit(step.name);
          else {
            const value=step.op==='copy'?host.read(step.kind,step.from):step.value;
            if (!validValue(step.kind,value)) throw TypeError('Invalid host value');
            host.write(step.kind,step.path,Array.isArray(value)?[...value]:value);
          }
        }
      } catch(error) {state='failed'; throw error;}
    },
    dispose(){state='disposed';},
  });
}

// Per-frame host overlay. Resolve the complete frame before touching the canvas.
export function createScriptDrawing(shapes,host) {
  if (!Array.isArray(shapes) || shapes.length>1024 || typeof host?.read!=='function')
    throw TypeError('Expected bounded drawing and model host');
  const {number,condition}=expressions(host);
  const commands=Array.from(shapes,shape=>{
    const type=shape?.type;
    if (!['rect','ellipse','polygon'].includes(type)) throw TypeError('Invalid drawing primitive');
    const values=shape.values;
    if (!Array.isArray(values) || (type==='polygon' ?
        values.length<6 || values.length%2 || values.length>2048 : values.length!==4))
      throw TypeError('Invalid drawing coordinates');
    const coords=Array.from(values,v=>number(v));
    const visible=shape.when===undefined?()=>true:condition(shape.when);
    const color=shape.color;
    const path=color?.read && modelPath(color.read);
    if (!path && !validValue('color',color)) throw TypeError('Invalid drawing color');
    const fixed=path?null:[...color];
    return ()=>{
      if (!visible()) return;
      const rgba=fixed??host.read('color',path);
      if(!validValue('color',rgba))throw TypeError('Invalid host color');
      const points=coords.map(f=>f());
      if(points.some(v=>Math.abs(v)>1e6) || type!=='polygon' && (points[2]<0 || points[3]<0))
        throw RangeError('Drawing geometry out of bounds');
      return {type,points,fill:'rgba('+[...rgba.slice(0,3).map(c=>Math.round(255*c)),rgba[3]].join(',')+')'};
    };
  });
  return function draw(context) {
    const frame=commands.map(f=>f()).filter(Boolean);
    context.save();
    try {
      for(const {type,points,fill} of frame) {
        const path=new Path2D();
        if(type==='rect')path.rect(...points);
        else if(type==='ellipse')path.ellipse(...points,0,0,2*Math.PI);
        else {
          path.moveTo(points[0],points[1]);
          for(let i=2;i<points.length;i+=2)path.lineTo(points[i],points[i+1]);
          path.closePath();
        }
        context.fillStyle=fill;
        context.fill(path);
      }
    } finally {context.restore();}
    return frame.length;
  };
}
