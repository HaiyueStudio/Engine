// Match the reference's 0.1 document-unit contour tolerance. Chords measure
// distance; position and orientation are evaluated on the original curve.
const f32=Math.fround;
function cubicPoint(p,t) {
  return [0,1].map(i=>{
    const a=f32(f32(p[3][i]+f32(3*f32(p[1][i]-p[2][i])))-p[0][i]);
    const b=f32(3*f32(f32(p[2][i]-2*p[1][i])+p[0][i]));
    const c=f32(3*f32(p[1][i]-p[0][i]));
    return f32(f32(f32(f32(f32(f32(a*t)+b)*t)+c)*t)+p[0][i]);
  });
}
function cubicTangent(p,t) {
  const u=1-t;
  const d=[0,1].map(i=>u*u*(p[1][i]-p[0][i])+2*u*t*(p[2][i]-p[1][i])+t*t*(p[3][i]-p[2][i]));
  if (d[0] || d[1]) return d;
  const series=t===1?p.toReversed():p;
  const other=series.find(q=>q[0]!==series[0][0] || q[1]!==series[0][1]);
  return other?[0,1].map(i=>(other[i]-series[0][i])*(t===1?-1:1)):[1,0];
}
export function measurePath({points,commands,closed},fields,normalized=false) {
  points=points.map(p=>p.map(f32));
  const segments=[]; let length=0,index=1,from=points[0];
  for(const op of commands.slice(1)){
    const cubic=op==='C', target=op==='Z'?points[0]:points[index+(cubic?2:0)];
    const curve=cubic?[from,points[index],points[index+1],target]:undefined;
    const curvature=curve?Math.max(...[0,1].map(i=>Math.hypot(...[0,1].map(axis=>curve[i][axis]-2*curve[i+1][axis]+curve[i+2][axis])))):0;
    const count=cubic?Math.min(100,Math.max(1,Math.ceil(Math.sqrt(7.5*curvature)))):1;
    let prev=from,t=0;
    const dt=f32(1/count);
    for(let k=1;k<=count;k++){
      const t0=t;t=k===count?1:f32(t+dt);
      const next=curve && k<count?cubicPoint(curve,t):target;
      const dx=f32(next[0]-prev[0]),dy=f32(next[1]-prev[1]),step=f32(Math.sqrt(f32(f32(dx*dx)+f32(dy*dy))));
      const end=f32(length+step);
      if(end>length){segments.push({a:prev,start:length,end,x:dx/step,y:dy/step,curve,t0,t1:t});length=end;}
      prev=next;
    }
    index+=cubic?3:op==='L'?1:0;
    from=target;
  }
  if(!length)return;
  const bound=x=>Math.max(0,Math.min(1,x));
  const a=bound(Math.min(fields.start??0,fields.end??1)),b=bound(Math.max(fields.start??0,fields.end??1));
  const off=((fields.offset??0)%1+1)%1;
  return (x,y)=>{
    if(normalized)x=Math.min(1,Math.max(0,x))*length;
    const valid=(b-a)*length,wrap=closed && b-a===1;
    const clamped=wrap?x:Math.max(0,Math.min(valid,x)),extra=x-clamped;
    const pct=f32(f32(a+off)+f32(clamped/length));
    let fraction=pct%1;if(fraction<0)fraction=f32(fraction+1);
    if(pct!==0 && fraction===0)fraction=1;
    const s=f32(fraction*length);
    let lo=0,hi=segments.length-1;
    while(lo<hi){const mid=(lo+hi)>>>1;if(s<=segments[mid].end)hi=mid;else lo=mid+1;}
    const line=segments[lo],step=s-line.start;
    let px=line.a[0]+line.x*step,py=line.a[1]+line.y*step,dx=line.x,dy=line.y;
    if(line.curve){
      const t=f32(line.t0+f32(f32(line.t1-line.t0)*f32(step/f32(line.end-line.start))));
      [px,py]=cubicPoint(line.curve,t);
      [dx,dy]=cubicTangent(line.curve,t);
      const norm=Math.hypot(dx,dy);dx/=norm;dy/=norm;
    }
    return {x:px+dx*extra-(fields.radial?dy*y:0),
      y:py+dy*extra+(fields.radial?dx*y:y),angle:fields.orient===false?0:Math.atan2(dy,dx),
      strength:bound(fields.strength??1)};
  };
}

// Glyph positions are in 2048/em font units, y up. Rive applies the group
// in document units, y down, about the midpoint of the glyph advance.
export function transformGlyphRun(plan,size,groups,children,run,pathFor,tracking=0) {
  if (!groups.length) return plan;
  const scale=size/2048, chars=Array.from(plan.text);
  const charAt=new Map(); let offset=0;
  chars.forEach((ch,i)=>{charAt.set(offset,i);offset+=ch.length;});
  charAt.set(offset,chars.length);
  const boundaries=[...new Set(plan.positions.map(p=>p[4]))].sort((a,b)=>a-b);
  const ends=new Map(boundaries.map((k,i)=>[k,boundaries[i+1]??offset]));
  const resolved=[];
  for (const group of groups) {
    const owned=children(group),ranges=owned.filter(r=>r.sourceName!=='TextFollowPathModifier'), f=group.fields;
    const follow=owned.filter(r=>r.sourceName==='TextFollowPathModifier');
    const route=follow.length===1 && !follow[0].liveFields && pathFor?.(follow[0]);
    if (follow.length && !route) return;
    const path=route && measurePath(route,follow[0].fields);
    if ((group.liveFields && !group.opacityKeysOnly) || ((f.modifierFlags??0)&~125) || ranges.some(r=>r.sourceName!=='TextModifierRange' ||
        r.liveFields || children(r).length || (r.fields.unitsValue??0)!==0)) return;
    const coverage=new Float32Array(chars.length);
    for (const {fields:r} of ranges) {
      if (r.runId!==undefined && r.runId!==0xffffffff && r.runId!==run.componentIndex) continue;
      const unit=r.typeValue===1?1:chars.length;
      const index=(v)=>(v+(r.offset??0))*unit;
      const a=index(r.modifyFrom??0), b=index(r.modifyTo??1), c=index(r.falloffFrom??0), d=index(r.falloffTo??1);
      for(let i=0;i<coverage.length;i++){
        const t=i+.5;
        const v=(r.strength??1)*(t<a||t>b?0:t<c?(t-a)/(c-a):t>d?(b-t)/(b-d):1);
        const old=coverage[i];
        const value=[old+v,old-v,old*v,Math.min(old,v),Math.max(old,v),Math.abs(old-v)][r.modeValue??0];
        if(value===undefined) return;
        coverage[i]=r.clamp?Math.max(0,Math.min(1,value)):value;
      }
    }
    const opacity=(f.modifierFlags&32)?{source:group.objectId,base:f.opacity??1,invert:!!(f.modifierFlags&64),weights:[]}:undefined;
    resolved.push({f,coverage,path,opacity});
  }
  const paths=[],positions=[],dictionary=new Map();
  let commands=0,pen=0;
  for(const [id,advance,dx,dy,cluster] of plan.positions){
    const a=charAt.get(cluster),b=charAt.get(ends.get(cluster));
    if(a===undefined||b===undefined||a>=b)return;
    const transforms=[];
    for(const {f,coverage,path,opacity} of resolved){
      let amount=0;
      for(let i=a;i<b;i++)amount+=coverage[i];
      amount/=(b-a);
      opacity?.weights.push(amount);
      const flags=f.modifierFlags??0;
      if(!amount || (!(flags&28) && !path))continue;
      let rot=flags&8?(f.rotation??0)*amount:0;
      const sx=flags&16?1+((f.scaleX??1)-1)*amount:1,sy=flags&16?1+((f.scaleY??1)-1)*amount:1;
      let tx=flags&4?(f.x??0)*amount/scale:0,ty=flags&4?(f.y??0)*amount/scale:0;
      if(path){
        const center=pen+advance*scale/2,baseline=plan.ascender*scale;
        const p=path(center+(flags&4?f.x??0:0),flags&4?f.y??0:0);
        tx=(p.x-center)*p.strength*amount/scale;ty=(p.y-baseline)*p.strength*amount/scale;
        rot+=p.angle*p.strength*amount;
      }
      transforms.push([Math.cos(rot)*sx,Math.sin(rot)*sx,-Math.sin(rot)*sy,Math.cos(rot)*sy,tx,ty,
        advance/2-(flags&1?(f.originX??0)/scale:0),flags&1?-(f.originY??0)/scale:0]);
    }
    const key=JSON.stringify([id,transforms]);let pathId=dictionary.get(key);
    if(pathId===undefined){
      if((commands+=plan.paths[id].length)>8192)return;
      pathId=paths.length;dictionary.set(key,pathId);
      paths.push(plan.paths[id].map(([op,...coords])=>{
        for(let i=0;i<coords.length;i+=2){
          let x=coords[i],y=-coords[i+1];
          for(const [xx,yx,xy,yy,tx,ty,cx,cy] of transforms){
            // Compose in document space before applying the font-unit point, as Mat2D does.
            const f=Math.fround;
            const ax=f(xx),ay=f(yx),bx=f(xy),by=f(yy);
            const mix=(a,b,c,d)=>f(f(a*b)+f(c*d));
            const originX=f(f((cx+tx)*scale)-mix(ax,f(cx*scale),bx,f(cy*scale)));
            const originY=f(f((cy+ty)*scale)-mix(ay,f(cx*scale),by,f(cy*scale)));
            const px=f(x*scale),py=f(y*scale);
            x=f(mix(ax,px,bx,py)+originX)/scale;y=f(mix(ay,px,by,py)+originY)/scale;
          }
          coords[i]=x;coords[i+1]=-y;
        }
        return [op,...coords];
      }));
    }
    positions.push([pathId,advance,dx,dy,cluster]);
    pen+=advance*scale+tracking;
  }
  const opacityGroups=resolved.flatMap(g=>g.opacity?[g.opacity]:[]);
  return {...plan,paths,positions,transformedInk:resolved.some(g=>g.path || (g.f.modifierFlags&28)),
    ...(opacityGroups.length && {opacityGroups})};
}
