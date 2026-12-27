// Covers the complete source file, including off-stage callbacks. A lowered
// callback is an evaluator mapping, never proof of differential fidelity.
export function scriptDelivery(records, {scriptPolicy='report',includeLiveSource=false}={}) {
  if (!['report','native-only'].includes(scriptPolicy)) throw TypeError('Invalid scriptPolicy');
  if (!Array.isArray(records)) throw Error('Script inventory unavailable');
  const callbacks=records.filter(r=>r.status!=='asset');
  const unresolved=callbacks.filter(r=>r.status!=='lowered');
  // Partial Inventory callbacks still block native-only delivery.
  const partial=unresolved.filter(r=>r.reason?.startsWith('Partial native script coverage (')).length;
  const coverage=!records.length?'none':!callbacks.length?'metadata':
    !unresolved.length?'native':!partial && unresolved.length===callbacks.length?'unmapped':'partial';
  if (scriptPolicy==='native-only' && (includeLiveSource || unresolved.length || coverage==='metadata'))
    throw Error('Native-only script policy requires native callbacks and no live source. '+(unresolved[0]?.id??coverage));
  return {
    version:1, scope:'source-file', coverage, lowered:callbacks.length-unresolved.length,
    unresolved:unresolved.length, partial, records,
    liveSourceIncluded:includeLiveSource,
    externalRuntime:includeLiveSource?'Rive (host opt-in)':null,
    fixedSequenceOnly:false, fidelity:'unverified',
  };
}
