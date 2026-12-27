import { recordDraws } from './render-observation.mjs';
import { captureOfficial } from './official.mjs';
import { captureSDK, openSDKSurface, workloadResourcePort } from './sdk.js';
import { createResourceObservation } from './resource-observation.mjs';

const hash = async (bytes) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
async function measure(raw, w, h, kind, format = 'straight-rgba') {
  // Keep the diagnostic sample in the same premultiplied RGBA channel order on both backends.
  const bgra = format.startsWith('bgra'),
    sample = new Uint8Array(64 * 64 * 4);
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  let left = w,
    top = h,
    right = -1,
    bottom = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (raw[i + 3] >= 128) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      if (raw[i + 3] > 160 && Math.min(raw[i], raw[i + 1], raw[i + 2]) > 214) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const i = (Math.floor(((y + 0.5) * h) / 64) * w + Math.floor(((x + 0.5) * w) / 64)) * 4,
        j = (y * 64 + x) * 4;
      const alpha = raw[i + 3],
        factor = format === 'straight-rgba' ? alpha / 255 : 1;
      sample.set(
        [
          Math.round(raw[i + (bgra ? 2 : 0)] * factor),
          Math.round(raw[i + 1] * factor),
          Math.round(raw[i + (bgra ? 0 : 2)] * factor),
          alpha,
        ],
        j,
      );
    }
  return {
    inkBounds: right >= 0 ? [left, top, right + 1, bottom + 1] : null,
    hash: await hash(sample),
    surfaceSha256: await hash(raw),
    rgba: btoa(String.fromCharCode(...sample)),
    bounds: x1 >= 0 ? [x0, y0, x1 + 1, y1 + 1] : null,
  };
}
measure.draws = recordDraws;
const result = document.querySelector('#result');
try {
  const id = new URLSearchParams(location.search).get('case');
  if (id !== null && !/^official-[a-z0-9-]+$/u.test(id)) throw Error('Invalid corpus case');
  const asset = await (await fetch(id ? 'cases/' + id + '/asset.json' : 'asset.json')).json();
  if (asset.observationPath) Object.assign(asset,await (await fetch(asset.observationPath)).json());
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  if (asset.referenceBackend === 'webgpu') rive.RuntimeLoader.setWasmThreadsUrl(null);
  const progress=document.createElement('span');
  progress.id='progress';
  progress.hidden=true;
  document.body.append(progress);
  const phases=[];
  const enterPhase=name=>{
    const now=performance.now();
    if(phases.length) phases.at(-1).elapsedMs=now-phases.at(-1).startedMs;
    phases.push({name,startedMs:now});
    progress.textContent=name;
  };
  const cases = {};
  const plates = {};
  const fullSurfaces = asset.separateTimeline || asset.paintProbe;
  const panelTools = asset.fullStep !== undefined || fullSurfaces ? await import('./render-panels.mjs') : undefined;
  for (const [key, fn] of [
    ['official', captureOfficial],
    ['sdk', captureSDK],
  ]) {
    cases[key] = [];
    const shared = key === 'sdk' && asset.sharedTarget ? await openSDKSurface() : undefined;
    try {
    for (let i = 0; i < asset.replays; i++)
      try {
        enterPhase(key+' replay '+(i+1));
        let index = 0;
        const observe = panelTools
          ? Object.assign(
              async (raw, w, h, kind, format) => {
                const image = await measure(raw, w, h, kind, format);
                const fullStep = index++ === asset.fullStep;
                if (fullStep || fullSurfaces) {
                  const snapshot = panelTools.snapshotPixels(raw, w, h, format);
                  if (fullStep) plates[key] = snapshot;
                  if (fullSurfaces) {
                    let text = '';
                    for (let i=0; i<snapshot.raw.length; i+=16384)
                      text += String.fromCharCode(...snapshot.raw.subarray(i,i+16384));
                    image.fullRgba = btoa(text);
                  }
                }
                return image;
              },
              { draws: recordDraws },
            )
          : measure;
        const initial = asset.initialResources;
        const resources = initial?.length && await createResourceObservation(initial,
          key === 'sdk' ? workloadResourcePort(initial) : async ref => ({
            value:new Uint8Array(await new Blob([], {type:ref.mimeType}).arrayBuffer()), release() {},
          }));
        try {
          const observer = resources ? Object.assign((...args) => observe(...args), observe, {workloadResources:resources}) : observe;
          const steps = key === 'sdk' && asset.pairBackingSurface ? asset.steps.map((step,j) => {
            const reference = cases.official[i]?.observations[j];
            if (!reference?.atlas || reference.id !== step.id) throw Error('Missing same-frame backing surface');
            return {...step, backing:reference.atlas};
          }) : asset.steps;
          const captureObserver = shared ? Object.assign((...args) => observer(...args), observer, {sharedTarget:shared}) : observer;
          if (asset.audioControl === 'isolated-clicks-v1') {
            if (key === 'sdk') {
              const {captureWithSchedule} = await import('./capture-audio.mjs');
              cases[key].push(await captureWithSchedule(fn,asset,steps,captureObserver,'hya'));
            } else {
              const observerWithSchedule = Object.assign((...args)=>captureObserver(...args),captureObserver,{scheduleProbe:true});
              cases[key].push(await fn(asset,steps,observerWithSchedule));
            }
          } else cases[key].push(await fn(asset, steps, captureObserver));
        } finally { resources?.dispose?.(); }
      } catch (e) {
        cases[key].push({ error: String(e.stack ?? e) });
        break;
      }
    } finally { shared?.dispose(); }
  }
  enterPhase('adapter and auxiliary observations');
  const adapter = await navigator.gpu.requestAdapter();
  // Auxiliary replays must use their own instrumented renderer. Isolating
  // them again would silently switch the Canvas witness back to WebGL.
  const auxiliary = {...asset, freshReference:false};
  if (asset.imageOrderOwners) {
    const { observeImageOrder } = await import('./image-order-probe.mjs');
    for (const replay of cases.official) await observeImageOrder(captureOfficial, auxiliary, replay);
  }
  if (asset.paintWitness || asset.emptyPaintProbe) {
    const {resolvePaintOwners,compareNestedPaints,collectionPaintObservations} = await import('./paint-order.mjs');
    const iframe = document.createElement('iframe');
    iframe.hidden = true;
    const loaded = new Promise((resolve, reject) => {iframe.onload = resolve; iframe.onerror = reject;});
    iframe.src = './paint-order.html';
    document.body.append(iframe);
    try {
      await loaded;
      for (const [r,replay] of cases.official.entries()) {
        enterPhase('paint order replay '+(r+1));
        const original = await iframe.contentWindow.capturePaints(auxiliary);
        if (asset.emptyPaintProbe) {
          if (original.error) throw Error(original.error);
          for (const [i,frame] of replay.observations.entries()) {
            const sample=original.observations[i];
            if (sample?.id!==frame.id) throw Error('Empty paint replay clock mismatch');
            if (sample.draws?.length===0 && frame.image.inkBounds===null) frame.logicalOrder=sample.draws;
          }
          continue;
        }
        const tagged = await iframe.contentWindow.capturePaints({...auxiliary, sourcePath: asset.directory + '/paint-witness.riv'});
        const blend = [];
        const bindings = new Map();
        for (const file of asset.blendWitness?.files ?? []) {
          enterPhase('paint order replay '+(r+1)+' '+file.path);
          const replay = await iframe.contentWindow.capturePaints({...auxiliary,sourcePath:asset.directory+'/'+file.path});
          if (replay.error) throw Error(replay.error);
          blend.push(replay.observations);
        }
        if (original.error || tagged.error) throw Error(original.error ?? tagged.error);
        for (const [i, frame] of replay.observations.entries()) {
          const a = original.observations[i], b = tagged.observations[i];
          if (a?.id !== frame.id || b?.id !== frame.id) throw Error('Official paint replay clock mismatch');
          if(asset.nestedPaintWitness){
            const sdk=cases.sdk[r]?.observations?.[i];
            const captures = blend.map(observations => {
              const f = observations[i];
              if(f?.id!==frame.id || f.draws.length!==a.draws.length) throw Error('Incomplete paired blend capture');
              return f.draws;
            });
            frame.nestedOrder=compareNestedPaints(a.draws,b.draws,asset.paintWitness.colors,sdk?.trace?.drawOrder,
              asset.blendWitness && {captures,owners:asset.blendWitness.owners,geometry:sdk?.nodeGeometry??[],
                dpr:a.surface[2],bindings,variantOwners:asset.variantOwners,paintPartitions:asset.paintPartitions});
            if (asset.slotProbe && !frame.id.startsWith('warm-')) {
              frame.collectionPaints=collectionPaintObservations(a.draws,b.draws,asset.paintWitness.colors,{captures,owners:asset.blendWitness.owners},new Set(asset.presenterObjects));
              sdk.collectionPaints=(sdk.nodeGeometry??[]).flatMap(draw=>{
                const paint=asset.paintPartitions?.[draw.node]?.only?.[draw.component];
                return paint ? [{owner:draw.node,paint,matrix:draw.matrix}] : [];
              });
            }
            if (asset.observeRowLayout && r===0) frame.rowLayoutPaints=a.draws.map(p=>({
              owner:frame.nestedOrder.livePaints?.[p.livePaint],op:p.op,matrix:p.transform,color:p.color,box:p.pathBox
            }));
            if(['complete','different'].includes(frame.nestedOrder.status)){
              frame.logicalOrder=frame.nestedOrder.reference;
              sdk.logicalOrder=frame.nestedOrder.sdk;
            }
            continue;
          }
          frame.logicalOrder = resolvePaintOwners(a.draws,b.draws,asset.paintWitness.colors);
          frame.authorPaints = {original: a.draws, tagged: b.draws};
        }
      }
    } finally { iframe.remove(); }
  }
  const info = adapter?.info;
  enterPhase('serialize');
  result.textContent = JSON.stringify({
    phases:phases.slice(0,-1),
    cases,
    fullPanels:
      panelTools && plates.official && plates.sdk
        ? panelTools.renderPanels(plates.official, plates.sdk)
        : undefined,
    environment: {
      browser: navigator.userAgent,
      vendor: info?.vendor,
      architecture: info?.architecture,
      device: info?.device,
      description: info?.description,
    },
  });
  result.dataset.status = 'captured';
} catch (e) {
  result.textContent = String(e.stack ?? e);
  result.dataset.status = 'failed';
}
