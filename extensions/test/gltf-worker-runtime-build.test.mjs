import assert from 'node:assert/strict';
import {readFileSync, mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync} from 'node:fs';
import {resolve, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Worker} from 'node:worker_threads';
import test from 'node:test';
import ts from 'typescript';
import {startHttpFixtureServer} from '../../scripts/webgpu-gate/chrome-runner.mjs';

test('built glTF module worker stays self-contained and transfers parsed triangle geometry', {timeout: 20000}, async () => {
  const root = fileURLToPath(new URL('../..', import.meta.url)), artifacts = resolve(root, 'artifacts');
  mkdirSync(artifacts, {recursive: true});
  const directory = realpathSync(mkdtempSync(resolve(artifacts, 'gltf-worker-build-'))), runtime = new URL('../dist/gltf-worker-runtime.js', import.meta.url);
  const syntax = ts.createSourceFile('worker.js', readFileSync(runtime, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  for (const statement of syntax.statements) if ((ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier) {
    assert.fail('Standalone module worker must not require an external module: ' + statement.moduleSpecifier.text);
  }
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices = new Uint16Array([0, 1, 2]);
  const bytes = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(indices.buffer)]);
  const gltf = {asset: {version: '2.0'}, buffers: [{uri: 'data:application/octet-stream;base64,' + bytes.toString('base64'), byteLength: bytes.length}],
    bufferViews: [{buffer: 0, byteLength: 36}, {buffer: 0, byteOffset: 36, byteLength: 6}],
    accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3'}, {bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR'}],
    meshes: [{primitives: [{attributes: {POSITION: 0}, indices: 1}]}]};
  writeFileSync(resolve(directory, 'triangle.gltf'), JSON.stringify(gltf));
  let server, worker;
  try {
    server = await startHttpFixtureServer(directory);
    const source = `import {parentPort,workerData} from 'node:worker_threads';
      const runtime=await import(workerData.runtime);
      const parsed=await runtime.loadParsedGltfAsset(workerData.url);
      const matrix=await runtime.prepareGltfGeometryPayloads(parsed.gltf,parsed.buffers);
      const payload=matrix[0][0];
      parentPort.postMessage({positions:payload.positions,indices:payload.indices,normals:payload.normals},[payload.positions.buffer,payload.indices.buffer,payload.normals.buffer]);`;
    worker = new Worker(new URL('data:text/javascript;base64,' + Buffer.from(source).toString('base64')), {
      workerData: {runtime: runtime.href, url: server.origin + '/triangle.gltf'},
    });
    const result = await new Promise((resolveResult, reject) => {
      worker.once('message', resolveResult); worker.once('error', reject);
      worker.once('exit', code => { if (code !== 0) reject(new Error('glTF worker exited ' + code)); });
    });
    assert.deepEqual([...result.positions], [...positions]);
    assert.deepEqual([...result.indices], [...indices]);
    assert.deepEqual([...result.normals], [0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const files = server.provenance().files;
    assert.equal(files.length, 1); assert.equal(files[0].sourcePath, 'triangle.gltf');
  } finally {
    if (worker) await worker.terminate();
    if (server) await server.close();
    const inside = relative(realpathSync(artifacts), directory);
    assert(inside && inside !== '..' && !inside.startsWith('..' + sep));
    rmSync(directory, {recursive: true, force: true});
  }
});
