// Only accept a tagged replay when the original submitted the same number of
// paints with the same authored colors, operations and transforms, in sequence.
export function resolvePaintOwners(original, tagged, colors) {
  if (!Array.isArray(original) || !Array.isArray(tagged) || !original.length ||
      original.length !== tagged.length) throw Error('Incomplete paired paint capture');
  const order = [];
  for (const [index, probe] of tagged.entries()) {
    const paint = original[index];
    const taggedColor = colorChannels(probe.color), originalColor = colorChannels(paint.color);
    const source = colors[taggedColor.rgb];
    if (!source || source.original !== originalColor.rgb || originalColor.alpha !== taggedColor.alpha || paint.op !== probe.op ||
        paint.blend !== probe.blend || paint.opacity !== probe.opacity ||
        JSON.stringify(paint.transform) !== JSON.stringify(probe.transform))
      throw Error('Unidentified or divergent official paint at index ' + index);
    // Canvas can submit a fully transparent source-over fill that the GPU encoder elides.
    // Keep its verified submission in the raw capture and compare visible owners here.
    if (paint.blend === 'source-over' && (originalColor.alpha === 0 || paint.opacity === 0)) continue;
    if (order.at(-1) !== source.owner) order.push(source.owner);
  }
  return order;
}

function colorChannels(color) {
  if (/^#[0-9a-f]{6}$/i.test(color)) return {rgb:color.toLowerCase(),alpha:1};
  const rgba = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/.exec(color);
  if (!rgba) return {rgb:color,alpha:1};
  return {rgb:'#' + rgba.slice(1,4).map(value => Number(value).toString(16).padStart(2,'0')).join(''),
    alpha:Number(rgba[4])};
}

export function recordCanvasPaints(_prototype, _methods, render) {
  return recordPaints(render,['fill','stroke','fillRect','strokeRect']);
}

export function recordNestedPaints(_prototype,_methods,render) {
  return recordPaints(render,['fill','stroke','fillRect','strokeRect','drawImage','fillText','strokeText']);
}

const gradientPaints = new WeakMap();
let activePaint;
const deferredPaintIds = new WeakMap();

// The newer Canvas backend queues a closure from _drawPath instead of
// invoking paint.draw. Attribute only callbacks enqueued by that exact call.
export function observeDeferredPaints(renderer) {
  let prototype=Object.getPrototypeOf(renderer);
  while(prototype && !Object.hasOwn(prototype,'_drawPath')) prototype=Object.getPrototypeOf(prototype);
  if(!prototype) return;
  const original=prototype._drawPath;
  prototype._drawPath=function(path,paint,...args) {
    const id=deferredPaintIds.get(paint);
    if(id===undefined) return original.call(this,path,paint,...args);
    const arrays=Object.values(this).filter(Array.isArray).map(a=>[a,a.length]);
    const result=original.call(this,path,paint,...args);
    for(const [a,start] of arrays) for(let i=start;i<a.length;i++) {
      const draw=a[i];
      if(typeof draw!=='function') continue;
      a[i]=function(...params) {
        const previous=activePaint;
        activePaint=id;
        try {return draw.apply(this,params);} finally {activePaint=previous;}
      };
    }
    return result;
  };
  return ()=>{prototype._drawPath=original;};
}

// Tag the official factory's live paint, before the Canvas renderer queues its
// draw callback. Multiple placements of the same source have distinct handles.
export async function observeLivePaints(factory, capture) {
  const create = factory.makeRenderPaint;
  let next = 0;
  factory.makeRenderPaint = function (...args) {
    const paint = create.apply(this,args), id = ++next, draw = paint.draw;
    if(typeof draw!=='function') {
      deferredPaintIds.set(paint,id);
      return paint;
    }
    paint.draw = function (...drawArgs) {
      const previous = activePaint;
      activePaint = id;
      try { return draw.apply(this,drawArgs); } finally { activePaint = previous; }
    };
    return paint;
  };
  try { return await capture(); } finally { factory.makeRenderPaint = create; }
}

// Observe creation across the entire replay. Rive can reuse gradients across frames.
const observedPathBounds = new WeakMap();
export async function observeCanvasGradients(capture, measurePaths=false) {
  const restore = [];
  function intercept(prototype, name, wrap) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
    Object.defineProperty(prototype, name, {...descriptor, value: wrap(descriptor.value)});
    restore.push(() => Object.defineProperty(prototype, name, descriptor));
  }
  try {
    if (measurePaths) for (const method of ['moveTo','lineTo','bezierCurveTo','quadraticCurveTo','rect','addPath']) {
      intercept(Path2D.prototype,method,original=>function(...args) {
        const result=original.apply(this,args);
        let points=args;
        if (method==='rect') points=[args[0],args[1],args[0]+args[2],args[1]+args[3]];
        if (method==='addPath') {
          const b=observedPathBounds.get(args[0]);
          if (!b) return result;
          const matrix=DOMMatrix.fromMatrix(args[1]??{});
          points=[[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]]].flatMap(([x,y])=>{
            const p=matrix.transformPoint({x,y}); return [p.x,p.y];
          });
        }
        const b=observedPathBounds.get(this)??[Infinity,Infinity,-Infinity,-Infinity];
        for (let i=0;i<points.length;i+=2) {
          b[0]=Math.min(b[0],points[i]); b[1]=Math.min(b[1],points[i+1]);
          b[2]=Math.max(b[2],points[i]); b[3]=Math.max(b[3],points[i+1]);
        }
        observedPathBounds.set(this,b);
        return result;
      });
    }
    for (const name of ['createLinearGradient','createRadialGradient']) {
      intercept(CanvasRenderingContext2D.prototype, name, create => function (...coordinates) {
        const gradient = create.apply(this, coordinates);
        gradientPaints.set(gradient, {kind:name, coordinates, stops:[]});
        return gradient;
      });
    }
    intercept(CanvasGradient.prototype, 'addColorStop', add => function (offset, color) {
      const result = add.call(this, offset, color);
      gradientPaints.get(this)?.stops.push({offset,color});
      return result;
    });
    return await capture();
  } finally {
    for (const reset of restore.reverse()) reset();
  }
}

function recordPaints(render, operations) {
  const paints = [], prototype = CanvasRenderingContext2D.prototype;
  const saved = [];
  try {
    for (const op of operations) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, op);
      Object.defineProperty(prototype, op, { ...descriptor, value: function (...args) {
        const {a,b,c,d,e,f} = this.getTransform();
        const color=op==='drawImage'?null:this[op.startsWith('fill') ? 'fillStyle' : 'strokeStyle'];
        paints.push({op, opacity:this.globalAlpha, blend:this.globalCompositeOperation, color:typeof color==='string'?color:null,
          ...(activePaint!==undefined && {livePaint:activePaint}),
          ...(op==='drawImage' && {imageSize:[args[0].naturalWidth ?? args[0].width,args[0].naturalHeight ?? args[0].height]}),
          ...(observedPathBounds.has(args[0]) && {pathBox:[...observedPathBounds.get(args[0])] }),
          ...(gradientPaints.has(color) && {gradient:structuredClone(gradientPaints.get(color))}),
          ...(op==='stroke' && {lineWidth:this.lineWidth}),transform: [a,b,c,d,e,f]});
        return descriptor.value.apply(this, args);
      }});
      saved.push([op, descriptor]);
    }
    render();
    return paints;
  } finally {
    for (const [op, descriptor] of saved) Object.defineProperty(prototype, op, descriptor);
  }
}

// Unknown paints can separate two visits to the same owner. Keep the
// original sequence for coverage and compare only unambiguous common owners.
function addRun(sequence, owner) {
  if (sequence.at(-1) !== owner) sequence.push(owner);
}

function compareCommonOrder(reference, sdk) {
  const count = sequence => {
    const counts = new Map();
    for (const id of sequence) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  };
  const left = count(reference), right = count(sdk);
  const isCommon = id => id != null && left.get(id) === 1 && right.get(id) === 1;
  const a = reference.filter(isCommon), b = sdk.filter(isCommon);
  const i = a.findIndex((id, index) => id !== b[index]);
  return {
    status: a.length < 2 ? 'insufficient' : i < 0 ? 'matched' : 'different',
    owners: a.length,
    ...(i >= 0 && {first: {index: i, reference: a[i], sdk: b[i]}}),
  };
}

// A live Rive paint survives changes to an enum pose. In HYA each pose can use
// a different template under the same host. Match only the same authored
// object inside that host. Recorded draw order still uses the full node IDs.
export function variantPaintOwners(document) {
  const nodes = document?.nodes ?? [];
  const templates = nodes.find(n => n.extensions?.collectionTemplates)?.extensions.collectionTemplates;
  const owners = Object.create(null);
  if (!templates) return owners;
  const byId = new Map(nodes.map(n => [n.id,n]));
  // Idle, selected and light poses project the same nested icon instance.
  // Compare the original object within that placement across pose switches.
  for (const host of nodes) {
    const placement=host.extensions?.sourceIconInstance;
    if (typeof placement!=='string' || !byId.has(placement)) continue;
    for (const node of templates[host.extensions.collectionTemplate] ?? []) {
      if (node.components?.length) owners[host.id+'::'+node.id]=placement+'::icon::'+node.id;
    }
  }
  for (const host of nodes) for (const pose of host.extensions?.collectionVariants ?? []) {
    const child = byId.get(host.id+'::'+pose.node);
    if (child?.parent !== host.id) continue;
    for (const node of templates[child.extensions?.collectionTemplate] ?? []) {
      if (node.components?.length) owners[child.id+'::'+node.id] = host.id+'::'+node.id;
    }
  }
  return owners;
}

// A single Rive shape can supply a static fill and a separately animated
// stroke. Geometry alone cannot distinguish these two coincident draws.
export function collectionPaintPartitions(document) {
  const result={};
  const nodes=document?.nodes??[];
  const templates=nodes.find(n=>n.extensions?.collectionTemplates)?.extensions.collectionTemplates??[];
  const parents=new Map(nodes.map(n=>[n.id,n.parent]));
  const inBranch=(id,root)=>{
    while(id && id!==root) id=parents.get(id);
    return id===root;
  };
  for (const node of nodes) {
    const ids=node.extensions?.sourcePaintIds;
    if (!Array.isArray(ids) || ids.length!==node.components.length) continue;
    result[node.id]={...result[node.id],only:ids};
    const other=node.extensions.paintRemovedFrom;
    if (other) result[other]={...result[other],except:ids};
    const root=nodes.find(n=>n.extensions?.collectionPaintGroup && inBranch(node.id,n.id));
    if (!root) continue;
    const templateId=node.id.split('::').at(-1);
    for (const host of nodes.filter(n=>inBranch(n.id,root.id))) {
      if (!templates[host.extensions?.collectionTemplate]?.some(n=>n.id===templateId && n.components.length)) continue;
      const key=host.id+'::'+templateId;
      result[key]={...result[key],except:[...new Set([...(result[key]?.except??[]),...ids])]};
    }
  }
  for (const node of nodes) {
    const fixed=node.components?.filter(c=>c.stroke?.transformMode==='fixed');
    if (!fixed?.length || fixed.some(c=>c.commands!==fixed[0].commands || c.morph ||
        JSON.stringify(c.values)!==JSON.stringify(fixed[0].values))) continue;
    const values=fixed[0].values, xs=values.filter((_,i)=>!(i%2)), ys=values.filter((_,i)=>i%2);
    result[node.id]={...result[node.id],fixedPathBox:[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]};
  }
  return result;
}

function worldBox(box,[a,b,c,d,e,f]) {
  const [x,y,r,s]=box;
  const points=[[x,y],[r,y],[r,s],[x,s]];
  const xs=points.map(([u,v])=>a*u+c*v+e),ys=points.map(([u,v])=>b*u+d*v+f);
  return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
}

// Keep the authored matrix even when a different unresolved paint prevents
// the complete-frame order witness from resolving every live instance.
export function collectionPaintObservations(original,tagged,colors,instanceProbe,objects) {
  return original.flatMap((paint,i)=>{
    const probe=tagged[i];
    if (!probe || paint.op!==probe.op || paint.livePaint!==probe.livePaint ||
        JSON.stringify(paint.transform)!==JSON.stringify(probe.transform)) return [];
    const source=blendIdentity(i,paint,instanceProbe)??identifyPaint(paint,probe,colors);
    if (!source || !objects.has(source.template)) return [];
    return [{index:i,object:source.template,paint:source.sourcePaint,op:paint.op,color:paint.color,
      matrix:paint.transform,opacity:paint.opacity,...(paint.lineWidth!==undefined && {lineWidth:paint.lineWidth}),
      ...(paint.pathBox && {pathBox:paint.pathBox})}];
  });
}

export function compareNestedPaints(original, tagged, colors, trace, instanceProbe) {
  if (!Array.isArray(original) || !Array.isArray(tagged) || original.length !== tagged.length ||
      !Array.isArray(trace) || trace.some(draw => typeof draw?.node !== 'string'))
    return {status: 'unobserved', reason: 'incomplete-paired-capture'};
  const reference = [], templates = [], sdk = [], sdkTemplates = [], unknown = {}, examples = [];
  let identified = 0, instancePaints = 0;
  const livePaints = {};
  const handles = new Map();
  const aliases = instanceProbe?.variantOwners;
  const active = new Map();
  for (const draw of trace) {
    const key = aliases?.[draw.node];
    if (!key) continue;
    if (active.has(key) && active.get(key) !== draw.node)
      return {status:'unobserved',reason:'simultaneous-paint-variants',owner:key};
    active.set(key, draw.node);
  }
  const geometry = instanceProbe && Map.groupBy(instanceProbe.geometry, draw=>draw.node.split('::').at(-1));
  for (const [i, paint] of original.entries()) {
    const probe = tagged[i];
    if (paint.op !== probe.op || paint.opacity !== probe.opacity ||
        JSON.stringify(paint.transform) !== JSON.stringify(probe.transform))
      return {status: 'unobserved', reason: 'tag-changed-submission', index: i};
    let source = identifyPaint(paint, probe, colors);
    if (instanceProbe) {
      if (paint.op!=='drawImage' && (!Number.isInteger(paint.livePaint) || paint.livePaint !== probe.livePaint))
        return {status:'unobserved',reason:'unpaired-live-paint',index:i};
      const mode = blendIdentity(i,paint,instanceProbe);
      if (mode && source && mode.template !== source.template)
        return {status:'unobserved',reason:'conflicting-author-markers',index:i};
      source = mode ?? source;
      if (source && !source.owner) {
        const matrix = paint.transform.map(x=>x/instanceProbe.dpr);
        const possible = [matrix];
        if (source.featherOffset) {
          const [a,b,c,d,e,f]=matrix, [x,y]=source.featherOffset;
          possible.push(source.worldFeather ? [a,b,c,d,e-x,f-y] : [a,b,c,d,e-a*x-c*y,f-b*x-d*y]);
        }
        if (source.imageOrigin && paint.imageSize) {
          const x=source.imageOrigin[0]*paint.imageSize[0], y=source.imageOrigin[1]*paint.imageSize[1];
          const [a,b,c,d,e,f]=matrix;
          possible.push([a,b,c,d,e+a*x+c*y,f+b*x+d*y]);
        }
        if (paint.op==='stroke' && source.boardTranslation) {
          // Artboard-space strokes bake the root shape translation into the path.
          const [a,b,c,d,e,f] = matrix, [x,y] = source.boardTranslation;
          possible.push([a,b,c,d,e+a*x+c*y,f+b*x+d*y]);
        }
        // Use the unordered set of instances. An ambiguous pose cannot prove order.
        const candidates=(geometry.get(source.template)??[]).filter(d=>{
          const split=instanceProbe.paintPartitions?.[d.node];
          return !split || !source.sourcePaint || (split.only ? split.only.includes(source.sourcePaint) : !split.except?.includes(source.sourcePaint));
        });
        const owners = new Set(candidates.filter(d => {
          if (d.matrix?.length!==6) return false;
          if (possible.some(m=>d.matrix.every((x,j)=>Math.abs(x-m[j])<=1e-4))) return true;
          const box=instanceProbe.paintPartitions?.[d.node]?.fixedPathBox;
          if (paint.op!=='stroke' || !box || !paint.pathBox || d.matrix[1] || d.matrix[2] || matrix[1] || matrix[2]) return false;
          const actual=worldBox(box,d.matrix),reference=worldBox(paint.pathBox,matrix);
          return actual.every((x,j)=>Math.abs(x-reference[j])<1e-4);
        }).map(d=>d.node));
        if (owners.size === 1) source = {...source,owner:[...owners][0]};
      }
      if (source?.owner && paint.op !== 'drawImage') {
        const prior = instanceProbe.bindings.get(paint.livePaint);
        const owner = aliases?.[source.owner] ?? source.owner;
        if (prior !== undefined && prior !== owner)
          return {status:'unobserved',reason:'live-paint-owner-changed',index:i,prior,owner:source.owner};
        if (source.sourcePaint) {
          const key = source.owner+'|'+source.sourcePaint;
          if (handles.has(key) && handles.get(key)!==paint.livePaint)
            return {status:'unobserved',reason:'ambiguous-live-instance',index:i};
          handles.set(key,paint.livePaint);
        }
        instanceProbe.bindings.set(paint.livePaint,owner);
        livePaints[paint.livePaint]=source.owner;
      }
    }
    const verified = Boolean(source);
    if (verified) identified++;
    if (verified && source.owner) instancePaints++;
    else {
      const reason = verified ? 'unresolved-instance' : paint.gradient ? 'unverified-gradient' : paint.op;
      unknown[reason] = (unknown[reason] ?? 0) + 1;
      if (examples.length < 4) examples.push({index:i,op:paint.op,
        original:paint.color,tagged:probe.color,opacity:paint.opacity,
        ...(verified && {template:source.template,sourcePaint:source.sourcePaint,matrix:paint.transform,
          blend:paint.blend,gradient:paint.gradient,pathBox:paint.pathBox})});
    }
    addRun(reference, verified ? source.owner ?? null : null);
    addRun(templates, verified ? source.template : null);
  }
  for (const draw of trace) {
    addRun(sdk, draw.node);
    addRun(sdkTemplates, draw.node.split('::').at(-1));
  }
  const allInstances = original.length > 0 && instancePaints === original.length;
  const matched = reference.length === sdk.length && reference.every((id, i) => sdk[i] === id);
  return {
    status: allInstances ? (matched ? 'complete' : 'different') : identified ? 'partial' : 'unobserved',
    paints: original.length, templatePaints: identified, instancePaints, unknown, examples,
    ...(instanceProbe && {livePaints}),
    reference, sdk, relative: compareCommonOrder(reference, sdk),
    templateRelative: compareCommonOrder(templates, sdkTemplates),
  };
}

// The digits come from independent renders of the same frame. Each replaces
// only the paint blend enum; animation- or model-driven colors remain live.
const modes = ['screen','overlay','darken','lighten','color-dodge','color-burn','hard-light',
  'soft-light','difference','exclusion','multiply','hue','saturation','color','luminosity'];
function blendIdentity(index, paint, {captures,owners}) {
  let id = 0, place = 1, changed = false;
  for (const frame of captures) {
    const p = frame?.[index];
    if (!p || p.livePaint !== paint.livePaint || p.op !== paint.op || p.opacity !== paint.opacity || p.color !== paint.color ||
        JSON.stringify(p.gradient) !== JSON.stringify(paint.gradient) ||
        JSON.stringify(p.transform) !== JSON.stringify(paint.transform)) return null;
    const digit = modes.indexOf(p.blend);
    if (digit < 0) return null;
    changed ||= p.blend!==paint.blend;
    id += digit * place;
    place *= modes.length;
  }
  return changed ? owners[id] : null;
}

function identifyPaint(paint, probe, colors) {
  const identify = (before, after) => {
    const a = colorChannels(before), b = colorChannels(after), source = colors[b.rgb];
    return source && a.rgb !== b.rgb && source.original === a.rgb && a.alpha === b.alpha ? source : null;
  };
  if (!paint.gradient && !probe.gradient) {
    const source = identify(paint.color, probe.color);
    return source?.gradient ? null : source;
  }
  const a = paint.gradient, b = probe.gradient;
  if (!a || !b || a.kind !== b.kind || JSON.stringify(a.coordinates) !== JSON.stringify(b.coordinates) ||
      !a.stops.length || a.stops.length !== b.stops.length) return null;
  let owner;
  for (const [i, stop] of a.stops.entries()) {
    const other = b.stops[i], source = identify(stop.color, other.color);
    if (stop.offset !== other.offset || !source?.gradient || (owner && source.gradient !== owner.gradient))
      return null;
    owner = source;
  }
  return owner;
}
