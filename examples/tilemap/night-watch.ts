import { HaiyueEngine } from '@haiyue/engine';
import { Entity } from '@haiyue/engine/ecs';
import { Transform2D, Mesh2D } from '@haiyue/engine/components';
import { ColorSRGB } from '@haiyue/engine/color';
import { createRect2D } from '@haiyue/engine/geometry';
import { Material2D } from '@haiyue/engine/material';
import { GridPathfinder2D } from '@haiyue/engine/navigation';
import { Mesh2DRenderSystem } from '@haiyue/engine/systems';
import { LightLayer2DSystem, type LightField2D } from '@haiyue/extensions/lighting2d';
import { BehaviorTree, recordBehaviorHistory } from '@haiyue/extensions/experimental/behavior-tree';
import { Tilemap2DComponent, Tilemap2DRenderSystem, TileSet2D } from '@haiyue/extensions/tilemap';

export async function openNightWatch(canvas: HTMLCanvasElement) {
  const width = 320, height = 160, cell = 32;
  canvas.width = 960; canvas.height = 480;
  canvas.style.width = 'min(960px, 100%)'; canvas.style.height = 'auto';
  const engine = new HaiyueEngine({ canvas, msaaSamples: 1 });
  await engine.init();
  try {
    const scene = engine.createScene({ name: 'Night watch', camera: { type: '2d', camera2D: {
      viewportMode: 'fixed', designWidth: width, designHeight: height } }, render2D: false, render3D: false, gui: false });
    const transform = scene.cameraEntity.getComponent(Transform2D) ?? new Transform2D();
    if (!scene.cameraEntity.getComponent(Transform2D)) scene.cameraEntity.addComponent(transform);
    transform.setPosition(width / 2, height / 2);
    const map = new Tilemap2DComponent({ columns: 10, rows: 5, cellWidth: cell, cellHeight: cell, gap: 0,
      cells: Array(50).fill(1), palette: [[0,0,0,0],[.72,.72,.65,1],[.22,.30,.39,1],[.60,.39,.13,1]] });
    const tiles = new TileSet2D([{ id: 1 }, { id: 2, collision: [{ x: 0, y: 0, width: 1, height: 1 }] },
      { id: 3, properties: { cost: 9 } }]);
    for (let y = 1; y <= 3; y++) map.setCell(4,y,2);
    map.setCell(3,0,3);
    scene.add(new Entity('Guard room').addComponent(new Transform2D()).addComponent(map));
    scene.addSystem(new Tilemap2DRenderSystem(engine, scene.cameraEntity, { priority: 0, loadOp: 'clear' }));
    const guard = new Transform2D();
    scene.add(new Entity('Guard').addComponent(guard).addComponent(new Tilemap2DComponent({ columns: 1, rows: 1,
      cellWidth: 8, cellHeight: 8, gap: 0, cells: [1], palette: [[0,0,0,0],[.2,.95,.45,1]] })));
    const carrier = new Transform2D({ x: 80, y: 80 });
    const lamp = new Entity('Torch bearer').addComponent(carrier).addComponent(new Mesh2D(
      createRect2D({ width: 6, height: 9 }), new Material2D({ color: new ColorSRGB(1,.70,.25,1) })));
    scene.add(lamp);
    // The two mesh passes each own their receivers. The HUD is drawn after lighting.
    class LanternSprites extends Mesh2DRenderSystem {
      override query(entity: Entity) { return entity === lamp && super.query(entity); }
    }
    class HudSprites extends Mesh2DRenderSystem {
      override query(entity: Entity) { return entity !== lamp && super.query(entity); }
    }
    scene.addSystem(new LanternSprites(engine, scene.cameraEntity, { loadOp:'load', priority: 1 }));
    let torchEast = false;
    function lightField(): LightField2D {
      const occluders: { polygon: [number, number][] }[] = [];
      for (let y = 1; y <= 3; y++) if (map.getCell(4,y) === 2) {
        occluders.push({ polygon: [[128,y*cell],[160,y*cell],[160,(y+1)*cell],[128,(y+1)*cell]] });
      }
      return { ambient: [.12,.12,.16], lights: [{ position: [carrier.position[0]!, carrier.position[1]!],
        radius: 210, color: [.85,.78,.64], mask: 1 }], occluders };
    }
    const lights = new LightLayer2DSystem(engine, scene.cameraEntity, { x: 0,y: 0,width,height,columns:160,rows:80,mask:1 }, lightField());
    scene.addSystem(lights);
    scene.add(new Entity('Unlit guard status').addComponent(new Transform2D({ x: 25, y: 145 }))
      .addComponent(new Mesh2D(createRect2D({ width: 18, height: 6 }), new Material2D({ color: new ColorSRGB(.26,.93,.68,1) }))));
    scene.addSystem(new HudSprites(engine, scene.cameraEntity, { loadOp:'load', priority:20 }));
    const grid = new GridPathfinder2D(map.columns,map.rows,(x,y) => {
      const tile = tiles.get(map.getCell(x,y));
      return tile?.collision?.length ? Infinity : Number(tile?.properties?.cost ?? 1);
    });
    type Cell = readonly [number, number];
    const state = { alerted: false, cell: [1,2] as Cell, route: [] as Cell[], patrolEast: true };
    function follow(goal: Cell) { state.route = grid.findPath(state.cell,goal); return 'running' as const; }
    const guardTree = new BehaviorTree({ id:'guard',kind:'selector',children:[
      { id:'pursuit',kind:'sequence',reactive:true,children:[
        { id:'target visible',kind:'condition',test:b => b.alerted },
        { id:'chase',kind:'action',tick:() => follow([8,2]),cancel:b => { b.route = []; } }] },
      { id:'patrol',kind:'action',tick:b => {
        if (b.cell[0] === (b.patrolEast ? 8 : 1) && b.cell[1] === 2) b.patrolEast = !b.patrolEast;
        return follow([b.patrolEast ? 8 : 1,2]);
      } }] }, state);
    const nav = document.querySelector('nav')!;
    nav.innerHTML = '<a href="./">Tilemap</a><button id="door">Open door</button><button id="torch">Move torch</button><button id="alert">Alert guard</button><button id="step">Step guard</button>';
    const output = document.createElement('p'); output.id = 'watch'; nav.after(output);
    const events = new AbortController();
    const record = document.createElement('button'), frames = document.createElement('select');
    frames.setAttribute('aria-label', 'Recorded guard step');
    record.id = 'record-guard'; frames.id = 'guard-frames'; record.textContent = 'Record guard'; nav.append(record, frames);
    let recording: ReturnType<typeof recordBehaviorHistory> | undefined, tracing = false;
    const history = document.createElement('p'); output.after(history);
    function showFrame() {
      const frame = recording?.frames().find(f => f.step === Number(frames.value));
      history.textContent = frame ? 'Step ' + frame.step + ' · ' + JSON.stringify(frame.fields) + ' · ' +
        frame.visits.map(v => v.id + ' ' + v.status).join(' | ') : '';
    }
    frames.onchange = showFrame;
    record.onclick = event => {
      event.stopPropagation();
      tracing = !tracing;
      if (tracing) { recording = recordBehaviorHistory(guardTree, ['alerted', 'patrolEast']); frames.replaceChildren(); history.textContent = ''; }
      else recording?.stop();
      record.textContent = tracing ? 'Stop recording' : 'Record guard';
    };
    function update() {
      guardTree.tick(0);
      if (tracing && recording) {
        frames.replaceChildren(...recording.frames().map(f => new Option('Step ' + f.step, String(f.step))));
        frames.selectedIndex = frames.length - 1;
        showFrame();
      }
      guard.setPosition(state.cell[0]*cell+12,state.cell[1]*cell+12);
      const trace = guardTree.inspect().map(v => v.id + ' ' + v.status).join(' | ');
      output.textContent = trace + ' · Route ' + state.route.map(([x,y]) => x + ',' + y).join(' → ');
      output.dataset.route = JSON.stringify(state.route);
      output.dataset.trace = trace;
    }
    nav.addEventListener('click', event => {
      const button = event.target;
      if (!(button instanceof HTMLButtonElement)) return;
      switch (button.id) {
        case 'door': {
          const open = map.getCell(4,2) === 2;
          map.setCell(4,2,open ? 1 : 2); lights.setField(lightField());
          button.textContent = open ? 'Close door' : 'Open door'; break;
        }
        case 'torch':
          torchEast = !torchEast; carrier.setPosition(torchEast ? 240 : 80,80); lights.setField(lightField()); break;
        case 'alert': state.alerted = !state.alerted; button.textContent = state.alerted ? 'Lose target' : 'Alert guard'; break;
        case 'step': state.cell = state.route[1] ?? state.cell; break;
      }
      update();
    }, { signal: events.signal });
    update();
    engine.switchScene(scene).run();
    addEventListener('pagehide', () => { events.abort(); recording?.stop(); guardTree.reset(); scene.destroy(); engine.destroy(); }, { once:true });
  } catch (error) { engine.destroy(); throw error; }
}
