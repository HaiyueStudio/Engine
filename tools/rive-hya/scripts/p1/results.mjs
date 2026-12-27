import { isDeepStrictEqual } from 'node:util';
import {compareNodeGeometry} from '../p2/compare-node-geometry.mjs';
import { compareRiveRgba } from '../oracle/rive-oracle-channel-contract.mjs';

// Absence of access to either runtime observation cannot establish parity.
const missing = (message, atMicros = 0, replay = 0) => ({ status: 'unobserved', atMicros, replay, message });
// Verify a silent workload only with a positive control in each observed
// realm. The control compares the actual source starts to isolated mixer
// output at each input step. A resource count alone is never a schedule.
function pairedSchedule(left, right, asset, replay) {
  const a=left.audioSchedule, b=right.audioSchedule;
  const missingProbe=()=>missing('Incomplete paired schedule or ambiguous audio identity',0,replay);
  const different=message=>({status:'different',message,replay});
  if(asset.audioControl!=='isolated-clicks-v1' || a?.side!=='rive' || b?.side!=='hya')return missingProbe();
  for(const side of [a,b]){
    if(side.frames!==asset.steps.length || side.control?.frames!==20 ||
       ![side.events,side.starts,side.control.events,side.control.starts].every(Array.isArray))return missingProbe();
    if(side.events.length || side.starts.length)return different('Unexpected audio during silent workload');
    if(side.control.events.length!==4 || side.control.events.some(e=>!e?.id || !(e.score>.8 && e.score-e.runnerUp>.5)))
      return missingProbe();
  }
  const sequence=s=>s.control.events.map(e=>[e.frame,e.id]);
  if(!isDeepStrictEqual(a.control.events.map(e=>e.frame),[3,5,11,17]) ||
     new Set(a.control.events.map(e=>e.id)).size!==4 || !isDeepStrictEqual(sequence(a),sequence(b)))
    return different('Audio trigger step or source differs');
  if(a.control.starts.length || b.control.starts.length!==4)return missingProbe();
  for(const [i,v] of b.control.starts.entries()){
    const cue=b.control.events[i], ref=a.control.events[i];
    if(v.frame!==cue.frame || v.state!=='running' || v.offset!==0 || v.loop!==false || v.rate!==1 ||
       !(v.frames>0 && v.sourceRate===cue.rate && v.sampleRate===48000 && ref.rate===48000 &&
         Math.abs(v.lead)<=128 && Math.abs(v.durationError)<=1 && Math.abs(cue.lag)<=1 &&
         Math.abs(ref.lag-(i?2048:0))<=12))
      return different('Audio clock, source offset, rate or duration differs');
  }
}

export function compareCase(row, asset, channels) {
  const outcome = {};
  for (const channel of channels) {
    const outcomes = {}, unexercised = new Set();
    let n = 0,
      first;
    for (let r = 0; r < asset.replays && !first; r++)
      for (const [i, step] of asset.steps.entries()) {
        const left = row.observations.official[r],
          right = row.observations.sdk[r],
          atMicros = Number(step.id) || 0;
        const a = left?.observations?.[i],
          b = right?.observations?.[i];
        if (!a || !b) {
          first = {
            status: 'blocked',
            atMicros,
            replay: r,
            step: step.id,
            official: left?.error ?? (a ? 'captured' : 'incomplete'),
            sdk: right?.error ?? (b ? 'captured' : 'incomplete'),
          };
          break;
        }
        let expected, actual;
        const compareActions = (select, before, after) => {
          const ids = step.actions?.filter(select).map(action => action.id) ?? [];
          if (ids.length && (!Array.isArray(a.actions) || !Array.isArray(b.actions))) {
            first = missing('Missing action receipts', atMicros, r);
            return;
          }
          const requested = new Set(ids);
          const receipts = frame => (frame.actions ?? []).filter(item => requested.has(item.id));
          const leftReceipts = receipts(a), rightReceipts = receipts(b);
          if (ids.some(id => !leftReceipts.some(item => item.id === id) || !rightReceipts.some(item => item.id === id)) ||
              [...leftReceipts,...rightReceipts].some(item => !item.outcome || item.outcome === 'unobserved')) {
            first = missing('No paired action outcome for ' + ids.join(', '), atMicros, r);
            return;
          }
          if ([leftReceipts,rightReceipts].some(list => !isDeepStrictEqual(list.map(item=>item.id),ids))) {
            first = {status:'different',step:step.id,atMicros,replay:r,requested:ids,
              official:leftReceipts.map(item=>item.id),sdk:rightReceipts.map(item=>item.id)};
            return;
          }
          for (const item of leftReceipts) outcomes[item.outcome] = (outcomes[item.outcome] ?? 0) + 1;
          for (const action of step.actions ?? []) {
            const receipt = leftReceipts.find(item => item.id === action.id);
            if (receipt && (receipt.outcome === 'no-receiver' ||
                receipt.outcome === 'missing-target' && action.payload?.outcome !== 'missing'))
              unexercised.add(action.id);
          }
          if (before !== undefined && after !== undefined) {
            expected = [before,leftReceipts];
            actual = [after,rightReceipts];
          }
        };
        if (channel === 'pixels') {
          const { matches, ...metrics } = compareRiveRgba(
            Buffer.from(a.image.rgba, 'base64'),
            Buffer.from(b.image.rgba, 'base64'),
          );
          if (!matches) first = { status: 'different', replay: r, atMicros, step: step.id, ...metrics };
        } else {
          switch (channel) {
            case 'events':
              expected = a.events;
              actual = b.events;
              break;
            case 'dataValues':
              compareActions(x=>x.kind==='data-mutation', a.model,b.model);
              break;
            case 'resizeAndDpr':
              expected = a.surface;
              actual = b.surface;
              break;
            case 'geometryAndDrawOrder':
              if (a.nestedOrder?.relative?.status === 'different') {
                first = {status:'different',field:'relativeInstanceOrder',step:step.id,atMicros,replay:r,
                  ...a.nestedOrder.relative.first};
                break;
              }
              if (a.nodeGeometry !== undefined || a.layoutGeometry !== undefined) {
                for(const field of ['nodeGeometry','layoutGeometry']){
                  if(a[field]===undefined)continue;
                  const diff=compareNodeGeometry(a[field],b[field]);
                  if(diff.status!=='matched-observations'){
                    first={...diff,field,step:step.id,atMicros,replay:r};
                    break;
                  }
                }
                if(!first && a.logicalOrder && !isDeepStrictEqual(a.logicalOrder,b.logicalOrder))
                  first={status:'different',field:'logicalOrder',step:step.id,atMicros,replay:r};
                expected=a.image.inkBounds;
                actual=b.image.inkBounds;
                break;
              }
              if (!Array.isArray(a.logicalOrder) || !Array.isArray(b.logicalOrder)) {
                first = missing('No paired author-object paint order for this frame', atMicros, r);
              } else {
                const index = firstDifferentIndex(a.logicalOrder, b.logicalOrder);
                if (index !== -1) first = {status:'different',step:step.id,atMicros,replay:r,index,
                  expected:a.logicalOrder[index] ?? null,actual:b.logicalOrder[index] ?? null};
                expected = a.image.inkBounds;
                actual = b.image.inkBounds;
              }
              break;
            case 'semanticTreeAndActions':
              if (!Array.isArray(a.semantics))
                first = missing('Reference has no semantic tree observation', atMicros, r);
              else compareActions(x=>x.kind==='semantic-action',a.semantics,b.semantics);
              break;
            case 'stateMachineState':
              expected = a.machine;
              actual = b.machine;
              const missedSeek = step.actions?.find(action => action.kind === 'seek' &&
                a.applied?.includes(action.id) && !b.applied?.includes(action.id));
              if (missedSeek) first = missing('Standalone animation seek is unavailable alongside a running state machine', atMicros, r);
              else if (expected && expected === actual) {
                if (Array.isArray(a.activeNames) && Array.isArray(b.activeNames)) {
                  expected = a.activeNames;
                  actual = b.activeNames;
                } else first = missing('No paired active-layer observation for this reference frame', atMicros, r);
              }
              break;
            case 'pointerKeyboardGamepadFocus': {
              const count = step.input?.length ?? 0;
              if ([a,b].some(frame => frame.pointers?.length !== count || frame.pointers.some(p=>p.outcome==='unobserved')))
                first = missing('Missing pointer route observation',atMicros,r);
              else {
                for (const item of a.pointers) outcomes[item.outcome] = (outcomes[item.outcome] ?? 0) + 1;
                for (const item of a.pointers) if (item.outcome === 'no-receiver') unexercised.add(item.kind);
                compareActions(x=>['keyboard','gamepad','focus'].includes(x.kind),a.pointers,b.pointers);
              }
              break;
            }
            case 'audioSchedule':
              expected = a.audioAssets;
              actual = b.audioAssets;
              if ((expected > 0 || actual > 0) && !first) {
                first = pairedSchedule(left,right,asset,r);
                if (!first && i===0) outcomes.verifiedControlStarts = (outcomes.verifiedControlStarts ?? 0) + 4;
              }
              break;
            case 'resourceReplacement': {
              compareActions(x=>x.kind==='resource-replacement',left.resources?.map(x=>x.hash).sort(),right.embeddedImageHashes ?? right.resourceHashes);
              if (!first && asset.initialResources?.length) {
                for (const action of step.actions?.filter(item=>item.kind==='resource-replacement') ?? []) {
                  const receipt = a.actions.find(item=>item.id === action.id);
                  if (receipt?.scope !== 'workload-blob' || receipt.outcome !== action.payload.outcome)
                    first = {status:'different', replay:r, atMicros, action:action.id, expected:action.payload.outcome, actual:receipt};
                }
              }
              break;
            }
            case 'errorsAndOwners':
              if (left.errors?.length || right.errors?.length) {
                expected = left.errors;
                actual = right.errors;
              } else if (right.cacheEntries || right.leases !== 0) {
                first = {
                  status: 'different',
                  atMicros,
                  replay: r,
                  message: 'SDK resource leases did not drain',
                };
              } else {
                expected = left.errors;
                actual = right.errors;
              }
              break;
          }
          if (!first && (expected === undefined || actual === undefined))
            first = missing('Runtime observation unavailable', atMicros, r);
          if (!first && !isDeepStrictEqual(expected,actual))
            first = { status: 'different', replay: r, atMicros, step: step.id, expected, actual };
        }
        n++;
        if (first) break;
      }
    outcome[channel] = first ?? { status: 'matched-observations', samples: n,
      ...(Object.keys(outcomes).length && {actionOutcomes:outcomes}),
      ...(unexercised.size && {unexercisedActions:[...unexercised]}) };
  }
  return outcome;
}

function firstDifferentIndex(expected, actual) {
  for (let i = 0; i < Math.max(expected.length, actual.length); i++)
    if (!isDeepStrictEqual(expected[i],actual[i])) return i;
  return -1;
}

/** Compare two committed SDK captures (e.g. before and after a conversion change).
 * Opaque instance/node identities stay intact, including duplicate visual submissions. */
export function firstFrameTraceDifference(expectedFrames, actualFrames) {
  if (!expectedFrames?.length || !actualFrames?.length) return {status:'unobserved',frame:0};
  for (let i = 0; i < Math.max(expectedFrames.length, actualFrames.length); i++) {
    const left = expectedFrames[i], right = actualFrames[i];
    if (!left || !right || left.id !== right.id)
      return {status:'different', frame:i, field:'step', expected:left?.id ?? null, actual:right?.id ?? null};
    if (!left.trace || !right.trace)
      return {status:'unobserved', frame:i, expected:left?.id, actual:right?.id};
    for (const field of ['timelines','machines','instances','drawOrder']) {
      const a = left.trace[field], b = right.trace[field];
      if (!Array.isArray(a) || !Array.isArray(b)) return {status:'unobserved',frame:i,step:left.id,field};
      const index = firstDifferentIndex(a,b);
      if (index >= 0) return {status:'different',frame:i,step:left.id,field,index,
        expected:a[index] ?? null,actual:b[index] ?? null};
    }
  }
  return {status:'matched-observations',frames:expectedFrames.length};
}
