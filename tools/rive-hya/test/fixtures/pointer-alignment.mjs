import { riveWriter } from './authored-control.mjs';

export function pointerAlignment(relative) {
  const { record, bytes } = riveWriter();
  record('Backboard');
  record('Artboard', { name: 'Stage', width: 96, height: 96, styleId: 5, defaultStateMachineId: 0 });
  record('Shape', { parentId: 0, x: 22, y: 24 });
  record('Rectangle', { parentId: 1, width: 12, height: 12 });
  record('Fill', { parentId: 1 });
  record('SolidColor', { parentId: 3, colorValue: 0xffee7755 });
  record('LayoutComponentStyle', { parentId: 0 });
  record('LinearAnimation', { name: 'Idle', fps: 60, duration: 60 });
  record('StateMachine', { name: 'Live' });
  record('StateMachineLayer', { name: 'Main' });
  record('EntryState');
  record('StateTransition', { stateToId: 1 });
  record('AnimationState', { animationId: 0 });
  record('ExitState');
  record('AnyState');
  record('StateMachineListenerSingle', { targetId: 0, listenerTypeValue: 4 });
  record('ListenerAlignTarget', { targetId: 1, preserveOffset: relative });
  return Uint8Array.from(bytes);
}
