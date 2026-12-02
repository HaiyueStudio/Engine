import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSpineAssetPayload } from '../dist/experimental-spine-worker.js';

const emptySkeleton = { bones: [], slots: [] };

test('Spine atlas regions retain legacy and packed properties across pages and CRLF', () => {
  const atlasText = [
    'characters.png', 'size: 64,64', 'filter: Linear,Linear',
    ' hero ', '  rotate: true', '  xy: 1, 2', '  size: 10, 20', '  orig: 14, 24',
    '  offset: -1, +2', '  index: -1', '',
    'props.png', 'format: RGBA8888', 'torch', 'bounds: 2, 4, 8, 16',
    'offsets: -1.5, 2, 16, 32', 'rotate: 270', 'spark', 'bounds: 3,4,5,6', 'rotate: false',
  ].join('\r\n');
  const { regions } = parseSpineAssetPayload({ json: emptySkeleton, atlasText });
  assert.deepEqual(regions, [
    ['hero', { name: 'hero', page: 'characters.png', x: 1, y: 2, width: 10, height: 20,
      originalWidth: 14, originalHeight: 24, offsetX: -1, offsetY: 2, rotate: 90 }],
    ['torch', { name: 'torch', page: 'props.png', x: 2, y: 4, width: 8, height: 16,
      originalWidth: 16, originalHeight: 32, offsetX: -1.5, offsetY: 2, rotate: 270 }],
    ['spark', { name: 'spark', page: 'props.png', x: 3, y: 4, width: 5, height: 6,
      originalWidth: 5, originalHeight: 6, offsetX: 0, offsetY: 0, rotate: 0 }],
  ]);
});

test('Spine atlas distinguishes empty fields from missing and invalid fields on repeated properties', () => {
  const atlasText = [
    'page.png', 'size: 32,32', 'r', 'bounds: 1,2,3,4', 'xy: ,', 'size: 9',
    'offsets: 1,2,8,9', 'offsets: -2e1, bad, Infinity', 'orig: 7, , 77', 'size: NaN,5',
  ].join('\n');
  const { regions } = parseSpineAssetPayload({ json: emptySkeleton, atlasText });
  assert.deepEqual(regions, [['r', { name: 'r', page: 'page.png', x: 0, y: 0, width: 9, height: 5,
    originalWidth: 7, originalHeight: 0, offsetX: -20, offsetY: 2, rotate: 0 }]]);
});

test('Spine bones preserve defaults, explicit zero scales and absent optional fields in the worker payload', () => {
  const json = { slots: [], bones: [
    { name: 'root' }, { name: 'child', parent: 'root', inherit: 'onlyTranslation', scaleX: 0, x: -2 },
    { name: 'other', inherit: 'normal' }, { name: 'leaf', parent: 'child' },
  ] };
  const { data } = parseSpineAssetPayload({ json, atlasText: '' });
  const defaults = { x: 0, y: 0, rotation: 0, shearX: 0, shearY: 0, scaleX: 1, scaleY: 1, length: 0 };
  assert.deepEqual(data.bones, [
    { name: 'root', ...defaults },
    { name: 'child', parent: 'root', inherit: 'onlyTranslation', ...defaults, scaleX: 0, x: -2 },
    { name: 'other', inherit: 'normal', ...defaults },
    { name: 'leaf', parent: 'child', ...defaults },
  ]);
});

test('atlas pixel coordinates retain numeric syntax beyond short decimal integers', () => {
  const atlasText = [
    'page.png', 'size: 32,32', 'r', 'bounds: 123456789,1234567890,0xff,2.5e1',
    'offsets: -0,\t+4.5 ,00003,41x',
  ].join('\r\n');
  const { regions: [[, r]] } = parseSpineAssetPayload({ json: emptySkeleton, atlasText });
  assert.deepEqual([r.x, r.y, r.width, r.height], [123456789, 1234567890, 255, 25]);
  assert.deepEqual([r.offsetX, r.offsetY, r.originalWidth, r.originalHeight], [-0, 4.5, 3, 0]);
});
