import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function invalid(message, index) {
  return { status: 'unobserved', index, message };
}
function project([x, y, w, h], [a, b, c, d, e, f]) {
  const X = a * x + c * y + e,
    Y = b * x + d * y + f;
  return [
    X + Math.min(0, a * w) + Math.min(0, c * h),
    Y + Math.min(0, b * w) + Math.min(0, d * h),
    Math.abs(a * w) + Math.abs(c * h),
    Math.abs(b * w) + Math.abs(d * h),
  ];
}
// Paint occurrences are ordered. Never collapse repeated draws of the same node.
export function compareNodeGeometry(expected, actual, tolerance = 1e-4) {
  if (!Number.isFinite(tolerance) || tolerance < 0) throw RangeError('invalid absolute geometry tolerance');
  if (!Array.isArray(expected) || !Array.isArray(actual) || !expected.length)
    return invalid('Missing paired geometry snapshots', 0);
  const differences = [];
  for (let i = 0; i < Math.max(expected.length, actual.length); i++) {
    const a = expected[i],
      b = actual[i];
    if (i >= expected.length || i >= actual.length) {
      differences.push({ index: i, field: 'order', expected: a?.node ?? null, actual: b?.node ?? null });
      continue;
    }
    for (const n of [a, b]) {
      if (
        !n ||
        typeof n.node !== 'string' ||
        !n.node ||
        ![
          ['bounds', 4],
          ['matrix', 6],
        ].every(([k, len]) => Array.isArray(n[k]) && n[k].length === len && n[k].every(Number.isFinite)) ||
        n.bounds[2] < 0 ||
        n.bounds[3] < 0 ||
        !project(n.bounds, n.matrix).every(Number.isFinite)
      )
        return invalid('Missing or invalid node, bounds or matrix', i);
    }
    const id = (n) => [n.part, n.instance, n.node, n.visual];
    if (id(a).some((v, k) => v !== id(b)[k])) {
      differences.push({ index: i, field: 'order', expected: id(a), actual: id(b) });
      continue;
    }
    for (const field of ['bounds', 'matrix', 'worldBounds']) {
      const values = (n) => (field === 'worldBounds' ? project(n.bounds, n.matrix) : n[field]);
      const left = values(a),
        right = values(b);
      if (left.some((v, k) => Math.abs(v - right[k]) > tolerance))
        differences.push({ index: i, node: a.node, field, expected: left, actual: right });
    }
  }
  return {
    status: differences.length ? 'different' : 'matched-observations',
    samples: expected.length,
    differences,
  };
}
// This is a determinism check. It does not give a reference player access
// to SDK observations or claim that a missing reference matched.
export function compareSdkReplays(report) {
  const cases = report.cases
    .filter((c) => c.scenarioSha256)
    .map((c) => {
      const [a, b] = c.observations?.sdk ?? [];
      const frames = a?.observations ?? [],
        other = b?.observations ?? [];
      const failures = [];
      let samples = 0;
      if (!frames.length || frames.length !== other.length)
        failures.push({ status: 'unobserved', message: 'Missing replay frames' });
      for (const [index, left] of frames.entries()) {
        const right = other[index];
        const fields = ['nodeGeometry', 'layoutGeometry'].filter((k) => left[k] || right?.[k]);
        if (!fields.length || !right || left.id !== right.id) {
          failures.push({ index, status: 'unobserved', message: 'Missing geometry or frame identity' });
          continue;
        }
        for (const field of fields) {
          const d = compareNodeGeometry(left[field], right[field]);
          if (d.status === 'matched-observations') samples += d.samples;
          else failures.push({ index, field, ...d });
        }
      }
      return { id: c.id, frames: frames.length, samples, failures };
    });
  return {
    kind: 'sdk-replay-determinism',
    status:
      cases.length && cases.every((c) => !c.failures.length)
        ? 'matched-observations'
        : 'incomplete-or-different',
    cases,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
  const result =
    process.argv[2] === '--sdk-replays'
      ? compareSdkReplays(read(process.argv[3]))
      : compareNodeGeometry(read(process.argv[2]), read(process.argv[3]));
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'matched-observations') process.exitCode = 1;
}
