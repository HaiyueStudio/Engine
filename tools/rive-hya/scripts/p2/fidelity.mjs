import { compareRiveRgba } from '../oracle/rive-oracle-channel-contract.mjs';

// Diagnostic only. Keep every pixel in the independent oracle comparison.
export function classifyRgba(a,b,width,height) {
  if (![width,height].every(v=>Number.isSafeInteger(v)&&v>0) ||
      a.length!==width*height*4 || b.length!==a.length) throw Error('Invalid RGBA surface');
  const contrast=(src,i,j)=>Math.max(Math.abs(src[i]-src[j]),Math.abs(src[i+1]-src[j+1]),
    Math.abs(src[i+2]-src[j+2]),Math.abs(src[i+3]-src[j+3]));
  const edge=(i,j)=>contrast(a,i,j)>16 || contrast(b,i,j)>16;
  let edgePixels=0,interiorPixels=0,edgeMax=0,interiorMax=0;
  for (let i=0;i<a.length;i+=4) {
    const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]),Math.abs(a[i+3]-b[i+3]));
    if (d<=2) continue;
    const x=i/4%width;
    if ((x>0 && edge(i,i-4)) || (x+1<width && edge(i,i+4)) ||
        (i>=width*4 && edge(i,i-width*4)) || (i+width*4<a.length && edge(i,i+width*4))) {
      edgePixels++;edgeMax=Math.max(edgeMax,d);
    } else {interiorPixels++;interiorMax=Math.max(interiorMax,d);}
  }
  return {edgePixels,interiorPixels,edgeMax,interiorMax};
}

// RGB panels are shown over the same dark checkerboard. The gate uses the original premultiplied bytes.
function panel(rgba, background) {
  const pixels = Buffer.alloc(64 * 64 * 3);
  for (let i = 0; i < 4096; i++) {
    const shade = (Math.floor((i % 64) / 8) + Math.floor(i / 512)) % 2 ? 65 : 85;
    for (let c = 0; c < 3; c++)
      pixels[i * 3 + c] = background
        ? Math.min(255, Math.round(rgba[i * 4 + c] + shade * (1 - rgba[i * 4 + 3] / 255)))
        : rgba[i * 4 + c];
  }
  return pixels;
}
export function differencePanels(left, right) {
  const panels = [panel(left, true), panel(right, true), Buffer.alloc(64 * 64 * 3)];
  for (let i = 0; i < 4096; i++) {
    let delta = 0;
    for (let c = 0; c < 4; c++) delta = Math.max(delta, Math.abs(left[i * 4 + c] - right[i * 4 + c]));
    panels[2].fill(delta, i * 3, i * 3 + 3);
  }
  // Binary PPM can be opened by standard image tools, and needs no image library.
  const lines = [Buffer.from('P6\n192 64\n255\n')];
  for (let y = 0; y < 64; y++) for (const p of panels) lines.push(p.subarray(y * 192, (y + 1) * 192));
  return Buffer.concat(lines);
}

export function inspectFidelity(row, steps, replays, oneDrawable = false, expectedEmpty = false) {
  if (!steps.length || !Number.isSafeInteger(replays) || replays < 1)
    throw Error('Expected a nonempty replay');
  let passed = 0,
    compared = 0,
    first,
    panels,
    geometryDifference,
    hasState = false;
  let geometryObserved = 0, activeNamesObserved = 0, paintOrdersObserved = 0, stateDifference, orderDifference;
  const frames = [];
  for (let r = 0; r < replays; r++) {
    const left = row.observations?.official[r],
      right = row.observations?.sdk[r];
    for (const [i, step] of steps.entries()) {
      const a = left?.observations?.[i],
        b = right?.observations?.[i];
      if (!a || !b) {
        first ??= { replay: r, step: step.id, official: left?.error, sdk: right?.error };
        break;
      }
      if (a.id !== step.id || b.id !== step.id) throw Error('Mismatched frame clock ' + step.id);
      const l = Buffer.from(a.image.rgba, 'base64'),
        h = Buffer.from(b.image.rgba, 'base64');
      if (l.length !== 64 * 64 * 4 || h.length !== 64 * 64 * 4)
        throw Error('Incomplete 64x64 RGBA observation at ' + step.id);
      if (JSON.stringify(a.surface) !== JSON.stringify(b.surface) || !Array.isArray(a.surface))
        throw Error('Mismatched viewport at ' + step.id);
      hasState ||= Boolean(a.machine || b.machine);
      if (Array.isArray(a.activeNames) && Array.isArray(b.activeNames)) {
        activeNamesObserved++;
        if (!stateDifference && JSON.stringify(a.activeNames)!==JSON.stringify(b.activeNames))
          stateDifference = {replay:r,step:step.id,expected:a.activeNames,actual:b.activeNames};
      }
      if (Array.isArray(a.logicalOrder) && Array.isArray(b.logicalOrder)) {
        paintOrdersObserved++;
        if (!orderDifference && JSON.stringify(a.logicalOrder)!==JSON.stringify(b.logicalOrder))
          orderDifference = {replay:r,step:step.id,expected:a.logicalOrder,actual:b.logicalOrder};
      }
      if (!orderDifference && a.nestedOrder?.relative?.status === 'different')
        orderDifference = {replay:r,step:step.id,scope:'uniquely identified common instances',
          ...a.nestedOrder.relative.first};
      if (Array.isArray(a.image.inkBounds) || Array.isArray(b.image.inkBounds)) geometryObserved++;
      if (!geometryDifference && JSON.stringify(a.image.inkBounds) !== JSON.stringify(b.image.inkBounds))
        geometryDifference = {
          replay: r,
          step: step.id,
          official: a.image.inkBounds,
          sdk: b.image.inkBounds,
        };
      const metrics = compareRiveRgba(l, h);
      const item = { replay: r, step: step.id, ...metrics,regions:classifyRgba(l,h,64,64) };
      compared++;
      if (metrics.matches) passed++;
      else if (!first) {
        first = {
          ...item,
          officialStateChanges: a.states,
          officialDraws: a.draws?.length,
          sdkDraws: b.draws?.length,
          officialBounds: a.image.bounds,
          sdkBounds: b.image.bounds,
        };
        panels = differencePanels(l, h);
      }
      frames.push(item);
    }
  }
  const resourcesClean =
    row.observations?.sdk?.length === replays &&
    row.observations.sdk.every(
      (s) => !s.error && !s.errors?.length && s.leases === 0 && s.cacheEntries === 0,
    ) &&
    row.observations?.official?.length === replays &&
    row.observations.official.every((s) => !s.error && !s.errors?.length);
  const expected = steps.length * replays;
  const pixelStatus = compared !== expected ? 'blocked' : compared === passed ? 'passed' : 'different';
  const state = stateDifference ? 'different' : hasState
    ? (activeNamesObserved === expected ? 'matched-active-names' : 'active-layer-unobserved')
    : compared === expected ? 'no-machine' : 'unobserved';
  const verifiedEmpty = expectedEmpty && row.fullPixels?.length === expected &&
    row.fullPixels.every(frame => frame.bothEmpty && frame.matches);
  const geometry = geometryDifference || orderDifference
    ? 'different'
    : verifiedEmpty ? 'matched-empty-surfaces'
    : paintOrdersObserved === expected && geometryObserved === expected ? 'matched-visible-bounds-and-order'
    : geometryObserved === expected
      ? 'matched-visible-bounds'
      : 'unobserved';
  const status =
    pixelStatus === 'blocked'
      ? 'blocked'
      : pixelStatus === 'different' || !resourcesClean || geometry === 'different' || state === 'different'
        ? 'different'
        : (state === 'no-machine' || state === 'matched-active-names') &&
          (geometry === 'matched-visible-bounds-and-order' || geometry === 'matched-empty-surfaces' || oneDrawable && geometry === 'matched-visible-bounds')
          ? 'passed'
          : 'unobserved';
  return {
    result: {
      expected,
      compared,
      passed,
      pixelStatus,
      state,
      geometry,
      geometryDifference,
      stateDifference, orderDifference,
      resourcesClean,
      first,
      frames,
      status,
    },
    panels,
  };
}
