import assert from 'node:assert/strict';
import { compareCase } from './p1/results.mjs';
import { inspectFidelity } from './p2/fidelity.mjs';

export function analyze(capture, asset, plan) {
  const row={observations:capture.cases};
  const {result:f}=inspectFidelity(row,asset.steps,asset.replays);
  const channels=compareCase(row,asset,plan.requiredTraceChannels);
  assert.equal(Object.keys(channels).length,plan.requiredTraceChannels.length);
  return {expected:f.expected,compared:f.compared,pixelPassed:f.passed,first:f.first,
    resourcesClean:f.resourcesClean,channels, browser:capture.browserEvidence, diagnostics:capture.browserDiagnostics,
    adapter:capture.environment};
}
