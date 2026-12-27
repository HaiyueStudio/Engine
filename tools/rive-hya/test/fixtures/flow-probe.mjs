import { riveWriter } from './authored-control.mjs';
export function flowProbe(resize = false) {
  const { record, bytes } = riveWriter();
  record('Backboard');
  record('ViewModel', { name: 'Sizing' });
  record('ViewModelPropertyNumber', { name: 'Width' });
  record('ViewModelInstance', { name: 'Default', viewModelId: 0 });
  record('ViewModelInstanceNumber', { parentId: 0, viewModelPropertyId: 0, propertyValue: 32 });
  record('Artboard', { name: 'Panel', width: 200, height: 80, viewModelId: 0, styleId: 1 });
  record('LayoutComponentStyle', { parentId: 0, flexDirectionValue: 2 });
  record('LayoutComponent', { name: 'First', parentId: 0, width: 32, height: 40, styleId: 3 });
  record('DataBindContext', { propertyKey: 7, sourcePathIds: [0, 0] });
  record('LayoutComponentStyle', { parentId: 2 });
  record('LayoutComponent', { name: 'Second', parentId: 0, width: 20, height: 20, styleId: 5 });
  if (resize) record('DataBindContext', { propertyKey: 7, sourcePathIds: [0, 0] });
  record('LayoutComponentStyle', { parentId: 4 });
  record('Shape', { name: 'Dot', parentId: 4, x: 8, y: 8 });
  record('Rectangle', { parentId: 6, width: 16, height: 16 });
  record('Fill', { parentId: 6 });
  record('SolidColor', { parentId: 8, colorValue: 0xff00ff00 });
  return Uint8Array.from(bytes);
}

export function percentProbe() {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Panel',width:200,height:80,styleId:1,defaultStateMachineId:0});
  record('LayoutComponentStyle',{parentId:0,flexDirectionValue:2});
  record('LayoutComponent',{parentId:0,width:20,height:40,styleId:3});
  record('LayoutComponentStyle',{parentId:2,widthUnitsValue:2});
  record('LayoutComponent',{parentId:0,width:20,height:20,styleId:5});
  record('LayoutComponentStyle',{parentId:4});
  record('Shape',{parentId:4,x:8,y:8});
  record('Rectangle',{parentId:6,width:16,height:16});
  record('Fill',{parentId:6});record('SolidColor',{parentId:8,colorValue:0xff00ff00});
  record('LinearAnimation',{name:'Shift',fps:60,duration:60});
  record('KeyedObject',{objectId:2});record('KeyedProperty',{propertyKey:7});
  record('KeyFrameDouble',{value:20,interpolationType:1});record('KeyFrameDouble',{frame:60,value:60});
  record('StateMachine',{name:'Pose'});record('StateMachineLayer');record('EntryState');
  record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}

export function gridProbe() {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Panel',width:200,height:80,styleId:1,defaultStateMachineId:0});
  record('LayoutComponentStyle',{parentId:0,layoutTypeValue:1});
  record('GridTrack',{parentId:0,collection:0,trackType:1,trackValue:32});
  record('GridTrack',{parentId:0,collection:1,trackType:1,trackValue:40});
  record('GridTrack',{parentId:0,collection:2,trackType:1,trackValue:20});
  record('LayoutComponent',{parentId:0,width:20,height:20,styleId:6});
  record('LayoutComponentStyle',{parentId:5});
  record('GridItemPlacement',{parentId:5,gridColumn:2,gridRow:1});
  record('Shape',{parentId:5,x:8,y:8});
  record('Rectangle',{parentId:8,width:16,height:16});
  record('Fill',{parentId:8});record('SolidColor',{parentId:10,colorValue:0xff00ff00});
  record('LinearAnimation',{name:'Shift',fps:60,duration:60});
  record('KeyedObject',{objectId:2});record('KeyedProperty',{propertyKey:1063});
  record('KeyFrameDouble',{value:32,interpolationType:1});record('KeyFrameDouble',{frame:60,value:64});
  record('KeyedObject',{objectId:7});record('KeyedProperty',{propertyKey:1047});
  for(const [frame,value] of [[0,2],[30,3],[60,1]])record('KeyFrameInt',{frame,value});
  record('StateMachine',{name:'Pose'});record('StateMachineLayer');record('EntryState');
  record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}
