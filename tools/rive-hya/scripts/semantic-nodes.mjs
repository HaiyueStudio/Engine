// Bit positions from SemanticDataBase. A gated false state is different from an absent state.
const gatedStates = [
  ['expandable', 'expanded', 0], ['selectable', 'selected', 1],
  ['checkable', 'checked', 2], ['toggleable', 'toggled', 4],
  ['requirable', 'required', 5], ['enablable', 'disabled', 6], ['focusable', 'focused', 7],
];
const literal = value => ({kind:'literal',value});

function staticState(traits = 0, flags = 0) {
  if (traits >>> 7 || flags >>> 14 || flags & (1 << 9)) return;
  const capabilities = {}, state = {};
  gatedStates.forEach(([capability, key, position], index) => {
    if (!(traits & (1 << index))) return;
    capabilities[capability] = true;
    if (key === 'checked') {
      const checked = (flags >>> 2) & 3;
      state.checked = literal(checked === 1);
      state.mixed = literal(checked >= 2);
    } else state[key] = literal(Boolean(flags & (1 << position)));
  });
  for (const [key, bit] of [['hidden',8],['readOnly',10],['modal',11],['obscured',12],['multiline',13]]) {
    if (flags & (1 << bit)) state[key] = literal(true);
  }
  return {...(Object.keys(capabilities).length && {capabilities}), ...(Object.keys(state).length && {state})};
}

// Static author-provided descriptions. Interactive roles also require an input owner.
export function lowerSemanticNodes(hierarchy,artifacts,coverage,ledger,warnings,interaction,editableTargets=new Set()) {
  const parents=hierarchy.parentNodeByObjectId;
  const obscuredTargets=new Set(hierarchy.entries.filter(e=>e.sourceName==='TextInput' && (e.fields.obscured || e.passwordInitial!==undefined)).map(e=>e.objectId));
  const roles=new Map([[7,'text'],[8,'image'],[9,'group'],[10,'list'],[11,'list-item'],[14,'dialog']]);
  const actionable = new Map([[1,'button'],[2,'link'],[3,'checkbox'],[4,'switch'],[5,'slider'],[17,'radio']]);
  const actionsByTarget = new Map();
  for (const l of interaction?.listeners ?? []) {
    if (l.event!=='semantic-action') continue;
    if (!actionsByTarget.has(l.target)) actionsByTarget.set(l.target,new Set());
    actionsByTarget.get(l.target).add(l.semanticAction);
  }
  const nodes=[], byTarget=new Map(), accepted=[];
  for (const entry of hierarchy.entries) {
    if (entry.sourceName!=='SemanticData' || entry.nodeEligible===false) continue;
    const f=entry.fields,target=parents.get(entry.objectId),actions=actionsByTarget.get(target);
    const role=(f.role===6 && editableTargets.has(target) ? 'textbox' : undefined) ??
      roles.get(f.role) ?? (actions && actionable.get(f.role));
    const metadata=staticState(f.traitFlags,f.stateFlags);
    const heading=f.headingLevel ?? 0;
    if (!target || !role || entry.liveFields || !f.label || !metadata ||
        (heading && (role!=='text' || !Number.isInteger(heading) || heading<1 || heading>6)) ||
        byTarget.has(target)) {
      warnings.push({objectId:entry.sourceObjectId,message:'Semantic node needs a supported static role, explicit label and independent target.'});
      continue;
    }
    const node={id:entry.objectId,target,role:heading ? 'heading' : role,label:literal(f.label),
      ...metadata,...(actions && {actions:[...actions]}),...(heading && {headingLevel:heading}),
      ...(f.value && !(f.stateFlags&4096) && !obscuredTargets.has(target) && {value:literal(f.value)}),...(f.hint && {hint:literal(f.hint)}),
      readingOrder:nodes.length,navigationOrder:nodes.length};
    nodes.push(node);
    byTarget.set(target,node);
    accepted.push(entry);
  }
  if (!nodes.length) return;
  for (const node of nodes) {
    const seen=new Set([node.target]);
    for (let p=parents.get(node.target);p && !seen.has(p);p=parents.get(p)) {
      if (byTarget.has(p)) {node.parent=byTarget.get(p).id;break;}
      seen.add(p);
    }
  }
  const byId=new Map(hierarchy.entries.map(e=>[e.objectId,e]));
  for (const node of nodes) {
    if (node.actions) node.target = 'rive-semantic/'+node.target;
    else {
      const owner=byId.get(node.target);
      if(owner) owner.semanticSize=['width','height'].map(key=>Math.max(0,owner.fields[key]??0));
    }
  }
  const id='rive-semantics',capability='semantics';
  artifacts.push({id,capability,representation:'native-semantic',document:{
    format:'haiyue-semantics',version:1,extension:'org.haiyue.semantics@1',nodes,reducedMotion:{mode:'ignore'}}});
  for (const n of accepted) coverage.set(n.sourceObjectId,{capability,artifactId:id});
  ledger.push({feature:'semantics.static-description',capability,artifactId:id,representation:'native-semantic',count:nodes.length});
}
