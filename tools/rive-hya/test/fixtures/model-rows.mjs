import {riveWriter} from './authored-control.mjs';

// Both templates use the same nested model declaration. Their values must
// remain independent, even if every delegate originated in the same default.
export function modelRows(mixed=false) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  const fields=['Number','Color','Boolean','String','Trigger'];
  record('ViewModel',{name:'Details'});
  for (const name of fields) record('ViewModelProperty'+name,{name});
  record('ViewModelInstance',{viewModelId:0,name:'Defaults'});
  for (const [i,name] of fields.entries()) record('ViewModelInstance'+name,{viewModelPropertyId:i,
    ...(i<4&&{propertyValue:[5,0xffff0000,false,'item'][i]})});
  const ids=mixed?[1,2]:[1];
  for (const id of ids) {
    record('ViewModel',{name:'Item'+id});
    record('ViewModelPropertyViewModel',{name:'details',viewModelReferenceId:0});
    record('ViewModelInstance',{name:'Item',viewModelId:id});
    record('ViewModelInstanceViewModel',{viewModelPropertyId:0,propertyValue:0});
  }
  const root=ids.length+1;
  record('ViewModel',{name:'Main'});
  record('ViewModelPropertyList',{name:'items'});
  record('ViewModelInstance',{name:'Root',viewModelId:root});
  record('ViewModelInstanceList',{viewModelPropertyId:0});
  record('Artboard',{name:'Stage',width:60,height:60,viewModelId:root,styleId:ids.length+2});
  record('ArtboardComponentList',{parentId:0});
  record('DataBindContext',{propertyKey:800,sourcePathIds:[root,0]});
  for(const id of ids) record('ArtboardListMapRule',{parentId:1,viewModelId:id,artboardId:id});
  record('LayoutComponentStyle',{parentId:0});
  for(const id of ids){
    record('Artboard',{name:'Row'+id,width:24,height:10*id,viewModelId:id,styleId:5,defaultStateMachineId:0});
    record('Shape',{parentId:0,x:5,y:5});
    record('DataBindContext',{propertyKey:13,sourcePathIds:[id,0,0]});
    record('Rectangle',{parentId:1,width:8,height:8});
    record('Fill',{parentId:1});
    record('SolidColor',{parentId:3,colorValue:0xff0000ff});
    record('DataBindContext',{propertyKey:37,sourcePathIds:[id,0,1]});
    record('LayoutComponentStyle',{parentId:0});
    record('StateMachine',{name:'Click'});
    record('StateMachineLayer',{name:'Idle'});
    record('EntryState');
    record('AnyState');
    record('ExitState');
    record('StateMachineListenerSingle',{targetId:1,listenerTypeValue:6});
    record('BindablePropertyBoolean',{propertyValue:true});
    record('DataBindContext',{propertyKey:634,sourcePathIds:[id,0,2],flags:1});
    record('ListenerViewModelChange');
  }
  return Uint8Array.from(bytes);
}

// These listener operands have no numeric representation. Round-trip the
// original values without sending either through a state machine number.
export function typedCopies() {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('ViewModel',{name:'Model'});
  const props=[['String','label','tested'],['String','result','before'],
    ['Color','tint',0xff00ff00],['Color','fill',0xffff0000],['Number','x',15],['Number','y',15]];
  for(const [kind,name] of props) record('ViewModelProperty'+kind,{name});
  record('ViewModelInstance',{viewModelId:0,name:'Root'});
  for(const [i,[kind,,propertyValue]] of props.entries())
    record('ViewModelInstance'+kind,{viewModelPropertyId:i,propertyValue});
  record('Artboard',{name:'Stage',width:60,height:60,viewModelId:0,styleId:5,defaultStateMachineId:0});
  record('Shape',{parentId:0,x:45,y:45});
  record('DataBindContext',{propertyKey:13,sourcePathIds:[0,4]});
  record('DataBindContext',{propertyKey:14,sourcePathIds:[0,5]});
  record('Rectangle',{parentId:1,width:12,height:12});
  record('Fill',{parentId:1});
  record('SolidColor',{parentId:3,colorValue:0xff0000ff});
  record('DataBindContext',{propertyKey:37,sourcePathIds:[0,3]});
  record('LayoutComponentStyle',{parentId:0});
  record('StateMachine',{name:'Click'});
  record('StateMachineLayer',{name:'Idle'});
  record('EntryState');
  record('AnyState');
  record('ExitState');
  record('StateMachineListenerSingle',{targetId:1,listenerTypeValue:6});
  for(const [kind,propertyKey,i] of [['String',635,0],['Color',638,2]]) {
    record('BindableProperty'+kind);
    record('DataBindContext',{propertyKey,sourcePathIds:[0,i]});
    record('DataBindContext',{propertyKey,sourcePathIds:[0,i+1],flags:1});
    record('ListenerViewModelChange');
  }
  return Uint8Array.from(bytes);
}
