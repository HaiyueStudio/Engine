import { riveWriter } from './authored-control.mjs';

export function liveList(initial = [0, 1], interactive = false, rotated = false, dynamic = false, clipped = true, rack = false) {
  const { record, bytes } = riveWriter();
  record('Backboard');
  record('ViewModel', { name: rack ? 'Meter' : 'Item' });
  record('ViewModelPropertyNumber', { name: 'alpha' });
  if (dynamic) record('ViewModelPropertyColor', {name:'tint'});
  for (const [i, n] of (dynamic ? ['A','B'] : ['A','B','C']).entries()) {
    record('ViewModelInstance', { name: n, viewModelId: 0 });
    record('ViewModelInstanceNumber', { viewModelPropertyId: 0, propertyValue: (i + 1) / 3 });
    if (dynamic) record('ViewModelInstanceColor',{viewModelPropertyId:1,propertyValue:i ? 0xff0000ff : 0xffff0000});
  }
  record('ViewModel', { name: 'Root' });
  record('ViewModelPropertyList', { name: rack ? 'meters' : 'items' });
  if (dynamic) record('ViewModelPropertyNumber',{name:'picked'});
  record('ViewModelInstance', { name: 'Default', viewModelId: 1 });
  record('ViewModelInstanceList', { viewModelPropertyId: 0 });
  for (const i of initial) record('ViewModelInstanceListItem', { viewModelId: 0, viewModelInstanceId: i });
  if (dynamic) record('ViewModelInstanceNumber',{viewModelPropertyId:1,propertyValue:0});
  record('Artboard', { name: rack ? 'Meter rack' : 'Stage', width: 60, height: 60, viewModelId: 1, styleId: 3 });
  record('ArtboardComponentList', { parentId: 0 });
  record('DataBindContext', { propertyKey: 800, sourcePathIds: [1, 0] });
  record('ArtboardListMapRule', { parentId: 1, viewModelId: 0, artboardId: 1 });
  record('LayoutComponentStyle', { parentId: 0, ...(rack && {flexDirectionValue:0,gapVertical:2,...(rack === 'points' && {gapVerticalUnitsValue:1})}) });
  const machine = () => {
    record('LinearAnimation',{name:'Idle',fps:60,duration:60});
    record('StateMachine',{name:'Live'});
    record('StateMachineLayer');
    record('EntryState');
    record('StateTransition',{stateToId:1});
    record('AnimationState',{animationId:0});
    record('ExitState');
    record('AnyState');
  };
  if (interactive) machine();
  record('Artboard', { name: rack ? 'Readout' : 'Cell', width: rack ? 18 : 10, height: 10, ...(!clipped && {clip:false}), viewModelId: 0, styleId: 5,
    ...(interactive && {defaultStateMachineId:0}) });
  record('Shape', { parentId: 0, x: 5, y: 5, ...(rotated && {rotation:Math.PI/2}) });
  record('DataBindContext', { propertyKey: 18, sourcePathIds: [0, 0] });
  record('Rectangle', { parentId: 1, width: rack ? 6 : dynamic && !rotated ? 14 : 8, height: rotated ? 4 : 8 });
  record('Fill', { parentId: 1 });
  record('SolidColor', { parentId: 3, colorValue: 0xffffffff });
  if (dynamic) record('DataBindContext',{propertyKey:37,sourcePathIds:[0,1]});
  record('LayoutComponentStyle', { parentId: 0 });
  if (rack) {
    record('Shape',{parentId:0,x:13,y:5});
    record('Rectangle',{parentId:6,width:4,height:2});
    record('Fill',{parentId:6});
    record('SolidColor',{parentId:8,colorValue:0xff99aaaa});
  }
  if (interactive) {
    machine();
    for (const [event,alpha] of [[2,0.875],[4,0.625]]) {
      record('StateMachineListenerSingle',{targetId:1,listenerTypeValue:event});
      record('BindablePropertyNumber',{propertyValue:alpha});
      record('DataBindContext',{propertyKey:636,sourcePathIds:[0,0],flags:1});
      record('ListenerViewModelChange');
    }
    if (dynamic) {
      record('StateMachineListenerSingle',{targetId:1,listenerTypeValue:3});
      record('BindablePropertyNumber');
      record('DataBindContext',{propertyKey:636,sourcePathIds:[1,1],flags:1});
      record('DataBindContext',{propertyKey:636,sourcePathIds:[0,0]});
      record('ListenerViewModelChange');
    }
  }
  return Uint8Array.from(bytes);
}
