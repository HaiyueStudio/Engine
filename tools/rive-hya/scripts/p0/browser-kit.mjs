import assert from 'node:assert/strict';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { sha256 } from '../conversion.mjs';
const p0 = dirname(fileURLToPath(import.meta.url)),
  tool = resolve(p0, '../..');
const references = {
  'webgpu-2.57.1': [
    '@rive-app/webgpu',
    'a01b95d7fce9090c5e6405f970f29414c73cd3df1eb3bc7111b237b09f0746a2',
    'fcfdc7a8ef1484001693de2fc7bef5e21655bc53184e8859e7006232da83be0a',
  ],
  'canvas-2.57.1': [
    'canvas-2-57',
    'c50454b1f03e14eafc6d6ecf77789a718f31018dc1d6a42a1da46d38377adf02',
    '7acfa4bed058987b43c769842f435b3c6eafe35d9dd2074e1ae6abcbd5c8040c',
  ],
  'canvas-2.40.0': [
    '@rive-app/canvas',
    '26d08cada7780984df9ab09e03b131648ae4d1032916364b68dd73121b09d200',
    '942ba0ec73c542f1dd73331357015ca73c9f574e02028d073eddb9812b7293c5',
  ],
  '2.40.0': [
    '@rive-app/webgl2',
    'd25d57588f63382b662a00b54b73164f7dcda65759dfcfa1009931d3a1ae1714',
    '87d864c0efa264f287c3e6bf769b6ddf71d359bb0b3cef446aa0bc13ce4ffe32',
  ],
  '2.57.1': [
    'reference-2-57',
    '8d811a98a6ca0993c5cfb7da5850387a73474b93d932b06b86d43ff1ddaf327d',
    '361b16432b3ad1fa6c2c21e3fa71617683d36fdfe639d87a6ae0af605a6cfaae',
  ],
};
export async function stageReference(root, selected, prefix = '') {
  if (!Object.hasOwn(references, selected)) throw Error('Unknown official renderer reference');
  const reference = join(p0, 'reference/node_modules', references[selected][0]);
  const version = JSON.parse(await readFile(join(reference, 'package.json'))).version;
  assert.equal(version, selected.replace(/^(canvas|webgpu)-/, ''));
  const runtime = { version, frozenM07Reference: selected === '2.40.0',
    ...(selected.includes('-') && { backend: selected.startsWith('canvas') ? 'canvas2d' : 'webgpu', package: references[selected][0] }) };
  for (const [index, name] of ['rive.js', 'rive.wasm'].entries()) {
    const bytes = await readFile(join(reference, name));
    runtime[name] = sha256(bytes);
    assert.equal(runtime[name], references[selected][index + 1]);
    await writeFile(join(root, prefix + name), bytes);
  }
  return runtime;
}
export async function prepareBrowser(root, engineRoot, selected, preview, sdkRoot = tool) {
  sdkRoot = resolve(sdkRoot);
  const candidate = sdkRoot !== resolve(tool);
  assert(!(preview && candidate), 'Choose a source preview or an installed SDK');
  const requireTool = createRequire(join(engineRoot, 'package.json'));
  const { rollup } = requireTool('rollup'),
    { nodeResolve } = requireTool('@rollup/plugin-node-resolve');
  const runtime = await stageReference(root, selected);
  await writeFile(join(root, 'reference.json'), JSON.stringify(runtime));
  const sdkVersions = {};
  for (const name of ['engine', 'animation-spec', 'extensions']) {
    const pkg = JSON.parse(await readFile(join(sdkRoot, 'node_modules/@haiyue', name, 'package.json')));
    assert.equal(pkg.name, '@haiyue/' + name);
    if (candidate && name === 'extensions') assert.match(pkg.version, /^0\.3\.\d+(?:-[0-9A-Za-z.-]+)?$/u);
    else assert.equal(pkg.version, '0.3.0');
    sdkVersions[pkg.name] = pkg.version;
  }
  const localEntries = [resolve(p0, 'sdk-consumer.mjs'), resolve(tool, 'consumer/package-resources.mjs'),
    resolve(tool, 'consumer/shared-render-target.mjs')];
  const bundle = await rollup({
    input: join(p0, 'sdk-consumer.mjs'),
    plugins: [...(preview ? [{name:'candidate-hya-player', resolveId(id) {
      return id === '@haiyue/extensions/hya-player' ? preview.file : id==='@haiyue/engine/experimental/simulation' ? preview.samplerFile??null : null;
    }}] : []), ...(candidate ? [{
      name:'installed-rive-sdk',
      resolveId(id, importer) {
        if (!id.startsWith('@haiyue/') || !localEntries.includes(resolve(importer ?? '.'))) return null;
        return this.resolve(id, join(sdkRoot,'consumer.mjs'),{skipSelf:true});
      }
    }] : []), nodeResolve({ browser: true })],
    onwarn(w, warn) {
      if (w.code === 'UNRESOLVED_IMPORT') throw Error(w.message);
      if (w.code !== 'CIRCULAR_DEPENDENCY') warn(w);
    },
  });
  try {
    const { output } = await bundle.write({
      file: join(root, 'sdk.js'),
      format: 'es',
      inlineDynamicImports: true,
    });
    for (const chunk of output)
      if (chunk.type === 'chunk')
        for (const id of chunk.moduleIds) {
          if (id.startsWith('\0') || localEntries.includes(resolve(id)) || (preview && [preview.file,preview.samplerFile].includes(resolve(id)))) continue;
          const path = relative(join(sdkRoot, 'node_modules'), resolve(id));
          assert.ok(
            !path.startsWith('..') && !isAbsolute(path),
            'SDK consumer imported a checkout implementation: ' + id,
          );
        }
  } finally {
    await bundle.close();
  }
  const installedSdk = candidate ? await identifyInstallation(sdkRoot,sdkVersions) : undefined;
  return { runtime, sdkVersions, ...(installedSdk ? {installedSdk} : {}), ...(preview ? {playerPreview:preview.evidence} : {}) };
}

async function identifyInstallation(root, versions) {
  const lockBytes = await readFile(join(root,'package-lock.json'));
  const lock = JSON.parse(lockBytes);
  const packages = {};
  for (const [name,version] of Object.entries(versions)) {
    const locked = lock.packages['node_modules/' + name];
    assert.equal(locked.version,version);
    assert.match(locked.integrity,/^sha512-/u);
    packages[name] = {version, integrity:locked.integrity};
  }
  return {kind:'installed-candidate', lockSha256:sha256(lockBytes), packages};
}
