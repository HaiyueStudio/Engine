import { join, resolve, dirname } from 'node:path';
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../dist/convert/index.js';
import { convert, headerVersion, readRiv } from './conversion.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  artboard: {type: 'string'}, animation: {type: 'string'}, stateMachine: {type: 'string'},
} });
if (positionals.length !== 2) throw new Error('Usage: npm run convert -- input.riv new-output-directory [--artboard name] [--animation name] [--stateMachine name]');
const destination = resolve(positionals[1]);
const existing = await lstat(destination).catch(error => { if (error.code !== 'ENOENT') throw error; });
if (existing) throw new Error('Choose a new output directory.');
const result = await convert(await readRiv(positionals[0]), values);
if (headerVersion(result.hyaBytes) !== 3) throw new Error('Expected HYA container v3.');
await mkdir(dirname(destination), { recursive: true });
const stage = await mkdtemp(join(dirname(destination), '.rive-convert-'));
try {
  for (const entry of decodeRiveHyaArchive(result.packageBytes, RIVE_CONVERSION_HARD_LIMITS)) {
    const path = join(stage, entry.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, entry.bytes, { flag: 'wx' });
  }
  await writeFile(join(stage, 'conversion-report.json'), result.reportBytes, { flag: 'wx' });
  await rename(stage, destination);
} finally {
  await rm(stage, { recursive: true, force: true });
}
console.log(JSON.stringify({ output: destination, containerVersion: 3, fidelity: 'unverified' }));
