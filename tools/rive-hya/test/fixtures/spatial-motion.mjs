import {riveWriter} from './authored-control.mjs';

// One follower and one unpainted guide. The two players receive identical
// serialized constraints and must independently produce visible movement.
export function spatialMotion(follow) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Guide',width:96,height:96,styleId:8,defaultStateMachineId:0});
  record('Shape',{parentId:0,x:48,y:48});
  record('Rectangle',{parentId:1,width:48,height:48});
  record('Shape',{parentId:0,x:80,y:48});
  record('Rectangle',{parentId:3,width:8,height:6});
  record('Fill',{parentId:3});
  record('SolidColor',{parentId:5,colorValue:0xff00ff00});
  if(follow) record('FollowPathConstraint',{parentId:3,targetId:1,orient:true});
  else record('DistanceConstraint',{parentId:3,targetId:1,modeValue:2,distance:8});
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Move',fps:60,duration:60});
  record('KeyedObject',{objectId:7});
  record('KeyedProperty',{propertyKey:follow?363:177});
  record('KeyFrameDouble',{value:follow?0:8,interpolationType:1});
  record('KeyFrameDouble',{frame:60,value:follow?1:32});
  record('StateMachine',{name:'Pose'});record('StateMachineLayer');record('EntryState');
  record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});
  record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}

export function dualAxisMotion(collision=false){
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Guide',width:96,height:96,styleId:6,defaultStateMachineId:0});
  record('Shape',{parentId:0,x:48,y:48});
  record('Rectangle',{parentId:1,width:8,height:8});
  record('Fill',{parentId:1});record('SolidColor',{parentId:3,colorValue:0xff00ff00});
  record('Joystick',{parentId:0,xId:0,yId:1,joystickFlags:2});
  record('LayoutComponentStyle',{parentId:0});
  const line=(propertyKey,start,end)=>{
    record('KeyedProperty',{propertyKey});
    record('KeyFrameDouble',{value:start,interpolationType:1});
    record('KeyFrameDouble',{frame:60,value:end});
  };
  for(const [name,key] of [['Horizontal',13],['Vertical',14]]){
    record('LinearAnimation',{name,fps:60,duration:60});
    record('KeyedObject',{objectId:1});line(key,16,80);
    if(collision && key===14) line(13,80,16);
  }
  record('LinearAnimation',{name:'Both',fps:60,duration:60});
  record('KeyedObject',{objectId:5});if(!collision)line(299,-1,1);line(300,-.5,.5);if(collision)line(299,-1,1);
  record('StateMachine',{name:'Pose'});record('StateMachineLayer');record('EntryState');
  record('StateTransition',{stateToId:1});record('AnimationState',{animationId:2});
  record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}

export function paintMotion(mode) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Guide',width:96,height:96,styleId:9,defaultStateMachineId:0});
  for(const [id,size,color] of [[1,32,0xbfe43874],[5,80,0xff2896ce]]) {
    record('Shape',{parentId:0,x:48,y:48,...(id===1?{blendModeValue:mode}:{})});
    record('Rectangle',{parentId:id,width:size,height:size});
    record('Fill',{parentId:id});record('SolidColor',{parentId:id+2,colorValue:color});
  }
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Move',fps:60,duration:60});
  record('KeyedObject',{objectId:1});record('KeyedProperty',{propertyKey:13});
  record('KeyFrameDouble',{value:16,interpolationType:1});record('KeyFrameDouble',{frame:60,value:80});
  record('StateMachine',{name:'Pose'});record('StateMachineLayer');record('EntryState');
  record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});
  record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}
