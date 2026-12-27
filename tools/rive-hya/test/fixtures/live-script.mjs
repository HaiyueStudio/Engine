import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { riveWriter } from './authored-control.mjs';

// Extract only the signed script groups from the unmodified upstream test
// assets. The surrounding 7.3 scene is ours; the programs/signatures are Rive's.
const upstream = {
  draw: {
    file: 'script_affects_has_changed',
    hash: 'dd8a92e6cd08ab575beeb77cb8522b0da468341717014eeade1f5fcdb25d9f8e',
    spans: [[111, 834]],
    signature: '7Vmc/tUReAZYA091QjviN9TYI9+PdaFcnVmCccL3cHiLrp3GX0Jq1YJ6/0fkcNTLesvCHkTyRuIF4KOctXjLAg==',
  },
  predicate: {
    file: 'scripted_transition_condition',
    hash: '6213e109818173b919335405320cb44782b17f06fe0799f53cfbc4f775bec89c',
    spans: [
      [106, 337],
      [472, 337],
    ],
    signature: 'mLaW+k3qB1KztPF8IEQjipKXJ9AHVGN2wXSS7skWH0EyrnYJYnInV7fvcDasRJWyIbQyMU4V6fV/f6WDaSnVCw==',
  },
  pointer: {
    file: 'scripted_listener_action',
    hash: 'ae5104f561a3c80e6700ec91e5406286bf6cae63ed9f4db42ca3e9398f2ec141',
    spans: [
      [163, 528],
      [877315, 370],
      [877712, 373],
      [878112, 560],
    ],
    signature: 'TvaqiEDr7mVqNa61BRF6wSATXvK7jbSlvbqpBePASkPBpNgHz9t+VFoo8Uc7FLYncEq/wvH1+4yq/xYyTbukAQ==',
  },
};
export function signedControl(reference, kind, damaged = false) {
  const spec = upstream[kind==='draw-motion'?'draw':kind],
    dir = resolve(reference).replaceAll('\\', '/');
  const { record, bytes } = riveWriter();
  record('Backboard');
  if (kind === 'enum') {
    record('DataEnumCustom', { name: 'Mode' });
    for (const key of ['Idle', 'Active', 'Done']) record('DataEnumValue', { key });
  } else if (kind !== 'model-listener') {
    const blob = execFileSync(
      'git',
      [
        '-c',
        'safe.directory=' + dir,
        '-C',
        dir,
        'show',
        '621f2a2e295f79a52c5fcf8c617327803f28d3c7:tests/unit_tests/assets/' + spec.file + '.riv',
      ],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    if (createHash('sha256').update(blob).digest('hex') !== spec.hash)
      throw Error('Signed script fixture hash mismatch');
    spec.spans.forEach(([offset, length], i) => {
      record('ScriptAsset', { name: 'Module ' + i });
      const signature = Buffer.from(spec.signature, 'base64');
      if (damaged) signature[0] ^= 1;
      record('FileAssetContents', {
        bytes: blob.subarray(offset, offset + length),
        ...(i === spec.spans.length - 1 && { signature }),
      });
    });
  }
  if (kind === 'draw'||kind==='draw-motion') {
    record('ViewModel', { name: 'Controls' });
    record('ViewModelPropertyBoolean', { name: 'toLeft' });
    record('ViewModelInstance', { name: 'Defaults', viewModelId: 0 });
    record('ViewModelInstanceBoolean', { propertyValue: false });
    record('Artboard', {
      name: 'Stage',
      width: 400,
      height: 96,
      styleId: 4,
      viewModelId: 0,
      defaultStateMachineId: 0,
    });
    record('ScriptedDrawable', { parentId: 0, scriptAssetId: 0 });
    record('ScriptInputBoolean', { name: 'toLeft', parentId: 1 });
    record('DataBindContext', { propertyKey: 245, sourcePathIds: [0, 0] });
    record('ScriptInputArtboard', { name: 'ab', parentId: 1, artboardId: 1 });
    record('LayoutComponentStyle', { parentId: 0 });
    record('LinearAnimation', { name: 'Idle', fps: 60, duration: 60 });
    record('StateMachine', { name: 'Live' });
    record('StateMachineLayer', { name: 'Main' });
    record('EntryState');
    record('StateTransition', { stateToId: 1 });
    record('AnimationState', { animationId: 0 });
    record('ExitState');
    record('AnyState');
    record('Artboard', { name: 'Mark', ...(kind==='draw-motion' && {defaultStateMachineId:0}), width: 40, height: 40, styleId: 5 });
    record('Shape', { parentId: 0, x: 16, y: 20 });
    record('Rectangle', { parentId: 1, width: 20, height: 16 });
    record('Fill', { parentId: 1 });
    record('SolidColor', { parentId: 3, colorValue: 0xffee7755 });
    record('LayoutComponentStyle', { parentId: 0 });
    if (kind==='draw-motion') {
      record('LinearAnimation',{name:'Slide',fps:60,duration:8,loopValue:1});
      record('KeyedObject',{objectId:1});record('KeyedProperty',{propertyKey:13});
      record('KeyFrameDouble',{value:16,interpolationType:1});record('KeyFrameDouble',{frame:8,value:32});
      record('StateMachine',{name:'Slide child'});record('StateMachineLayer',{name:'Motion'});
      record('EntryState');record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});record('ExitState');record('AnyState');
    }
    return Uint8Array.from(bytes);
  }
  record('ViewModel', { name: 'Controls' });
  const fields = [
    ['Boolean', 'timelineBool', false],
    ['Boolean', 'anyStateBool', false],
    ['Number', 'x', 0],
  ];
  for (const [type, name] of fields) record('ViewModelProperty' + type, { name });
  if (kind === 'enum') record('ViewModelPropertyEnumCustom', { name: 'mode', enumId: 0 });
  record('ViewModelInstance', { name: 'Defaults', viewModelId: 0 });
  fields.forEach(([type, , value], i) =>
    record('ViewModelInstance' + type, { viewModelPropertyId: i, propertyValue: value }),
  );
  if (kind === 'enum') record('ViewModelInstanceEnum', { viewModelPropertyId: 3, propertyValue: 0 });
  record('Artboard', {
    name: 'Stage',
    width: 96,
    height: 96,
    viewModelId: 0,
    styleId: 5,
    defaultStateMachineId: 0,
  });
  record('Shape', { name: 'Indicator', parentId: 0, x: 18, y: 25 });
  record('Rectangle', { parentId: 1, width: 16, height: 12 });
  record('Fill', { parentId: 1 });
  record('SolidColor', { parentId: 3, colorValue: 0xffee7755 });
  record('LayoutComponentStyle', { parentId: 0 });
  for (const x of [18, 46, 72]) {
    record('LinearAnimation', { name: 'At ' + x, fps: 60, duration: 60 });
    record('KeyedObject', { objectId: 1 });
    record('KeyedProperty', { propertyKey: 13 });
    record('KeyFrameDouble', { value: x });
  }
  record('StateMachine', { name: 'Live' });
  record('StateMachineLayer', { name: 'Display' });
  record('EntryState');
  record('StateTransition', { stateToId: 1 });
  record('AnimationState', { animationId: 0 });
  record('StateTransition', { stateToId: 2 });
  function condition(i, threshold) {
    if (kind === 'predicate') record('ScriptedTransitionCondition', { scriptAssetId: i });
    else if (kind === 'model-listener') {
      record('TransitionViewModelCondition', {opValue:i === 0 ? 1 : 0});
      for (const index of [0,1]) {
        record('BindablePropertyBoolean');
        record('DataBindContext', {propertyKey:634,sourcePathIds:[0,index]});
        record('TransitionPropertyViewModelComparator');
      }
    } else if (kind === 'enum') {
      record('TransitionViewModelCondition', { opValue: 0 });
      record('BindablePropertyEnum');
      record('DataBindContext', { propertyKey: 637, sourcePathIds: [0, 3] });
      record('TransitionPropertyViewModelComparator');
      record('TransitionValueEnumComparator', { value: i + 1 });
    } else {
      record('TransitionViewModelCondition', { opValue: 5 });
      record('BindablePropertyNumber');
      record('DataBindContext', { propertyKey: 636, sourcePathIds: [0, 2] });
      record('TransitionPropertyViewModelComparator');
      record('TransitionValueNumberComparator', { value: threshold });
    }
  }
  condition(0, 30);
  record('AnimationState', { animationId: 1 });
  record('StateTransition', { stateToId: 3 });
  condition(1, 60);
  record('AnimationState', { animationId: 2 });
  record('ExitState');
  record('AnyState');
  if (kind === 'model-listener') for (const [event,value] of [[2,true],[3,false]]) {
    record('StateMachineListenerSingle',{targetId:0,listenerTypeValue:event});
    record('BindablePropertyBoolean',{propertyValue:value});
    record('DataBindContext',{flags:1,propertyKey:634,sourcePathIds:[0,0]});
    record('ListenerViewModelChange');
  }
  if (kind === 'pointer') {
    record('StateMachineListenerSingle', { targetId: 0, listenerTypeValue: 4 });
    record('ScriptedListenerAction', { scriptAssetId: 2 });
  }
  return Uint8Array.from(bytes);
}
