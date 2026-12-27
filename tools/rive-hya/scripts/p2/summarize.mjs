import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
const [input, output] = process.argv.slice(2);
if (!input || !output) throw Error('Supply a complete P2 capture and its compact report destination');
const raw = await readFile(input),
  report = JSON.parse(raw);
const sha = (data) => createHash('sha256').update(data).digest('hex');
assert.equal(report.scope, 'Single-device P2 fidelity');
assert.equal(report.runtime.version, '2.40.0');
assert.equal(report.playerPreview?.kind, 'private-source-preview');
const corpus = JSON.parse(await readFile(new URL('../../test/corpus.json', import.meta.url)));
assert.deepEqual(
  report.cases.filter((c) => c.scenarioSha256).map((c) => c.id),
  corpus.map((c) => c.id),
);
const results = [];
for (const c of report.cases) {
  assert.ok(!c.error, c.id + ' ' + c.error);
  assert.deepEqual(...c.hashes);
  const item = {
    id: c.id,
    inputSha256: c.inputSha256,
    scenarioSha256: c.scenarioSha256,
    hashes: c.hashes[0],
  };
  if (c.fidelity) {
    const f = c.fidelity;
    item.expected = f.expected;
    item.compared = f.compared;
    item.pixelPassed = f.passed;
    item.pixelStatus = f.pixelStatus;
    item.state = f.state;
    item.geometry = f.geometry;
    item.firstGeometryDifference = f.geometryDifference;
    item.disposed = f.resourcesClean;
    item.status = f.status;
    if (c.overlapOrderNegativeControl) item.overlapOrderNegativeControl = c.overlapOrderNegativeControl;
    if (!c.scenarioSha256 && c.paintReference) {
      item.paintOrder = {frames:c.channels.geometryAndDrawOrder.samples,
        status:c.channels.geometryAndDrawOrder.status, taggedSha256:c.paintReference.taggedSha256,
        fullSurfaceFramesWithinBudget:c.fullPixels.filter(frame=>frame.matches).length};
    }
    if (f.first) item.firstPixelDifference = f.first;
    if (f.fullPanels) {
      const png = await readFile(join(dirname(input), f.fullPanels.file));
      assert.equal(sha(png), f.fullPanels.sha256);
      item.fullPanels = f.fullPanels;
    }
    const times = Array.from({ length: c.observations.official.length }, (_, r) =>
      f.frames.filter((x) => x.replay === r && !x.matches).map((x) => x.step),
    );
    item.failedSteps = times.every((t) => JSON.stringify(t) === JSON.stringify(times[0]))
      ? { eachReplay: times[0] }
      : times;
    item.channels = Object.fromEntries(Object.entries(c.channels).map(([k, v]) => [k, v.status]));
    if (c.inputEvidence) item.inputEvidence = {
      ...c.inputEvidence, outcomes:c.channels.pointerKeyboardGamepadFocus.actionOutcomes,
      unexercisedActions:c.channels.pointerKeyboardGamepadFocus.unexercisedActions,
    };
    const nested = c.observations.official.flatMap(replay => replay.observations)
      .map(frame => frame.nestedOrder).filter(Boolean);
    if (nested.length) {
      const counts = read => nested.reduce((out, frame) => {
        const value = read(frame) ?? 'unobserved';
        out[value] = (out[value] ?? 0) + 1;
        return out;
      }, {});
      const total = key => nested.reduce((sum, frame) => sum + (frame[key] ?? 0), 0);
      const commonOwners = nested.map(f => f.relative?.owners ?? 0);
      const unknown = {};
      for (const frame of nested)
        for (const [reason, count] of Object.entries(frame.unknown ?? {}))
          unknown[reason] = (unknown[reason] ?? 0) + count;
      item.nestedOrder = {frames: nested.length, status: counts(f => f.status),
        paints: total('paints'), templatePaints: total('templatePaints'), instancePaints: total('instancePaints'),
        unknown, taggedSourceSha256:c.paintReference.taggedSha256,
        commonOwnersPerFrame:{min:Math.min(...commonOwners),max:Math.max(...commonOwners)},
        instanceRelative: counts(f => f.relative?.status), templateRelative: counts(f => f.templateRelative?.status)};
      if (c.paintReference.blendFiles) {
        item.nestedOrder.blendProbes = c.paintReference.blendFiles;
        item.nestedOrder.livePaintHandles = c.observations.official.map(replay => {
          const ids = new Set(replay.observations.flatMap(f=>Object.keys(f.nestedOrder?.livePaints??{})));
          return ids.size;
        });
      }
    }
  } else {
    assert.equal(c.behavior, 'passed');
    item.behavior = c.behavior;
  }
  results.push(item);
}
const library = results.filter((r) => r.scenarioSha256);
const sum = (k) => library.reduce((a, c) => a + c[k], 0);
const evidence = {
  scope: report.scope,
  ...(report.sdkPresentation && {sdkPresentation:report.sdkPresentation}),
  created: report.created,
  raw: { file: basename(input), sha256: sha(raw) },
  reference: report.runtime,
  installed: report.sdkVersions,
  preview: report.playerPreview,
  environment: report.cases[0].environment,
  corpus: {
    assets: library.length,
    pairedFrames: sum('compared'),
    expected: sum('expected'),
    withinPixelBudget: sum('pixelPassed'),
    resourcesDrained: library.every((c) => c.disposed),
    qualified: library.filter((c) => c.status === 'passed').length,
  },
  controls: { officialRename: report.controls.official.rename, sdkRename: report.controls.sdk.rename },
  cases: results,
};
await writeFile(resolve(output), JSON.stringify(evidence, null, 2) + '\n');
console.log(evidence.corpus);
