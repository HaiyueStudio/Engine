import assert from 'node:assert/strict';
import test from 'node:test';
import {loadStateMachineV2Modules, stateMachineV2Fixture} from './state-machine-v2-parity-fixture.mjs';

const {runtime, spec} = await loadStateMachineV2Modules();
const {HyaStateMachineRuntimeV2} = runtime;
function machine(trackId, motion = {}, options = {}, constant = false) {
  const doc = structuredClone(spec.parseHyaStateMachineV2(stateMachineV2Fixture()));
  const layer = doc.stateMachines[0].layers[0], clip = doc.clips[0];
  clip.tracks = clip.tracks.filter(t => t.id === trackId);
  assert.equal(clip.tracks.length, 1);
  if (constant) clip.tracks[0].keys = [clip.tracks[0].keys.at(-1)];
  layer.states = [{id:'idle', motion:{kind:'clip', clip:'idle', ...motion}}];
  layer.transitions = [layer.transitions[0]];
  doc.stateMachines[0].layers = [layer];
  return new HyaStateMachineRuntimeV2(doc, 'main', options);
}

test('a settled one-shot cannot leak tentative samples across rollback or speed changes', () => {
  const m = machine('idle-x', {speedInput:'speed'}, {traceMotions:true});
  const pending = m.prepareFrame(3);
  assert.equal(pending.channels[0].value, 4);
  m.rollbackPreparedFrame(pending);
  assert.equal(m.update(.5).channels[0].value, 1);
  assert.equal(m.update(2).channels[0].value, 4);
  assert.equal(m.update(.5).channels[0].value, 4);
  assert.equal(m.committedMotions[0].localTime, 2);
  m.setNumber('speed', .25);
  assert.equal(m.update(0).channels[0].value, 1.5);
  m.dispose();
});

test('constant poses own their arrays and traced loops still advance', () => {
  const m = machine('idle-path', {playback:'loop'}, {}, true);
  const first = m.update(.5).channels[0].value;
  const second = m.update(.5).channels[0].value;
  assert.notEqual(first, second);
  assert.deepEqual(second, [2,4]);
  m.dispose();
  const traced = machine('idle-path', {playback:'loop'}, {traceMotions:true}, true);
  traced.update(1.5);
  traced.update(1);
  assert.equal(traced.committedMotions[0].localTime, .5);
  traced.dispose();
});

test('one-key callback tracks are sampled on every crossing, including after rollback', () => {
  const sideEffectPort = {begin(){}, invoke(){}, commit(){}, rollback(){}, dispose(){}};
  const m = machine('idle-event', {playback:'loop'}, {sideEffectPort}, true);
  assert.equal(m.update(.5).effects.length, 0);
  const tentative = m.prepareFrame(1);
  assert.equal(tentative.effects.length, 1);
  m.rollbackPreparedFrame(tentative);
  assert.equal(m.update(1).effects.length, 1);
  assert.equal(m.update(2).effects.length, 1);
  m.dispose();
});

test('remap changes at zero delta bypass the settled pose', () => {
  const m = machine('idle-x', {timeRemapInput:'remap'});
  m.setNumber('remap',2);
  assert.equal(m.update(3).channels[0].value,4);
  m.setNumber('remap',.25);
  assert.equal(m.update(0).channels[0].value,.5);
  m.dispose();
});
