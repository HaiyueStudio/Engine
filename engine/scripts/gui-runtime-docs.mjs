import { fileURLToPath } from 'node:url';
import { sep } from 'node:path';
import MagicString from 'magic-string';
import ts from 'typescript';

const gui = fileURLToPath(new URL('../src/gui/', import.meta.url)).split(sep).join('/');

/** The TypeScript plugin already emits API documentation in declarations and source maps. */
export function guiRuntimeDocs() {
  return {
    name: 'gui-runtime-docs',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').startsWith(gui) || !id.endsWith('.ts') || id.endsWith('.d.ts') || !code.includes('/**')) return null;
      const source = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
      const edits = new MagicString(code);
      const visited = new Set();
      function visit(node) {
        for (const doc of node.jsDoc ?? []) {
          if (visited.has(doc.pos)) continue;
          visited.add(doc.pos);
          const text = code.slice(doc.pos, doc.end);
          // Retain annotations, license notices and build instructions verbatim.
          if (/[@#]|copyright|licen[cs]e|SPDX|__PURE__|__NO_SIDE_EFFECTS__/i.test(text)) continue;
          edits.overwrite(doc.pos, doc.end, /[\r\n\u2028\u2029]/.test(text) ? '\n' : ' ');
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
      if (!edits.hasChanged()) return null;
      return { code: edits.toString(), map: edits.generateMap({ source: id, hires: true, includeContent: true }) };
    },
  };
}
