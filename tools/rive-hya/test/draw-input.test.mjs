import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import opentype from 'opentype.js';
import * as hb from 'harfbuzzjs';
import {parseHyaComposition} from '@haiyue/animation-spec/hya-production';
import {convert} from '../scripts/conversion.mjs';
import {createFontMetrics,styleFeatures} from '../scripts/font-metrics.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../dist/convert/index.js';
import {drawRulesFixture,animatedMasksFixture} from './fixtures/draw-rules.mjs';
import {editableField} from './fixtures/editable-field.mjs';

async function build(bytes,artboard,stateMachine) {
  const output=await convert(bytes,{artboard,stateMachine},'MIT','2.57.1','candidate');
  const files=decodeRiveHyaArchive(output.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const document=JSON.parse(new TextDecoder().decode(files.find(f=>f.path==='composition.json').bytes));
  parseHyaComposition(document);
  return {files,parts:Object.fromEntries(document.parts.map(p=>[p.id,p.document]))};
}

test('an authored draw rule keeps both target IDs, both placements and all three discrete keys',async()=>{
  const {parts}=await build(drawRulesFixture(),'Stack','StackMachine');
  const stack=parts.core.nodes.find(n=>n.extensions?.riveDrawOrder).extensions.riveDrawOrder;
  assert.deepEqual(stack.targets.map(t=>t.before).sort(),[false,true]);
  const state=parts['state-machine'], channel=state.channels.find(c=>c.path==='drawRules.target');
  assert.equal(channel.target,stack.rules[0].id);
  assert.equal(channel.defaultValue,11);
  assert.deepEqual(state.clips.flatMap(c=>c.tracks.filter(t=>t.channel===channel.id))[0].keys.map(k=>k.value),[11,12,11,11]);
});

test('two intersecting masks retain the moving ancestor and the inner even-odd hole',async()=>{
  const {parts}=await build(animatedMasksFixture(),'Masks','Slide');
  const target=parts.core.nodes.find(n=>n.composite?.layers?.length===2);
  const masks=target.composite.layers.map(l=>parts.core.nodes.find(n=>n.id===l.source));
  assert.deepEqual(masks.map(n=>n.components[0].fillRule),['evenodd','nonzero']);
  assert.equal(parts['state-machine'].channels.some(c=>c.target===masks[0].parent && c.path==='transform.position'),true);
});

test('single-line obscured input serializes only its masked display in the layout',async()=>{
  const {parts}=await build(editableField(true),'Editor','Input');
  const block=parts['responsive-layout'].textBlocks[0];
  assert.equal(block.runs[0].text,'••');
  assert.equal(parts.core.nodes.find(n=>n.id===block.id)?.extensions.rivePasswordInitial,'AA');
});
test('standard mapping filters remain distinct from raw input indices',async()=>{
  const {parts}=await build(editableField(false,true),'Editor','Input');
  assert.deepEqual(parts.interaction.listeners.filter(l=>l.gamepad).map(l=>l.gamepad),[
    {control:'standard-button:2',phase:'down'},{control:'standard-button:2',phase:'up'}]);
});
test('editable text reuses one archived font and the interaction router retains key and gamepad phases',async()=>{
  const {files,parts}=await build(editableField(),'Editor','Input');
  const layout=parts['responsive-layout'],block=layout.textBlocks[0],asset=layout.assets[0];
  assert.equal(block.input.multiline,false);
  assert.equal(block.runs[0].text,'AA');
  assert.equal(block.input.valuePort,block.runs[0].valuePort);
  assert.ok(block.input.cursorPort && block.input.selectionPort);
  assert.equal(asset.source.kind,'referenced');
  assert.equal(asset.source.uri,parts.core.resources[0].uri);
  assert.equal(files.filter(f=>f.path===asset.source.uri).length,1);
  assert.equal(parts.interaction.targets.some(t=>t.focusable),true);
  const keys=parts.interaction.listeners.filter(l=>l.event==='keyboard');
  assert.deepEqual(keys.map(k=>[k.key,k.modifiers,k.keyPhase]),[['a',['shift'],'down'],['a',['shift'],'up']]);
  assert.deepEqual(parts.interaction.listeners.filter(l=>l.gamepad).map(l=>l.gamepad),[
    {control:'button:2',phase:'down'},{control:'button:2',phase:'up'}]);
});

test('OpenType liga=0 disables actual substitution without contaminating the default shape cache',()=>{
  const bytes=readFileSync(new URL('./fixtures/paint-probe.otf',import.meta.url));
  const font=opentype.parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const a=font.charToGlyphIndex('A');
  font.substitution.add('liga',{sub:[a,a],by:a});
  const metrics=createFontMetrics(new Map([[0,{bytes:new Uint8Array(font.toArrayBuffer())}]]),[],hb)(0);
  const feature=value=>styleFeatures([{sourceName:'TextStyleFeature',fields:{tag:0x6c696761,featureValue:value}}]);
  assert.equal(metrics.forAxes({},feature(0)).plan('AA').positions.length,2);
  assert.equal(metrics.forAxes({},feature(1)).plan('AA').positions.length,1);
  assert.equal(metrics.plan('AA').positions.length,1);
});
