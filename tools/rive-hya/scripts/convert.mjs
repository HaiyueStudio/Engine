import { join, resolve, dirname } from 'node:path';
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {localAssets} from './local-assets.mjs';
import {scriptDelivery} from '../editor-kit/script-policy.mjs';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../dist/convert/index.js';
import { convert, headerVersion, readRiv } from './conversion.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  includeLiveSource: {type: 'boolean'}, assetManifest: {type:'string'}, scriptPolicy:{type:'string'},
  referenceBackend: {type: 'string'}, listCapacity: {type:'string'},
  sdkTarget: {type: 'string'}, referenceRuntime: {type: 'string'}, artboard: {type: 'string'}, artboardOccurrence: {type: 'string'}, animation: {type: 'string'}, stateMachine: {type: 'string'},
} });
if (positionals.length !== 2) throw new Error('Usage: npm run convert -- input.riv new-output-directory [--artboard name] [--artboardOccurrence zero-based-index] [--animation name] [--stateMachine name] [--referenceRuntime 2.40.0|2.57.1] [--referenceBackend webgl2|webgpu] [--sdkTarget 0.3.0|candidate] [--listCapacity 0..256] [--assetManifest file.json] [--scriptPolicy report|native-only] [--includeLiveSource]');
const destination = resolve(positionals[1]);
const existing = await lstat(destination).catch(error => { if (error.code !== 'ENOENT') throw error; });
if (existing) throw new Error('Choose a new output directory.');
const { artboardOccurrence, referenceRuntime, referenceBackend, sdkTarget, includeLiveSource, listCapacity, assetManifest, scriptPolicy, ...selection } = values;
if (artboardOccurrence !== undefined) {
  if (!/^\d+$/.test(artboardOccurrence) || !Number.isSafeInteger(Number(artboardOccurrence))) throw new Error('Expected a non-negative integer for --artboardOccurrence.');
  selection.artboardOccurrence = Number(artboardOccurrence);
}
if (listCapacity !== undefined && !/^\d+$/.test(listCapacity)) throw Error('Expected an integer for --listCapacity.');
const importer=assetManifest ? await localAssets(assetManifest) : undefined;
const licenses=new Map(importer?.assetManifest.map(a=>[a.assetId,a.licenseId]));
let scripts;
const result = await convert(await readRiv(positionals[0]), selection, id=>licenses.get(id)??'NOASSERTION', referenceRuntime, sdkTarget, referenceBackend, includeLiveSource, Number(listCapacity ?? 0), importer,rows=>{scripts=rows;});
const delivery=scriptDelivery(scripts,{scriptPolicy,includeLiveSource});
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
  if (scripts.length || scriptPolicy || includeLiveSource)
    await writeFile(join(stage,'script-delivery.json'),JSON.stringify(delivery,null,2)+'\n',{flag:'wx'});
  if (includeLiveSource) await writeFile(join(stage,'animation.hyapkg'),result.packageBytes,{flag:'wx'});
  await rename(stage, destination);
} finally {
  await rm(stage, { recursive: true, force: true });
}
console.log(JSON.stringify({ output: destination, containerVersion: 3, composition: result.manifest.composition ?? null,
  warnings: result.report.diagnostics.length, fidelity: 'unverified' }));
