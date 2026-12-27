const same = (a, b) => a !== undefined && JSON.stringify(a) === JSON.stringify(b);

function aligned(row, renderer, test) {
  return row.steps.every(({ id }, i) => {
    const left = row[renderer]?.observations?.[i],
      right = row.sdk?.observations?.[i];
    return left?.id === id && right?.id === id && test(left, right);
  });
}

function extent([x, y, width, height]) {
  return [x, y, x + width, y + height];
}

function observations(run) {
  return Object.fromEntries((run?.observations ?? []).map((item) => [item.id, item]));
}

export function compare({ grid, motion, images }) {
  const motionTargets = aligned(
    motion,
    'official',
    (a, b) =>
      a.image.bounds?.length === 4 &&
      b.image.bounds?.length === 4 &&
      a.image.bounds.every((n, i) => Math.abs(n - b.image.bounds[i]) <= 1),
  );
  const gridResponds = (run) => {
    const rows = observations(run);
    const rect = (id) => (rows[id]?.cell ? extent(rows[id].cell) : rows[id]?.image.bounds);
    return (
      same(rect('initial'), [0, 0, 100, 50]) &&
      same(rect('wide'), [0, 0, 200, 50]) &&
      same(rect('second'), [100, 0, 200, 50]) &&
      same(rect('second'), rect('negative')) &&
      same(rect('initial'), rect('restore')) &&
      same(rect('authored'), rect('restore-authored'))
    );
  };
  const motionResponds = (run) => {
    const rows = observations(run);
    const moved = (from, to, axis) => {
      const a = rows[from]?.image.bounds,
        b = rows[to]?.image.bounds;
      return (
        a &&
        b &&
        Math.abs(a[axis + 2] - b[axis + 2]) > 5 &&
        a[1 - axis] === b[1 - axis] &&
        a[3 - axis] === b[3 - axis]
      );
    };
    return Boolean(
      moved('initial', 'change-x', 0) &&
      moved('change-x', 'change-y', 1) &&
      moved('advance', 'change-end-x', 0) &&
      moved('change-end-x', 'change-end-y', 1) &&
      same(rows.initial.image.sha256, rows.restore.image.sha256) &&
      same(rows.advance.image.sha256, rows['restore-ends'].image.sha256),
    );
  };
  const resources = images.official?.resources ?? [],
    sdk = images.sdk;
  const file = resources[0]?.hash;
  const sprites = new Set(sdk?.sprites?.map((s) => s.resource));
  return {
    publicPlayers: [grid, motion, images].every(
      (r) => r.sdk?.errors?.length === 0 && r.sdk.leases === 0 && r.sdk.cacheEntries === 0,
    ),
    sourceValues: [grid, motion].every((r) => aligned(r, 'official', (a, b) => same(a.values, b.values))),
    gridSdk: gridResponds(grid.sdk),
    gridOfficial: gridResponds(grid.observer),
    gridSameFrame: aligned(grid, 'observer', (a, b) => b.cell && same(a.image.bounds, extent(b.cell))),
    transparentArtboard: aligned(
      grid,
      'official',
      (a, b) => a.image.pixels === 0 && same(a.image.sha256, b.image.sha256),
    ),
    motionSdk: motionResponds(motion.sdk),
    motionOfficial: motionResponds(motion.official),
    motionSameFrame: motionTargets,
    backgroundControl: aligned(
      motion,
      'official',
      (a, b) => same(a.image.background, [40, 40, 40, 255]) && same(a.image.background, b.image.background),
    ),
    images:
      resources.length === 2 &&
      new Set(resources.map((r) => r.name)).size === 2 &&
      resources.every((r) => r.hash === file && r.bytes === 245) &&
      sprites.size === 2 &&
      sdk.resources.length === 2 &&
      sdk.resources.every(
        (r) => r.file === 'assets/' + file && sprites.has(r.id) && sdk.requests.includes(r.id),
      ) &&
      sdk.reads === 1 &&
      sdk.leases === 0 &&
      sdk.cacheEntries === 0,
  };
}
