// Independently authored control: two nested nodes, an elliptical hit surface,
// a vertical signal and a direct opacity binding. References use different slots
// from the horizontal renaming fixture; names are just author-facing labels.
import { riveWriter } from './authored-control.mjs';
export function signalPanel() {
  const { record, bytes } = riveWriter();
  record('Backboard');
  record('ViewModel', { name: 'Console' });
  record('ViewModelPropertyNumber', { name: 'brightness' });
  record('ViewModelInstance', { name: 'Default', viewModelId: 0 });
  record('ViewModelInstanceNumber', { parentId: 0, viewModelPropertyId: 0, propertyValue: 1 });
  record('Artboard', {
    name: 'Signal deck',
    width: 112,
    height: 112,
    styleId: 1,
    defaultStateMachineId: 0,
    viewModelId: 0,
  });
  record('LayoutComponentStyle', { parentId: 0 });
  record('Node', { name: 'Pad assembly', parentId: 0, x: 8, y: 8 });
  record('Shape', { parentId: 2, x: 48, y: 48 });
  record('Ellipse', { parentId: 3, width: 18, height: 30 });
  record('Fill', { parentId: 3 });
  record('SolidColor', { parentId: 5, colorValue: 0xff404040 });
  record('Node', { name: 'Signal mast', parentId: 0, x: 24, y: 4 });
  record('Shape', { name: 'Lamp', parentId: 7, y: 16 });
  record('DataBindContext', { propertyKey: 18, sourcePathIds: [0, 0] });
  record('Rectangle', { parentId: 8, width: 14, height: 6 });
  record('Fill', { parentId: 8 });
  record('SolidColor', { parentId: 10, colorValue: 0xffffffff });
  for (const [name, start, end] of [
    ['Raised', 72, 72],
    ['Travel', 12, 44],
  ]) {
    record('LinearAnimation', { name, fps: 24, duration: 24 });
    record('KeyedObject', { objectId: 8 });
    record('KeyedProperty', { propertyKey: 14 });
    record('KeyFrameDouble', { value: start, interpolationType: 1 });
    record('KeyFrameDouble', { frame: 24, value: end });
  }
  record('StateMachine', { name: 'Console logic' });
  record('StateMachineBool', { name: 'Contact' });
  record('StateMachineLayer', { name: 'Indicator' });
  record('AnyState');
  record('ExitState');
  record('AnimationState', { animationId: 0 });
  record('StateTransition', { stateToId: 4 });
  record('TransitionBoolCondition', { inputId: 0, opValue: 1 });
  record('EntryState');
  record('StateTransition', { stateToId: 4 });
  record('AnimationState', { animationId: 1 });
  record('StateTransition', { stateToId: 2 });
  record('TransitionBoolCondition', { inputId: 0 });
  for (const [e, v] of [
    [1, 0],
    [0, 1],
  ]) {
    record('StateMachineListenerSingle', { targetId: 3, listenerTypeValue: e });
    record('ListenerBoolChange', { inputId: 0, value: v });
  }
  return Uint8Array.from(bytes);
}
