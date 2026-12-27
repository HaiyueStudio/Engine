export function workloadSteps(s) {
  let last = 0,
    view = [1280, 720],
    dpr = 1;
  return s.clockStepsMicros.map((t) => {
    const actions = s.actions.filter((a) => a.atMicros === t),
      input = [];
    for (const { kind, payload: p } of actions) {
      if (p.viewportId) {
        const [w, h, r] = {
          'desktop-1x': [1280, 720, 1],
          'desktop-2x': [800, 600, 2],
          'mobile-3x': [390, 844, 3],
        }[p.viewportId];
        view = [w, h];
        dpr = r;
      }
      if (kind === 'pointer')
        input.push({
          kind: 'pointer-' + p.phase,
          pointerId: p.pointerId,
          point: [p.x, p.y],
          consumed: false,
        });
    }
    const dt = (t - last) / 1e6;
    last = t;
    return { id: String(t), dt, actions, viewport: view, dpr, input, values: {} };
  });
}
