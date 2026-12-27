import test from 'node:test';
import assert from 'node:assert/strict';
import {keyedPropertyName} from '../scripts/evaluate.mjs';

test('keyed coordinates honor their source declaration even when field names match', () => {
  const root = {sourceName: 'RootBone'};
  const shape = {sourceName: 'Shape'};
  assert.equal(keyedPropertyName(root, 13), null);
  assert.equal(keyedPropertyName(root, 90), 'x');
  assert.equal(keyedPropertyName(shape, 13), 'x');
  assert.equal(keyedPropertyName(shape, 90), null);
  assert.equal(keyedPropertyName(null, 90), null);
});
