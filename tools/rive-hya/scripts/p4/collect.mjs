import assert from 'node:assert/strict';
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { verifyKit, sha } from './identity.mjs';
import { inspectSurfaces } from './surfaces.mjs';
import { compareRiveRgba } from '../oracle/rive-oracle-channel-contract.mjs';
import { validateRiveOracleTrace } from '../oracle/rive-oracle-trace-contract.mjs';

const json = async path => JSON.parse(await readFile(path));
const browsers = ['chrome', 'edge'];

export function registerDevice(registered, run, kitSha, revision) {
  assert.equal(run.kind, 'rive-p4-device-run@1');
  assert.equal(run.kitSha, kitSha);
  assert.equal(run.revision, revision);
  assert(['a', 'b'].includes(run.slot));
  assert.match(run.machine.machineId, /^[a-f0-9]{64}$/);
  assert(!registered.has(run.slot), 'Duplicate device slot');
  assert(![...registered.values()].includes(run.machine.machineId), 'Duplicate physical device');
  registered.set(run.slot, run.machine.machineId);
}

async function readTrace(root, trace, expected) {
  const refs = [trace.scenarioArtifact];
  for (const channel of expected.plan.requiredTraceChannels)
    refs.push(trace.official?.channels?.[channel], trace.hya?.channels?.[channel], trace.comparison?.channels?.[channel]?.artifact);
  const artifacts = new Map();
  for (const ref of refs) {
    if (!ref?.path || artifacts.has(ref.path)) continue;
    assert(!isAbsolute(ref.path) && !ref.path.includes(':') && !ref.path.split(/[\\/]/).some(p => p === '..' || !p));
    const path = await realpath(join(root, ref.path));
    const sub = relative(await realpath(root), path);
    assert(!isAbsolute(sub) && !sub.startsWith('..'));
    const bytes = await readFile(path);
    artifacts.set(ref.path,bytes);
    if (ref === trace.official?.channels?.pixels || ref === trace.hya?.channels?.pixels)
      for (const sample of JSON.parse(bytes).samples ?? []) refs.push(sample.value?.rgba);
  }
  const result = validateRiveOracleTrace(trace, { formal: true, expectedRevision: expected.revision,
    expectedManifestSha256: expected.corpusSha, workloadPlan: expected.plan, artifactBytesByPath: artifacts });
  const validIdentities = trace.assetId === expected.asset.id && trace.rivSha256 === expected.asset.sha256 &&
    trace.scenarioArtifact?.sha256 === expected.asset.scenarioSha256 && trace.workloadPlanSha256 === expected.planSha &&
    trace.environment?.deviceClass === 'windows-10-plus-device-' + expected.slot &&
    trace.environment?.machineIdSha256 === expected.machineId && trace.environment?.browser === expected.browser &&
    trace.environment?.browserVersion === expected.browserVersion &&
    trace.tuple?.riveJsSha256 === expected.runtime['rive.js'] && trace.tuple?.riveWasmSha256 === expected.runtime['rive.wasm'];
  return { status: result.status === 'passed' && validIdentities ? 'passed' : 'failed',
    violations: [...result.violations, ...(validIdentities ? [] : ['Pinned P4 row identity differs'])] };
}

async function optionalJson(path) {
  try { return await json(path); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
}

// Keep reference variability visible without changing a single pixel verdict.
export function repeatability(capture, definition) {
  return Object.fromEntries(['official','sdk'].map(owner=>{
    const runs=capture.cases[owner];
    const complete=runs?.length===definition.replays && runs.length>=2 && runs.every(run=>
      run.observations?.length===definition.steps.length && run.observations.every(o=>
        /^[a-f0-9]{64}$/.test(o.image?.surfaceSha256) && /^[a-f0-9]{64}$/.test(o.image?.hash)));
    if(!complete)return [owner,{status:'incomplete'}];
    const changed=key=>definition.steps.flatMap((step,i)=>
      runs.some(r=>r.observations[i].image[key]!==runs[0].observations[i].image[key])?[step.id]:[]);
    return [owner,{status:'observed',surfaces:changed('surfaceSha256'),samples:changed('hash')}];
  }));
}

export async function collect(kit, expectedSha, directories) {
  const manifest = await verifyKit(kit, expectedSha);
  const planBytes = await readFile(join(kit, 'plan.json')), plan = JSON.parse(planBytes);
  const corpusBytes = await readFile(new URL('../../test/corpus.json', import.meta.url));
  const sourceCorpus = JSON.parse(corpusBytes);
  assert.equal(sourceCorpus.length, 8);
  for (const [index, original] of sourceCorpus.entries())
    for (const key of Object.keys(original))
      assert.deepEqual(manifest.assets[index][key],original[key],'Corpus definition differs at '+original.id+'/'+key);
  const { analyze } = await import(pathToFileURL(join(kit, 'rows.mjs')));
  const matrix = [], devices = new Map();
  for (const root of directories) {
    const finished = await json(join(root, 'finished.json')), bytes = await readFile(join(root, 'device.json'));
    assert.equal(finished.deviceSha256, sha(bytes), 'Device record was changed');
    const run = JSON.parse(bytes);
    registerDevice(devices, run, expectedSha, manifest.revision);
    assert.equal(run.rows.length, 16); assert.equal(finished.records, run.rows.length);
    const surfacesDir = join(root,'surfaces');
    const surfaces = await optionalJson(join(surfacesDir,'index.json'));
    if (surfaces) {
      assert.equal(surfaces.kitSha256,expectedSha);
      assert.equal(surfaces.deviceSha256,sha(bytes));
      assert.equal(surfaces.rows.length,run.rows.length);
      for (const name of ['full.mjs','full-browser.mjs','surfaces.mjs'])
        assert.equal(surfaces.tools[name],sha(await readFile(new URL('./'+name,import.meta.url))));
    }
    for (const browser of browsers) for (const asset of manifest.assets) {
      const entries = run.rows.filter(r => r.id === asset.id && r.browser === browser);
      assert.equal(entries.length, 1, 'Duplicate or missing ' + browser + '/' + asset.id);
      const [entry] = entries;
      const stored = {};
      for (const [key, ref] of Object.entries(entry.files)) {
        assert(['replays','official','sdk'].includes(key));
        assert.equal(ref.path, browser + '-' + asset.id + '-' + key + '.json.gz');
        const path = join(root, ref.path);
        assert((await lstat(path)).isFile());
        const blob = await readFile(path);
        assert.equal(sha(blob), ref.sha256, 'Raw capture hash mismatch: ' + ref.path);
        stored[key] = JSON.parse(gunzipSync(blob));
      }
      const definition = await json(join(kit, 'site/cases', asset.id, 'asset.json'));
      const expectedFrames = definition.steps.length * definition.replays;
      let replay;
      const failures = [...entry.failures];
      if (stored.replays) {
        try { replay = analyze(stored.replays, definition, plan); }
        catch (error) { failures.push('Reanalysis: ' + error.message); }
      }
      if (entry.replay) assert.deepEqual(JSON.parse(JSON.stringify(replay)), entry.replay);
      let fullResolution;
      if (surfaces) {
        const matches=surfaces.rows.filter(r=>r.browser===browser && r.id===asset.id);
        assert.equal(matches.length,1);
        const [surface]=matches;
        fullResolution={status:surface.status,error:surface.error};
        if(surface.file){
          assert.equal(surface.file.path,browser+'-'+asset.id+'.json.gz');
          const path=join(surfacesDir,surface.file.path);
          assert((await lstat(path)).isFile());
          const blob=await readFile(path);
          assert.equal(sha(blob),surface.file.sha256);
          const raw=JSON.parse(gunzipSync(blob));
          assert.equal(raw.browserEvidence.nativeBackend,true);
          assert.equal(raw.browserEvidence.product,stored.replays.browserEvidence.product);
          const actual=inspectSurfaces(raw,definition,compareRiveRgba);
          assert.equal(actual.passed,surface.passed); assert.equal(actual.compared,surface.compared);
          const {frames,...summary}=actual;
          fullResolution={...fullResolution,...summary};
        }
      }
      const percentile = (values,p) => {
        const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
        return sorted.length ? sorted[Math.ceil(p*sorted.length)-1] : null;
      };
      const owners = Object.fromEntries(['official','sdk'].map(owner => {
        const s = stored[owner];
        return [owner, s ? { frames: s.frames.length, gpuSamples: s.gpuSamples, warmup: s.actualWarmup,
          parseMs:s.parseMs,firstFrameMs:s.firstFrameMs,networkTransferBytes:s.network.reduce((n,e)=>n+e.transferBytes,0),
          networkResourceDurationsMs:s.network.map(e=>e.durationMs),cpuP95Ms:percentile(s.frames.map(f=>f.cpuMs),0.95),
          gpuP95Ms:percentile(s.frames.map(f=>f.gpuMs).filter(n=>n>0),0.95),settleP95Ms:percentile(s.frames.map(f=>f.settleMs),0.95),
          leases:s.leases,cacheEntries:s.cacheEntries,
          memoryScope:s.memoryScope,energyScope:s.energy?.source,peakHeapBytes: s.peakHeapBytes, energyMj: s.energy?.energyMj, missing: s.missing, error: s.error,
          packageRawBytes: owner === 'sdk' ? asset.hyaFilesBytes : asset.bytes,
          packageGzipBytes: owner === 'sdk' ? asset.hyaGzipPerFileBytes : asset.officialGzipBytes } : null];
      }));
      const formalRoot = join(root, 'formal', browser, asset.id);
      const trace = await optionalJson(join(formalRoot, 'trace.json'));
      const formal = trace ? await readTrace(formalRoot, trace, {asset, browser, slot: run.slot, machineId: run.machine.machineId,
        browserVersion:replay?.browser?.product?.split('/')[1],corpusSha: sha(corpusBytes), planSha: sha(planBytes), plan, revision: manifest.revision, runtime: manifest.runtime}) :
        {status:'missing'};
      const rawComplete = fullResolution?.passed === expectedFrames && !fullResolution.errors?.length && replay?.compared === expectedFrames && replay.pixelPassed === expectedFrames &&
        replay.resourcesClean && plan.requiredTraceChannels.every(c => replay.channels[c]?.status === 'matched-observations') &&
        Object.values(owners).every(s => s && s.frames === plan.measurement.frameSampleCount &&
          s.gpuSamples === plan.measurement.measuredIterations && s.warmup === plan.measurement.warmupIterations &&
          s.energyMj > 0 && !s.error && !s.missing?.length);
      matrix.push({ slot:run.slot, browser, asset:asset.id, expectedFrames, compared:replay?.compared ?? 0,
        samplePixelPassed:replay?.pixelPassed ?? 0, firstDifference:replay?.first, resourcesClean:replay?.resourcesClean,
        channels:replay?.channels, fullResolution, owners, failures, formal,
        ...(stored.replays && {repeatability:repeatability(stored.replays,definition)}),
        status:!manifest.workspace && rawComplete && !failures.length && formal.status === 'passed' ? 'passed' : 'blocked' });
    }
  }
  const capturedRows = matrix.length;
  for (const slot of ['a','b']) if (!devices.has(slot)) for (const browser of browsers)
    for (const asset of manifest.assets) matrix.push({slot,browser,asset:asset.id,status:'missing-device'});
  assert.equal(matrix.length,32);
  const admittedRows = matrix.filter(r => r.status === 'passed').length;
  return {kind:'rive-p4-matrix@1',revision:manifest.revision,kitSha256:expectedSha,
    ...(manifest.workspace && {workspace:true,sourceDigest:manifest.sourceDigest,installedSdk:manifest.installedSdk,
      sdkSha256:manifest.sdkSha256,qualification:'workspace-only'}),
    status:admittedRows === matrix.length ? 'passed' : 'blocked',expectedRows:matrix.length,capturedRows,admittedRows,
    deviceIds:Object.fromEntries(devices),matrix};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [kit, sha256, output, ...devices] = process.argv.slice(2);
  assert(output && devices.length, 'Usage: collect.mjs <kit> <kit SHA-256> <new summary.json> <device A and/or B folders>');
  const summary = await collect(kit, sha256, devices);
  await writeFile(output, JSON.stringify(summary,null,2)+'\n', {flag:'wx'});
  console.log(summary.status, summary.admittedRows + '/' + summary.expectedRows, 'admitted;', summary.capturedRows, 'capture rows');
  if (summary.status !== 'passed') process.exitCode = 1;
}
