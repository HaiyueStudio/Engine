import {riveWriter} from './authored-control.mjs';
export function weightedPath(nested=false,curved=false) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Skin',width:96,height:96,styleId:18,defaultStateMachineId:0});
  record('RootBone',{parentId:0,name:'Left',x:12,length:18});
  if (nested) record('Bone',{parentId:1,name:'Elbow',length:8});
  else record('RootBone',{parentId:0,name:'Right',x:30,length:8});
  record('Shape',{parentId:0});
  record('PointsPath',{parentId:3,isClosed:true});
  record('Skin',{parentId:4});
  record('Tendon',{parentId:5,boneId:1,tx:12});
  record('Tendon',{parentId:5,boneId:2,tx:30});
  for(const [i,[x,y]] of [[16,24],[48,24],[48,56],[16,56]].entries()) {
    const cubic=curved && i===1;
    record(cubic?'CubicDetachedVertex':'StraightVertex',{parentId:4,x,y,...(cubic && {inDistance:9,inRotation:Math.PI,outDistance:9,outRotation:0})});
    record(cubic?'CubicWeight':'Weight',{parentId:8+i*2,...(cubic && {inIndices:1,outIndices:2}),indices:x===16?1:513,values:x===16?255:85+170*256});
  }
  record('Fill',{parentId:3});
  record('SolidColor',{parentId:16,colorValue:0xff00ff00});
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Stretch',fps:60,duration:60});
  record('KeyedObject',{objectId:2});
  record('KeyedProperty',{propertyKey:nested ? 15 : 90});
  record('KeyFrameDouble',{value:nested ? 0 : 30,interpolationType:1});
  record('KeyFrameDouble',{frame:60,value:nested ? 0.35 : 54});
  record('StateMachine',{name:'Pose'});record('StateMachineLayer');
  record('EntryState');record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});
  record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}
