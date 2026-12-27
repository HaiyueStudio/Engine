const scalars = new Set(['boolean','integer','number','string','color','enum']);

function keys(player) {
  const core = player.document.parts.find(p=>p.id==='core')?.document;
  const rows = core?.nodes?.find(n=>n.extensions?.artboardIdentities)?.extensions.artboardIdentities;
  const result = new Map();
  if (Array.isArray(rows)) for (const row of rows) {
    if (typeof row?.id!=='string' || !Array.isArray(row.key) || result.has(row.id))
      throw Error('Invalid artboard instance identity');
    result.set(row.id, JSON.stringify(row.key));
  }
  return result;
}

function compatible(a,b,source,target) {
  if (!a || a.kind!==b.kind) return false;
  if (a.kind==='enum') {
    const values=(doc,id)=>doc.enums.find(e=>e.id===id)?.values;
    return a.enum===b.enum && JSON.stringify(values(source,a.enum))===JSON.stringify(values(target,b.enum));
  }
  if (a.kind==='model') return a.model===b.model;
  if (a.kind==='list') return compatible(a.item,b.item,source,target);
  return scalars.has(a.kind);
}

// Plan against committed values. All references in the destination must belong
// to its own document. Never share row handles, player leases, or trigger pulses.
export function copyModelValues(previous,next,stateful=false) {
  if (!previous.data || !next.data) return;
  const fromKeys=keys(previous), toKeys=keys(next);
  const updates=[];
  for (const target of next.document.parts) {
    if (target.extension!=='org.haiyue.data-binding@1') continue;
    const source=previous.document.parts.find(p=>p.id===target.id && p.extension===target.extension);
    if (!source) continue;
    const a=source.document,b=target.document;
    const index=doc=>new Map(doc.models.map(m=>[m.id,new Map(m.properties.map(p=>[p.id,p]))]));
    const oldModels=index(a),models=index(b);
    const oldIds=new Map(a.instances.map(i=>[i.id,i.model]));
    const newIds=new Map(b.instances.map(i=>[i.id,i.model]));
    const destinations=new Map();
    function key(i,ids) {
      if(stateful && i.scope==='default' && (ids===fromKeys?a:b).models[0]?.defaultInstance===i.id)
        return 'stateful-root';
      const stable=ids.get(i.id);
      return JSON.stringify([i.model,stable??null,stable?null:i.id]);
    }
    for(const i of b.instances) {
      const k=key(i,toKeys);
      if(destinations.has(k)) throw Error('Ambiguous artboard instance identity');
      destinations.set(k,i.id);
    }
    const remap=new Map();
    for(const i of a.instances) {
      const id=destinations.get(key(i,fromKeys));
      if(id!==undefined) remap.set(i.id,id);
    }
    const ref=id=>({part:target.id,id});
    const read=(id,name)=>previous.data.read(ref(id),[name]);
    for(const [old,id] of remap) {
      const model=oldIds.get(old);
      for(const [name,p] of models.get(newIds.get(id))) {
        const oldProperty=oldModels.get(model)?.get(name);
        if(!compatible(oldProperty,p,a,b)) continue;
        const value=read(old,name);
        const set=v=>updates.push(tx=>tx.set(ref(id),[name],v));
        if(value===null) {if(p.nullable)set(null);continue;}
        if(p.kind==='model') {
          if(remap.has(value)) set(remap.get(value));
        } else if(p.kind==='list' && p.item.kind==='model') {
          const order=[], live=[];
          let complete=true;
          for(const [index,item] of value.entries()) {
            if(remap.has(item)){order.push(remap.get(item));continue;}
            if(oldIds.has(item)){complete=false;break;}
            // Factory-created rows do not have authored ids. Recreate them
            // through the bounded list API, which validates capacity and fields.
            const fields=[];
            for(const [field,prop] of models.get(p.item.model)) {
              if(!scalars.has(prop.kind) || !compatible(oldModels.get(p.item.model)?.get(field),prop,a,b)) continue;
              const v=read(item,field);
              if(v!==null || prop.nullable)fields.push([field,v]);
            }
            live.push([index,Object.fromEntries(fields)]);
          }
          if(!complete)continue;
          set(order);
          for(const [index,fields] of live)updates.push(tx=>tx.insert(ref(id),[name],index,fields));
        } else set(value);
      }
    }
  }
  if(updates.length)next.data.run(tx=>{for(const update of updates)update(tx);});
}
