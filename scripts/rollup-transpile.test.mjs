import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, mkdirSync, readFileSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import ts from 'typescript';
import {typeScriptTranspile} from '../config/rollup-transpile.js';
import {exampleTypeScript} from '../examples/scripts/example-typescript.mjs';

const context = {error(message) { throw new Error(message); }};
const execute = code => import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
test('reachable TypeScript emission preserves executable enums, class fields and source maps', async () => {
  const source = 'enum Mode { Ready = 7 }; class State { value: number = Mode.Ready }; export const result = new State().value;';
  const plugin = typeScriptTranspile({compilerOptions: {target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, sourceMap: true, inlineSources: true}});
  const emitted = plugin.transform.call(context, source, '/fixture/worker.ts');
  assert.equal((await execute(emitted.code)).result, 7);
  assert.deepEqual(emitted.map.sourcesContent, [source]);
  assert.equal(plugin.transform.call(context, '', '/fixture/worker.d.ts'), null);
  assert.equal(plugin.transform.call(context, '', '/fixture/runtime.js'), null);
});
test('worker emission reads inherited project options and never emits declarations', async () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'haiyue-transpile-')));
  try {
    mkdirSync(join(directory, 'src'));
    writeFileSync(join(directory, 'base.json'), JSON.stringify({compilerOptions: {target: 'ES2017', module: 'ESNext', declaration: true, sourceMap: true}}));
    writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify({extends: './base.json', include: ['src/**/*.ts']}));
    const source = 'export class State { value: number = 9 }; export const result = new State().value;';
    writeFileSync(join(directory, 'src/worker.ts'), source);
    const plugin = typeScriptTranspile({tsconfig: join(directory, 'tsconfig.json')});
    const emitted = plugin.transform.call(context, source, join(directory, 'src/worker.ts'));
    assert.match(emitted.code, /constructor\(/);
    assert.equal((await execute(emitted.code)).result, 9);
    assert.equal(Object.hasOwn(emitted, 'declaration'), false);
    writeFileSync(join(directory, 'src/math.ts'), 'export const value: number = 1;');
    assert.equal(plugin.resolveId('./math.js', join(directory, 'src/worker.ts')), join(directory, 'src/math.ts'));
    writeFileSync(join(directory, 'src/math.js'), 'export const value = 2;');
    assert.equal(plugin.resolveId('./math.js', join(directory, 'src/worker.ts')), null, 'Existing JavaScript remains authoritative');
  } finally {
    assert.equal(dirname(directory), realpathSync(tmpdir()));
    rmSync(directory, {recursive: true, force: true});
  }
});
test('syntax errors remain fatal in the worker emission pass', () => {
  const plugin = typeScriptTranspile({compilerOptions: {module: ts.ModuleKind.ESNext}});
  assert.throws(() => plugin.transform.call(context, 'export const = ;', '/fixture/broken.ts'), /error TS/);
});
test('examples share the emitter without changing existing decorator and helper semantics', async () => {
  const source = 'export class State { value: number = 11 }; export const result = new State().value;';
  assert.equal((await execute(exampleTypeScript().transform.call(context, source, '/fixture/example.ts').code)).result, 11);
  assert.equal(exampleTypeScript().name, 'haiyue-example-typescript');
});
test('Extensions checks the full project first and prunes declarations before the worker and before packing', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url)), pkg = JSON.parse(readFileSync(resolve(root, 'extensions/package.json')));
  const previousCwd = process.cwd();
  let primary;
  try { process.chdir(resolve(root, 'extensions')); primary = await import('../extensions/rollup.config.js'); }
  finally { process.chdir(previousCwd); }
  assert(primary.default.plugins.some(plugin => plugin.name === 'typescript'), 'Library pass must retain full project typechecking');
  const configPath = resolve(root, 'extensions/tsconfig.json'), read = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(configPath));
  assert(parsed.fileNames.includes(resolve(root, 'extensions/src/gltf-worker-runtime.ts').replaceAll('\\', '/')));
  const stages = pkg.scripts.build.split(' && ');
  assert.match(stages[0], /build-rollup-once\.mjs$/);
  assert.match(stages[1], /prune-package-declarations\.mjs extensions$/);
  assert.match(stages[2], /build-rollup-once\.mjs rollup\.worker\.config\.js$/);
  assert.match(pkg.scripts.prepack, /prune-package-declarations\.mjs extensions$/);
});
