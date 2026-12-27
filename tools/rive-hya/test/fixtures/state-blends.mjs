import {riveWriter} from './authored-control.mjs';

export function stateBlend(kind) {
  const {record,bytes} = riveWriter();
  record('Backboard');
  const eventMix = kind==='event-mix' || kind==='event-mix-zero';
  const modelDriven = kind === 'model-direct' || kind === 'model-1d';
  if (modelDriven) {
    record('ViewModel',{name:'PoseModel'});
    record('ViewModelPropertyNumber',{name:'weight'});
    record('ViewModelInstance',{name:'Default',viewModelId:0});
    record('ViewModelInstanceNumber',{parentId:0,viewModelPropertyId:0,propertyValue:50});
  }
  function weightBinding() {
    record('BindablePropertyNumber');
    record('DataBindContext',{propertyKey:636,sourcePathIds:[0,0]});
  }
  if (kind==='nested') {
    record('Artboard',{name:'Parent',width:96,height:32,defaultStateMachineId:0,styleId:6});
    record('NestedArtboard',{name:'Child',parentId:0,artboardId:1});
    record('NestedStateMachine',{parentId:1,animationId:0});
    record('NestedNumber',{parentId:2,inputId:0});
    record('NestedTrigger',{parentId:2,inputId:1});
    record('NestedBool',{parentId:2,inputId:2});
    record('LayoutComponentStyle',{parentId:0});
    record('LinearAnimation',{name:'Waiting',fps:60,duration:60});
    record('StateMachine',{name:'Controller'});
    record('StateMachineLayer');
    record('EntryState');
    record('StateTransition',{stateToId:1});
    record('AnimationState',{animationId:0});
    record('AnyState');
    record('ExitState');
    record('StateMachineListenerSingle',{targetId:0,listenerTypeValue:2});
    record('ListenerBoolChange',{nestedInputId:5,value:0});
    record('ListenerNumberChange',{nestedInputId:3,value:75});
    record('ListenerTriggerChange',{nestedInputId:4});
    record('StateMachineListenerSingle',{targetId:0,listenerTypeValue:3});
    record('ListenerBoolChange',{nestedInputId:5,value:1});
  }
  record('Artboard',{name:'Stage',...(modelDriven && {viewModelId:0}),width:96,height:32,defaultStateMachineId:0,styleId:5});
  record('Shape',{parentId:0,x:16,y:16});
  record('Rectangle',{parentId:1,width:6,height:6});
  record('Fill',{parentId:1});
  record('SolidColor',{parentId:3,colorValue:0xff339966});
  record('LayoutComponentStyle',{parentId:0});
  if (eventMix) {
    for (const name of ['leave','enter','mix-start','mix-end','rest']) record('Event',{parentId:0,name});
  }
  for (const x of [16,80]) {
    record('LinearAnimation',{name:'At '+x,fps:60,duration:60});
    record('KeyedObject',{objectId:1});
    record('KeyedProperty',{propertyKey:13});
    record('KeyFrameDouble',{value:x});
  }
  record('StateMachine',{name:'Pose'});
  record('StateMachineNumber',{name:'axis'});
  if (kind==='nested') {
    record('StateMachineTrigger',{name:'go'});
    record('StateMachineBool',{name:'stop'});
  }
  record('StateMachineLayer',{name:'Motion'});
  record('EntryState');
  record('StateTransition',{stateToId:1});
  if (kind==='direct' || kind==='model-direct') {
    record('BlendStateDirect');
    record('BlendAnimationDirect',{animationId:0,blendSource:1,mixValue:100});
    if (modelDriven) weightBinding();
    record('BlendAnimationDirect',{animationId:1,...(modelDriven ? {blendSource:2} : {inputId:0})});
  } else if (['1d','1d-reset','nested','model-1d'].includes(kind)) {
    if (kind==='nested') {
      record('AnimationState',{animationId:0});
      record('StateTransition',{stateToId:2});
      record('TransitionTriggerCondition',{inputId:1});
    }
    if (modelDriven) { weightBinding(); record('BlendState1DViewModel'); }
    else record('BlendState1DInput',{inputId:0,...(kind==='1d-reset' && {flags:2})});
    record('BlendAnimation1D',{animationId:0,value:0});
    record('BlendAnimation1D',{animationId:1,value:100});
    if (kind==='nested') {
      record('StateTransition',{stateToId:1});
      record('TransitionBoolCondition',{inputId:2});
    }
  } else if (eventMix) {
    record('AnimationState',{animationId:0});
    record('StateMachineFireEvent',{eventId:10,occursValue:0});
    record('StateMachineFireEvent',{eventId:6,occursValue:1});
    record('StateTransition',{stateToId:2,duration:kind==='event-mix-zero'?0:400});
    record('TransitionNumberCondition',{inputId:0,opValue:5,value:50});
    record('StateMachineFireEvent',{eventId:8,occursValue:0});
    record('StateMachineFireEvent',{eventId:9,occursValue:1});
    record('AnimationState',{animationId:1});
    record('StateMachineFireEvent',{eventId:7,occursValue:0});
    record('StateTransition',{stateToId:1,duration:kind==='event-mix-zero'?0:200});
    record('TransitionNumberCondition',{inputId:0,opValue:4,value:50});
  } else {
    record('AnimationState',{animationId:0});
    record('StateTransition',{stateToId:2,flags:44,duration:400,exitTime:25});
    record('TransitionNumberCondition',{inputId:0,opValue:5,value:50});
    record('AnimationState',{animationId:1});
    record('StateTransition',{stateToId:1,duration:0});
    record('TransitionNumberCondition',{inputId:0,opValue:4,value:50});
  }
  record('ExitState');
  record('AnyState');
  return Uint8Array.from(bytes);
}
