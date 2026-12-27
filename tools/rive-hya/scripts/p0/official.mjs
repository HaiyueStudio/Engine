import {loadReferenceFile} from './load-file.mjs';
export {loadReferenceFile};
// A shared WebGL renderer retains the maximum atlas dimensions from earlier
// frames. Each measured replay needs its own renderer history, including the
// first frame after a portrait viewport. Load the same pinned runtime in a
// fresh realm; keep the original bytes, viewport sequence and observer.
async function captureIsolatedReference(asset, steps, measure) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  try {
    await new Promise((resolve, reject) => {
      frame.onload = resolve;
      frame.onerror = () => reject(Error('Failed to initialize reference replay'));
      frame.srcdoc = `<script src="./rive.js"></script>
        <script type="module">
          import {captureOfficial} from './official.mjs';
          rive.RuntimeLoader.setWasmUrl(new URL('./rive.wasm', document.baseURI).href);
          rive.RuntimeLoader.setWasmFallbackUrl(null);
          window.capture = captureOfficial;
          window.loadScheduleProbe = () => import('./capture-audio.mjs');
        </script>`;
      document.body.append(frame);
    });
    if (!frame.contentWindow?.capture) throw Error('Missing reference replay entry point');
    if (asset.audioControl && measure.scheduleProbe) {
      const host=frame.contentWindow;
      const {captureWithSchedule}=await host.loadScheduleProbe();
      return await captureWithSchedule(host.capture,{...asset,freshReference:false},steps,measure,'rive');
    }
    return await frame.contentWindow.capture({...asset, freshReference:false}, steps, measure);
  } finally {
    frame.remove();
  }
}

// Only the official WebGL2 WASM performs the reference decode, data writes, layout and draw.
export async function captureOfficial(asset, steps, measure, probe = false) {
  if (asset.freshReference && !probe && !measure.timing)
    return captureIsolatedReference(asset, steps, measure);
  measure.startupMark?.('runtime');
  const rt = await rive.RuntimeLoader.awaitInstance(),
    resources = [];
  measure.startupMark?.('package');
  const bytes = new Uint8Array(
    await (await fetch(!probe && asset.sourcePath ? asset.sourcePath : asset.directory + '/' + (probe ? 'grid-observer.riv' : 'source.riv'))).arrayBuffer(),
  );
  const canvas = document.createElement('canvas');
  const jobs = [];
  const assetNames = [];
  const imageAssets = [];
  const loader = new rt.CustomFileAssetLoader({
    loadContents(item, contents) {
      assetNames.push(item.name);
      if(measure.omitEmbeddedAsset?.(item,contents))return true;
      if (item.isAudio) audioAssets++;
      if (!item.isImage || !contents.length) return false;
      const data = Uint8Array.from(contents),
        name = item.name;
      if (measure.prepareImages) imageAssets.push({asset:item, bytes:data});
      jobs.push(
        (async () => {
          const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]
            .map((x) => x.toString(16).padStart(2, '0'))
            .join('');
          resources.push({ name, hash, bytes: data.length });
        })(),
      );
      // Observe the embedded payload, then let the official loader decode and attach it.
      return false;
    },
  });
  let file, board, machine, renderer, animation, removedListItem;
  let firstProbeRow,initialProbeValue;
  const portraitDelegates = new Map();
  const observations = [];
  let singleLayerState;
  const observeLayers = asset.observableLayers && (await import('./layer-state-observation.mjs')).observeLayerChanges(asset.observableLayers);
  const semantics = new Map(),
    errors = [];
  let audioAssets = 0;
  try {
    measure.startupMark?.('player');
    const parseStart = performance.now();
    file = await loadReferenceFile(rt, bytes, loader);
    measure.timing?.parsed(parseStart);
    await Promise.all(jobs);
    if (!file) throw Error('Official WASM rejected source file');
    if (measure.prepareImages) await measure.prepareImages(rt, imageAssets);
    board = file.artboardByName(asset.selection.artboard);
    const w = board.width,
      h = board.height;
    canvas.width = w;
    canvas.height = h;
    const model =
        asset.linkedModel !== false && file.viewModelCount() ? file.defaultArtboardViewModel(board) : null,
      vm = model?.defaultInstance();
    if (asset.selection.stateMachine) {
      const def = board.stateMachineByName(asset.selection.stateMachine);
      if (def) machine = new rt.StateMachineInstance(def, board);
    }
    if (vm) {
      if (machine) machine.bindViewModelInstance(vm);
      else board.bindViewModelInstance(vm);
    }
    if (asset.inspect && machine?.enableSemantics) machine.enableSemantics();
    const anim = asset.selection.animation && board.animationByName(asset.selection.animation);
    if ((asset.scenarioSha256 || asset.separateTimeline) && anim) animation = new rt.LinearAnimationInstance(anim, board);
    renderer = rt.makeRenderer(canvas, !asset.dedicatedSurface);
    measure.observeRenderer?.(renderer);
    const dedicated = asset.dedicatedSurface ? canvas.getContext('webgl2') : null;
    if (asset.dedicatedSurface && !dedicated) throw Error('Expected a dedicated WebGL2 renderer');
    // The shared WebGL renderer blits its allocated atlas into this 2D canvas.
    // Record the actual source rectangle before the ordinary browser copy.
    let atlas;
    if (!dedicated && asset.inspect && !(measure.canvasPaints && asset.observeImageOrder) && !measure.timing && canvas.getContext('2d')) {
      const destination = canvas.getContext('2d');
      const drawImage = destination.drawImage;
      destination.drawImage = function(source, ...rect) {
        if (rect.length === 8 && source instanceof HTMLCanvasElement) {
          atlas = {width: source.width, height: source.height, x: rect[0], y: rect[1]};
        }
        return drawImage.call(this, source, ...rect);
      };
    }
    const read = document.createElement('canvas');
    read.width = w;
    read.height = h;
    const ctx = read.getContext('2d', { willReadFrequently: true });
    for (const step of steps) {
      measure.startupMark?.('advance');
      const frameStart = performance.now();
      for (const [name, value] of Object.entries(step.values ?? {})) {
        const p = vm?.number(name);
        if (!p) throw Error('Missing author property ' + name);
        p.value = value;
      }
      const applied = [], pointers = [], actions = [], dataReadbacks = [];
      const observeInput = asset.inspect && !measure.timing;
      const listens = machine && observeInput ? rt.hasListeners?.(machine) : false;
      const focusNodes = machine && observeInput ? machine.hasFocusNodes?.() : false;
      const noReceiver = listens === false || (asset.passiveImageInput === true && focusNodes === false);
      const dpr = step.dpr ?? 1,
        logical = step.viewport ?? [w, h],
        width = logical[0] * dpr,
        height = logical[1] * dpr;
      if (dedicated) {
        const backing = step.backing;
        if (!backing || backing.x !== 0 || backing.y !== 0 || backing.width < width || backing.height < height)
          throw Error('Invalid dedicated backing for the logical viewport');
        if (canvas.width !== backing.width) canvas.width = backing.width;
        if (canvas.height !== backing.height) canvas.height = backing.height;
        if (read.width !== width) read.width = width;
        if (read.height !== height) read.height = height;
        atlas = {width: dedicated.drawingBufferWidth, height: dedicated.drawingBufferHeight, x: 0, y: 0};
        if (atlas.width !== backing.width || atlas.height !== backing.height)
          throw Error('Dedicated WebGL2 allocation differs from the requested backing');
      } else if (canvas.width !== width || canvas.height !== height) {
        canvas.width = read.width = width;
        canvas.height = read.height = height;
      }
      if(step.modelTrigger) vm.trigger(step.modelTrigger).trigger();
      if(step.changeList) {
        const list=vm.list('lis');
        if(step.changeList==='add') {
          const item=file.viewModelByName('child').instance();
          try { if(!list.addInstanceAt(item,0)) throw Error('List insertion failed'); }
          finally {item.unref();}
        } else list.removeInstanceAt(0);
      }
      if (asset.scalarProbe && step.scalarEdit) {
        const {listPath,fields}=asset.scalarProbe, op=step.scalarEdit;
        const list=vm?.list(listPath.join('/'));
        if (!list || list.size<2) throw Error('Official scalar probe requires two live rows');
        firstProbeRow ??= list.instanceAt(0);
        if (op.replaceRows) {
          firstProbeRow.number('n').value=5;
          list.removeInstanceAt(1);list.removeInstanceAt(0);
          for(const n of op.replaceRows) {
            const row=file.viewModelByName(asset.itemModel??'Item').instance();
            try {
              row.number('n').value=n;
              if(!list.addInstanceAt(row,list.size))throw Error('Official row replacement failed');
            }finally{row.unref()}
          }
        } else if (op.swap) list.swap(0,1);
        else {
          const row=op.retained ? firstProbeRow : list.instanceAt(op.row);
          try {
            const field=row[fields[op.field]](op.field);
            if (!field) throw Error('Official row is missing '+op.field);
            const member=fields[op.field]==='enum'?'valueIndex':'value';
              initialProbeValue??=field[member];
              field[member]=op.restore?initialProbeValue:op.value;
          } finally {if (!op.retained) row.unref();}
        }
      }
      if (step.portraitEdit!==undefined) {
        const list=vm.list('List property');
        firstProbeRow??=list.instanceAt(0);
        const index=step.portraitEdit;
        if (index >= 0 && !portraitDelegates.has(index)) {
          const portrait = file.artboardByIndex(index);
          try { portraitDelegates.set(index,file.bindableArtboardByName(portrait.name)); }
          finally { portrait.delete(); }
        }
        firstProbeRow.artboard(asset.artboardField??'PFP').value(portraitDelegates.get(index) ?? null);
      }
      if (step.listEdit) {
        const list = vm.list(asset.listName ?? 'items');
        if (step.listEdit === 'create') {
          const item = file.viewModelByName(asset.itemModel ?? 'Item').instance();
          try {
            item.number('alpha').value = 0.5;
            item.color('tint').argb(255,0,255,0);
            if (!list.addInstanceAt(item,1)) throw Error('Reference could not insert a fresh item');
          } finally {item.unref();}
        } else if (step.listEdit === 'change') {
          const item = list.instanceAt(1);
          try {item.number('alpha').value = 0.75;} finally {item.unref();}
        } else if (step.listEdit === 'remove-new') list.removeInstanceAt(0);
        else if (step.listEdit === 'swap') list.swap(0,1);
        else if (step.listEdit === 'remove') {
          if (asset.observeListValues) {
            removedListItem?.unref();
            removedListItem=list.instanceAt(1);
          }
          list.removeInstanceAt(1);
        }
        else {
          if (step.listEdit === 'replace') list.removeInstanceAt(0);
          const item = step.listEdit === 'insert' && removedListItem ? removedListItem : file.viewModelByName(asset.itemModel ?? 'Item').instanceByName(step.listEdit === 'replace' ? 'C' : 'B');
          try { if (!list.addInstanceAt(item,step.listEdit === 'replace' ? 0 : 1)) throw Error('Reference insert failed'); }
          finally {if (item !== removedListItem) item.unref();}
        }
      }
      for (const a of step.actions ?? []) {
        const p = a.payload;
        if (a.kind === 'data-mutation' && !p.path.startsWith('stateMachine.')) {
          const color=Array.isArray(p.value)&&p.value.length===4&&p.value.every(v=>Number.isFinite(v)&&v>=0&&v<=1);
          const kind = color?'color':typeof p.value;
          const path=p.path.replaceAll('.', '/');
          const enumValue=Number.isInteger(p.value) ? vm?.enum?.(path) : undefined;
          const property = enumValue || (['number','string','boolean','color'].includes(kind) && vm?.[kind]?.(path));
          if (property && color) {const [r,g,b,a]=p.value.map(v=>Math.round(v*255));property.argb(a,r,g,b);}
          else if(enumValue) enumValue.valueIndex=p.value;
          else if(property)property.value=p.value;
          const receipt = {id:a.id, outcome: property ? 'written' : 'missing-target'};
          if (property) dataReadbacks.push(() => {const v=enumValue?enumValue.valueIndex:property.value;receipt.value=color?[v>>>16&255,v>>>8&255,v&255,v>>>24].map(c=>c/255):v;});
          actions.push(receipt);
        }
        if (a.kind === 'seek' && animation) {
          animation.time = p.timeMicros / 1e6;
          animation.apply(1);
          applied.push(a.id);
        }
        if (a.kind === 'focus' && machine) {
          const op = { next: 'focusNext', previous: 'focusPrevious', clear: 'clearFocus' }[p.operation];
          if (op && machine[op]) {
            machine[op]();
            applied.push(a.id);
          }
        }
        if (a.kind === 'data-mutation' && p.path.startsWith('stateMachine.') && machine) {
          const receipt = {id:a.id,outcome:'missing-target'};
          actions.push(receipt);
          for (let i = 0; i < machine.inputCount(); i++) {
            const input = machine.input(i);
            if (input.name === p.path.slice('stateMachine.'.length)) {
              const typed = typeof p.value === 'number' ? input.asNumber() :
                typeof p.value === 'boolean' ? input.asBool() : undefined;
              if (!typed) throw Error('Incompatible official input ' + input.name);
              typed.value = p.value;
              if (typed.value !== (typeof p.value === 'number' ? Math.fround(p.value) : p.value))
                throw Error('Official input did not accept ' + input.name);
              receipt.outcome = 'written';
              dataReadbacks.push(() => { receipt.value = typed.value; });
              applied.push(a.id);
              break;
            }
          }
        }
        if (['keyboard','gamepad','focus'].includes(a.kind)) {
          const focus = machine?.focusState?.();
          actions.push({id:a.id, outcome:focusNodes === false && (noReceiver && !focus?.hasFocus ||
            asset.pointerOnly && focus?.hasFocus === false)
            ? 'no-receiver' : 'unobserved'});
        }
        if (a.kind === 'resource-replacement') actions.push(measure.workloadResources
          ? await measure.workloadResources.replace(a)
          : {id:a.id, outcome:assetNames.includes(p.resourceId) ? 'unobserved' : 'missing-target'});
      }
      const pointerEvents=[];
      for (const e of step.input ?? []) {
        const scale = Math.min(logical[0] / w, logical[1] / h);
        const point = [(e.point[0] - (logical[0] - w * scale) / 2) / scale,
          (e.point[1] - (logical[1] - h * scale) / 2) / scale];
        const method = {
          'pointer-move': 'pointerMove',
          'pointer-down': 'pointerDown',
          'pointer-up': 'pointerUp',
          'pointer-exit': 'pointerExit',
        }[e.kind];
        if (method && machine?.[method]) {
          const before=asset.observeEventRouting ? machine.reportedEventCount() : 0;
          machine[method](...point, e.pointerId);
          if(asset.observeEventRouting) for(let i=before;i<machine.reportedEventCount();i++)
            pointerEvents.push(machine.reportedEventAt(i)?.name ?? null);
          applied.push(e.kind);
        }
        pointers.push({kind:e.kind, pointerId:e.pointerId, point,
          outcome:noReceiver ? 'no-receiver' : listens && method && machine?.[method] ? 'dispatched' : 'unobserved'});
      }
      if (asset.separateTimeline && animation) {
        if (!step.actions?.some(action => action.kind === 'seek')) animation.advance(step.dt ?? 0);
        animation.apply(1);
      }
      // advanceAndApply advances the owning artboard and its nested components.
      if (machine) machine.advanceAndApply(step.dt ?? 0);
      else board.advance(step.dt ?? 0);
      for (const readback of dataReadbacks) readback();
      renderer.clear();
      renderer.save();
      if (step.viewport)
        renderer.align(
          rt.Fit.contain,
          rt.Alignment.center,
          { minX: 0, minY: 0, maxX: width, maxY: height },
          board.bounds,
        );
      const render = () => {
        board.draw(renderer);
        renderer.restore();
        renderer.flush();
        rt.resolveAnimationFrame();
      };
      if (measure.timing) {
        measure.startupMark?.('render');
        await measure.timing.webgl(render, frameStart);
        continue;
      }
      const draws = measure.draws
        ? measure.draws(
            globalThis.WebGL2RenderingContext?.prototype,
            ['drawArrays', 'drawElements', 'drawElementsInstanced'],
            render,
          )
        : render();
      // A paint-order witness records the canvas calls above. Its callback
      // consumes no pixels. Always read the real reference and pixel probes.
      let image;
      if (!measure.paintOrderOnly || asset.orderWitness) {
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(canvas, 0, 0);
        image = ctx.getImageData(0, 0, width, height);
      }
      const itemValues = asset.observeListValues && Array.from({length:vm.list(asset.listName ?? 'items').size},(_,i)=>{
        const item = vm.list(asset.listName ?? 'items').instanceAt(i);
        try {return item.number('alpha').value;} finally {item.unref();}
      });
      const states = asset.inspect ? Array.from({length:machine?.stateChangedCount() ?? 0},
        (_, i) => machine.stateChangedNameByIndex(i)) : [];
      if ((asset.separateTimeline || asset.observeSingleLayer) && states.length) {
        singleLayerState = states.at(-1);
        if (singleLayerState==='unknown' && asset.uniqueBlendState) singleLayerState=asset.uniqueBlendState;
      }
      const activeLayers = observeLayers && observeLayers(states);
      let logicalOrder;
      if (asset.orderWitness) {
        const {x,y,colors} = asset.orderWitness, pixel = (y * width + x) * 4;
        const top = colors.find(c => c.red === image.data[pixel] && image.data[pixel+3] === 255);
        if (top) logicalOrder = [...colors.filter(c => c !== top),top].map(c => c.name);
      }
      const diff = asset.inspect ? machine?.drainSemanticsDiff?.() : null;
      for (const id of diff?.removed ?? []) semantics.delete(id);
      for (const n of [...(diff?.added ?? []), ...(diff?.updatedSemantic ?? [])])
        semantics.set(n.id, n.label);
      for (const a of step.actions ?? []) if (a.kind === 'semantic-action')
        actions.push({id:a.id, outcome:(!machine || machine.drainSemanticsDiff) && !semantics.size
          ? 'missing-target' : 'unobserved'});
      observations.push({
        id: step.id,
        ...(atlas && {atlas}),
        ...(itemValues && {itemValues}),
        ...(asset.slotProbe && {slots:asset.slotProbe.map(path=>{
          const list=vm.list(path);
          return Array.from({length:list.size},(_,i)=>{
            const slot=list.instanceAt(i);
            try {return [slot.boolean('isHover').value,slot.boolean('isWarning').value,slot.list('vmPropertyList').size];}
            finally {slot.unref();}
          });
        })}),
        ...(asset.scalarProbe && {scalarRows:(()=>{
          const {listPath,fields}=asset.scalarProbe,list=vm.list(listPath.join('/'));
          return Array.from({length:Math.min(2,list.size)},(_,i)=>{
            const row=list.instanceAt(i);
            try {return Object.fromEntries(Object.entries(fields).map(([name,kind])=>{
              const property=row[kind](name);
              return [name,kind==='enum'?property.valueIndex:property.value];
            }));} finally {row.unref();}
          });
        })()}),
        image: await measure(image?.data, width, height, asset.kind),
        ...(asset.inspect
          ? {
              machine: machine ? asset.selection.stateMachine : null,
              ...(asset.separateTimeline && animation ? { linearTime: animation.time } : {}),
              ...(singleLayerState && {activeNames:[singleLayerState]}),
              ...(activeLayers && {activeNames:activeLayers}),
              ...(asset.observeStaticMachine && machine && !board.animationCount() && !states.length && {activeNames:[]}),
              ...(logicalOrder && {logicalOrder}),
              draws,
              surface: [width, height, dpr],
              applied,
              pointers, actions,
              inputTargets: {listeners: listens, focusNodes, focused: machine?.focusState?.().hasFocus ?? null,
                ...(asset.passiveImageInput && {authoredReceivers:0})},
              audioAssets,
              semantics: machine && !machine.drainSemanticsDiff ? null : [...semantics.values()],
              model: vm?.getProperties
                ? Object.fromEntries(
                    vm
                      .getProperties()
                      .filter((p) => ['number', 'string', 'boolean','enumType'].includes(p.type))
                      .map((p) => [p.name, p.type==='enumType'?vm.enum(p.name).valueIndex:vm[p.type](p.name).value])
                      .concat(asset.modelList?[[asset.modelList+'.length',vm.list(asset.modelList).size]]:[])
                      .concat((asset.modelStrings??[]).map(path=>[path,vm.string(path).value]))
                      .sort(([a], [b]) => a.localeCompare(b)),
                  )
                : vm
                  ? undefined
                  : {},
              states,
              events: pointerEvents.concat(Array.from(
                { length: machine?.reportedEventCount() ?? 0 },
                (_, i) => machine.reportedEventAt(i)?.name ?? null,
              )),
            }
          : {}),
        values: Object.fromEntries(asset.properties.map((k) => [k, vm.number(k).value])),
      });
    }
    return { resources, observations, errors, ...(asset.inspect && {sourceAssetNames: assetNames}) };
  } catch (error) {
    if (!asset.inspect) throw error;
    return {
      error: String(error.stack ?? error),
      failure: { index: observations.length },
      observations,
      resources,
      errors,
    };
  } finally {
    animation?.delete();
    firstProbeRow?.unref();
    removedListItem?.unref();
    machine?.delete();
    renderer?.delete();
    board?.delete();
    for (const portrait of portraitDelegates.values()) portrait.unref();
    file?.unref();
    loader.delete();
  }
}
