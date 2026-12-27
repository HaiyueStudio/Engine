const boneTypes = new Set(['Bone','RootBone']);

export function attachBoneConstraints(slots) {
  const chains = new Map();
  const depth = bone=>{
    const seen=new Set();
    while(boneTypes.has(bone?.sourceName)&&!seen.has(bone)){seen.add(bone);bone=slots.get(bone.fields.parentId);}
    return seen.size;
  };
  const groups = new Map();
  const owners = new Map();
  const constraints = [...slots.values()].filter(entry=>entry.sourceName.endsWith('Constraint'));
  for(const constraint of constraints){
    let bone=slots.get(constraint.fields.parentId);
    if(!boneTypes.has(bone?.sourceName))continue;
    const count=constraint.sourceName==='IKConstraint'?constraint.fields.parentBoneCount??0:0;
    const chain=[];
    while(boneTypes.has(bone?.sourceName) && !chain.includes(bone)){
      chain.push(bone);
      if(chain.length>count)break;
      bone=slots.get(bone.fields.parentId);
    }
    const group=new Set([constraint]);
    for(const member of chain){
      const existing=owners.get(member);
      if(existing)for(const c of groups.get(existing))group.add(c);
    }
    for(const c of group)groups.set(c,group);
    for(const member of chain)owners.set(member,constraint);
    chains.set(constraint,chain);
  }
  for(const group of new Set(groups.values())){
    const program=[];
    // Ancestors update before their children. Constraints owned by the same bone
    // run in authored component order, including when a later one has partial strength.
    const ordered=[...group].sort((a,b)=>depth(chains.get(a)[0])-depth(chains.get(b)[0]) || a.componentIndex-b.componentIndex);
    for(const c of ordered){
      const chain=chains.get(c), tip=chain[0], root=chain.at(-1), target=slots.get(c.fields.targetId);
      const count=c.fields.parentBoneCount??0, strength=c.fields.strength??1;
      if(c.sourceName!=='IKConstraint'||c.liveFields||!Number.isSafeInteger(count)||count<0||
          target?.sourceName!=='Node'||target.nodeEligible===false||!(strength>=0&&strength<=1)||
          chain.some(b=>b.liveFields||b.nodeEligible===false||(b.fields.scaleX??1)!==1||(b.fields.scaleY??1)!==1)||
          (chain.length>1&&chain.some(b=>!(b.fields.length>0))))break;
      // Targets may be siblings of the chain root or belong to an ancestor coordinate space.
      let ancestor=root;
      const seen=new Set();
      while(ancestor && !seen.has(ancestor) && ancestor.fields.parentId!==target.fields.parentId){
        seen.add(ancestor);ancestor=slots.get(ancestor.fields.parentId);
      }
      if(!ancestor||seen.has(ancestor)||constraints.some(k=>k.fields.parentId===target.componentIndex))break;
      program.push({root:root.objectId,target:target.objectId,strength,...chain.length>1&&{invert:c.fields.invertDirection===true},
        ...chain.length===2&&{child:tip.objectId,lengths:[root.fields.length,tip.fields.length]},
        ...chain.length>2&&{chain:chain.slice().reverse().map(b=>({id:b.objectId,length:b.fields.length}))}});
    }
    if(program.length!==group.size)continue;
    const root=chains.get(ordered[0]).at(-1);
    if(program.length===1 && root.fields.parentId===slots.get(ordered[0].fields.targetId).fields.parentId){
      const {root:id,...aim}=program[0];root.boneAim=aim;
    }else root.boneAimProgram=program;
    for(const c of group)c.projectedAim=true;
  }
}
