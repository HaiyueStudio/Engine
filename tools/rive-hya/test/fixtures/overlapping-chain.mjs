import {riveWriter} from './authored-control.mjs';

export function overlappingChain(){
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Rig',width:96,height:96,styleId:12,defaultStateMachineId:0});
  record('RootBone',{parentId:0,x:20,y:24,length:16});
  record('Bone',{parentId:1,length:12});
  record('Bone',{parentId:2,length:8});
  record('Shape',{parentId:3,x:6});record('Rectangle',{parentId:4,width:6,height:6});
  record('Fill',{parentId:4});record('SolidColor',{parentId:6,colorValue:0xff00ff00});
  record('Node',{parentId:0,x:38,y:42});
  record('Node',{parentId:0,x:52,y:32});
  // The descendant's record appears first. Its target is in artboard space.
  record('IKConstraint',{parentId:3,targetId:9,parentBoneCount:1,strength:.6,invertDirection:true});
  record('IKConstraint',{parentId:2,targetId:8,parentBoneCount:1});
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Reach',fps:60,duration:60});
  record('KeyedObject',{objectId:8});record('KeyedProperty',{propertyKey:13});
  record('KeyFrameDouble',{value:38,interpolationType:1});record('KeyFrameDouble',{frame:60,value:48});
  record('StateMachine',{name:'Pose'});record('StateMachineLayer');record('EntryState');
  record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}