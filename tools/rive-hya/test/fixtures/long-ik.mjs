import {riveWriter} from './authored-control.mjs';

// The marker extends past the tip so that both position and rotation affect its pixels.
export function longIK(count,{invert=false,strength=1}={}){
  const {record,bytes}=riveWriter(), target=count+5;
  record('Backboard');
  record('Artboard',{name:'Rig',width:192,height:192,styleId:target+2,defaultStateMachineId:0});
  for(let i=0;i<count;i++)record(i?'Bone':'RootBone',{parentId:i,length:13-i,rotation:i%2?.22:-.13,
    ...!i&&{x:76,y:80}});
  record('Shape',{parentId:count,x:13-count+1});record('Rectangle',{parentId:count+1,width:9,height:4});
  record('Fill',{parentId:count+1});record('SolidColor',{parentId:count+3,colorValue:0xff00ff00});
  record('Node',{parentId:0,x:92,y:101});record('IKConstraint',{parentId:count,targetId:target,
    parentBoneCount:count-1,invertDirection:invert,strength});
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Reach',fps:60,duration:60});
  record('KeyedObject',{objectId:target});record('KeyedProperty',{propertyKey:13});
  record('KeyFrameDouble',{value:92,interpolationType:1});record('KeyFrameDouble',{frame:60,value:135});
  record('StateMachine',{name:'Pose'});record('StateMachineLayer');record('EntryState');
  record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}
