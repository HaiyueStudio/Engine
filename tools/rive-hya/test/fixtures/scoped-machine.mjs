import { riveWriter } from './authored-control.mjs';

export function timedChildInput(numeric=false) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Parent',width:96,height:40,defaultStateMachineId:0,styleId:7});
  for (let i=0;i<2;i++) {
    record('NestedArtboard',{parentId:0,x:i*44,artboardId:1});
    record('NestedStateMachine',{parentId:i*3+1,animationId:0});
    record(numeric?'NestedNumber':'NestedBool',{parentId:i*3+2,inputId:0});
  }
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Pulse',fps:8,duration:8,loopValue:1});
  record('KeyedObject',{objectId:3}); record('KeyedProperty',{propertyKey:numeric?239:238});
  for (const [frame,value] of [[0,false],[2,true],[6,false]]) {
    if(numeric) record('KeyFrameDouble',{frame,value:value?8:0,interpolationType:1});
    else record('KeyFrameBool',{frame,value});
  }
  record('StateMachine',{name:'Play'}); record('StateMachineLayer'); record('EntryState');
  record('StateTransition',{stateToId:1}); record('AnimationState',{animationId:0});
  record('ExitState');record('AnyState');
  record('Artboard',{name:'Child',width:40,height:40,defaultStateMachineId:0,styleId:5});
  record('Shape',{parentId:0,x:10,y:16}); record('Rectangle',{parentId:1,width:8,height:8});
  record('Fill',{parentId:1}); record('SolidColor',{parentId:3,colorValue:0xffee7755});
  record('LayoutComponentStyle',{parentId:0});
  for (const x of [10,28]) {
    record('LinearAnimation',{name:'At'+x,duration:8,fps:8});
    record('KeyedObject',{objectId:1});record('KeyedProperty',{propertyKey:13});record('KeyFrameDouble',{value:x});
  }
  record('StateMachine',{name:'Child machine'}); record(numeric?'StateMachineNumber':'StateMachineBool',{name:'on'});
  record('StateMachineLayer'); record('EntryState'); record('StateTransition',{stateToId:1});
  record('AnimationState',{animationId:0});record('StateTransition',{stateToId:2});
  record(numeric?'TransitionNumberCondition':'TransitionBoolCondition',numeric?{inputId:0,opValue:5,value:3}:{inputId:0});
  record('AnimationState',{animationId:1});record('StateTransition',{stateToId:1});
  record(numeric?'TransitionNumberCondition':'TransitionBoolCondition',numeric?{inputId:0,opValue:4,value:3}:{inputId:0,opValue:1});
  record('ExitState');record('AnyState');
  return Uint8Array.from(bytes);
}

export function scopedMachine(ancestorEnum = false, copyEnum = false, toggleConverter, writeChain) {
  const { record, bytes } = riveWriter();
  record('Backboard');
  if (toggleConverter !== undefined || writeChain) record('DataConverterBooleanNegate');
  if (writeChain) {
    record('DataConverterGroup');
    for (const converterId of [0, 0]) record('DataConverterGroupItem', {converterId});
    record('DataConverterGroup');
    for (const converterId of [1, 0]) record('DataConverterGroupItem', {converterId});
  }
  if (ancestorEnum) {
    record('DataEnumCustom', {name:'Drag mode'});
    for (const key of ['Idle','Dragging']) record('DataEnumValue', {key});
  }
  record('ViewModel', { name: 'Cell' });
  record('ViewModelPropertyBoolean', { name: 'on' });
  if (copyEnum) record('ViewModelPropertyEnumCustom', {name:'category',enumId:0});
  for (const name of ['Left cell', 'Right cell']) {
    record('ViewModelInstance', { viewModelId: 0, name });
    record('ViewModelInstanceBoolean', { propertyValue: false });
    if (copyEnum) record('ViewModelInstanceEnum', {viewModelPropertyId:1, propertyValue:name === 'Right cell' ? 1 : 0});
  }
  record('ViewModel', { name: 'Pair' });
  for (const name of ['left', 'right'])
    record('ViewModelPropertyViewModel', { name, viewModelReferenceId: 0 });
  if (ancestorEnum) record('ViewModelPropertyEnumCustom',{name:'on',enumId:0});
  record('ViewModelInstance', { name: 'Default', viewModelId: 1 });
  if (ancestorEnum) record('ViewModelInstanceEnum',{viewModelPropertyId:2,propertyValue:0});
  for (const i of [0, 1]) record('ViewModelInstanceViewModel', { viewModelPropertyId: i, propertyValue: i });
  record('Artboard', {
    name: 'Pair',
    width: 96,
    height: 40,
    styleId: 5,
    viewModelId: 1,
    defaultStateMachineId: 0,
  });
  for (const i of [0, 1]) {
    record('NestedArtboard', {
      name: 'Child ' + i,
      parentId: 0,
      artboardId: 1,
      x: i * 44,
      dataBindPathIds: [1, i],
    });
    record('NestedStateMachine', { parentId: 1 + i * 2, animationId: 0 });
  }
  record('LayoutComponentStyle', { parentId: 0 });
  const machine = (name) => {
    record('StateMachine', { name });
    record('StateMachineLayer');
    record('EntryState');
    record('StateTransition', { stateToId: 1 });
    record('AnimationState', { animationId: 0 });
  };
  record('LinearAnimation', { name: 'Idle', fps: 60, duration: 60 });
  machine('Pair machine');
  record('ExitState');
  record('AnyState');
  record('Artboard', {
    name: 'Cell',
    width: 40,
    height: 40,
    viewModelId: 0,
    defaultStateMachineId: 0,
    styleId: 5,
  });
  record('Shape', { parentId: 0, x: 10, y: 14 });
  record('Rectangle', { parentId: 1, width: 8, height: 8 });
  record('Fill', { parentId: 1 });
  record('SolidColor', { parentId: 3, colorValue: 0xffee7755 });
  record('LayoutComponentStyle', { parentId: 0 });
  for (const x of [10, 26]) {
    record('LinearAnimation', { name: 'At' + x, fps: 60, duration: 60 });
    record('KeyedObject', { objectId: 1 });
    record('KeyedProperty', { propertyKey: 13 });
    record('KeyFrameDouble', { value: x });
  }
  machine('Switch');
  record('StateTransition', { stateToId: 2 });
  record('TransitionViewModelCondition', { opValue: 0 });
  record(ancestorEnum ? 'BindablePropertyEnum' : 'BindablePropertyBoolean');
  record('DataBindContext', { propertyKey: ancestorEnum ? 637 : 634, sourcePathIds: ancestorEnum ? [1, 2] : [0, 0] });
  record('TransitionPropertyViewModelComparator');
  record(ancestorEnum ? 'TransitionValueEnumComparator' : 'TransitionValueBooleanComparator', {value:ancestorEnum ? 1 : true});
  record('AnimationState', { animationId: 1 });
  record('ExitState');
  record('AnyState');
  record('StateMachineListenerSingle', { targetId: 1, listenerTypeValue: 2 });
  record(ancestorEnum ? 'BindablePropertyEnum' : 'BindablePropertyBoolean', {propertyValue:ancestorEnum ? 1 : !writeChain});
  record('DataBindContext', { propertyKey: ancestorEnum ? 637 : 634, sourcePathIds: ancestorEnum ? [1, 2] : [0, 0], flags: 1, ...(writeChain && {converterId:writeChain}) });
  if (copyEnum) record('DataBindContext', {propertyKey:637, sourcePathIds:[0,1]});
  if (toggleConverter !== undefined)
    record('DataBindContext', {propertyKey:634,sourcePathIds:[0,0],converterId:toggleConverter});
  record('ListenerViewModelChange');
  if (toggleConverter !== undefined) {
    // Incomplete sibling animation must stay diagnostic, not disable the valid listener.
    record('StateMachineLayer', {name:'No entry'});
    record('AnyState');
  }
  return Uint8Array.from(bytes);
}
