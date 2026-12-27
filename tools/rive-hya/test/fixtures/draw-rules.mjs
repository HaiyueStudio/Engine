import {riveWriter} from './authored-control.mjs';

export function drawRulesFixture() {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Stack',width:64,height:48,styleId:1,defaultStateMachineId:0});
  record('LayoutComponentStyle',{parentId:0});
  function shape(index,x,color) {
    record('Shape',{parentId:0,x,y:24});
    record('Rectangle',{parentId:index,width:32,height:32});
    record('Fill',{parentId:index});
    record('SolidColor',{parentId:index+2,colorValue:color});
  }
  shape(2,24,0xff00ff00);
  shape(6,40,0xffff0000);
  record('DrawRules',{parentId:2,drawTargetId:11});
  record('DrawTarget',{parentId:10,drawableId:6,placementValue:0});
  record('DrawTarget',{parentId:10,drawableId:6,placementValue:1});
  record('LinearAnimation',{name:'Reorder',fps:60,duration:60});
  record('KeyedObject',{objectId:10});
  record('KeyedProperty',{propertyKey:121});
  record('KeyFrameId',{value:11});
  record('KeyFrameId',{frame:20,value:12});
  record('KeyFrameId',{frame:40,value:11});
  record('StateMachine',{name:'StackMachine'});
  record('StateMachineLayer');
  record('EntryState');
  record('StateTransition',{stateToId:1});
  record('AnimationState',{animationId:0});
  record('AnyState');
  record('ExitState');
  return Uint8Array.from(bytes);
}

export function animatedMasksFixture() {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Masks',width:64,height:48,styleId:1,defaultStateMachineId:0});
  record('LayoutComponentStyle',{parentId:0});
  record('Node',{parentId:0,x:30,y:24}); // moving mask, outer contour and hole
  record('Shape',{parentId:2});
  record('Rectangle',{parentId:3,width:36,height:32});
  record('Rectangle',{parentId:3,width:12,height:12});
  record('Shape',{parentId:0,x:32,y:24});
  record('Rectangle',{parentId:6,width:32,height:40});
  record('Shape',{parentId:0,x:32,y:24});
  record('Rectangle',{parentId:8,width:64,height:48});
  record('Fill',{parentId:8});
  record('SolidColor',{parentId:10,colorValue:0xff33ff88});
  record('ClippingShape',{parentId:8,sourceId:2,fillRule:1});
  record('ClippingShape',{parentId:8,sourceId:6});
  record('LinearAnimation',{name:'Slide',fps:60,duration:60});
  record('KeyedObject',{objectId:2});
  record('KeyedProperty',{propertyKey:13});
  record('KeyFrameDouble',{value:24,interpolationType:1});
  record('KeyFrameDouble',{frame:60,value:40});
  record('StateMachine',{name:'Slide'});
  record('StateMachineLayer');
  record('EntryState');
  record('StateTransition',{stateToId:1});
  record('AnimationState',{animationId:0});
  record('AnyState');
  record('ExitState');
  return Uint8Array.from(bytes);
}
