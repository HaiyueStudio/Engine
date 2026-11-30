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
    nav.innerHTML = '<a href="./">Tilemap</a><button id="mode">Inspect tiles</button><button id="shot">Toggle overview</button><output id="cell">Click a tile to inspect its collision.</output>';
    const events = new AbortController(), signal = events.signal;
    const output = document.querySelector<HTMLElement>('#cell')!;
    let painting = false;
    document.getElementById('mode')!.onclick = event => {
      painting = !painting; (event.currentTarget as HTMLElement).textContent = painting ? 'Paint / erase tiles' : 'Inspect tiles';
    };
    document.getElementById('shot')!.addEventListener('click', () => { overview = !overview; canvas.focus(); }, { signal });
    canvas.addEventListener('click', event => {
      const r = canvas.getBoundingClientRect(), [cx, cy] = director.state.position;
      const column = Math.floor((cx + ((event.clientX - r.left) / r.width - .5) * camera.width) / map.cellWidth);
      const row = Math.floor((cy + (.5 - (event.clientY - r.top) / r.height) * camera.height) / map.cellHeight);
      if (!map.contains(column, row)) return;
      if (painting) tileSet.paint(map, column, row, map.getCell(column, row) ? null : 'stone');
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
