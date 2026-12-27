import type { OutlineCommand } from './AnimationOutlineCoverage.js';

// Optional, private shapedTextV1 payload. Each run owns a local dictionary
// of outlines in y-up 2048/em units. Only exact matches can reuse the plan.
type Segment = [string,...number[]];
type Run = {
  resource:string; weight:number; key:number; text:string;
  ascender:number; descender:number; transformedInk?:boolean;
  glyphWinding?:number;
  opacityGroups?:{source:string;base:number;invert:boolean;weights:number[]}[];
  paths:Segment[][]; positions:[number,number,number,number,number][];
};
const bounded = (n:number) => Number.isFinite(n) && Math.abs(n) <= 1048576;
const arity = new Map([['M',3],['L',3],['Q',5],['C',7],['Z',1]]);
function valid(run:Run):boolean {
  if (!run || typeof run.text!=='string' || !run.text || run.text.length>2048 ||
      typeof run.resource!=='string' || !Number.isSafeInteger(run.key) || run.key<1 ||
      !bounded(run.weight) || !bounded(run.ascender) || run.ascender<0 ||
      !bounded(run.descender) || run.descender>0 ||
      !Array.isArray(run.positions) || !run.positions.length || run.positions.length>2048 ||
      !Array.isArray(run.paths) || run.paths.length>run.positions.length) return false;
  if (run.opacityGroups!==undefined && (!Array.isArray(run.opacityGroups) || run.opacityGroups.length>128 ||
      run.opacityGroups.some(g=>!g || typeof g.source!=='string' || !bounded(g.base) || typeof g.invert!=='boolean' ||
        !Array.isArray(g.weights) || g.weights.length!==run.positions.length || !g.weights.every(bounded)))) return false;
  let commands=0;
  for (const path of run.paths) {
    if (!Array.isArray(path) || (commands+=path.length)>8192) return false;
    for (const op of path) {
      if (!Array.isArray(op) || arity.get(op[0])!==op.length || !op.slice(1).every(n=>typeof n==='number' && bounded(n))) return false;
    }
  }
  let expanded=0;
  for (const p of run.positions) {
    if (!Array.isArray(p) || p.length!==5 || !p.every(bounded) || !Number.isInteger(p[0]) ||
        p[0]<0 || p[0]>=run.paths.length || !Number.isInteger(p[4]) || p[4]<0 || p[4]>=run.text.length ||
        (expanded+=run.paths[p[0]]!.length)>65536) return false;
  }
  return commands>0;
}

type IndexedRun = Run & {forms?:ReadonlyMap<string,Run>};
const numericRuns=new WeakMap<IndexedRun,(text:string)=>Run|undefined>();

// The font path is y-up. Use its outer contour to reject negative fringe
// coverage at a tangent, only when all glyphs agree on the winding.
function outerWinding(path:Segment[]):number {
  let x=0,y=0,x0=0,y0=0,area=0,outer=0;
  for (const op of path) {
    if (op[0]==='Z') {
      area+=x*y0-y*x0;
      if (Math.abs(area)>Math.abs(outer)) outer=area;
      continue;
    }
    const a=Number(op.at(-2)), b=Number(op.at(-1));
    if (op[0]==='M') { x0=a; y0=b; area=0; }
    else area+=x*b-y*a;
    x=a; y=b;
  }
  return -Math.sign(outer);
}

export function shapedWinding(run:Run):number {
  if (run.transformedInk) return 0;
  if (run.glyphWinding!==undefined) return run.glyphWinding;
  let direction=0;
  for (const path of run.paths) {
    const sign=outerWinding(path);
    if (!sign) continue;
    if (direction && direction!==sign) return 0;
    direction=sign;
  }
  return direction;
}

function indexNumbers(run:Run, table:{alphabet:string;paths:Run['paths'];positions:Run['positions'];pairs:number[]}) {
  const alphabet='0123456789-,.', n=alphabet.length;
  if (!table || table.alphabet!==alphabet || !Array.isArray(table.pairs) ||
      table.pairs.length!==n*n || !table.pairs.every(bounded) ||
      !valid({...run,text:alphabet,paths:table.paths,positions:table.positions}) ||
      table.paths.length!==n || table.positions.length!==n ||
      table.positions.some(([id,,dx,dy,cluster],i)=>id!==i || cluster!==i || dx!==0 || dy!==0)) return false;
  const winding=table.paths.map(outerWinding);
  const glyphWinding=winding.every(w=>w===winding[0]) ? winding[0]! : 0;
  let last:Run|undefined;
  numericRuns.set(run,text=>{
    if (last?.text===text) return last;
    if (text.length>96 || !/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) return;
    const paths:Run['paths']=[], positions:Run['positions']=[];
    let expanded=0;
    for (let i=0;i<text.length;i++) {
      const id=alphabet.indexOf(text[i]!), path=table.paths[id]!;
      if ((expanded+=path.length)>65536) return;
      let index=paths.indexOf(path);
      if (index<0) {index=paths.length;paths.push(path);}
      const advance=i+1===text.length ? table.positions[id]![1] : table.pairs[id*n+alphabet.indexOf(text[i+1]!)]!;
      positions.push([index,advance,0,0,i]);
    }
    return last={...run,text,paths,positions,glyphWinding};
  });
  return true;
}
export function readShapedRuns(input:unknown):ReadonlyMap<number,IndexedRun>|undefined {
  if (!Array.isArray(input) || !input.length || input.length>1024) return;
  const runs = new Map<number,IndexedRun>();
  for (const entry of input) {
    const run:Run=entry;
    if (!valid(run) || runs.has(run.key)) return;
    const counts=entry.countForms;
    if (entry.numeric!==undefined && (counts!==undefined || entry.keyedForms!==undefined ||
        run.transformedInk || run.opacityGroups || !indexNumbers(run,entry.numeric))) return;
    if (entry.keyedForms!==undefined) {
      if (counts!==undefined || !Array.isArray(entry.keyedForms) || entry.keyedForms.length>32) return;
      const forms=new Map<string,Run>();
      for (const form of entry.keyedForms) {
        const variant={...run,text:form?.text,positions:form?.positions,paths:form?.paths};
        if (!valid(variant) || variant.text===run.text || forms.has(variant.text)) return;
        forms.set(variant.text,variant);
      }
      runs.set(run.key,{...run,forms});
      continue;
    }
    if (counts===undefined) { runs.set(run.key,run); continue; }
    if (!counts || !Array.isArray(counts.paths) || counts.paths.length>32 ||
        !Array.isArray(counts.strings) || counts.strings.length>1024) return;
    const forms=new Map<string,Run>();
    for (const form of counts.strings) {
      if (!form || typeof form.text!=='string' || !/^\d{1,4}$/.test(form.text) ||
          form.text===run.text || forms.has(form.text) || !Array.isArray(form.positions) ||
          form.positions.length>4) return;
      const paths:Segment[][]=[], positions:Run['positions']=[];
      for (const position of form.positions) {
        if (!Array.isArray(position) || position.length!==5) return;
        const [id,advance,x,y,cluster]=position;
        if (!Number.isInteger(id) || id<0 || id>=counts.paths.length) return;
        const path=counts.paths[id];
        let index=paths.indexOf(path);
        if (index<0) { index=paths.length; paths.push(path); }
        positions.push([index,advance,x,y,cluster]);
      }
      const variant={...run,text:form.text,paths,positions};
      if (!valid(variant)) return;
      forms.set(form.text,variant);
    }
    runs.set(run.key,{...run,forms});
  }
  return runs;
}

export function matchShapedRun(runs:ReadonlyMap<number,IndexedRun>|undefined, text:string,
  style:{key?:number; fontResource?:string|undefined; fontWeight:string|number}): Run|undefined {
  const run = runs?.get(style.key ?? 0);
  if (run && run.resource===style.fontResource && run.weight===style.fontWeight)
    return run.text===text ? run : run.forms?.get(text) ?? numericRuns.get(run)?.(text);
  return;
}

export function shapedMetrics(run:Run, size:number, tracking:number) {
  const scale=size/2048;
  const advances=new Map<number,number>();
  let width=0;
  let first=true;
  for (const [,advance,,,cluster] of run.positions) {
    const step=advance*scale;
    advances.set(cluster,(advances.get(cluster)??0)+step+(first?0:tracking));
    first=false;
    width+=step;
  }
  return {width,ascent:run.ascender*scale,descent:-run.descender*scale,
    // Cluster offsets are UTF-16 indices. Combining marks and ligatures
    // contribute their full advance once, independently of JS string length.
    clusterAdvances:advances};
}

export function shapedCommands(run:Run, x:number, baseline:number, size:number, tracking:number) {
  const result:OutlineCommand[]=[];
  appendShapedCommands(run,x,baseline,size,tracking,()=>result);
  return result;
}

export function appendShapedCommands(run:Run,x:number,baseline:number,size:number,tracking:number,
  target:(glyph:number)=>OutlineCommand[]|undefined):void {
  const scale=size/2048;
  // Scale the glyph in float32 before applying its run translation.
  // A fused double operation can flip horizontal AA tangents.
  const scaled=(v:number)=>Math.fround(v*scale);
  let glyph=0;
  for (const [index,advance,dx,dy] of run.positions) {
    const commands=target(glyph++);
    if(!commands){x+=advance*scale+tracking;continue;}
    const left=x+dx*scale, top=baseline-dy*scale;
    for (const op of run.paths[index]!) {
      const type=op[0], last=op.length-2;
      if (type==='Z') { commands.push({type}); continue; }
      const point={type,x:left+scaled(Number(op[last])),y:top-scaled(Number(op[last+1]))};
      if (type==='M'||type==='L') commands.push(point);
      else {
        const control={...point,x1:left+scaled(op[1]!),y1:top-scaled(op[2]!)};
        commands.push(type==='Q'?control:{...control,x2:left+scaled(op[3]!),y2:top-scaled(op[4]!)});
      }
    }
    x+=advance*scale+tracking;
  }
}
