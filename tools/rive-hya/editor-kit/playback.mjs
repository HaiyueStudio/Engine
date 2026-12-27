import { HaiyueEngine, Entity, Camera2D } from '@haiyue/engine';
import { getSceneRenderPipeline } from '@haiyue/engine/experimental';
import { beginRenderCommandPass } from '@haiyue/engine/extension-authoring';
import { createHyaPlayer } from '@haiyue/extensions/hya-player';
import { openHyaDelivery, openLiveDelivery } from './delivery.mjs';
export {createArtboardSlot} from './artboard-slot.mjs';
export {createShaderSchedule} from './shader-schedule.mjs';

import {attachShaderSchedule} from './shader-scene.mjs';
import {createGpuCanvas,canvasPresentation} from './gpu-canvas.mjs';
export {attachShaderSchedule,createGpuCanvas};

export async function playHyaDelivery(canvas, bytes, signal, onError, liveRuntime) {
  signal.throwIfAborted();
  if (liveRuntime) {
    const {runLiveCanvas}=await import('./scripts/live-script-session.mjs');
    const session=await openLiveDelivery(liveRuntime,canvas,bytes);
    return runLiveCanvas(canvas,session,signal,error=>onError?.(String(error)));
  }
  const delivery = await openHyaDelivery(bytes);
  const { composition, core, resources } = delivery;
  signal.throwIfAborted();
  const viewport = [core.canvas.width, core.canvas.height];
  const scale = Math.min(1, 768 / Math.max(...viewport));
  canvas.width = Math.max(1, Math.round(viewport[0] * scale));
  canvas.height = Math.max(1, Math.round(viewport[1] * scale));
  const engine = new HaiyueEngine({canvas, msaaSamples:1, devicePixelRatio:1, renderProfile:'simple', timestampQuery:false});
  let player, sampler, detachSampler, gpuCanvas, detachCanvas, padTick = 0, sequence = 0, disposed = false;
  let audioContext;
  function unlockAudio() {
    if(!disposed && player) player.unlockAudio().catch(error=>{if(!disposed)onError?.(String(error));});
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    canvas.removeEventListener('pointerdown',unlockAudio);
    canvas.removeEventListener('keydown',unlockAudio);
    detachCanvas?.();
    gpuCanvas?.dispose();
    try { player?.dispose(); } finally {
      void audioContext?.close().catch(error=>onError?.(String(error)));
      try { detachSampler?.(); sampler?.dispose(); } finally { engine.destroy(); }
    }
  }
  try {
    await engine.init();
    signal.throwIfAborted();
    const interaction=composition.parts.find(p=>p.id==='interaction');
    const editable=composition.parts.some(p=>p.document.textBlocks?.some(block=>block.input));
    const scene = engine.createScene({name:'HYA delivery',render3D:false,render2D:false,
      gui:editable || interaction ? {loadOp:'load',...(editable && {textInputHost:'browser'})} : false});
    if (interaction?.document.listeners.some(listener=>listener.event==='gamepad')) {
      const {BrowserMultiplayerInput}=await import('@haiyue/engine/experimental/simulation');
      signal.throwIfAborted();
      sampler=new BrowserMultiplayerInput({players:Array.from({length:8},(_,i)=>({id:'pad'+i,gamepadIndex:i,bindings:{}}))});
      detachSampler=scene.guiSystem.attachGamepadInput(sampler);
    }
    engine.switchScene(scene);
    getSceneRenderPipeline(scene).add({
      record(_world,context) {
        const {passEncoder,ownsPass}=beginRenderCommandPass(context);
        if(ownsPass) passEncoder.end();
      }
    },{order:-1,pass:'isolated',loadOp:'clear',depth:false});
    scene.add(new Entity('HYA camera').addComponent(new Camera2D({width:canvas.width,height:canvas.height,designWidth:viewport[0],designHeight:viewport[1],viewportMode:'fit'})));
    const capabilities=new Set(['org.haiyue.animation-core@1','org.haiyue.vector-shape@1',
      'org.haiyue.animation-state-machine@2','org.haiyue.data-binding@1','org.haiyue.layout-2d@1',
      'org.haiyue.interaction@1','org.haiyue.semantics@1']);
    let audio;
    if(composition.parts.some(p=>p.extension==='org.haiyue.audio-events@1')){
      const {createBrowserHyaAudioHost}=await import('@haiyue/extensions/hya-audio');
      signal.throwIfAborted();
      audioContext=new AudioContext();
      audio=await createBrowserHyaAudioHost(audioContext);
      capabilities.add('org.haiyue.audio-events@1');
    }
    signal.throwIfAborted();
    player = await createHyaPlayer(composition, {scene, mode:'render', viewport,
      host:{resources:resources.port, capabilities, ...(audio && {audio}),invalidate(){},diagnostic:d=>onError?.(d.message)}});
    if(audio){
      canvas.addEventListener('pointerdown',unlockAudio);
      canvas.addEventListener('keydown',unlockAudio);
    }
    signal.throwIfAborted();
    const deadline = performance.now() + 12000;
    while (!player.advance({sequence:1, deltaSeconds:0, viewport, dpr:1}).ready) {
      signal.throwIfAborted();
      if (performance.now() >= deadline) throw Error('HYA playback resources timed out.');
      await new Promise(resolve=>setTimeout(resolve,16));
    }
    sequence = 1;
    if(delivery.gpuCanvas) {
      gpuCanvas=await createGpuCanvas(delivery,engine.device,signal);
      const present=await canvasPresentation(engine.device,engine.context.getConfiguration().format,gpuCanvas.texture,viewport);
      signal.throwIfAborted();
      gpuCanvas.advance(0);
      detachCanvas=attachShaderSchedule(scene,present,1000,signal);
    }
    let pending;
    engine.on('update', event => {
      if (disposed) return;
      try {
        sampler?.sample(++padTick);
        pending ??= {sequence:++sequence, deltaSeconds:Math.max(0,event.detail.delta)/1000,viewport,dpr:1};
        if (player.advance(pending).ready) {
          gpuCanvas?.advance(pending.deltaSeconds);
          pending=undefined;
        }
      } catch(error) {dispose();onError?.(String(error));}
    });
    engine.run();
    signal.addEventListener('abort',dispose,{once:true});
    return dispose;
  } catch (error) { dispose(); throw error; }
}
