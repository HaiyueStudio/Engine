// Rive builds draw-target dependencies in component order, then traverses
// the resulting drawable list backwards to paint. Work in painter order here.
export function drawRulePlan(scope, draws, parents) {
  const rules = scope.filter(n => n.sourceName === 'DrawRules');
  if (!rules.length) return;
  const byOwner = new Map(rules.map(n => [n.fields.parentId,n]));
  const byId = new Map(scope.map(n => [n.objectId,n]));
  const hosts = new Map(), selected = new Map();
  const targets = scope.filter(n => n.sourceName === 'DrawTarget');
  for (const draw of draws) {
    for (let n=draw; n; n=byId.get(parents.get(n.objectId))) {
      const rule=byOwner.get(n.componentIndex);
      if (rule) { hosts.set(draw,rule); break; }
    }
  }
  const anchors = new Map(draws.map(n => [n.componentIndex,n]));
  const children = Map.groupBy(targets,t=>t.fields.parentId);
  const ordered=[], visited=new Set(), visiting=new Set();
  function visit(t) {
    if (visited.has(t)) return;
    if (visiting.has(t)) throw Error('Cycle in Rive draw-target dependencies');
    visiting.add(t);
    const owner=hosts.get(anchors.get(t.fields.drawableId));
    for (const dependency of children.get(owner?.componentIndex) ?? []) visit(dependency);
    visiting.delete(t); visited.add(t); ordered.push(t);
  }
  for (const target of targets.toReversed()) visit(target);
  for (const rule of rules) selected.set(rule,rule.fields.drawTargetId);
  const valid = ordered.filter(t=>anchors.has(t.fields.drawableId));
  const validIds = new Set(valid.map(t=>t.componentIndex));
  const descriptor = {
    draws:draws.map(d=>({id:d.objectId, rule:hosts.get(d)?.objectId ?? ''})),
    rules:rules.map(r=>({id:r.objectId,initial:r.fields.drawTargetId ?? 0xffffffff})),
    targets:valid.map(t=>({id:t.componentIndex,anchor:anchors.get(t.fields.drawableId).objectId,before:t.fields.placementValue===1})),
  };
  return {rules, descriptor, order(values=selected) {
    const moved=new Map(), stack=[];
    for (const draw of draws) {
      const id=values.get(hosts.get(draw));
      if (id===undefined || !validIds.has(id)) stack.push(draw);
      else {
        if (!moved.has(id)) moved.set(id,[]);
        moved.get(id).push(draw);
      }
    }
    for (const target of ordered) {
      const batch=moved.get(target.componentIndex);
      if (!batch) continue;
      const i=stack.indexOf(anchors.get(target.fields.drawableId));
      if (i<0) throw Error('Unresolved Rive draw-target anchor');
      stack.splice(i+(target.fields.placementValue===1?0:1),0,...batch);
    }
    return stack;
  }};
}
