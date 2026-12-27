import {riveWriter} from './authored-control.mjs';

export function boneChain(aim) {
  const shared=['shared','shared-reversed','shared-ancestor','shared-tip'].includes(aim);
  const {record,bytes} = riveWriter();
  record('Backboard');
  record('Artboard',{name:'Rig',width:96,height:96,styleId:shared?11:aim?9:7,defaultStateMachineId:0});
  record('RootBone',{name:'Shoulder',parentId:0,x:12,y:14,length:16});
  record('Bone',{name:'Elbow',parentId:1,length:8});
  record('Shape',{parentId:2,x:6});
  record('Rectangle',{parentId:3,width:6,height:6});
  record('Fill',{parentId:3});
  record('SolidColor',{parentId:5,colorValue:0xff00ff00});
  if (aim) {
    record('Node',{name:'Target',parentId:0,x:28,y:30});
    const single=aim==='single'||aim==='shared-ancestor';
    const first={parentId:single?1:2,targetId:7,parentBoneCount:single?0:1,invertDirection:aim==='reverse',strength:aim==='partial'?.5:1};
    if(shared){
      record('Node',{name:'Second target',parentId:0,x:26,y:10});
      const second={parentId:2,targetId:8,parentBoneCount:aim==='shared-tip'?0:1,invertDirection:true,strength:.45};
      for(const c of aim==='shared-reversed'?[second,first]:[first,second])record('IKConstraint',c);
    }else record('IKConstraint',first);
  }
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Reach',fps:60,duration:60});
  if (aim) {
    record('KeyedObject',{objectId:7});
    record('KeyedProperty',{propertyKey:13});
    record('KeyFrameDouble',{value:28,interpolationType:1});
    record('KeyFrameDouble',{frame:60,value:46});
    if(shared){
      record('KeyedObject',{objectId:8});record('KeyedProperty',{propertyKey:14});
      record('KeyFrameDouble',{value:10,interpolationType:1});record('KeyFrameDouble',{frame:60,value:22});
    }
  } else {
  record('KeyedObject',{objectId:1});
  record('KeyedProperty',{propertyKey:89});
  record('KeyFrameDouble',{value:16,interpolationType:1});
  record('KeyFrameDouble',{frame:60,value:48});
  record('KeyedProperty',{propertyKey:15});
  record('KeyFrameDouble',{value:0,interpolationType:1});
  record('KeyFrameDouble',{frame:60,value:Math.PI/2});
  }
  record('StateMachine',{name:'Pose'});
  record('StateMachineLayer');
  record('EntryState');
  record('StateTransition',{stateToId:1});
  record('AnimationState',{animationId:0});
  record('AnyState');
  record('ExitState');
  return Uint8Array.from(bytes);
}
