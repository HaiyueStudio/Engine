import assert from 'node:assert/strict';
import test from 'node:test';
import {variableFontWeight} from '../dist-test/animation/AnimationOpenType.js';
import {AnimationTextRasterizer} from '../dist-test/animation/AnimationTextRasterizer.js';

test('only non-default, bounded weight instances select native shaping', () => {
  const data = new ArrayBuffer(84), view = new DataView(data);
  view.setUint32(0, 0x10000);
  view.setUint16(4, 1);
  view.setUint32(12, 0x66766172);
  view.setUint32(20, 28);
  view.setUint32(24, 56);
  view.setUint16(28, 1);
  view.setUint16(32, 16);
  view.setUint16(36, 2);
  view.setUint16(38, 20);
  view.setUint32(44, 0x77647468); // wdth precedes wght
  view.setUint32(64, 0x77676874);
  [100, 400, 750].forEach((n, i) => view.setInt32(68 + i * 4, n * 65536));
  assert.equal(variableFontWeight(data, 'bold'), 700);
  assert.equal(variableFontWeight(data, '900'), 750);
  assert.equal(variableFontWeight(data, 50), 100);
  assert.equal(variableFontWeight(data, 400), undefined);
  for (let bytes = 0; bytes < data.byteLength; bytes++)
    assert.equal(variableFontWeight(data.slice(0, bytes), 700), undefined);
  view.setUint16(38, 4);
  assert.equal(variableFontWeight(data, 700), undefined);
  view.setUint16(38, 20);
  view.setUint32(64, 0x6f70737a);
  assert.equal(variableFontWeight(data, 700), undefined);
});

function wrap(text, width, split) {
  const rasterizer = new AnimationTextRasterizer({
    type:'text2d', text, size:[width, 200], wrap:'word', fontSize:10, color:[1,1,1,1],
    styleRuns:[{start:0, end:split}, {start:split, end:text.length, fontWeight:700}],
  }, {rasterize:false});
  try {
    const plan = rasterizer.evaluateGlyphLayout(0, value => ({width:[...value].length, ascent:8, descent:2}));
    return plan.lines.map(line => line.glyphs.map(glyph => glyph.value).join(''));
  } finally { rasterizer.destroy(); }
}

test('styled wrapping keeps punctuation with words across font changes without losing glyphs', () => {
  assert.deepEqual(wrap('from A.D.', 8, 8), ['from ', 'A.D.']);
  assert.deepEqual(wrap('from A.D.', 7, 7), ['from ', 'A.D.']);
  assert.deepEqual(wrap('go (abc)', 6, 4), ['go ', '(abc)']);
  assert.deepEqual(wrap('abcde', 2, 2), ['ab', 'cd', 'e']);
});

test('fractional text bounds position plain and styled glyphs before bitmap allocation', () => {
  for (const textAlign of ['center', 'right']) {
    for (const styleRuns of [[], [{start:0, end:2, fontWeight:700}]]) {
      const size = [104.9296875, 28.125];
      const rasterizer = new AnimationTextRasterizer({
        type:'text2d', text:'12', size, textAlign, styleRuns, fontSize:10, color:[1,1,1,1],
      }, {rasterize:false});
      try {
        const plan = rasterizer.evaluateGlyphLayout(0, text => ({width:text.length * 5, ascent:8, descent:2}));
        assert.deepEqual(plan.size, size);
        assert.equal(plan.lines[0].width, 10);
        assert.equal(plan.lines[0].x, (size[0] - 10) / (textAlign === 'center' ? 2 : 1));
      } finally { rasterizer.destroy(); }
    }
  }
});
