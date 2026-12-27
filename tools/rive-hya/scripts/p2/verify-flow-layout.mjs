// Test-only oracle. Install yoga-layout@3.2.1 under artifacts/flow-oracle.
// Pass a full engine checkout with its workspace dependencies installed.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import Yoga from '../../artifacts/flow-oracle/node_modules/yoga-layout/dist/src/index.js';
import { compileFlowBoxes } from '../flow-layout.mjs';
import { compareNodeGeometry } from './compare-node-geometry.mjs';
const version = JSON.parse(
  readFileSync(new URL('../../artifacts/flow-oracle/node_modules/yoga-layout/package.json', import.meta.url)),
).version;
assert.equal(version, '3.2.1');
const root = resolve(process.argv[2] ?? '../..');
const { importAnimationSource } = await import(
  pathToFileURL(resolve(root, 'extensions/test/helpers/private-animation-source.mjs'))
);
const { CoreFlowLayout } = await importAnimationSource('animation/production/CoreFlowLayout.ts');
const results = [];
const snapshot = (node, x, y, width, height) => ({
  node,
  bounds: [0, 0, width, height],
  matrix: [1, 0, 0, 1, x, y],
});
for (const mode of [
  'row',
  'reverse',
  'column',
  'wrap',
  'wrap-reverse',
  'rtl',
  'percent',
  'absolute',
  'nested',
  'fill',
  'min-max',
]) {
  const entries = [],
    refs = [],
    tree = Yoga.Node.create();
  tree.setWidth(240);
  tree.setHeight(120);
  tree.setAlignItems(Yoga.ALIGN_CENTER);
  tree.setAlignContent(Yoga.ALIGN_CENTER);
  tree.setJustifyContent(Yoga.JUSTIFY_CENTER);
  tree.setPadding(Yoga.EDGE_ALL, 6);
  tree.setGap(Yoga.GUTTER_ALL, 4);
  const column = mode === 'column',
    reverse = mode === 'reverse',
    rtl = mode === 'rtl',
    wrap = mode.startsWith('wrap');
  tree.setFlexDirection(
    column ? Yoga.FLEX_DIRECTION_COLUMN : reverse ? Yoga.FLEX_DIRECTION_ROW_REVERSE : Yoga.FLEX_DIRECTION_ROW,
  );
  if (wrap) tree.setFlexWrap(mode === 'wrap' ? Yoga.WRAP_WRAP : Yoga.WRAP_WRAP_REVERSE);
  function append(i, sourceName, fields, style) {
    const objectId = 'n' + i;
    entries.push({
      objectId,
      sourceObjectId: objectId,
      componentIndex: i,
      scopeKey: 'root',
      sourceName,
      fields: { ...fields, styleId: i + 100 },
    });
    entries.push({
      objectId: 's' + i,
      componentIndex: i + 100,
      scopeKey: 'root',
      sourceName: 'LayoutComponentStyle',
      fields: style,
    });
  }
  // Exercise a fresh constrained solve, independently of baked or reference coordinates.
  tree.setMinWidth(0);
  append(
    0,
    'Artboard',
    { width: 240, height: 120 },
    {
      layoutAlignmentType: 4,
      minWidth: 0,
      minWidthUnitsValue: 1,
      flexDirectionValue: column ? 0 : reverse ? 3 : 2,
      directionValue: rtl ? 2 : 1,
      flexWrapValue: wrap ? (mode === 'wrap' ? 1 : 2) : 0,
      paddingTop: 6,
      paddingLeft: 6,
      paddingBottom: 6,
      paddingRight: 6,
      gapHorizontal: 4,
      gapVertical: 4,
    },
  );
  refs.push(tree);
  for (let i = 1; i <= 3; i++) {
    const n = Yoga.Node.create(),
      w = wrap && i !== 1 ? 96 : 32,
      h = 16;
    const fields = { width: w, height: h, parentId: 0 },
      style = {};
    n.setWidth(w);
    n.setHeight(h);
    if (mode === 'percent' && i === 2) {
      style.widthUnitsValue = 2;
      fields.width = 50;
      n.setWidthPercent(50);
    }
    if (mode === 'min-max' && i === 2) {
      style.minWidth = 52;
      style.minWidthUnitsValue = 1;
      style.maxWidth = 72;
      style.maxWidthUnitsValue = 1;
      n.setMinWidth(52);
      n.setMaxWidth(72);
    }
    if (mode === 'absolute' && i === 3) {
      Object.assign(style, {
        positionTypeValue: 2,
        positionRight: 8,
        positionRightUnitsValue: 1,
        positionTop: 12,
        positionTopUnitsValue: 1,
      });
      n.setPositionType(Yoga.POSITION_TYPE_ABSOLUTE);
      n.setPosition(Yoga.EDGE_RIGHT, 8);
      n.setPosition(Yoga.EDGE_TOP, 12);
    }
    if (mode === 'fill' && i === 2) {
      style.layoutWidthScaleType = 1;
      n.setFlexGrow(1);
      n.setFlexShrink(1);
    }
    if (mode === 'nested' && i === 2) {
      fields.instanceWidthScaleType = 2;
      n.setWidthAuto();
      n.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
    }
    append(i, mode === 'nested' && i === 2 ? 'NestedArtboardLayout' : 'LayoutComponent', fields, style);
    tree.insertChild(n, i - 1);
    refs.push(n);
  }
  if (mode === 'nested') {
    const board = Yoga.Node.create(),
      line = Yoga.Node.create();
    board.setHeight(16);
    line.setHeight(16);
    line.setWidth(10);
    refs[2].insertChild(board, 0);
    board.insertChild(line, 0);
    refs.push(board, line);
    append(4, 'Artboard', { width: 10, height: 16, parentId: 2 }, {});
    append(
      5,
      'LayoutComponent',
      { width: 10, height: 16, parentId: 4 },
      { layoutWidthScaleType: 2, intrinsicallySizedValue: true },
    );
    entries.push({
      sourceName: 'Text',
      objectId: 'text',
      scopeKey: 'root',
      componentIndex: 6,
      fields: { parentId: 5 },
    });
  }
  const plans = compileFlowBoxes({ entries }, new Set(['n1']));
  const layoutNodes = refs.map((_, i) => {
    const { fields } = entries.find((e) => e.componentIndex === i);
    return {
      source: {
        id: 'n' + i,
        parent: i ? 'n' + fields.parentId : undefined,
        extensions: { flowBoxV1: { ...plans.get('n' + i), size: [fields.width, fields.height] } },
      },
      transform: {
        x: 0,
        y: 0,
        setPosition(x, y) {
          this.x = x;
          this.y = y;
        },
      },
      visuals: [],
    };
  });
  const current = layoutNodes.map((n) => [...n.source.extensions.flowBoxV1.size]);
  const nodes = [...layoutNodes].reverse();
  let count = 1;
  if (mode === 'nested')
    nodes.push({
      source: { id: 'text', parent: 'n5' },
      visuals: [
        {
          textRasterizer: {
            component: { text: 'A' },
            evaluateDocument: () => ({ text: 'A'.repeat(count) }),
            measureFlow: (_, initial) => [initial ? 10 : count * 10, 16],
            setFlowDelta() {},
          },
        },
      ],
    });
  const layout = new CoreFlowLayout(nodes);
  try {
    for (const [index, width] of [32, 56, 32].entries()) {
      count = index === 1 ? 5 : 1;
      refs[1].setWidth(width);
      if (mode === 'nested') refs[5].setWidth(count * 10);
      tree.calculateLayout(undefined, undefined, rtl ? Yoga.DIRECTION_RTL : Yoga.DIRECTION_LTR);
      const expected = refs.map((n, i) => {
        let x = 0,
          y = 0;
        for (let p = n; p; p = p.getParent()) {
          x += p.getComputedLeft();
          y += p.getComputedTop();
        }
        return snapshot('n' + i, x, y, n.getComputedWidth(), n.getComputedHeight());
      });
      layoutNodes.forEach((n) => n.transform.setPosition(0, 0));
      layout.apply(nodes, index, new Map([['n1', { width }]]), (n, [w, h], dw, dh) => {
        current[layoutNodes.indexOf(n)] = [w + dw, h + dh];
      });
      const actual = layoutNodes.map((n, i) => {
        let x = 0,
          y = 0;
        for (let p = n; p; p = layoutNodes.find((v) => v.source.id === p.source.parent)) {
          x += p.transform.x;
          y -= p.transform.y;
        }
        return snapshot(n.source.id, x, y, ...current[i]);
      });
      const diff = compareNodeGeometry(expected, actual);
      results.push({ mode, index, ...diff });
    }
  } finally {
    layout.dispose();
    tree.freeRecursive();
  }
}
const failures = results.filter((r) => r.status !== 'matched-observations');
console.log(
  JSON.stringify(
    { version, frames: results.length, nodes: results.reduce((s, r) => s + r.samples, 0), failures },
    null,
    2,
  ),
);
if (failures.length) process.exitCode = 1;
