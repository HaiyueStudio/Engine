import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFlowBoxes, resolveRiveGrid } from '../scripts/flow-layout.mjs';
import { lowerBoundCore } from '../scripts/bound-properties.mjs';
import { compareNodeGeometry, compareSdkReplays } from '../scripts/p2/compare-node-geometry.mjs';
import { parseHyaComposition } from '@haiyue/animation-spec/hya-production';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../dist/convert/index.js';
import { convert } from '../scripts/conversion.mjs';
import { flowProbe } from './fixtures/flow-probe.mjs';
import { compareCase } from '../scripts/p1/results.mjs';
test('grid reserves explicitly placed spans before auto placement and cycles implicit tracks on both sides', () => {
  const tracks = [[0,40],[0,60],[1,12],[2,9],[2,11],[3,7]].map(([collection,trackValue])=>({collection,trackValue}));
  const grid = resolveRiveGrid(tracks, [
    {}, {gridColumn:-3,gridRow:1}, {gridColumn:1,gridRow:1,gridColumnSpan:2},
    {gridColumn:4,gridRow:1}, {gridRow:1,gridColumnSpan:1}, {gridColumn:-1,gridRow:2}
  ]);
  assert.deepEqual(grid.columns.map(t=>t.trackValue), [11,40,60,9,11]);
  assert.deepEqual(grid.rows.map(t=>t.trackValue),[12,7]);
  assert.deepEqual(grid.cells.map(c=>[c.column,c.row]),[[0,1],[0,0],[1,0],[4,0],[3,0],[2,1]]);
  assert.throws(()=>resolveRiveGrid(tracks,[{gridColumn:65537}]),/budget/);
});
test('a real width binding sizes the local rectangle, retaining its pivot and numeric path basis', async () => {
  const result = await convert(flowProbe(true), { artboard: 'Panel' }, 'MIT', '2.40.0', 'candidate');
  const files = decodeRiveHyaArchive(result.packageBytes, RIVE_CONVERSION_HARD_LIMITS);
  const { document } = parseHyaComposition(files.find((f) => f.path === 'composition.json').bytes);
  const bindings = document.parts.find((p) => p.id === 'data-binding').document.bindings;
  assert.deepEqual(
    bindings.map((b) => b.targetPath),
    [
      ['layout', 'width'],
      ['layout', 'width'],
    ],
  );
  const nodes = document.parts.find((p) => p.id === 'core').document.nodes;
  const shape = nodes.find((n) => n.name === 'Dot');
  const path = shape.components[0].values;
  assert.deepEqual([...path], [-10, -10, 10, -10, 10, 10, -10, 10]);
  const { width, height } = shape.extensions.flowPathV1;
  assert.deepEqual(
    [...path].map((v, i) => v + width[i] * 4 + height[i] * 2),
    [-12, -11, 12, -11, 12, 11, -12, 11],
  );
});
test('structural layout observations remain separate from paint and require a complete second replay', () => {
  const node = { node: 'cell', bounds: [1, 2, 3, 4], matrix: [1, 0, 0, 1, 0, 0] };
  const run = { observations: [{ id: 'a', layoutGeometry: [node] }] };
  const sample = (sdk) =>
    compareSdkReplays({ cases: [{ id: 'grid', scenarioSha256: 'fixture', observations: { sdk } }] });
  assert.equal(sample([run, run]).cases[0].samples, 1);
  assert.equal(sample([run]).status, 'incomplete-or-different');
  assert.equal(
    sample([run, { observations: [{ id: 'a', nodeGeometry: [node] }] }]).status,
    'incomplete-or-different',
  );
});
function entry(index, sourceName, fields, scopeKey = 'a') {
  return {
    objectId: scopeKey + index,
    sourceObjectId: 'local' + index,
    componentIndex: index,
    scopeKey,
    sourceName,
    fields,
  };
}
test('flow conversion captures units before baking and only emits participating trees', () => {
  const a = entry(0, 'Artboard', { styleId: 1, width: 256, height: 128 });
  const s = entry(1, 'LayoutComponentStyle', {
    flexDirectionValue: 3,
    paddingRight: 5,
    paddingRightUnitsValue: 2,
    gapHorizontal: 6,
  });
  const b = entry(2, 'LayoutComponent', { styleId: 3, parentId: 0, width: 40, height: 20 });
  const sb = entry(3, 'LayoutComponentStyle', { widthUnitsValue: 2 });
  const entries = [a, s, b, sb];
  assert.equal(compileFlowBoxes({ entries }).size, 0);
  const boxes = compileFlowBoxes({ entries }, new Set([b.sourceObjectId]));
  b.fields.width = 102.4;
  assert.deepEqual(boxes.get(b.objectId).style.width, { percent: 40 });
  assert.deepEqual(boxes.get(a.objectId).style.padding, { right: { percent: 5 } });
  assert.equal(boxes.get(a.objectId).style.direction, 'row-reverse');
  assert.equal(boxes.get(a.objectId).style.columnGap, 6);
  const slots = new Map(entries.map((e) => [e.componentIndex, e]));
  const link = (key) => ({
    owner: { visit: { neutralObjectId: b.sourceObjectId } },
    record: { visit: { neutralObjectId: 'b' + key } },
    key,
    kind: 'number',
    property: 'prop' + key,
  });
  const calls = [];
  const lower = (entries, enabled) =>
    lowerBoundCore({ entries, bind: (...args) => calls.push(args) }, slots, new Map(), new Map(), enabled);
  assert.equal(lower([link(7)], false).size, 0);
  assert.equal(lower([link(7), link(7)], true).size, 0);
  assert.equal(lower([link(7), link(8)], true).size, 2);
  assert.deepEqual(
    calls.map((a) => a.slice(2)),
    [
      ['a2', ['layout', 'width']],
      ['a2', ['layout', 'height']],
    ],
  );
});
test('nested artboards preserve local slot namespaces and intrinsic text ownership', () => {
  const entries = [
    entry(0, 'Artboard', { width: 300, height: 100 }),
    entry(1, 'NestedArtboardLayout', { parentId: 0, instanceWidthScaleType: 2, height: 20 }),
    entry(0, 'Artboard', { styleId: 1, width: 10, height: 20 }, 'b'),
    entry(1, 'LayoutComponentStyle', { intrinsicallySizedValue: true }, 'b'),
    entry(2, 'Text', { parentId: 0 }, 'b'),
  ];
  const boxes = compileFlowBoxes({ entries, parentNodeByObjectId: new Map([['b0', 'a1']]) });
  assert.equal(boxes.size, 3);
  assert.equal(boxes.get('b0').measureText, true);
  assert.equal(boxes.get('b0').style.width, 'auto');
  assert.deepEqual(boxes.get('b0').style.height, { percent: 100 });
});
test('geometry observations compare repeated paints, local rectangles and affine world boxes independently', () => {
  const p = { part: 'core', node: 'a', bounds: [1, 2, 10, 20], matrix: [0, 1, -1, 0, 10, 20] };
  const q = { ...p, node: 'b' };
  const frame = [p, q, p];
  assert.equal(compareNodeGeometry(frame, structuredClone(frame)).status, 'matched-observations');
  assert.equal(compareNodeGeometry(frame, [p, p, q]).differences[0].field, 'order');
  assert.equal(compareNodeGeometry(frame, [p, q]).status, 'different');
  assert.equal(compareNodeGeometry([p], [{ ...p, matrix: [NaN, 1, -1, 0, 10, 20] }]).status, 'unobserved');
  assert.equal(compareNodeGeometry([p], [{ ...p, bounds: null }]).status, 'unobserved');
  const rotated = compareNodeGeometry([p], [{ ...p, matrix: [1, 0, 0, 1, 10, 20] }]);
  assert.deepEqual(
    rotated.differences.map((d) => d.field),
    ['matrix', 'worldBounds'],
  );
  assert.deepEqual(rotated.differences[1].expected, [-12, 21, 20, 10]);
  const capture = (nodeGeometry) => [
    { observations: [{ nodeGeometry, image: { inkBounds: [0, 0, 20, 10] } }] },
  ];
  const compare = (sdk) =>
    compareCase(
      { observations: { official: capture(frame), sdk: capture(sdk) } },
      { steps: [{ id: '0' }], replays: 1 },
      ['geometryAndDrawOrder'],
    ).geometryAndDrawOrder;
  assert.equal(compare(undefined).status, 'unobserved');
  assert.equal(compare([p, q, { ...p, bounds: [0, 0, 10, 20] }]).status, 'different');
  assert.equal(compare(frame).status, 'matched-observations');
});

test('absolute pins retain omitted zero offsets without constraining auto axes',()=>{
  const parent=entry(0,'Artboard',{styleId:1,width:600,height:300});
  const style=entry(1,'LayoutComponentStyle',{});
  const child=entry(2,'LayoutComponent',{parentId:0,styleId:3,width:30,height:50});
  const pins=entry(3,'LayoutComponentStyle',{positionTypeValue:2,positionLeftUnitsValue:1,
    positionRightUnitsValue:1,positionBottomUnitsValue:2,positionTopUnitsValue:0});
  const boxes=compileFlowBoxes({entries:[parent,style,child,pins]},new Set([child.sourceObjectId]));
  assert.deepEqual(boxes.get(child.objectId).style.inset,{left:0,right:0,bottom:{percent:0}});
});
