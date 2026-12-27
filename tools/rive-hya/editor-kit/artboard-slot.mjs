import {createHyaPlayer} from '@haiyue/extensions/hya-player';

import {copyModelValues} from './artboard-data.mjs';

export function createArtboardSlot(delivery, options) {
  let active, pending, disposed = false, rate = 1;
  const lifetime = options.signal;
  lifetime?.throwIfAborted();
  function live() {
    if (disposed) throw Error('Artboard slot is disposed');
  }
  function retire(record) {
    if (!record) return;
    try {record.player?.dispose();}
    finally {try {record.lease?.release();} finally {record.controller.abort();}}
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    lifetime?.removeEventListener('abort',dispose);
    pending?.abort();
    const previous = active;
    active = undefined;
    retire(previous);
  }
  lifetime?.addEventListener('abort',dispose,{once:true});
  const slot = {
    get player() {return active?.player;},
    get id() {return active?.id;},
    setRate(value) {
      live();
      if (!Number.isFinite(value) || value === 0) throw RangeError('Expected a finite nonzero playback rate');
      active?.player.setRate(value);
      rate = value;
    },
    // Called after the host commits its data frame. The external resource
    // owns its own model, even when the host re-links a local child property.
    async sync(host,property) {
      live();
      const core=host.document.parts.find(p=>p.id==='core')?.document;
      const matches=core?.nodes.filter(n=>n.extensions?.artboardSlotV1?.property===property);
      if (!property || matches?.length!==1) throw Error('Unknown or ambiguous artboard slot');
      const {instance,stateful,binding}=matches[0].extensions.artboardSlotV1;
      const key=binding ? host.data.readBinding(binding) : host.data.read(instance,[property]);
      if (typeof key!=='string') throw Error('Expected an artboard resource key');
      if (key==='') {
        pending?.abort();
        const previous=active;
        active=undefined;
        retire(previous);
        return;
      }
      return slot.replace(key,stateful===true?'stateful':'fresh');
    },
    async replace(id,mode='compatible') {
      live();
      if (typeof id!=='string' || !id || !['compatible','stateful','fresh'].includes(mode))
        throw Error('Invalid artboard replacement');
      pending?.abort();
      if (active?.id === id) return active.player;
      const controller = new AbortController(), {signal} = controller;
      pending = controller;
      const record = {id,controller};
      try {
        record.lease = await delivery.resources.dataPort.acquire('artboard',id,signal);
        signal.throwIfAborted();
        const child = record.lease.value;
        record.player = await createHyaPlayer(child.composition,{
          ...options,signal,host:{...options.host,resources:child.resources.port}
        });
        signal.throwIfAborted();
        const previous = mode==='fresh'?undefined:active?.player;
        const compatibleRows = player=>player.document.parts.find(p=>p.id==='core')?.document.nodes
          .find(n=>n.extensions?.artboardIdentities)?.extensions.artboardIdentities;
        const sameRows=previous && JSON.stringify(compatibleRows(previous))===JSON.stringify(compatibleRows(record.player));
        const deadline=performance.now()+12000;
        let copied=false,sourceFrame;
        for (;;) {
          // The old board stays interactive while a resource is pending.
          if (previous && (!copied || previous.lastFrame!==sourceFrame)) {
            copyModelValues(previous, record.player, mode==='stateful');
            sourceFrame=previous.lastFrame;
            copied=true;
          }
          const frame=sameRows && previous.status!=='stopped' && record.player.seekFrom
            ? record.player.seekFrom(previous)
            : record.player.seek(previous?.lastFrame?.time ?? 0);
          if (frame.ready) break;
          signal.throwIfAborted();
          if(performance.now()>=deadline) throw Error('External artboard resources timed out');
          await new Promise(resolve=>setTimeout(resolve,16));
          signal.throwIfAborted();
        }
        if (rate !== 1) record.player.setRate(rate);
        if (previous) {
          if (previous.status === 'paused') record.player.pause();
          else if (previous.status === 'stopped') record.player.stop();
        }
        signal.throwIfAborted();
      } catch (error) {
        retire(record);
        throw error;
      } finally {
        if (pending === controller) pending = undefined;
      }
      const previous = active;
      active = record;
      retire(previous);
      return record.player;
    },
    dispose
  };
  return slot;
}
