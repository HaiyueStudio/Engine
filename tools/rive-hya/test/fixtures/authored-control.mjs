import { RIVE_OBJECTS, RIVE_PROPERTIES } from '../../dist/import/registry.js';

// This fixture is serialized first. The converter and both players get only its RIVE bytes.
export function authoredControl(names, { axis = 'x', positions = [16, 48, 76], size = 96, independentTarget = false, overlap = false, transitionDuration = 0 } = {}) {
  const { record, bytes } = riveWriter();
  record('Backboard');
  record('ViewModel', { name: names.model });
  record('ViewModelPropertyNumber', { name: names.property });
  record('ViewModelInstance', { name: names.instance, viewModelId: 0 });
  record('ViewModelInstanceNumber', { parentId: 0, viewModelPropertyId: 0, propertyValue: 1 });
  record('Artboard', {
    name: names.board,
    width: size,
    height: size,
    styleId: 9,
    viewModelId: 0,
    defaultStateMachineId: 0,
  });
  record('Shape', { name: names.actor, parentId: 0, x: 16, y: 16 });
  record('DataBindContext', { propertyKey: 18, sourcePathIds: [0, 0] });
  record('Rectangle', { parentId: 1, width: 12, height: 12 });
  record('Fill', { parentId: 1 });
  record('SolidColor', { parentId: 3, colorValue: 0xffffffff });
  // A stationary hit region remains accessible when the animated actor moves.
  record('Shape', { name: names.pad, parentId: 0, x: overlap ? 22 : size / 2, y: overlap ? 16 : size / 2 });
  record('Rectangle', { parentId: 5, width: 22, height: 22 });
  record('Fill', { parentId: 5 });
  record('SolidColor', { parentId: 7, colorValue: 0xff333333 });
  record('LayoutComponentStyle', { parentId: 0 });
  for (const [i, name] of names.animations.entries()) {
    record('LinearAnimation', { name, fps: 60, duration: 60 });
    record('KeyedObject', { objectId: independentTarget && i === 2 ? 5 : 1 });
    record('KeyedProperty', { propertyKey: axis === 'x' ? 13 : 14 });
    record('KeyFrameDouble', { interpolationType: 1, value: positions[i] });
    record('KeyFrameDouble', { frame: 60, value: positions[i] + (i === 0 || (independentTarget && i === 2) ? 12 : 0) });
  }
  record('StateMachine', { name: names.machine });
  record('StateMachineBool', { name: names.hover });
  record('StateMachineNumber', { name: names.level });
  record('StateMachineLayer', { name: names.layer });
  record('EntryState');
  record('StateTransition', { stateToId: 1 });
  record('AnimationState', { animationId: 0 });
  record('StateTransition', { stateToId: 2 });
  record('TransitionBoolCondition', { inputId: 0 });
  record('StateTransition', { stateToId: 3, ...(transitionDuration && {duration:transitionDuration}) });
  record('TransitionNumberCondition', { inputId: 1, opValue: 5, value: 5 });
  record('AnimationState', { animationId: 1 });
  record('StateTransition', { stateToId: 1 });
  record('TransitionBoolCondition', { inputId: 0, opValue: 1 });
  record('AnimationState', { animationId: 2 });
  record('StateTransition', { stateToId: 1 });
  record('TransitionNumberCondition', { inputId: 1, opValue: 4, value: 5 });
  record('ExitState');
  record('AnyState');
  for (const [event, value] of [
    [0, 1],
    [1, 0],
  ]) {
    record('StateMachineListenerSingle', { targetId: 5, listenerTypeValue: event });
    record('ListenerBoolChange', { inputId: 0, value });
  }
  return Uint8Array.from(bytes);
}
// Two live operands, including values that cannot be enumerated as fixed states.
export function numericSelection(nested=false) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('ViewModel',{name:'Selection'});
  for (const name of ['selected','index']) record('ViewModelPropertyNumber',{name});
  record('ViewModelInstance',{name:'Row',viewModelId:0});
  for (const slot of [0,1]) record('ViewModelInstanceNumber',{parentId:0,viewModelPropertyId:slot,propertyValue:slot});
  if (nested) {
    record('ViewModelInstance',{name:'Other',viewModelId:0});
    record('ViewModelInstanceNumber',{viewModelPropertyId:0,propertyValue:0});
    record('ViewModelInstanceNumber',{viewModelPropertyId:1,propertyValue:-7.25});
    record('ViewModel',{name:'List'});
    for (const name of ['left','right']) record('ViewModelPropertyViewModel',{name,viewModelReferenceId:0});
    record('ViewModelPropertyNumber',{name:'selected'});
    record('ViewModelInstance',{name:'List default',viewModelId:1});
    for (const i of [0,1]) record('ViewModelInstanceViewModel',{viewModelPropertyId:i,propertyValue:i});
    record('ViewModelInstanceNumber',{viewModelPropertyId:2,propertyValue:0});
    record('Artboard',{name:'List',width:128,height:64,styleId:5,viewModelId:1,defaultStateMachineId:0});
    for (const i of [0,1]) {
      record('NestedArtboard',{name:'Child'+i,parentId:0,artboardId:1,x:i*64,dataBindPathIds:[1,i]});
      record('NestedStateMachine',{parentId:1+i*2,animationId:0});
    }
    record('LayoutComponentStyle',{parentId:0});
    record('LinearAnimation',{name:'Idle',fps:60,duration:60});
    record('StateMachine',{name:'List choice'});
    record('StateMachineLayer');
    record('EntryState');record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});
    record('ExitState');record('AnyState');
  }
  record('Artboard',{name:'Row',width:64,height:64,styleId:5,viewModelId:0,defaultStateMachineId:0});
  record('Shape',{name:'Marker',parentId:0,x:16,y:32});
  record('Rectangle',{parentId:1,width:12,height:12});
  record('Fill',{parentId:1});
  record('SolidColor',{parentId:3,colorValue:0xff22ff88});
  record('LayoutComponentStyle',{parentId:0});
  for (const [name,value] of [['Idle',16],['Selected',48]]) {
    record('LinearAnimation',{name,fps:60,duration:60});
    record('KeyedObject',{objectId:1});
    record('KeyedProperty',{propertyKey:13});
    record('KeyFrameDouble',{value,interpolationType:1});
  }
  record('StateMachine',{name:'Choose'});
  record('StateMachineLayer');
  record('EntryState');
  record('StateTransition',{stateToId:1});
  for (const i of [0,1]) {
    record('AnimationState',{animationId:i});
    record('StateTransition',{stateToId:i===0?2:1});
    record('TransitionViewModelCondition',{opValue:i});
    for (const slot of [0,1]) {
      record('BindablePropertyNumber');
      record('DataBindContext',{propertyKey:636,sourcePathIds:nested && slot===0?[1,2]:[0,slot]});
      record('TransitionPropertyViewModelComparator');
    }
  }
  record('ExitState');
  record('AnyState');
  return Uint8Array.from(bytes);
}

export function labels(prefix) {
  return Object.fromEntries(
    ['board', 'model', 'property', 'instance', 'actor', 'pad', 'machine', 'hover', 'level', 'layer']
      .map((k) => [k, prefix + '-' + k])
      .concat([['animations', [0, 1, 2].map((i) => prefix + '-clip-' + i)]]),
  );
}

export function riveWriter() {
  const bytes = [82, 73, 86, 69, 7, 3, 0, 0];
  function uint(n) {
    do {
      const b = n & 127;
      n >>>= 7;
      bytes.push(b | (n ? 128 : 0));
    } while (n);
  }
  function record(type, fields = {}) {
    const obj = RIVE_OBJECTS.find((o) => o.name === type);
    uint(obj.typeKey);
    for (const [name, value] of Object.entries(fields)) {
      const p = RIVE_PROPERTIES.find((k) => k.name === name && obj.lineage.includes(k.owner));
      uint(p.key);
      if (p.wireKind === 'string' || p.wireKind === 'bytes') {
        const raw = Buffer.from(value);
        uint(raw.length);
        bytes.push(...raw);
      } else if (p.wireKind === 'double' || p.wireKind === 'color') {
        const raw = Buffer.alloc(4);
        if (p.wireKind === 'double') raw.writeFloatLE(value);
        else raw.writeUInt32LE(value);
        bytes.push(...raw);
      } else if(p.wireKind==='int') uint(((value<<1)^(value>>31))>>>0);
      else uint(value);
    }
    uint(0);
  }
  return { record, bytes };
}
