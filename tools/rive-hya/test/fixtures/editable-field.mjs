import {readFileSync} from 'node:fs';
import {riveWriter} from './authored-control.mjs';

export function editableField(obscured=false,standardGamepad=false,fontBytes,semantic=false) {
  const {record,bytes}=riveWriter();
  if(obscured)bytes.splice(7,1,0xc7,0x08,0,0,0,0,0); // 1095, end of ToC, varuint wire type.
  record('Backboard');
  record('FontAsset',{name:'Probe',assetId:1});
  record('FileAssetContents',{bytes:fontBytes??readFileSync(new URL(obscured?'./editable-password.otf':'./paint-probe.otf',import.meta.url))});
  record('Artboard',{name:'Editor',width:96,height:48,styleId:1,defaultStateMachineId:0});
  record('LayoutComponentStyle',{parentId:0});
  record('TextInput',{parentId:0,text:'AA',multiline:false,...(obscured && {obscured:true})});
  record('TextStyle',{parentId:2,fontSize:20,fontAssetId:0});
  record('TextInputText',{parentId:2});
  record('Fill',{parentId:4});
  record('SolidColor',{parentId:5,colorValue:0xffeeeeee});
  record('TextInputCursor',{parentId:2});
  record('TextInputSelection',{parentId:2});
  record('FocusData',{parentId:2});
  record('Shape',{parentId:0,x:70,y:24});
  record('Rectangle',{parentId:10,width:12,height:12});
  record('Fill',{parentId:10});
  record('SolidColor',{parentId:12,colorValue:0xff33aabb});
  record('FocusData',{parentId:10});
  record('LinearAnimation',{name:'Idle',fps:60,duration:60});
  record('StateMachine',{name:'Input'});
  record('StateMachineNumber',{name:'count'});
  record('StateMachineLayer');record('EntryState');record('StateTransition',{stateToId:1});
  record('AnimationState',{animationId:0});record('AnyState');record('ExitState');
  record('StateMachineListener',{targetId:10});
  record('ListenerInputTypeKeyboard',{listenerTypeValue:15});
  record('KeyboardInput',{keyType:65,keyPhase:5,modifiers:1});
  record('ListenerInputTypeGamepad',{listenerTypeValue:17});
  record('GamepadInput',{kind:0,mapping:standardGamepad?0:1,inputIndex:2,buttonPhase:3});
  record('ListenerNumberChange',{inputId:0,value:7});
  if (semantic) record('SemanticData',{parentId:2,role:6,label:'Name',value:'AA'});
  return Uint8Array.from(bytes);
}
