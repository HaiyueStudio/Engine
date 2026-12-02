import { HaiyueEngine } from '@haiyue/engine';
import { Entity } from '@haiyue/engine/ecs';
import { Camera2D, KeyboardComponent, Mesh2D, Transform2D } from '@haiyue/engine/components';
import { ColorSRGB } from '@haiyue/engine/color';
import { createRect2D } from '@haiyue/engine/geometry';
import { Material2D } from '@haiyue/engine/material';
import { Physics2DBody, Physics2DSystem } from '@haiyue/engine/physics';
import { createBox2DPhysics2DBackend } from '@haiyue/engine/physics/backend';
import { Mesh2DRenderSystem } from '@haiyue/engine/systems';
import { createCamera2DDirector } from '@haiyue/extensions/camera2d';
import { createCharacter2D } from '@haiyue/extensions/character2d';
import { bindTileCollisions, importTiledMap, Tilemap2DRenderSystem } from '@haiyue/extensions/tilemap';

export async function openTerrainRoom(canvas: HTMLCanvasElement) {
  const response = await fetch('./room.tmj');
  if (!response.ok) throw new Error('Could not load room.tmj.');
  const data = await response.json();
  const engine = new HaiyueEngine({ canvas, msaaSamples: 1, clearColor: { r: .035, g: .055, b: .09, a: 1 } });
  await engine.init();
  try {
    const image = new Image(); image.src = './' + data.tilesets[0].image; await image.decode();
    const atlas = await engine.assetManager!.loadTexture(image, { mipmaps: 'none' });
    const { tileSet, layers } = importTiledMap(data, { get texture() { return atlas.value; } });
    const map = layers[0]!.map;
    const scene = engine.createScene({ name: 'Terrain room', camera: { type: '2d', camera2D: {
      viewportMode: 'fixed', designWidth: 640, designHeight: 360 } }, render2D: false, render3D: false, gui: false });
    if (!scene.cameraEntity.getComponent(Transform2D)) scene.cameraEntity.addComponent(new Transform2D());
    scene.add(new Entity('Room terrain').addComponent(new Transform2D()).addComponent(map));
    scene.addSystem(new Tilemap2DRenderSystem(engine, scene.cameraEntity, { loadOp: 'clear', priority: 0 }));
    scene.addSystem(new Mesh2DRenderSystem(engine, scene.cameraEntity, { loadOp: 'load', priority: 1 }));
    const physics = new Physics2DSystem({ backend: createBox2DPhysics2DBackend(), gravity: [0, 0], priority: -100 });
    scene.addSystem(physics, false);
    const walls = bindTileCollisions(scene.world, map, tileSet);
    const keys = new KeyboardComponent();
    const player = new Entity('Player').addComponent(new Transform2D({ x: 192, y: 86 }))
      .addComponent(new Physics2DBody({ type: 'kinematic', width: 20, height: 28 }))
      .addComponent(new Mesh2D(createRect2D({ width: 20, height: 28 }), new Material2D({ color: new ColorSRGB(.98, .74, .28, 1) })))
      .addComponent(keys);
    scene.add(player);
    const character = createCharacter2D({ entity: player, physics });
    const camera = scene.cameraEntity.getComponent(Camera2D)!;
    let overview = false, jumpHeld = false;
    const director = createCamera2DDirector({ camera: scene.cameraEntity, target: () => [character.state.position[0], 180],
      bounds: { x: 0, y: 0, width: map.columns * map.cellWidth, height: 360 },
      shots: [
        { id: 'Overview', priority: 2, durationMs: 500, enabled: () => overview, target: () => [600, 180] },
        { id: 'East room', priority: 1, durationMs: 400, area: { x: 560, y: 0, width: 400, height: 360 }, target: () => [670, 180] },
      ] });
    director.reset();
    const stopPhysics = physics.onFixedStep(event => {
      if (event.phase !== 'before') return;
      const right = keys.isKeyPressed('ArrowRight') || keys.isKeyPressed('KeyD'), left = keys.isKeyPressed('ArrowLeft') || keys.isKeyPressed('KeyA');
      const jump = keys.isKeyPressed('Space'), state = character.state;
      character.setVelocity([(Number(right) - Number(left)) * 180, state.grounded ? jump && !jumpHeld ? 335 : 0 : Math.max(-480, state.velocity[1] - 800 * event.deltaSeconds)]);
      jumpHeld = jump;
    });
    const nav = document.querySelector('nav')!;
    nav.innerHTML = '<a href="./">Tilemap</a><button id="mode">Inspect tiles</button><button id="undo" disabled>Undo stroke</button><button id="redo" disabled>Redo stroke</button><button id="shot">Toggle overview</button><output id="cell">Click a tile to inspect its collision.</output>';
    const events = new AbortController(), signal = events.signal;
    const output = document.querySelector<HTMLElement>('#cell')!;
    let painting = false;
    document.getElementById('mode')!.onclick = event => {
      painting = !painting; (event.currentTarget as HTMLElement).textContent = painting ? 'Paint / erase tiles' : 'Inspect tiles';
    };
    document.getElementById('shot')!.addEventListener('click', () => { overview = !overview; canvas.focus(); }, { signal });
    type Cell = { column: number; row: number };
    type Stroke = ReturnType<typeof tileSet.paintStroke>;
    const undo: Stroke[] = [], redo: Stroke[] = [];
    const undoButton = nav.querySelector<HTMLButtonElement>('#undo')!, redoButton = nav.querySelector<HTMLButtonElement>('#redo')!;
    const historyButtons = () => { undoButton.disabled = !undo.length; redoButton.disabled = !redo.length; };
    undoButton.onclick = () => { const stroke = undo.at(-1); if (stroke) { stroke.undo(); redo.push(undo.pop()!); historyButtons(); } };
    redoButton.onclick = () => { const stroke = redo.at(-1); if (stroke) { stroke.redo(); undo.push(redo.pop()!); historyButtons(); } };
    function cellAt(event: MouseEvent): Cell {
      const r = canvas.getBoundingClientRect(), [cx, cy] = director.state.position;
      const column = Math.floor((cx + ((event.clientX - r.left) / r.width - .5) * camera.width) / map.cellWidth);
      const row = Math.floor((cy + (.5 - (event.clientY - r.top) / r.height) * camera.height) / map.cellHeight);
      return { column, row };
    }
    let drag: { pointer: number; terrain: string | null; cells: Cell[] } | undefined;
    const extend = (event: PointerEvent) => {
      if (!drag || drag.pointer !== event.pointerId) return;
      const next = cellAt(event);
      if (!map.contains(next.column, next.row)) return;
      const last = drag.cells.at(-1)!;
      const dx = next.column - last.column, dy = next.row - last.row;
      const steps = Math.abs(dx) + Math.abs(dy);
      // A fast diagonal drag still leaves an edge-connected path.
      for (let i = 1; i <= steps; i++) {
        const x = Math.round(i * Math.abs(dx) / steps);
        drag.cells.push({ column: last.column + Math.sign(dx) * x, row: last.row + Math.sign(dy) * (i - x) });
      }
    };
    canvas.addEventListener('pointerdown', event => {
      if (!painting || drag || event.button !== 0) return;
      const cell = cellAt(event);
      if (!map.contains(cell.column, cell.row)) return;
      drag = { pointer: event.pointerId, terrain: map.getCell(cell.column, cell.row) ? null : 'stone', cells: [cell] };
      canvas.setPointerCapture(event.pointerId);
    }, { signal });
    canvas.addEventListener('pointermove', extend, { signal });
    canvas.addEventListener('pointerup', event => {
      if (!drag || drag.pointer !== event.pointerId) return;
      extend(event);
      const stroke = tileSet.paintStroke(map, drag.cells, drag.terrain);
      drag = undefined;
      if (stroke.changes.length) { undo.push(stroke); if (undo.length > 100) undo.shift(); redo.length = 0; historyButtons(); }
    }, { signal });
    canvas.addEventListener('lostpointercapture', event => { if (drag?.pointer === event.pointerId) drag = undefined; }, { signal });
    canvas.addEventListener('click', event => {
      const { column, row } = cellAt(event);
      if (!map.contains(column, row)) return;
      const id = map.getCell(column, row), def = tileSet.get(id);
      output.textContent = 'Cell ' + column + ', ' + row + ' · tile ' + id + ' · edge mask ' + (def?.edges ?? '—') +
        ' · collision ' + (def?.collision?.map(box => (box.width * map.cellWidth) + ' × ' + (box.height * map.cellHeight) + ' box').join(', ') || 'empty');
    }, { signal });
    const hud = document.createElement('p'); nav.after(hud);
    engine.on('after-update', ({ detail: { delta } }) => {
      director.update(Math.max(0, delta));
      const position = character.state.position;
      hud.textContent = 'A/D or arrows to move · Space to jump · ' + (director.activeShot ?? 'Follow') +
        ' · player ' + position[0].toFixed(1) + ', ' + position[1].toFixed(1) + ' · ' + (character.state.grounded ? 'grounded' : 'air');
      hud.dataset.cameraX = director.state.position[0].toFixed(2);
    });
    engine.switchScene(scene).run();
    canvas.focus();
    addEventListener('pagehide', () => {
      events.abort(); stopPhysics(); director.dispose(); character.dispose(); walls.dispose(); scene.destroy(); atlas.release(); engine.destroy();
    }, { once: true });
  } catch (error) { engine.destroy(); throw error; }
}
