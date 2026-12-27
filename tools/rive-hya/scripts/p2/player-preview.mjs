import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const tool = fileURLToPath(new URL('../../', import.meta.url));
const checkout = resolve(tool, '../..');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function buildPlayerPreview(engineRoot, outDir, {includeSampler=false}={}) {
  const { rollup } = createRequire(join(resolve(engineRoot), 'package.json'))('rollup');
  const stage = await mkdtemp(join(tmpdir(), 'rive-hya-preview-'));
  try {
    const tar = join(stage, 'source.tar');
    const git = (...args) =>
      execFileSync(
        'git',
        ['-c', 'safe.directory=' + checkout.replaceAll('\\', '/'), '-C', checkout, ...args],
        { windowsHide: true },
      );
    const revision = git('rev-parse', 'HEAD').toString().trim();
    const paths=['extensions/src',...(includeSampler?['engine/src/input','engine/src/simulation']:[])];
    git('archive', '--format=tar', '--output=' + tar, revision, ...paths);
    execFileSync('tar', ['-xf', tar, '-C', stage], { windowsHide: true });
    const hashes = {};
    const changes = Buffer.concat([
      git('diff', '--name-only', '--no-renames', '-z', 'HEAD', '--', ...paths),
      git('ls-files', '-z', '--others', '--exclude-standard', '--', ...paths),
    ]).toString().split('\0').filter(Boolean);
    for (const path of new Set(changes)) {
      const source = join(checkout, path);
      if (!existsSync(source)) {
        await rm(join(stage, path), { force: true });
        hashes[path] = null;
        continue;
      }
      await mkdir(dirname(join(stage, path)), { recursive: true });
      await copyFile(source, join(stage, path));
      hashes[path] = sha(await readFile(join(stage, path)));
    }
    const source = join(stage, 'extensions/src/hya-player.ts');
    const bundleEntry = input => rollup({
      input,
      external: (id) => !isAbsolute(id) && !id.startsWith('.'),
      plugins: [
        {
          name: 'scoped-typescript',
          resolveId(id, from) {
            if (!from || !id.startsWith('.')) return null;
            const base = resolve(dirname(from), id.replace(/\.js$/u, ''));
            return [base + '.ts', join(base, 'index.ts')].find(existsSync) ?? null;
          },
          transform(code, id) {
            if (id.endsWith('.wgsl')) return 'export default ' + JSON.stringify(code);
            if (id.endsWith('.json')) return 'export default ' + code;
            if (!id.endsWith('.ts')) return null;
            return ts.transpileModule(code, {
              compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
            }).outputText;
          },
        },
      ],
      onwarn(warn, report) {
        if (warn.code !== 'CIRCULAR_DEPENDENCY') report(warn);
      },
    });
    const bundle=await bundleEntry(source);
    const file = join(outDir, 'preview-player.mjs');
    try {
      await mkdir(outDir, { recursive: true });
      await bundle.write({ file, format: 'es', inlineDynamicImports: true });
    } finally {
      await bundle.close();
    }
    let samplerFile,samplerSha256;
    if(includeSampler){
      const bundle=await bundleEntry(join(stage,'engine/src/input/BrowserMultiplayerInput.ts'));
      samplerFile=join(outDir,'preview-gamepad.mjs');
      try{await bundle.write({file:samplerFile,format:'es',inlineDynamicImports:true});}finally{await bundle.close();}
      samplerSha256=sha(await readFile(samplerFile));
    }
    const evidence = { ...(samplerSha256 && {samplerSha256}),
      kind: 'private-source-preview',
      revision,
      files: hashes,
      sha256: sha(await readFile(file)),
    };
    await writeFile(join(outDir, 'preview-player.json'), JSON.stringify(evidence, null, 2) + '\n');
    return { file, samplerFile, evidence };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
