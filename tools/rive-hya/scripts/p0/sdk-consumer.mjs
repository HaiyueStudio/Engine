import { HaiyueEngine, Camera2D, Entity } from '@haiyue/engine';
import { beginRenderCommandPass } from '@haiyue/engine/extension-authoring';
import { RttEngine } from '@haiyue/engine/rtt';
import { getSceneRenderPipeline } from '@haiyue/engine/experimental';
import { createBrowserHyaAudioHost } from '@haiyue/extensions/hya-audio';
import { createHyaPlayer } from '@haiyue/extensions/hya-player';
import { createPackageResources } from '../../consumer/package-resources.mjs';
import { createSharedRenderTarget } from '../../consumer/shared-render-target.mjs';

export async function openSDKSurface() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const engine = new HaiyueEngine({canvas, msaaSamples:1, devicePixelRatio:1, renderProfile:'simple'});
  try {
    await engine.init();
    const rtt = new RttEngine(engine, 1, 1, {r:0, g:0, b:0, a:0});
    const surface = createSharedRenderTarget(rtt, engine.device.limits.maxTextureDimension2D);
    return {engine, rtt, fit:surface.fit, dispose() { surface.dispose(); engine.destroy(); }};
  } catch (e) { engine.destroy(); throw e; }
}

// Use the same digest check and lease ownership as a delivered HYA package.
export function workloadResourcePort(initial) {
  const files = initial.map(ref => ({path:'assets/' + ref.sha256, sha256:ref.sha256, byteLength:ref.byteLength}));
  const declarations = initial.map((ref,i) => ({id:ref.id, uri:files[i].path, integrity:'sha256-' + ref.sha256}));
  const host = createPackageResources({assets:files}, {resources:declarations},
    new URL('./',location.href), () => new Response(new Uint8Array()));
  return ref => host.port.acquire({part:'core', asset:ref.id, integrity:'sha256-' + ref.sha256, signal:new AbortController().signal});
}

function countMaskPasses(render) {
  const prototype = GPUCommandEncoder.prototype;
  const original = prototype.beginRenderPass;
  let count = 0;
  prototype.beginRenderPass = function(descriptor) {
    if (descriptor.label?.startsWith('Animation2D.mask:')) count++;
    return original.call(this, descriptor);
  };
  try { render(); } finally { prototype.beginRenderPass = original; }
  return count;
}

async function pixels(engine, target, w, h, origin = [0,0]) {
  const stride = Math.ceil((w * 4) / 256) * 256;
  const buffer = engine.device.createBuffer({
    size: h * stride,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    const cmd = engine.device.createCommandEncoder();
    cmd.copyTextureToBuffer({ texture: target.colorTexture, origin }, { buffer, bytesPerRow: stride }, [w, h]);
    engine.device.queue.submit([cmd.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const padded = new Uint8Array(buffer.getMappedRange()),
      image = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) image.set(padded.subarray(stride * y, stride * y + w * 4), y * w * 4);
    return image;
  } finally {
    buffer.destroy();
  }
}

export async function captureSDK(asset, steps, measure) {
  measure.startupMark?.('package');
  const directory = asset.directory + '/',
    manifest = await (await fetch(directory + 'manifest.json')).json();
  if (!manifest.composition) throw Error('Converted package has no public composition');
  const response = await fetch(directory + manifest.composition);
  const envelope = await response.text();
  const parseStart = performance.now();
  const document = JSON.parse(envelope);
  measure.timing?.parsed(parseStart);
  const audioContext = document.parts.some(p => p.extension === 'org.haiyue.audio-events@1') ? new AudioContext() : undefined;
  try {
    return await captureSDKDocument(asset, steps, measure, directory, manifest, document, audioContext);
  } finally {
    await audioContext?.close();
  }
}

async function captureSDKDocument(asset, steps, measure, directory, manifest, document, audioContext) {
  const core = document.parts.find((p) => p.id === 'core').document;
  const state = document.parts.find(p => p.id === 'state-machine')?.document;
  const rootPlayback = core.nodes.find(node => !node.parent && node.extensions?.rootPlayback)?.extensions.rootPlayback;
  const data = document.parts.find((p) => p.id === 'data-binding')?.document;
  const interaction = document.parts.find(p => p.id === 'interaction')?.document;
  // Only the hit-test fixture needs a private pointer receipt. Installing its
  // observer here leaves exported packages and official event comparisons clean.
  if (asset.observeCollection && interaction) {
    const program=core.nodes.find(n=>n.extensions?.collectionProgram)?.extensions.collectionProgram;
    const outside=new Map((program?.items??[]).map(r=>[r.outsideTarget,r.target]));
    for (const n of core.nodes) for (const link of n.extensions?.listHitTargets??[]) {
      if (link.part!=='interaction' || link.target!==n.id+'-hit') continue;
      const id=link.target;
      interaction.listeners.push({id:id+'-observer',target:id,event:'pointer-down',phases:['target'],
        actions:[{kind:'report-event',name:'collection-press',payload:outside.get(id)??id}]});
    }
  }
  if (measure.physicalInput && interaction) {
    // The receipt is attached to the converted listener so that a hardware
    // button sample alone cannot satisfy the dispatch check.
    for (const listener of interaction.listeners) {
      if (listener.gamepad?.control === 'standard-button:2' && listener.gamepad.phase === 'down')
        listener.actions.push({kind:'report-event',name:'standard-x-dispatched',payload:true});
    }
  }
  const editable = document.parts.some(part => part.document.textBlocks?.some(block => block.input));
  const hasInputTarget = Boolean(interaction || editable);
  // Pointer hit areas still need the GUI, but do not receive key or focus events.
  const pointerOnly = interaction?.listeners.length > 0 && interaction.listeners.every(listener =>
    ['pointer-enter','pointer-exit','pointer-move','pointer-down','pointer-up','click'].includes(listener.event)
    && !listener.keyboard && !listener.gamepad && !listener.actions.some(action=>action.kind.includes('focus'))) &&
    interaction.targets.every(target=>Object.keys(target).every(key=>
      ['id','hitArea','order','transform','parent','clips'].includes(key)));
  const hasCommandTarget = editable || (interaction && !pointerOnly);
  const instance = asset.linkedModel === false ? undefined : data?.instances[0]?.id;
  const viewport = [core.canvas.width, core.canvas.height];
  const unclipped = core.nodes.some(node => !node.parent && node.extensions?.artboardPresentation === 'unclipped-contain');
  const canvas = window.document.createElement('canvas');
  [canvas.width, canvas.height] = viewport;
  const shared = measure.sharedTarget;
  const engine = shared?.engine ?? new HaiyueEngine({
    canvas,
    msaaSamples: 1,
    devicePixelRatio: 1,
    renderProfile: 'simple',
    timestampQuery: Boolean(measure.timing),
    ...(measure.timing ? { gpu: measure.timing.gpuProvider(navigator.gpu) } : {}),
  });
  const errors = [];
  const deviceError = (e) => errors.push(e.error.message);
  let player, rtt, scene, sampler, detachPad, editingRoot;
  const resourcesHost = createPackageResources(manifest, core, new URL(directory, location.href));
  const resources = resourcesHost.port;
  // Compare the complete file asset catalogue with the official file loader.
  // A view may never instantiate a sprite that refers to an embedded image.
  const imageHashes = [];
  if (asset.inspect && !measure.timing) {
    const catalogue = createPackageResources(manifest, core, new URL(directory, location.href));
    for (const ref of core.resources.filter(ref => ref.type === 'image')) {
      const lease = await catalogue.port.acquire({part:'core', asset:ref.id,
        integrity:ref.integrity, signal:new AbortController().signal});
      try {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', lease.value));
        imageHashes.push(Array.from(digest, byte => byte.toString(16).padStart(2,'0')).join(''));
      } finally { lease.release(); }
    }
  }
  const host = {
    ...(audioContext && {audio: await createBrowserHyaAudioHost(audioContext)}),
    resources,
    capabilities: new Set([
      'org.haiyue.animation-core@1',
      'org.haiyue.vector-shape@1',
      'org.haiyue.animation-state-machine@2',
      'org.haiyue.data-binding@1',
      'org.haiyue.layout-2d@1',
      'org.haiyue.interaction@1',
      'org.haiyue.semantics@1',
      ...(audioContext ? ['org.haiyue.audio-events@1'] : []),
    ]),
    invalidate() {},
    diagnostic: (e) => errors.push(e.message),
  };
  const shape = instance && data.models[0].properties.map((p) => p.id);
  // A production render needs one owner. Keep the independent CPU witness
  // for the full gate, list comparisons, binding probes and timeline seeks.
  let independentTimeline, evaluate;
  if (!measure.singlePlayer || asset.evaluateBindings || asset.observeListValues ||
      steps.some(step => step.actions?.some(action => action.kind === 'seek'))) {
    measure.startupMark?.('evaluation');
    evaluate = await createHyaPlayer(document, { host, viewport, mode: 'evaluate', frameTrace: true });
    if (asset.evaluateBindings) {
      try {
        return await asset.evaluateBindings(evaluate, data, viewport);
      } finally {
        evaluate.dispose();
      }
    }
    try {
      if (audioContext) await evaluate.unlockAudio();
      const deadline = performance.now() + 12000;
      while (!evaluate.advance({ sequence: 1, viewport, dpr: 1, deltaSeconds: 0 }).ready) {
        if (performance.now() >= deadline) throw Error('CPU evaluation resource timeout');
        await new Promise((resolve) => setTimeout(resolve, 16));
      }
      independentTimeline = evaluate.lastFrame.trace !== undefined;
    } catch (error) {
      evaluate.dispose();
      throw error;
    }
    if (!asset.observeListValues) evaluate.dispose();
  }
  measure.startupMark?.('engine');
  const observations = [];
  let failure;
  try {
    if (!shared) await engine.init();
    engine.device.addEventListener('uncapturederror', deviceError);
    rtt = shared?.rtt ?? new RttEngine(engine, ...viewport, { r: 0, g: 0, b: 0, a: 0 });
    scene = engine.createScene({
      name: 'SDK consumer',
      render3D: false,
      render2D: false,
      gui: ['editable-field','editable-password'].includes(asset.id) ? {loadOp:'load',textInputHost:'browser'} : hasInputTarget,
    });
    if (['editable-field','editable-password'].includes(asset.id)) {
      const {GuiRoot}=await import('@haiyue/engine/gui');
      window.document.body.appendChild(canvas);
      editingRoot=new GuiRoot();
      scene.add(new Entity('Editing owner').addComponent(editingRoot));
    }
    if (interaction?.listeners.some(l=>l.event==='gamepad')) {
      const {BrowserMultiplayerInput}=await import('@haiyue/engine/experimental/simulation');
      sampler=new BrowserMultiplayerInput({players:[{id:'player',gamepadIndex:0,bindings:{}}]});
      detachPad=scene.guiSystem.attachGamepadInput(sampler);
    }
    getSceneRenderPipeline(scene).add(
      {
        record(_world, context) {
          const { passEncoder, ownsPass } = beginRenderCommandPass(context);
          if (ownsPass) passEncoder.end();
        },
      },
      { order: -1, pass: 'isolated', loadOp: 'clear', depth: false },
    );
    const canvasTarget = scene.renderView.target;
    scene.renderView.target = rtt.renderTarget;
    scene.renderView.sampleCount = 1;
    scene.renderView.clearColor = { r: 0, g: 0, b: 0, a: 0 };
    let camera;
    if (asset.scenarioSha256 || asset.fidelityProbe) {
      camera = new Camera2D({
        width: viewport[0],
        height: viewport[1],
        designWidth: viewport[0],
        designHeight: viewport[1],
        viewportMode: 'fit',
      });
      scene.add(new Entity('Trace camera').addComponent(camera));
    }
    measure.startupMark?.('player');
    player = await createHyaPlayer(document, { host, viewport, mode: 'render', scene, ...(editingRoot && {root:editingRoot}),
      frameTrace: Boolean(asset.inspect && !measure.timing && !asset.traceOff) });
    measure.startupMark?.('advance');
    if (audioContext) await player.unlockAudio();
    const removedItems = new Map();
    let firstProbeRow,initialProbeValue;
    const listPath = [asset.listName ?? 'items'];
    function applyListEdit(owner, edit) {
      const slots = core.nodes.find(node=>node.extensions?.listSlots).extensions.listSlots;
      if (asset.observeListValues && edit === 'remove') removedItems.set(owner,owner.data.read(instance,listPath)[1]);
      const edited = edit === 'change' && owner.data.read(instance,listPath)[1];
      owner.data.run(write=>{
        if (edit === 'create') write.insert(instance,listPath,1,{alpha:0.5,tint:[0,1,0,1]});
        else if (edit === 'change') write.set(edited,['alpha'],0.75);
        else if (edit === 'remove-new') write.remove(instance,listPath,0);
        else if (edit === 'swap') write.move(instance,listPath,1,0);
        else if (edit === 'remove') write.remove(instance,listPath,1);
        else if (edit === 'replace') {
          write.remove(instance,listPath,0);
          write.insert(instance,listPath,0,slots[2].item);
        } else write.insert(instance,listPath,1,removedItems.get(owner) ?? slots[1].item);
      });
    }
    const listValues = owner => owner.data.read(instance,listPath).map(id=>owner.data.read(id,['alpha']));
    for (const [index, step] of steps.entries()) {
      const frameStart = performance.now();
      step.edit?.(player.data, instance, data);
      if (step.portraitEdit!==undefined) {
        firstProbeRow??=player.data.read(instance,['List property'])[0];
        player.data.run(write=>write.set(firstProbeRow,[asset.artboardField??'PFP'],step.portraitEdit));
      }
      if(step.modelTrigger) player.data.run(w=>w.trigger(instance,step.modelTrigger.split('/')));
      if(step.changeList) player.data.run(w=>step.changeList==='add'?w.insert(instance,['lis'],0,'first'):w.remove(instance,['lis'],0));
      if (asset.scalarProbe && step.scalarEdit) {
        const path=asset.scalarProbe.listPath,op=step.scalarEdit,rows=player.data.read(instance,path);
        if (rows.length<2) throw Error('HYA scalar probe requires two live rows');
        firstProbeRow ??= rows[0];
        if (op.replaceRows) player.data.run(write=>{
          write.set(firstProbeRow,['n'],5);
          write.remove(instance,path,1);write.remove(instance,path,0);
          op.replaceRows.forEach((n,i)=>write.insert(instance,path,i,{n,flag:false}));
        });
        else if (op.swap) player.data.run(write=>write.move(instance,path,0,1));
        else {
          const field=op.field.split('/'), row=op.retained?firstProbeRow:rows[op.row];
          initialProbeValue??=player.data.read(row,field);
          player.data.run(write=>write.set(row,field,op.restore?initialProbeValue:op.value));
        }
      }
      if (step.listEdit) {
        applyListEdit(player, step.listEdit);
        if (asset.observeListValues) applyListEdit(evaluate, step.listEdit);
      }
      if (instance && Object.keys(step.values ?? {}).length)
        player.data.run((write) => {
          for (const [name, value] of Object.entries(step.values)) write.set(instance, [name], value);
        });
      const logical = step.viewport ?? viewport,
        dpr = step.dpr ?? 1,
        width = logical[0] * dpr,
        height = logical[1] * dpr;
      const backing = step.backing ?? shared?.fit(width,height) ?? {width,height,x:0,y:0};
      if (rtt.colorTexture.width !== backing.width || rtt.colorTexture.height !== backing.height)
        rtt.resize(backing.width, backing.height);
      camera?.resize(logical[0], logical[1]);
      const fit = Math.min(logical[0] / viewport[0], logical[1] / viewport[1]);
      const dx = (logical[0] - viewport[0] * fit) / 2;
      const dy = (logical[1] - viewport[1] * fit) / 2;
      scene.renderView.viewport = unclipped ? {x:backing.x,y:backing.y,width,height} : {
        x: backing.x + dx * dpr,
        y: backing.y + dy * dpr,
        width: viewport[0] * fit * dpr,
        height: viewport[1] * fit * dpr,
      };
      const applied = [], actions = [], pointers = [], dataReadbacks = [],
        input = [];
      for (const e of step.input ?? []) {
        const point = e.point ? [(e.point[0] - dx) / fit, (e.point[1] - dy) / fit] : [0,0];
        pointers.push({kind: e.kind, pointerId: e.pointerId, point,
          outcome: interaction?.listeners.length ? 'dispatched' : 'no-receiver'});
        if (!interaction) continue;
        input.push({...e, kind: e.kind === 'pointer-exit' ? 'pointer-cancel' : e.kind, point});
        applied.push(e.kind);
      }
      for (const action of step.actions ?? []) {
        const p = action.payload;
        if (['keyboard','gamepad','focus'].includes(action.kind)) actions.push({id:action.id,
          outcome:hasCommandTarget ? 'unobserved' : 'no-receiver'});
        if (action.kind === 'resource-replacement') actions.push(measure.workloadResources
          ? await measure.workloadResources.replace(action)
          : {id:action.id, outcome:core.resources.some(r=>r.id===p.resourceId || r.name===p.resourceId) ? 'unobserved' : 'missing-target'});
        if (action.kind === 'data-mutation' && !p.path.startsWith('stateMachine.')) {
          const path = p.path.split('.');
            let model = instance && data.models.find(m=>m.id===data.instances[0].model), prop;
            for (const name of path) {
              prop = model?.properties.find(x=>x.id===name);
              model = prop?.kind==='model' ? data.models.find(m=>m.id===prop.model) : undefined;
            }
            if (prop && (prop.kind === typeof p.value || prop.kind==='enum' && Number.isInteger(p.value) || prop.kind==='color' && Array.isArray(p.value) && p.value.length===4)) {
            player.data.run(write => write.set(instance,path,p.value));
            const receipt = {id:action.id,outcome:'written'};
            dataReadbacks.push(() => { receipt.value = player.data.read(instance,path); });
            actions.push(receipt);
          } else actions.push({id:action.id,outcome:prop ? 'unobserved' : 'missing-target'});
        }
        if (action.kind !== 'data-mutation' || !action.payload.path.startsWith('stateMachine.')) continue;
        const inputId = action.payload.path.slice('stateMachine.'.length);
        const target = document.targets?.find((t) => t.kind === 'state-input' && t.address[1] === inputId);
        const binding = target && data?.bindings.find((b) => b.target === target.id);
        const receipt = {id:action.id,outcome:'missing-target'};
        actions.push(receipt);
        if (binding?.source.mode === 'explicit') {
          player.data.run((write) =>
            write.set(binding.source.instance, binding.source.path, action.payload.value),
          );
          applied.push(action.id);
          receipt.outcome = 'written';
          dataReadbacks.push(() => { receipt.value = player.data.read(binding.source.instance,binding.source.path); });
        }
      }
      let animationSeek;
      for (const a of step.actions ?? [])
        if (a.kind === 'seek' && asset.selection.animation) {
          if (independentTimeline) {
            animationSeek = { part: 'core', time: a.payload.timeMicros / 1e6 };
            applied.push(a.id);
            continue;
          }
          if (asset.selection.stateMachine) continue;
          const seekDeadline = performance.now() + 12000;
          const seconds = a.payload.timeMicros / 1e6;
          while (!player.seek(seconds).ready) {
            if (performance.now() >= seekDeadline) throw Error('Resource readiness timeout during seek');
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          applied.push(a.id);
        }
      const request = {
        ...(animationSeek ? { animationSeek } : {}),
        sequence: index + 1,
        deltaSeconds: step.dt ?? 0,
        viewport: step.viewport ?? viewport,
        dpr: step.dpr ?? 1,
        input,
      };
      if (asset.observeListValues && !evaluate.advance({...request,sequence:index+2}).ready)
        throw Error('List CPU evaluation did not complete');
      let frame;
      const end = performance.now() + 12000;
      do {
        frame = player.advance(request);
        if (!frame.ready) await new Promise((r) => setTimeout(r, 10));
      } while (!frame.ready && performance.now() < end);
      if (!frame.ready)
        throw Error('Resource readiness timeout. ' + [...new Set(errors)].slice(-3).join(' | '));
      for (const readback of dataReadbacks) readback();
      scene.world.frameData.begin(scene.world, engine, index + 1, 0);
      const render = () =>
        getSceneRenderPipeline(scene).execute(scene.world, index + 1, 0, {
          view: scene.renderView.snapshot(),
        });
      if (measure.timing) {
        if (!index) measure.startupMark?.('render');
        await measure.timing.webgpu(engine.device, render, frameStart);
        continue;
      }
      let maskBitmap;
      const observedRender = asset.id === 'animated-masks' ? () => { maskBitmap = {first:countMaskPasses(render)}; } : render;
      const draws = measure.draws
        ? measure.draws(globalThis.GPURenderPassEncoder?.prototype, ['draw', 'drawIndexed'], observedRender)
        : observedRender();
      const image = await pixels(engine, rtt, width, height, [backing.x,backing.y]);
      if (maskBitmap) {
        maskBitmap.repeated = countMaskPasses(render);
        const repeated = await pixels(engine,rtt,width,height,[backing.x,backing.y]);
        maskBitmap.equal = image.every((channel,i)=>channel===repeated[i]);
      }
      for (const action of step.actions ?? []) if (action.kind === 'semantic-action')
        actions.push({id:action.id,outcome:frame.semantics?.nodes.length ? 'unobserved' : 'missing-target'});
      observations.push({
        id: step.id,
        ...(asset.indexProbe && {labels:data.bindings.filter(b=>b.targetPath.at(-1)==='value' &&
          b.targetPath.includes('text')).map(b=>player.data.readBinding(b.id))}),
        ...(maskBitmap && {maskBitmap}),
        ...((step.backing || shared) && {atlas:backing}),
        ...(asset.observeCollection && {hits:frame.events.filter(e=>e.kind==='collection-press').map(e=>e.payload)}),
        ...(asset.observeInventory && {inventory:asset.observeInventory(player.data,instance)}),
        ...(asset.slotProbe && {slots:asset.slotProbe.map(path=>player.data.read(instance,path.split('/')).map(slot=>[
          player.data.read(slot,['isHover']),player.data.read(slot,['isWarning']),player.data.read(slot,['vmPropertyList']).length
        ]))}),
        ...(asset.scalarProbe && {scalarRows:player.data.read(instance,asset.scalarProbe.listPath).slice(0,2)
          .map(id=>Object.fromEntries(Object.keys(asset.scalarProbe.fields).map(k=>[k,player.data.read(id,k.split('/'))])))}),
        ...(asset.observeListValues && {itemValues:listValues(player),evaluationItemValues:listValues(evaluate)}),
        image: await measure(image, width, height, asset.kind, rtt.colorTexture.format),
        ...(asset.inspect
          ? {
              machine:
                document.parts.find((p) => p.id === 'state-machine')?.document.stateMachines[0]?.id ?? null,
              draws,
              ...(frame.trace ? {trace:{...frame.trace,drawOrder:frame.trace.drawOrder?.map(
                ({bounds,matrix,...identity})=>identity)}} : {}),
              ...(frame.trace?.drawOrder?.some(p=>p.matrix)
                ? {nodeGeometry:frame.trace.drawOrder.filter(p=>p.matrix).map(p=>{
                  if (!asset.bindingProbe || unclipped) return p;
                  // Trace matrices precede the camera's contain viewport.
                  const [a,b,c,d,x,y]=p.matrix,sx=viewport[0]*fit/logical[0],sy=viewport[1]*fit/logical[1];
                  return {...p,matrix:[a*sx,b*sy,c*sx,d*sy,x*sx+dx,y*sy+dy]};
                })} : {}),
              ...(frame.trace && frame.layout?.nodes.length ? {layoutGeometry:frame.layout.nodes.map(
                ({part,instance,node,rect,transform})=>({part,instance,node,bounds:rect,
                  matrix:transform??[1,0,0,1,0,0]}))} : {}),
              ...((asset.separateTimeline || asset.observeSingleLayer || asset.observeStaticMachine || asset.observableLayers) && frame.trace?.machines.length ? {activeNames:frame.trace.machines.flatMap(machine => {
                const root = rootPlayback?.machine === machine.machine ? rootPlayback : undefined;
                // All basis states must be actively sampling their own clips before
                // reporting the one authored animation they collectively implement.
                if (root?.basisAnimation && root.layers.length && root.layers.every(id => {
                  const layer = machine.layers.find(value => value.layerId === id);
                  const def = state.stateMachines.find(m => m.id === machine.machine)?.layers.find(l => l.id === id);
                  return !layer?.exited && def?.states.find(s => s.id === layer?.stateId)?.motion?.clip === id;
                })) return [root.basisAnimation];
                return machine.layers.filter(layer => !root || root.layers.includes(layer.layerId)).flatMap(layer => {
                  const def = state?.stateMachines.find(m => m.id === machine.machine)?.layers.find(l => l.id === layer.layerId);
                  // Rive announces the destination when the mix starts; the
                  // HYA trace keeps the source stateId until the mix completes.
                  const destination = layer.transitionId && def?.transitions.find(t => t.id === layer.transitionId)?.to;
                  if (asset.uniqueBlendState && (destination || layer.stateId) === asset.uniqueBlendState)
                    return [asset.uniqueBlendState];
                  const motion = def?.states.find(s => s.id === (destination || layer.stateId))?.motion;
                  const clip = motion?.kind==='clip' && state.clips.find(c=>c.id===motion.clip);
                  if(asset.observeStaticMachine && clip && !clip.duration && !clip.tracks.length && !clip.name) return [];
                  return [clip ? clip.name??null : null];
                });
              })} : {}),
              ...(asset.orderWitness && frame.trace?.drawOrder ? {logicalOrder:frame.trace.drawOrder.map(
                paint => core.nodes.find(node => node.id === paint.node)?.name ?? null)} : {}),
              ...((asset.paintWitness || asset.imageOrderOwners || asset.emptyPaintProbe) && frame.trace?.drawOrder ? {logicalOrder:frame.trace.drawOrder.map(p => p.node)} : {}),
              applied,
              pointers, actions,
              inputTargets: {listeners: interaction?.listeners.length ?? 0, hasInputTarget},
              surface: [width, height, dpr],
              audioAssets: core.resources.filter((r) => r.type === 'audio').length,
              model: instance
                ? Object.fromEntries(
                    data.models[0].properties
                      .filter((p) => ['number', 'string', 'boolean','enum'].includes(p.kind))
                      .map((p) => [p.id, player.data.read(instance, [p.id])])
                      .concat(asset.modelList?[[asset.modelList+'.length',player.data.read(instance,[asset.modelList]).length]]:[])
                      .concat((asset.modelStrings??[]).map(path=>[path,player.data.read(instance,path.split('/'))]))
                      .sort(([a], [b]) => a.localeCompare(b)),
                  )
                : {},
              events: frame.events.filter(e=>!(e.payload?.target?.startsWith?.('rive-event/') && e.payload?.scope?.includes?.('::'))).map(e=>e.payload?.target?.startsWith?.('rive-event/') ? e.payload.name : e.kind),
              ...(asset.id.startsWith('event-routing-') && {scopedEvents:frame.events.map(e=>({kind:e.kind,target:e.target,payload:e.payload}))}),
              semantics: frame.semantics?.nodes.map((n) => n.id) ?? [],
              status: player.status,
              viewport: request.viewport,
              dpr: request.dpr,
            }
          : {}),
        cell: frame.layout?.nodes.find((n) => n.kind === 'leaf')?.rect,
        values: instance
          ? Object.fromEntries(asset.properties.map((k) => [k, player.data.read(instance, [k])]))
          : {},
      });
    }
    if (editingRoot) {
      const {GuiInput}=await import('@haiyue/engine/gui');
      const fields=[];
      function collect(node) {if (node instanceof GuiInput) fields.push(node); for(const c of node.children) collect(c);}
      collect(editingRoot.root);
      if(fields.length!==1) throw Error('Expected exactly one HYA editable field');
      const input=fields[0];
      // The offscreen pass above does not participate in the canvas input domain.
      engine.switchScene(scene);
      engine.run();
      try {
        const deadline=performance.now()+3000;
        do {
          await new Promise(resolve=>requestAnimationFrame(resolve));
          scene.guiSystem.focus.focus(input);
        } while (scene.guiSystem.focus.focused!==input && performance.now()<deadline);
      } finally {engine.stop();}
      if(measure.physicalInput){
        scene.renderView.target=canvasTarget;
        let sequence=steps.length+1,tick=0,pending,receipts=0;
        engine.on('update',event=>{
          sampler?.sample(++tick);
          pending??={sequence:++sequence,deltaSeconds:Math.max(0,Math.min(.1,event.detail.delta/1000)),viewport,dpr:1};
          const result=player.advance(pending);
          if(result.ready){
            receipts+=result.events.filter(e=>e.kind==='standard-x-dispatched').length;
            pending=undefined;
          }
        });
        engine.run();
        try{return await measure.physicalInput({input,scene,canvas,sampler,receipts:()=>receipts});}finally{engine.stop();}
      }
      input.selectAll();
      input.beginComposition(); input.updateComposition('ni');
      if(asset.id==='editable-password' && (input.inputType!=='password' || !/^•+$/.test(input.displayValue))) throw Error('Password preedit was exposed');
      input.cancelComposition();
      if(input.value!=='AA' || input.isComposing) throw Error('IME cancel changed the committed field');
      input.selectAll(); input.beginComposition(); input.updateComposition('nihao'); input.commitComposition('你好');
      if(input.value!=='你好' || input.isComposing || input.caretIndex!==2) throw Error('IME commit or caret mismatch');
      input.setSelection(0,1);
      if(input.selectionAnchor!==0 || input.selectionFocus!==1) throw Error('Selection did not follow the editor');
      if (scene.guiSystem.focus.focused!==input) throw Error('Browser focus left the converted input');
      observations.at(-1).editable={focused:scene.guiSystem.focus.focused===input,value:asset.id==='editable-password'?input.displayValue:input.value,selection:[input.selectionAnchor,input.selectionFocus]};
    }
  } catch (error) {
    if (!asset.inspect) throw error;
    failure = { index: observations.length, message: String(error.message ?? error) + (error.nodeId ? ` (${error.nodeId})` : '') };
  } finally {
    if (asset.observeListValues) evaluate.dispose();
    player?.dispose();
    detachPad?.();
    sampler?.dispose();
    if (engine.device) await engine.device.queue.onSubmittedWorkDone();
    scene?.destroy();
    if(editingRoot) canvas.remove();
    engine.device?.removeEventListener('uncapturederror', deviceError);
    if (!shared) {
      rtt?.destroy();
      engine.destroy();
    }
  }
  return {
    ...(failure ? { error: failure.message, failure } : {}),
    shape,
    embeddedImageHashes: imageHashes.sort(),
    resourceHashes: [
      ...new Set(
        resourcesHost.stats.requests.flatMap((id) =>
          core.resources.filter((r) => r.id === id && r.type === 'image').map((r) => r.uri.slice(7)),
        ),
      ),
    ].sort(),
    observations,
    ...resourcesHost.stats,
    cacheEntries: resourcesHost.cacheEntries,
    errors,
    resources: core.resources.map((r) => ({ id: r.id, file: r.uri })),
    sprites: core.nodes.flatMap((n) =>
      (n.components ?? [])
        .filter((c) => c.type === 'sprite2d')
        .map((c) => ({ node: n.id, resource: c.resource })),
    ),
  };
}
