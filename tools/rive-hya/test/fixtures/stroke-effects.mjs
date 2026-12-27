import {riveWriter} from './authored-control.mjs';

// The pinned program exports a path effect but no transform/transformValue method.
// A ScriptedInterpolator with that asset exercises the native linear fallback.
export function missingInterpolationMethod(contents) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('ScriptAsset',{name:'FlipPathEffect'});
  record('FileAssetContents',contents);
  record('Artboard',{name:'Motion',width:96,height:32,styleId:1,defaultStateMachineId:0});
  record('LayoutComponentStyle',{parentId:0});
  record('Shape',{parentId:0,x:12,y:16});
  record('Rectangle',{parentId:2,width:8,height:8});
  record('Fill',{parentId:2});record('SolidColor',{parentId:4,colorValue:0xff00ff00});
  record('ScriptedInterpolator',{scriptAssetId:0});
  record('LinearAnimation',{name:'Move',fps:60,duration:60});
  record('KeyedObject',{objectId:2});record('KeyedProperty',{propertyKey:13});
  record('KeyFrameDouble',{value:12,interpolationType:2,interpolatorId:6});
  record('KeyFrameDouble',{frame:60,value:76});
  record('StateMachine',{name:'Move'});record('StateMachineLayer');record('EntryState');
  record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});
  record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}

export function strokeEffect(kind,programs) {
  const {record,bytes} = riveWriter();
  record('Backboard');
  if(programs) for(const p of programs){
    record('ScriptAsset',{name:p.name});
    record('FileAssetContents',{bytes:p.bytes,...(p.signature && {signature:p.signature})});
  }
  record('Artboard',{name:'Strokes',width:96,height:32,styleId:1,defaultStateMachineId:0});
  record('LayoutComponentStyle',{parentId:0});
  record('Shape',{parentId:0});
  record('PointsPath',{parentId:2});
  record('StraightVertex',{parentId:3,x:8,y:16});
  record('StraightVertex',{parentId:3,x:88,y:16});
  record('Stroke',{parentId:2,thickness:4});
  record('SolidColor',{parentId:6,colorValue:0xff00ff00});
  if (kind==='trim') record('TrimPath',{parentId:6,start:.75,end:.25,modeValue:2});
  else if(programs){
    record('ScriptedPathEffect',{parentId:6,scriptAssetId:1});
    for(const [name,propertyValue] of [['dashLength',12],['gapLength',8],['offset',0]])
      record('ScriptInputNumber',{parentId:8,name,propertyValue});
  } else {
    record('DashPath',{parentId:6});
    record('Dash',{parentId:8,length:12});
    record('Dash',{parentId:8,length:8});
  }
  record('LinearAnimation',{name:'Width',fps:60,duration:60});
  record('KeyedObject',{objectId:6});
  record('KeyedProperty',{propertyKey:47});
  record('KeyFrameDouble',{value:4,interpolationType:1});
  record('KeyFrameDouble',{frame:60,value:12});
  record('StateMachine',{name:'Line'});
  record('StateMachineLayer');
  record('EntryState');
  record('StateTransition',{stateToId:1});
  record('AnimationState',{animationId:0});
  record('AnyState');
  record('ExitState');
  return Uint8Array.from(bytes);
}
