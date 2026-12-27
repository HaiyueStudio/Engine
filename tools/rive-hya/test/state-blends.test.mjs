import assert from 'node:assert/strict';
import test from 'node:test';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../dist/convert/index.js';
import {convert} from '../scripts/conversion.mjs';
import {stateBlend} from './fixtures/state-blends.mjs';

async function parts(kind) {
  const result = await convert(stateBlend(kind),{artboard:kind==='nested'?'Parent':'Stage'},
    'MIT','2.40.0','candidate');
  const files = decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const sidecar = type => {
    const file = files.find(f=>f.path.startsWith('sidecars/'+type+'/'));
    return file && JSON.parse(new TextDecoder().decode(file.bytes));
  };
  assert.deepEqual(result.report.diagnostics,[]);
  return {machine:sidecar('state-machine').stateMachines[0],data:sidecar('data-binding'),interaction:sidecar('interaction')};
}

test('direct percentages and 1D thresholds refer to clips and writable source inputs',async()=>{
  for (const kind of ['direct','1d']) {
    const {machine,data} = await parts(kind);
    const motion = machine.layers[0].states[0].motion;
    assert.deepEqual(motion.children.map(c=>c.motion.clip),['clip-0','clip-1']);
    if (kind==='direct') {
      assert.equal(motion.children[0].weight,1);
      assert.equal(motion.children[1].weightInput,'axis');
    } else {
      assert.deepEqual(motion.children.map(c=>c.threshold),[0,100]);
      assert.equal(motion.input,'axis');
    }
    assert.deepEqual(data.bindings.map(b=>b.target),['Pose/axis']);
  }
});

test('model-driven direct and 1D blends reference the live numeric property',async()=>{
  for (const kind of ['model-direct','model-1d']) {
    const {machine,data} = await parts(kind);
    const motion = machine.layers[0].states[0].motion;
    const input = kind==='model-direct' ? motion.children[1].weightInput : motion.input;
    const binding = data.bindings.find(b=>b.target===machine.id+'/'+input);
    assert.deepEqual(binding.source.path,['weight']);
    assert.equal(binding.direction,'read');
    assert.equal(machine.inputs.find(i=>i.id===input).type,'number');
  }
});

test('parent listeners address the same child instance across number, trigger and boolean ports',async()=>{
  const {machine,interaction} = await parts('nested');
  const child = machine.layers[1];
  const ports = Object.fromEntries(machine.inputs.map(i=>[i.id.split('::').at(-1),i]));
  const down = interaction.listeners.find(l=>l.event==='pointer-down');
  assert.deepEqual(down.actions.map(a=>[a.machine,a.input,a.value]),[
    [machine.id,ports.stop.id,false],[machine.id,ports.axis.id,75],[machine.id,ports.go.id,true]]);
  assert.equal(ports.go.type,'trigger');
  assert.equal(child.states.find(s=>s.motion.kind==='blend-1d').motion.input,ports.axis.id);
  assert.equal(child.transitions.find(t=>t.conditionGroups[0]?.[0]?.kind==='trigger').conditionGroups[0][0].input,ports.go.id);
});

test('early exit can use destination transitions only after the authored exit time',async()=>{
  const {machine} = await parts('reverse');
  const transition = machine.layers[0].transitions.find(t=>t.exitTime!==undefined);
  assert.equal(transition.exitTime,0.25);
  assert.equal(transition.duration,0.4);
  assert.equal(transition.interruption,'destination');
});
