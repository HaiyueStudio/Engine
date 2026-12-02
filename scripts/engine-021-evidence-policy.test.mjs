import test from 'node:test';
import assert from 'node:assert/strict';
import {G13_STAGE9_REUSE,isG13Stage9Binding,validateG13Stage9Files,validateG13GateSource} from './g13-stage9-reuse-policy.mjs';
import './stage9-selective-bundle.test.mjs';
import { ENGINE_021_EVIDENCE_KINDS as kinds, validateEngine021EvidenceBindings, completeEngine021EvidenceAudit,
  assessEngine021G05Audit, validateEngine021CompiledEvidence, validateEngine021RevisionReuse,
  ENGINE_024_CHANGELOG_REUSE as changelogRepair, validateEngine024ChangelogReuse, validateEngine024ProductionReuse,
  ENGINE_021_READBACK_REUSE as repair, ENGINE_021_PBR_REUSE as pbrRepair,
  ENGINE_021_DOWNLOAD_REUSE as downloadRepair } from './engine-021-evidence-policy.mjs';

function g05Audit(kind) {
  const [captures, checks, stability, memory] = { rooms: [156, 60, 156, 156], instances: [96, 96, 192, 0], forward: [24, 8, 16, 0] }[kind];
  return { status: 'passed', cleanCandidate: true, captures,
    checks: Array.from({ length: checks }, (_, i) => ({ passed: true, observed: 1, limit: kind === 'forward' ? 1.05 : 4,
      ...(kind === 'forward' ? { metric: i % 2 ? 'gpuP95Ratio' : 'cpuP95Ratio' } : {}) })),
    stability: Array.from({ length: stability }, () => ({ passed: true, stable: true, cohortP95: [1, 1, 1], relativeSpread: 0, cv: 0 })),
    memory: Array.from({ length: memory }, () => ({ status: 'passed', checks: [{ passed: true, observed: 1, limit: 2 }] })) };
}

function movingSparse256Audit() {
  const audit = g05Audit('rooms');
  for (const [i, browserId] of ['chrome-windows', 'edge-windows'].entries()) audit.checks[i] = {
    metric: 'cpuP95Ms', observed: i ? 3.745 : 4.1, limit: 4, passed: i !== 0,
    job: { suite: 'rooms', cohort: 0, browserId, caseId: 'sparse-256', moving: true,
      algorithm: 'tiled', preference: 'high-performance', full: true, idleMs: 0 },
  };
  audit.status = 'failed';
  return audit;
}

test('Admitted releases preserve only the named ADR 0137 CPU investigation and original failure', () => {
  const audit = movingSparse256Audit(), original = JSON.stringify(audit);
  assert.throws(() => assessEngine021G05Audit('rooms', audit), /original performance budget/);
  assert.throws(() => assessEngine021G05Audit('rooms', audit, '0.2.1'), /original performance budget/);
  assert.throws(() => assessEngine021G05Audit('rooms', audit, '0.2.5'), /target version/);
  const accepted = assessEngine021G05Audit('rooms', audit, '0.2.2');
  assert.equal(accepted.status, 'passed'); assert.equal(accepted.originalStatus, 'failed');
  assert.equal(accepted.hardPerformanceChecks, 58);
  assert.equal(accepted.acceptanceDecision, 'ADR0137-g05-moving-sparse256-cpu-investigation');
  assert.deepEqual(accepted.cpuAbsoluteInvestigations, [audit.checks[0]]);
  assert.equal(JSON.stringify(audit), original);
  const data = fixture(); data.audits.rooms = audit; data.reports.rooms.status = 'failed';
  assert.throws(() => completeEngine021EvidenceAudit(data.audits, data.reports), /original performance budget/);
  assert.equal(completeEngine021EvidenceAudit(data.audits, data.reports, '0.2.2').releaseQualified, false);
  const inherited=assessEngine021G05Audit('rooms',audit,'0.2.3');assert.deepEqual(inherited,accepted);
  assert.equal(completeEngine021EvidenceAudit(data.audits,data.reports,'0.2.3').releaseQualified,false);
  assert.deepEqual(assessEngine021G05Audit('rooms',audit,'0.2.4'),accepted);
  assert.equal(completeEngine021EvidenceAudit(data.audits,data.reports,'0.2.4').releaseQualified,false);
  assert.equal(JSON.stringify(audit),original);
});

test('ADR 0137 cannot waive another workload, algorithm, timing channel, limit or malformed raw check', () => {
  for (const mutate of [
    c => c.job.caseId = 'sparse-128', c => c.job.moving = false, c => c.job.algorithm = 'reference',
    c => c.job.suite = 'instances', c => c.job.browserId = 'safari-macos', c => c.job.preference = 'low-power',
    c => c.job.full = false, c => c.job.idleMs = 120000, c => c.job.cohort = 1, c => delete c.job,
    c => c.metric = 'gpuP95Ms', c => c.metric = 'frameWallP95Ms', c => c.metric = 'cpuRecordMs',
    c => c.limit = 3.9, c => c.observed = NaN, c => c.observed = Infinity, c => c.passed = true,
  ]) { for(const version of ['0.2.2','0.2.3','0.2.4']){const audit = movingSparse256Audit(); mutate(audit.checks[0]); assert.throws(() => assessEngine021G05Audit('rooms', audit, version));} }
  for (const mutate of [
    a => { a.checks[2] = {metric:'gpuP95Ms', observed:12.1, limit:12, passed:false}; },
    a => { a.checks[2] = {metric:'frameWallP95Ms', observed:17, limit:16.666666666666668, passed:false}; },
    a => { a.memory[0].status = 'failed'; }, a => { a.checks.pop(); }, a => { a.captures--; },
    a => { a.checks[1].job.browserId = 'chrome-windows'; }, a => { delete a.checks[1].job; },
    a => { a.cleanCandidate = false; }, a => { a.status = 'passed'; },
  ]) { for(const version of ['0.2.2','0.2.3','0.2.4']){const audit = movingSparse256Audit(); mutate(audit); assert.throws(() => assessEngine021G05Audit('rooms', audit, version));} }
  const edge = movingSparse256Audit(); Object.assign(edge.checks[1], {observed:4.2, passed:false});
  assert.equal(assessEngine021G05Audit('rooms', edge, '0.2.2').cpuAbsoluteInvestigations.length, 2);
});

test('ADR 0137 names only 0.2.2 interpretation receipts; runtime and sampling edits still require new captures', () => {
  const old = 'e'.repeat(40), current = {revision:'a'.repeat(40),targetVersion:'0.2.2',reuseChanges:{[old]:[
    'scripts/g13-windows-final-policy.mjs','scripts/g13-windows-final-policy.test.mjs',
    'review/engine-0.2.2/g13-checks.json','docs/for-ai/adr/0137-g05-moving-sparse256-cpu-investigation.md',
  ]}};
  assert.doesNotThrow(() => validateEngine021RevisionReuse(old,current));
  for(const path of ['scripts/g13-windows-remaining-policy.mjs','scripts/run-g13-windows-remaining.mjs',
    'scripts/start-g13-windows-remaining.cmd','scripts/start-g13-windows-remaining.ps1','config/g13-windows-remaining.json']){
    assert.doesNotThrow(()=>validateEngine021RevisionReuse(old,{...current,reuseChanges:{[old]:[...current.reuseChanges[old],path]}}));
    assert.throws(()=>validateEngine021RevisionReuse(old,{...current,targetVersion:'0.2.1',reuseChanges:{[old]:[path]}}),/non-acceptance change/);
  }
  for(const targetVersion of [undefined,'0.2.1','0.2.3'])assert.throws(() => validateEngine021RevisionReuse(old,{...current,targetVersion}),/non-acceptance change/);
  for(const path of ['engine/src/frame/DeferredLightTable.ts','scripts/webgpu-gate/deferred-g05-room-fixture.mjs',
    'config/lighting-continuous-021.json','config/lighting-performance-021.json','package-lock.json',
    'review/engine-0.2.2/g04-checks.json','scripts/run-g13-windows-final.mjs'])assert.throws(() =>
      validateEngine021RevisionReuse(old,{...current,reuseChanges:{[old]:[...current.reuseChanges[old],path]}}),/non-acceptance change/);
  const data=fixture();data.current.targetVersion='0.2.2';
  assert.throws(()=>validate(data),/target version/);data.manifest.targetVersion='0.2.2';assert.doesNotThrow(()=>validate(data));
});

test('ADR 0138 admits only all seven pinned populations after both exact acceptance-file hashes',()=>{
  const paths=Object.keys(G13_STAGE9_REUSE.files),stage9FixFiles=Object.fromEntries(Object.entries(G13_STAGE9_REUSE.files).map(([p,h])=>[p,h[0]]));
  for(const [kind,binding]of Object.entries(G13_STAGE9_REUSE.reports)){
    const old=binding.captureRevision,current={revision:'a'.repeat(40),targetVersion:'0.2.2',stage9FixFiles,reuseChanges:{[old]:paths}};
    assert.equal(isG13Stage9Binding(kind,binding),true);
    assert.doesNotThrow(()=>validateEngine021RevisionReuse(old,current,kind,binding));
    for(const field of ['file','sha256','captureRevision'])assert.throws(()=>validateEngine021RevisionReuse(old,current,kind,{...binding,[field]:'changed'}));
    for(const version of ['0.2.1','0.2.3',undefined])assert.throws(()=>validateEngine021RevisionReuse(old,{...current,targetVersion:version},kind,binding));
    for(const path of paths){const bad={...stage9FixFiles,[path]:'0'.repeat(64)};assert.throws(()=>validateEngine021RevisionReuse(old,{...current,stage9FixFiles:bad},kind,binding),/exact approved/);}
    for(const path of ['shader-language/stage9-contract.json','engine/src/gui/systems/GuiSystem.ts','config/lighting-performance-021.json','shader-language/scripts/generate-builtin-render-production.mjs'])assert.throws(()=>validateEngine021RevisionReuse(old,{...current,reuseChanges:{[old]:[...paths,path]}},kind,binding));
  }
  const lf=Object.fromEntries(Object.entries(G13_STAGE9_REUSE.files).map(([p,h])=>[p,h.at(-1)]));assert.doesNotThrow(()=>validateG13Stage9Files(lf));assert.throws(()=>validateG13Stage9Files({}));
});
test('gate-only continuation requires every original population and cannot claim new captures or publication',()=>{
  const run={status:'failed',revision:'1c3735850159ecc3fbe3d8346f399dd902e2748d',newRendererCaptures:196,reusedRendererCaptures:384,reports:structuredClone(G13_STAGE9_REUSE.reports),error:'global-gate failed',externalPublishPerformed:false,baselinePromoted:false};
  const original=JSON.stringify(run);assert.deepEqual(validateG13GateSource(run),{status:'passed-pinned-source-only',rendererCaptures:580,newRendererCaptures:0,fullG13Complete:false});assert.equal(JSON.stringify(run),original);
  for(const mutate of [r=>r.status='passed',r=>r.newRendererCaptures=195,r=>r.reusedRendererCaptures=383,r=>delete r.reports.forward,r=>r.reports.ablation.sha256='0'.repeat(64),r=>r.error='capture failed',r=>r.externalPublishPerformed=true,r=>r.baselinePromoted=true]){const bad=structuredClone(run);mutate(bad);assert.throws(()=>validateG13GateSource(bad));}
});

function fixture() {
  const revision = 'a'.repeat(40), runtime = { sha256: 'b'.repeat(64), fileCount: 100 };
  const current = { revision, dirty: false, runtime, framegraphBaselineRevision: 'c'.repeat(40),
    qualification: { platform: 'win32', hostname: 'registered-host' },
    productionConfig: { contract: 'production' }, lightingConfig: { contract: 'continuous' },
    inputs: Object.fromEntries(kinds.filter(k => k !== 'correctness').map(k => [k, { source: k }])) };
  const manifest = { schemaVersion: 2, contractId: 'engine-021-evidence-v2', revision,
    reports: Object.fromEntries(kinds.map(k => [k, { file: `artifacts/${k}/report.json`, sha256: 'd'.repeat(64), captureRevision: revision }])) };
  const chunks = () => [{ file: 'fixture.js', sha256: '1'.repeat(64) }, { file: 'fixture-extra.js', sha256: '2'.repeat(64) }];
  const reports = Object.fromEntries(kinds.map(kind => {
    const continuous = ['rooms', 'instances', 'forward'].includes(kind);
    return [kind, { revision, dirty: false, status: 'passed', generatedAt: '2026-10-13T01:00:00Z', finishedAt: '2026-10-13T02:00:00Z',
      tier: kind === 'correctness' ? 'full' : kind === 'production' ? 'production-local' : 'local-full',
      inputs: kind === 'correctness' ? runtime : current.inputs[kind], mode: kind, suite: kind,
      build: kind === 'correctness' ? { outputs: chunks() } : chunks(),
      baseline: { revision: current.framegraphBaselineRevision }, config: continuous ? current.lightingConfig : current.productionConfig,
      qualification: current.qualification,
      host: { hostname: 'registered-host' }, hostBefore: { hostname: 'registered-host' } }];
  }));
  const audits = Object.fromEntries(kinds.map(kind => [kind, ['rooms', 'instances', 'forward'].includes(kind) ? g05Audit(kind) : { status: 'passed' }]));
  const builds = Object.fromEntries(['common', 'production', 'resources', 'ablation'].map(k => [k, chunks()]));
  return { current, manifest, reports, audits, builds };
}
const validate = data => validateEngine021EvidenceBindings(data.manifest, data.reports, data.current);

function pbrFixture() {
  const data = fixture();
  data.manifest.reuseDecision = pbrRepair.decision;
  data.current.readbackFixFiles = { ...repair.sourceFiles };
  data.current.pbrFixFiles = { ...pbrRepair.sourceFiles };
  data.current.reuseChanges = {};
  for (const [kind, binding] of Object.entries(pbrRepair.reports)) {
    data.manifest.reports[kind] = { ...binding };
    data.reports[kind].revision = binding.captureRevision;
    data.current.reuseChanges[binding.captureRevision] = [...Object.keys(pbrRepair.sourceFiles),
      ...(binding.captureRevision === repair.captureRevision ? Object.keys(repair.sourceFiles) : []),
      'scripts/engine-021-evidence-policy.mjs', 'scripts/engine-021-candidate-policy.mjs',
      'scripts/engine-021-candidate-policy.test.mjs', 'review/engine-0.2.1/release-candidate.json',
      'docs/for-ai/adr/0130-pbr-windows-reference-evidence-reuse.md'];
  }
  return data;
}

function downloadFixture() {
  const data = pbrFixture(); data.manifest.reuseDecision = downloadRepair.decision;
  data.current.downloadFixFiles = { ...downloadRepair.sourceFiles };
  for (const paths of Object.values(data.current.reuseChanges)) paths.push(...Object.keys(downloadRepair.sourceFiles));
  return data;
}

test('ADR 0131 permits only the reviewed download repair while retaining all PBR/readback/report pins', () => {
  validate(downloadFixture());
  for (const mutate of [
    d => { d.manifest.reuseDecision = pbrRepair.decision; },
    d => { delete d.current.downloadFixFiles; },
    d => { d.current.downloadFixFiles['scripts/verify-framegraph-example.mjs'] = '0'.repeat(64); },
    d => { d.current.pbrFixFiles['scripts/verify-pbr-example.mjs'] = '0'.repeat(64); },
    d => { d.current.readbackFixFiles['scripts/webgpu-gate/readback-churn-fixture.mjs'] = '0'.repeat(64); },
    d => { d.manifest.reports.correctness.sha256 = '0'.repeat(64); },
    d => { d.current.reuseChanges[pbrRepair.reports.correctness.captureRevision].pop(); },
    d => { d.current.reuseChanges[repair.captureRevision].push('scripts/webgpu-gate/chrome-runner.mjs'); },
    d => { d.current.reuseChanges[repair.captureRevision].push('examples/deferred-lighting/framegraph.ts'); },
  ]) { const data=downloadFixture(); mutate(data); assert.throws(() => validate(data)); }
});

test('download repair authorization never permits changed samples, runtime, host, budgets or executable bytes', () => {
  for (const mutate of [
    d => { d.reports.correctness.inputs = { ...d.reports.correctness.inputs, sha256: '0'.repeat(64) }; },
    d => { d.reports.production.inputs = 'changed'; },
    d => { d.reports.rooms.config = {}; },
    d => { d.reports.forward.hostBefore.hostname = 'another-host'; },
    d => { d.reports.resources.dirty = true; },
  ]) { const data=downloadFixture(); mutate(data); assert.throws(() => validate(data)); }
  const data=downloadFixture();
  data.builds.common[0].sha256='0'.repeat(64);
  assert.throws(() => validateEngine021CompiledEvidence(data.reports,data.builds), /bytes differ/);
});

test('ADR 0130 accepts only its seven pinned populations, exact isolated PBR bytes and original readback repair', () => {
  const data = pbrFixture(); validate(data);
  for (const mutate of [
    d => { delete d.manifest.reuseDecision; },
    d => { d.manifest.reuseDecision = repair.decision; },
    d => { d.manifest.reports.correctness.sha256 = '0'.repeat(64); },
    d => { d.manifest.reports.correctness.file = 'artifacts/another/report.json'; },
    d => { d.current.pbrFixFiles['scripts/verify-pbr-example.mjs'] = '0'.repeat(64); },
    d => { delete d.current.readbackFixFiles['scripts/webgpu-gate/readback-churn-fixture.mjs']; },
    d => { delete d.current.reuseChanges[pbrRepair.reports.correctness.captureRevision]; },
    d => { d.current.reuseChanges[repair.captureRevision].push('engine/src/changed.ts'); },
    d => { d.current.reuseChanges[pbrRepair.reports.correctness.captureRevision].push('examples/pbr-showcase/main.ts'); },
    d => { d.current.reuseChanges[pbrRepair.reports.correctness.captureRevision].push('scripts/verify-framegraph-acceptance.mjs'); },
    d => { d.current.reuseChanges[pbrRepair.reports.correctness.captureRevision].pop(); d.current.reuseChanges[pbrRepair.reports.correctness.captureRevision].shift(); },
  ]) { const copy = structuredClone(data); mutate(copy); assert.throws(() => validate(copy)); }
});

test('ADR 0130 does not bypass input, config, host, completion or full-population requirements', () => {
  for (const mutate of [
    d => { d.reports.correctness.inputs = { sha256: '0'.repeat(64), fileCount: 624 }; },
    d => { d.reports.production.inputs = 'changed'; },
    d => { d.reports.resources.config = {}; },
    d => { d.reports.rooms.hostBefore.hostname = 'another-host'; },
    d => { delete d.reports.correctness.finishedAt; },
    d => { d.reports.correctness.tier = 'smoke'; },
    d => { d.reports.ablation.dirty = true; },
    d => { d.reports.correctness.revision = d.manifest.reports.correctness.captureRevision = d.current.revision; },
  ]) { const data = pbrFixture(); mutate(data); assert.throws(() => validate(data)); }
});

function repairFixture() {
  const data = fixture();
  data.manifest.reuseDecision = repair.decision;
  data.current.readbackFixFiles = { ...repair.sourceFiles };
  data.current.reuseChanges = { [repair.captureRevision]: [...Object.keys(repair.sourceFiles),
    'scripts/engine-021-evidence-policy.mjs', 'scripts/engine-021-candidate-policy.mjs',
    'scripts/engine-021-candidate-policy.test.mjs', 'review/engine-0.2.1/release-candidate.json',
    'docs/for-ai/adr/0129-readback-repair-evidence-reuse.md'] };
  for (const [kind, binding] of Object.entries(repair.reports)) {
    data.manifest.reports[kind] = { ...binding, captureRevision: repair.captureRevision };
    data.reports[kind].revision = repair.captureRevision;
  }
  return data;
}

test('ADR 0129 permits only six pinned populations and still requires new complete correctness', () => {
  const data = repairFixture(); validate(data);
  data.reports.correctness.revision = data.manifest.reports.correctness.captureRevision = repair.captureRevision;
  assert.throws(() => validate(data), /not an ADR 0129 pinned population/);
});

test('ADR 0129 rejects another report, missing authorization, changed fix bytes and unrelated source edits', () => {
  for (const mutate of [
    d => { delete d.manifest.reuseDecision; },
    d => { d.manifest.reuseDecision = 'another-decision'; },
    d => { d.manifest.reports.rooms.sha256 = 'f'.repeat(64); },
    d => { d.manifest.reports.resources.file = 'artifacts/other/report.json'; },
    d => { delete d.current.readbackFixFiles; },
    d => { d.current.readbackFixFiles[Object.keys(repair.sourceFiles)[0]] = '0'.repeat(64); },
    d => { d.current.reuseChanges[repair.captureRevision].shift(); },
    d => { d.current.reuseChanges[repair.captureRevision].push('engine/src/index.ts'); },
    d => { d.current.reuseChanges[repair.captureRevision].push('package-lock.json'); },
    d => { d.current.reuseChanges[repair.captureRevision].push('review/baseline.json'); },
    d => { d.current.reuseChanges[repair.captureRevision].push('scripts/webgpu-gate/chrome-runner.mjs'); },
  ]) { const data = repairFixture(); mutate(data); assert.throws(() => validate(data)); }
});

test('ADR 0129 never waives current inputs, configuration, clean state or executable bytes', () => {
  for (const mutate of [
    d => { d.current.dirty = true; }, d => { d.reports.rooms.dirty = true; },
    d => { d.current.inputs.production = { other: true }; },
    d => { d.current.lightingConfig = { changed: true }; },
  ]) { const data = repairFixture(); mutate(data); assert.throws(() => validate(data)); }
  const data = repairFixture(); data.builds.common[0].sha256 = 'f'.repeat(64);
  assert.throws(() => validateEngine021CompiledEvidence(data.reports, data.builds));
});

test('all seven bindings and independent audits remain a scoped prerequisite, not release approval', () => {
  const data = fixture(); validate(data);
  validateEngine021CompiledEvidence(data.reports, data.builds);
  const result = completeEngine021EvidenceAudit(data.audits, data.reports);
  assert.equal(result.status, 'passed'); assert.equal(result.releaseQualified, false); assert.equal(result.g09Complete, false);
});
test('old revision, dirty results and interrupted matrices cannot be spliced into a clean candidate', () => {
  for (const mutate of [d => { d.current.dirty = true; }, d => { d.reports.rooms.revision = 'e'.repeat(40); },
    d => { d.reports.production.dirty = true; }, d => { d.reports.resources.status = 'invalid'; },
    d => { delete d.reports.forward.finishedAt; }]) {
    const data = fixture(); mutate(data); assert.throws(() => validate(data));
  }
});
test('smoke renamed passed, swapped suites and missing reports fail identity checks', () => {
  for (const mutate of [d => { d.reports.ablation.tier = 'smoke'; }, d => { d.reports.instances.suite = 'rooms'; },
    d => { d.reports.resources.mode = 'ablation'; }, d => { delete d.manifest.reports.correctness; },
    d => { delete d.reports.forward; }]) {
    const data = fixture(); mutate(data); assert.throws(() => validate(data));
  }
});
test('source, harness, config, baseline and host identities remain bound', () => {
  for (const mutate of [d => { d.reports.production.inputs = { source: 'old-harness' }; },
    d => { d.reports.rooms.config = { relaxed: true }; }, d => { d.reports.correctness.inputs = {}; },
    d => { d.reports.correctness.baseline.revision = 'e'.repeat(40); }, d => { d.reports.ablation.host.hostname = 'another-host'; },
    d => { d.reports.correctness.qualification = { platform: 'darwin', hostname: 'another-host' }; }]) {
    const data = fixture(); mutate(data); assert.throws(() => validate(data));
  }
});
test('report aliasing, missing hashes and path traversal are rejected', () => {
  for (const mutate of [d => { d.manifest.reports.rooms.file = d.manifest.reports.forward.file; },
    d => { d.manifest.reports.production.sha256 = ''; }, d => { d.manifest.reports.resources.file = 'artifacts/../private/report.json'; },
    d => { d.manifest.reports.ablation.file = 'D:\\external\\report.json'; }]) {
    const data = fixture(); mutate(data); assert.throws(() => validate(data));
  }
});
test('a passed summary cannot override a missing, failed or inconclusive raw audit', () => {
  for (const status of ['failed', 'invalid', 'inconclusive', undefined]) {
    const data = fixture(); validate(data);
    if (status) data.audits.rooms.status = status; else delete data.audits.rooms;
    assert.throws(() => completeEngine021EvidenceAudit(data.audits, data.reports));
  }
});

test('ADR 0126 records stability warnings without changing raw reports or the 5% budget', () => {
  for (const kind of ['rooms', 'instances', 'forward']) {
    const data = fixture();
    data.reports[kind].status = data.audits[kind].status = 'failed';
    Object.assign(data.audits[kind].stability[0], { passed: false, stable: false, cohortP95: [1, 1.2, 1.5], relativeSpread: .4, cv: .2 });
    const before = JSON.stringify(data);
    validate(data);
    const result = completeEngine021EvidenceAudit(data.audits, data.reports);
    assert.equal(result.status, 'passed'); assert.equal(result.assessments[kind].warnings.length, 1);
    assert.equal(result.assessments[kind].originalStatus, 'failed'); assert.equal(result.releaseQualified, false);
    assert.equal(JSON.stringify(data), before);
  }
});

test('performance or resource failures never become stability warnings', () => {
  for (const mutate of [
    a => { a.checks[0].passed = false; a.checks[0].observed = 5; },
    a => { a.checks[0].observed = 5; },
    a => { a.checks[0].observed = NaN; },
    a => { a.memory[0].checks[0].passed = false; },
    a => { a.memory[0].checks[0].observed = 3; },
    a => { a.memory[0].status = 'failed'; },
  ]) {
    const audit = g05Audit('rooms'); mutate(audit); assert.throws(() => assessEngine021G05Audit('rooms', audit));
  }
  const forward = g05Audit('forward'); forward.checks[0].limit = 1.06;
  assert.throws(() => assessEngine021G05Audit('forward', forward), /original performance budget/);
});

test('ADR 0127 preserves failed CPU ratios as investigations without rewriting evidence', () => {
  const data = fixture();
  data.reports.forward.status = data.audits.forward.status = 'failed';
  Object.assign(data.audits.forward.checks[0], { observed: 1.2, passed: false });
  const before = JSON.stringify(data);
  const result = completeEngine021EvidenceAudit(data.audits, data.reports);
  assert.equal(result.status, 'passed'); assert.equal(result.releaseQualified, false);
  assert.equal(result.assessments.forward.hardPerformanceChecks, 4);
  assert.deepEqual(result.assessments.forward.cpuRegressionInvestigations, [data.audits.forward.checks[0]]);
  assert.equal(result.assessments.forward.originalStatus, 'failed');
  assert.equal(JSON.stringify(data), before);
  for (const kind of ['production', 'resources', 'correctness', 'ablation']) {
    const copy = structuredClone(data); copy.audits[kind].status = 'failed';
    assert.throws(() => completeEngine021EvidenceAudit(copy.audits, copy.reports));
  }
});

test('Forward GPU failures, malformed CPU values and missing channel coverage still block', () => {
  for (const mutate of [
    a => { Object.assign(a.checks[1], { observed: 1.06, passed: false }); a.status = 'failed'; },
    a => { a.checks[0].observed = NaN; },
    a => { a.checks[0].observed = Infinity; },
    a => { a.checks[0].passed = false; },
    a => { a.checks[0].metric = 'gpuP95Ratio'; },
    a => { a.checks[0].metric = 'otherCpuMetric'; },
    a => { a.checks[0].limit = 1.06; },
    a => { Object.assign(a.checks[0], { observed: 1.2, passed: false }); },
  ]) { const audit = g05Audit('forward'); mutate(audit); assert.throws(() => assessEngine021G05Audit('forward', audit)); }
});

test('missing, dirty, malformed and inconsistent raw populations cannot be waived', () => {
  for (const mutate of [a => { a.cleanCandidate = false; }, a => { a.captures--; }, a => { a.checks = []; },
    a => { a.stability.pop(); }, a => { a.memory.pop(); }, a => { a.stability[0].cohortP95.pop(); },
    a => { a.stability[0].cv = NaN; }, a => { a.stability[0].passed = false; }, a => { a.status = 'failed'; }]) {
    const audit = g05Audit('rooms'); mutate(audit); assert.throws(() => assessEngine021G05Audit('rooms', audit));
  }
});

test('reuse binds capture and acceptance revisions and permits only Git-verified prose/acceptance changes', () => {
  const data = fixture(), old = 'e'.repeat(40);
  data.reports.rooms.revision = data.manifest.reports.rooms.captureRevision = old;
  data.current.reuseChanges = { [old]: ['docs/for-ai/adr/0126-example.md', 'review/engine-0.2.1/README.md', 'scripts/engine-021-evidence-policy.mjs'] };
  validate(data);
  data.manifest.reports.rooms.captureRevision = data.current.revision;
  assert.throws(() => validate(data), /complete clean capture/);
  for (const path of ['engine/src/index.ts', 'scripts/webgpu-gate/chrome-runner.mjs', 'config/lighting-continuous-021.json',
    'package-lock.json', 'package.json', 'docs/../engine/src/index.ts', 'docs/runtime.js', 'review/baseline.json', 'scripts/other-policy.mjs']) {
    assert.throws(() => validateEngine021RevisionReuse(old, { revision: data.current.revision, reuseChanges: { [old]: [path] } }), /non-acceptance change/);
  }
  assert.throws(() => validateEngine021RevisionReuse(old, data.manifest), /Git comparison/);
});

test('all candidate executable chunks must match fresh builds, including lazily loaded chunks', () => {
  for (const mutate of [
    d => { d.builds.resources[0].sha256 = '3'.repeat(64); },
    d => { d.builds.production.pop(); },
    d => { d.reports.forward.build[1].sha256 = '3'.repeat(64); },
    d => { d.reports.correctness.build.outputs = []; },
    d => { d.reports.ablation.build.push({ ...d.reports.ablation.build[0] }); },
    d => { d.builds.common[0].sha256 = 'unknown'; },
  ]) {
    const data = fixture(); mutate(data); assert.throws(() => validateEngine021CompiledEvidence(data.reports, data.builds));
  }
});

test('0.2.4 requires fresh evidence rather than rebinding an older capture', () => {
  const data = fixture();
  data.current.targetVersion = data.manifest.targetVersion = '0.2.4';
  assert.doesNotThrow(() => validate(data));
  const older = 'e'.repeat(40);
  data.reports.production.revision = data.manifest.reports.production.captureRevision = older;
  data.current.reuseChanges = { [older]: [] };
  assert.throws(() => validate(data), /0.2.4 requires fresh candidate evidence/);
});

test('0.3.0 requires all seven fresh reports and enforces the 4 ms room CPU limit', () => {
  const data = fixture();
  data.current.targetVersion = data.manifest.targetVersion = '0.3.0';
  assert.doesNotThrow(() => validate(data));
  assert.equal(completeEngine021EvidenceAudit(data.audits, data.reports, '0.3.0').assessments.rooms.hardPerformanceChecks, 60);
  assert.throws(() => assessEngine021G05Audit('rooms', movingSparse256Audit(), '0.3.0'), /original performance budget failed/);
  for (const kind of kinds) {
    const changed = structuredClone(data);
    const previous = 'e'.repeat(40);
    changed.reports[kind].revision = changed.manifest.reports[kind].captureRevision = previous;
    changed.current.reuseChanges = { [previous]: [] };
    assert.throws(() => validate(changed), /0.3.0 requires fresh candidate evidence/);
  }
});

function changelogFixture() {
  const data = fixture(), old = changelogRepair.captureRevision;
  data.current.targetVersion = data.manifest.targetVersion = '0.2.4';
  data.manifest.changelogReuseDecision = changelogRepair.decision;
  data.manifest.reports = structuredClone(changelogRepair.reports);
  data.current.changelogLfSha256 = changelogRepair.changelogLfSha256;
  data.current.reuseChanges = { [old]: [...changelogRepair.allowedChanges] };
  for (const report of Object.values(data.reports)) report.revision = old;
  return data;
}

test('approved 0.2.4 heading repair admits only the exact seven immutable populations and four files', () => {
  const data = changelogFixture();
  assert.doesNotThrow(() => validate(data));
  const proof = validateEngine024ChangelogReuse(data.manifest, data.current);
  assert.equal(proof.captureRevision, changelogRepair.captureRevision);
  assert.equal(proof.acceptanceRevision, data.current.revision);
  assert.deepEqual(proof.changes, changelogRepair.allowedChanges);
  for (const mutate of [
    d => { d.manifest.changelogReuseDecision = 'unknown'; },
    d => { d.current.targetVersion = d.manifest.targetVersion = '0.2.3'; },
    d => { d.current.changelogLfSha256 = "0".repeat(64); },
    d => { d.current.dirty = true; },
    d => { delete d.current.reuseChanges; },
    d => { d.current.reuseChanges[changelogRepair.captureRevision].pop(); },
    d => { d.current.reuseChanges[changelogRepair.captureRevision].push('extensions/src/visual-novel/audio/ReadingAudio.ts'); },
    d => { d.current.reuseChanges[changelogRepair.captureRevision].push('scripts/webgpu-gate/chrome-runner.mjs'); },
    d => { d.current.reuseChanges[changelogRepair.captureRevision].push('config/visual-novel-024-contract.json'); },
    d => { d.current.reuseChanges[changelogRepair.captureRevision].push('package-lock.json'); },
    d => { d.manifest.reports.rooms.sha256 = "0".repeat(64); },
    d => { d.manifest.reports.production.file = "artifacts/other/report.json"; },
    d => { d.manifest.reports.correctness.captureRevision = "e".repeat(40); },
    d => { delete d.manifest.reports.forward; },
    d => { delete d.manifest.changelogReuseDecision; },
  ]) { const copy = changelogFixture(); mutate(copy); assert.throws(() => validate(copy)); }
});

test('heading repair production reuse preserves all fifteen native processes and independent error channels', () => {
  const summary = { status:"passed", revision:changelogRepair.captureRevision, rows:structuredClone(changelogRepair.production.rows) };
  const records = summary.rows.map(row => ({ file:row.path, sha256:row.sha256, raw:{
    revision:changelogRepair.captureRevision, scenario:row.id,
    browserEvidence:{nativeBackend:true,presentationMode:"visible-window",userAgent:"Chrome/157.0"},
    rows:Array.from({length:180},()=>({cachedRegions:1,retainedColorBytes:1024})),
    gpuFrames:Array.from({length:row.id === "static-dialogue" ? 0 : 30},()=>({totalMs:1})),
    gpuErrors:[], final:{releasedOwnerResiduals:0}, retired:{releasedOwnerResiduals:0},
    audioAfterDispose:{voices:0,buffers:0,audioNodes:0},
  }}));
  assert.equal(validateEngine024ProductionReuse(summary,records).processes,15);
  const before=JSON.stringify({summary,records});
  for(const mutate of [
    (s,r)=>s.rows.pop(), (s,r)=>r.pop(), (s,r)=>r[0].sha256="0".repeat(64),
    (s,r)=>r[0].raw.revision="e".repeat(40), (s,r)=>s.status="diagnostic-complete",
    (s,r)=>r[0].raw.rows.pop(), (s,r)=>r[3].raw.gpuFrames.pop(),
    (s,r)=>r[0].raw.browserEvidence.nativeBackend=false,
    (s,r)=>r[0].raw.browserEvidence.presentationMode="headless",
    (s,r)=>r[0].raw.gpuErrors.push("validation error"),
    (s,r)=>r[0].raw.retired.releasedOwnerResiduals=1,
    (s,r)=>r[0].raw.audioAfterDispose.voices=1,
    (s,r)=>r[0].raw.rows[0].retainedColorBytes=64*1024*1024+1,
  ]){const s=structuredClone(summary),r=structuredClone(records);mutate(s,r);assert.throws(()=>validateEngine024ProductionReuse(s,r));}
  assert.equal(JSON.stringify({summary,records}),before);
});
