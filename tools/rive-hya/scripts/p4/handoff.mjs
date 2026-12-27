import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyKit, sha } from './identity.mjs';

const [kitArg, digest, archiveArg] = process.argv.slice(2);
assert(archiveArg, 'Usage: handoff.mjs <kit> <kit SHA-256> <new .tar.gz>');
const kit = resolve(kitArg), archive = resolve(archiveArg);
const manifest = await verifyKit(kit, digest);
const staging = await mkdtemp(join(dirname(archive), 'p4-handoff-'));
try {
  const payload = join(staging, 'rive-p4-windows');
  await mkdir(payload);
  for (const name of ['kit.json', ...Object.keys(manifest.files)]) {
    const target = join(payload, 'device-kit', name);
    await mkdir(dirname(target), { recursive:true });
    await copyFile(join(kit,name),target);
  }
  await verifyKit(join(payload, 'device-kit'), digest);
  const tool = fileURLToPath(new URL('../../',import.meta.url));
  for (const pkg of Object.keys(manifest.sdkVersions)) for (const name of ['LICENSE','THIRD_PARTY_NOTICES.txt']) {
    const source = join(tool, 'node_modules',pkg,name);
    try { await copyFile(source,join(payload,pkg.split('/')[1]+'-'+name)); }
    catch (e) { if (name !== 'THIRD_PARTY_NOTICES.txt' || e.code !== 'ENOENT') throw e; }
  }
  for (const name of ['launch-return.mjs','full.mjs','full-browser.mjs','surfaces.mjs'])
    await copyFile(new URL('./'+name,import.meta.url),join(payload,name));
  await writeFile(join(payload,'START-P4-DEVICE-B.cmd'), [
    '@echo off','setlocal','cd /d "%~dp0"',
    'node launch-return.mjs '+digest,'set "rc=%ERRORLEVEL%"','pause','exit /b %rc%',''
  ].join('\r\n'));
  await writeFile(join(payload,'README.txt'),[
    manifest.workspace?'Rive to HYA workspace evaluation on device B. SDK SHA-256 '+manifest.sdkSha256+'.':
      'Rive to HYA P4, device B. Candidate '+manifest.revision+'.',
    'On a second physical Windows 10 or later machine, install Node.js 22+, Chrome and Edge.',
    'Extract the whole folder into a writable location. Run START-P4-DEVICE-B.cmd.',
    'The runner downloads eight pinned Rive files from raw.githubusercontent.com and checks SHA-256.',
    'For offline use set RIVE_P4_SOURCE to a local rive-runtime checkout containing the pinned assets.',
    'Keep the console open. The return .tar.gz path and SHA-256 are printed even for a completed failed capture.',
    'GPU board energy is currently supported via nvidia-smi. Missing telemetry is reported in the evidence.',
    'The official @rive-app/webgl2 runtime and the pinned Rive corpus are MIT licensed. See device-kit/CORPUS-LICENSE.txt and individual package notices.',
    ''
  ].join('\r\n'));
  // Reserve the output path so repeated packaging cannot overwrite a previous handoff.
  await writeFile(archive,'',{flag:'wx'});
  try { execFileSync('tar',['-czf',archive,'-C',staging,basename(payload)],{windowsHide:true}); }
  catch(e) { await rm(archive); throw e; }
  console.log(archive,sha(await readFile(archive)));
} finally { await rm(staging,{recursive:true,force:true}); }
