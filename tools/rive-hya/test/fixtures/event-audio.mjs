import {riveWriter} from './authored-control.mjs';

export function eventAudio(withMachine=false, encoding=1,external) {
  const wav=encoding===1 ? Buffer.alloc(44+16000) : Buffer.alloc(58+8000);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8);
  if (encoding===1) {
  wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24); wav.writeUInt32LE(16000,28); wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(16000,40);
  for (let i=0;i<8000;i++) wav.writeInt16LE(Math.round(8000*Math.sin(2*Math.PI*440*i/8000)),44+2*i);
  } else {
    wav.writeUInt32LE(18,16); wav.writeUInt16LE(encoding,20); wav.writeUInt16LE(1,22);
    wav.writeUInt32LE(8000,24); wav.writeUInt32LE(8000,28); wav.writeUInt16LE(1,32);
    wav.writeUInt16LE(8,34); wav.write('fact',38); wav.writeUInt32LE(4,42); wav.writeUInt32LE(8000,46);
    wav.write('data',50); wav.writeUInt32LE(8000,54);
    for (let i=0;i<8000;i++) wav[58+i]=(i%18<9?0:128) | (encoding===6?0x31:0x29);
  }
  const {record,bytes}=riveWriter();
  record('Backboard');record('AudioAsset',{name:'tone'});if (external) external(wav); else record('FileAssetContents',{bytes:wav});
  record('Artboard',{name:'Stage',width:100,height:100,styleId:4});
  record('AudioEvent',{parentId:0,name:'tone',assetId:0});
  record('Event',{parentId:0,name:'beat'});
  record('CustomPropertyNumber',{parentId:2,name:'score',propertyValue:7});
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Loop',fps:10,duration:10,loopValue:1});
  for (const [target,frame] of withMachine==='state-effects'?[]:[[1,2],[2,4]]) {
    record('KeyedObject',{objectId:target});record('KeyedProperty',{propertyKey:395});record('KeyFrameCallback',{frame});
  }
  if(withMachine) {
    record('StateMachine',{name:'Playback'});
    if(withMachine==='state-effects') record('StateMachineTrigger',{name:'next'});
    record('StateMachineLayer');
    record('EntryState');record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});
    if(withMachine==='state-effects'){
      record('StateMachineFireEvent',{eventId:1,occursValue:0});
      record('StateMachineFireEvent',{eventId:2,occursValue:1});
      record('StateTransition',{stateToId:2});
      record('TransitionTriggerCondition',{inputId:0});
      record('StateMachineFireEvent',{eventId:2,occursValue:1});
      record('AnimationState',{animationId:0});
      record('AnyState');record('ExitState');
      return Uint8Array.from(bytes);
    }
    record('StateMachineListenerSingle',{targetId:0,listenerTypeValue:2});
    record('ListenerFireEvent',{eventId:1});
  }
  return Uint8Array.from(bytes);
}

// Only the input id and the type of the listener differ between controls.
// The listener display name always matches the source, even with no id.
export function eventIdentity(mode) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Identity',width:64,height:64,styleId:7,defaultStateMachineId:0});
  record('Event',{parentId:0,name:'start'});
  record('Event',{parentId:0,name:'reply'});
  record('Shape',{parentId:0,x:32,y:32});
  record('Rectangle',{parentId:3,width:32,height:32});
  record('Fill',{parentId:3});
  record('SolidColor',{parentId:5,colorValue:0xff2288ff});
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Begin',fps:60,duration:60});
  record('StateMachine',{name:'Identity'});
  record('StateMachineLayer');
  record('EntryState');
  record('StateTransition',{stateToId:1});
  record('AnimationState',{animationId:0});
  record('StateMachineFireEvent',{eventId:1,occursValue:0});
  record('AnyState');
  record('ExitState');
  if(mode==='group'){
    record('StateMachineListener',{targetId:0});
    record('ListenerInputTypeEvent',{listenerTypeValue:5,eventId:1});
  }else record('StateMachineListenerSingle',{name:'start',targetId:0,listenerTypeValue:5,
    ...(mode==='single' && {eventId:1})});
  record('ListenerFireEvent',{eventId:2});
  return Uint8Array.from(bytes);
}
