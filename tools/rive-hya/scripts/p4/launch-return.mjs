import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.',import.meta.url)), digest = process.argv[2];
assert.match(digest ?? '', /^[a-f0-9]{64}$/);
const output = join(root, 'device-b-' + Date.now() + '-' + randomUUID().slice(0,8));
const args = [join(root,'device-kit/device.mjs'), 'b', digest, output];
if (process.env.RIVE_P4_SOURCE) args.push(process.env.RIVE_P4_SOURCE);
const run = spawnSync(process.execPath,args,{stdio:'inherit',windowsHide:true});
let full;
if (existsSync(join(output,'finished.json'))) {
  const args=[join(root,'full.mjs'),join(root,'device-kit'),digest,output];
  if(process.env.RIVE_P4_SOURCE) args.push(process.env.RIVE_P4_SOURCE);
  full=spawnSync(process.execPath,args,{stdio:'inherit',windowsHide:true});
}
if (existsSync(join(output,'device.json'))) {
  const archive = output+'.tar.gz';
  const pack = spawnSync('tar',['-czf',archive,'-C',root,basename(output)],{stdio:'inherit',windowsHide:true});
  if (pack.error || pack.status !== 0) throw pack.error ?? Error('Could not pack '+output);
  console.log('Return:',archive);
  console.log('SHA-256:',createHash('sha256').update(readFileSync(archive)).digest('hex'));
}
if (run.error) throw run.error;
process.exitCode=(run.status ?? 1) || (full?.status ?? 1);
