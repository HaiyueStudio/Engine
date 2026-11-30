import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { guiRuntimeDocs } from '../scripts/gui-runtime-docs.mjs';

test('GUI packaging strips only plain documentation from JavaScript and keeps source mappings', () => {
  const id = fileURLToPath(new URL('../src/gui/fixture.ts', import.meta.url));
  const source = [
    '/** The text also appears in the generated declaration. */',
    'export class Example {',
    '  /** @deprecated use other */ method() { return "/** text */"; }',
    '  template() { return `/** literal */`; }',
    '}',
    '/** Copyright Example Authors */',
    'export const instance = /* @__PURE__ */ new Example();',
  ].join('\n');
  const plugin = guiRuntimeDocs();
  const result = plugin.transform(source, id);
  assert.ok(!result.code.includes('generated declaration'));
  for (const kept of ['@deprecated', '/** text */', '/** literal */', 'Copyright', '@__PURE__']) {
    assert.ok(result.code.includes(kept));
  }
  assert.deepEqual(result.map.sourcesContent, [source]);
  assert.equal(plugin.transform(source, id.replace('.ts', '.d.ts')), null);
  const outsideGui = fileURLToPath(new URL('../src/core/fixture.ts', import.meta.url));
  assert.equal(plugin.transform(source, outsideGui), null);
});
