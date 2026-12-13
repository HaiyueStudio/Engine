import test from 'node:test';
import assert from 'node:assert/strict';
import { minify } from 'terser';

test('minification excludes original contents supplied by an input source map', async () => {
  const inputMap = { version: 3, names: [], sources: ['source.ts'], sourcesContent: ['const sourceOnlyMarker = 123;'], mappings: 'AAAA' };
  const result = await minify({ 'compiled.js': 'console.log(123);' }, { sourceMap: { content: inputMap, includeSources: false } });
  assert.ok(result.code.includes('123'));
  const map = typeof result.map === 'string' ? JSON.parse(result.map) : result.map;
  assert.ok(map.sources.includes('source.ts'));
  assert.ok(!map.sourcesContent?.some(value => typeof value === 'string' && value.includes('sourceOnlyMarker')));
});
