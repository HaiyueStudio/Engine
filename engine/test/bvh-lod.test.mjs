import test from 'node:test';
import assert from 'node:assert/strict';
import { BvhLod3D } from '../dist/components.js';
import {
  BasicMaterial,
  Camera3D,
  CartesianTransform3D,
  Entity,
  Geometry3D,
  Mesh3D,
  SphericalTransform3D,
  World,
} from '../dist/index.js';
import { BvhLodSystem } from '../dist/experimental.js';

function geometry(scale) {
  return new Geometry3D({
    positions: new Float32Array([
      -scale, -scale, 0,
       scale, -scale, 0,
       0, scale, 0,
    ]),
  });
}

function createFixture() {
  const world = new World('BvhLodWorld');
  const cameraTransform = new CartesianTransform3D({ position: [0, 0, 5] });
  const camera = new Entity('Camera')
    .addComponent(new Camera3D({ far: 500 }))
    .addComponent(cameraTransform);
  world.addEntity(camera);

  const original = geometry(1);
  const high = geometry(1.1);
  const medium = geometry(0.8);
  const low = geometry(0.5);
  const originalMaterial = new BasicMaterial({ color: [1, 1, 1, 1] });
  const highMaterial = new BasicMaterial({ color: [0, 1, 0, 1] });
  const entity = new Entity('LOD Mesh')
    .addComponent(new CartesianTransform3D())
    .addComponent(new Mesh3D(original, originalMaterial));
  const lod = new BvhLod3D({
    bounds: { center: [0, 0, 0], radius: 1 },
    hysteresis: 0.1,
    levels: [
      { geometry: high, material: highMaterial, maxDistance: 10 },
      { geometry: medium, maxDistance: 30 },
      { geometry: low, maxDistance: Infinity },
    ],
  });
  entity.addComponent(lod);
  world.addEntity(entity);
  const system = new BvhLodSystem(camera, { leafSize: 1 });
  world.addSystem(system);
  return {
    world,
    cameraTransform,
    entity,
    mesh: entity.getComponent(Mesh3D),
    lod,
    system,
    resources: { original, high, medium, low, originalMaterial, highMaterial },
  };
}

test('BvhLod3D validates ordered levels and applies switch hysteresis', () => {
  const high = geometry(1);
  const low = geometry(0.5);
  assert.throws(() => new BvhLod3D({ levels: [] }), /at least one level/);
  assert.throws(() => new BvhLod3D({ levels: [{ geometry: high, maxDistance: 10 }] }), /final level/);
  assert.throws(() => new BvhLod3D({ levels: [
    { geometry: high, maxDistance: 20 },
    { geometry: low, maxDistance: 10 },
  ] }), /strictly increasing|final level/);

  const lod = new BvhLod3D({
    hysteresis: 0.1,
    levels: [
      { geometry: high, maxDistance: 10 },
      { geometry: low, maxDistance: Infinity },
    ],
  });
  assert.equal(lod.selectLevel(8), 0);
  assert.equal(lod.selectLevel(10.5, 0), 0);
  assert.equal(lod.selectLevel(11.1, 0), 1);
  assert.equal(lod.selectLevel(9.5, 1), 1);
  assert.equal(lod.selectLevel(8.9, 1), 0);
});

test('BvhLod3D applies hysteresis across adjacent boundaries for multi-level jumps', () => {
  const high = geometry(1);
  const medium = geometry(0.75);
  const low = geometry(0.5);
  const lod = new BvhLod3D({
    hysteresis: 0.1,
    levels: [
      { geometry: high, maxDistance: 10 },
      { geometry: medium, maxDistance: 30 },
      { geometry: low, maxDistance: Infinity },
    ],
  });

  assert.equal(lod.selectLevel(15, 2), 1, 'Low must advance to Medium even when High hysteresis is not crossed');
  assert.equal(lod.selectLevel(8, 2), 0, 'a distance beyond both adjacent hysteresis boundaries may advance to High');
  assert.equal(lod.selectLevel(31, 0), 1, 'High must fall to Medium before the Low hysteresis boundary is crossed');
  assert.equal(lod.selectLevel(34, 0), 2, 'a distance beyond both downgrade boundaries may fall to Low');
});

test('zero hysteresis uses inclusive distance boundaries independently of every previous level', () => {
  const lod = new BvhLod3D({hysteresis: 0, levels: [
    {geometry: geometry(1), maxDistance: 10},
    {geometry: geometry(.75), maxDistance: 30},
    {geometry: geometry(.5), maxDistance: Infinity},
  ]});
  for (const previous of [-1, 0, 1, 2]) {
    for (const [distance, expected] of [[0,0],[10,0],[10.000001,1],[30,1],[30.000001,2],[Infinity,2]]) {
      assert.equal(lod.selectLevel(distance, previous), expected, `distance ${distance}, previous ${previous}`);
    }
  }
});

test('BvhLodSystem selects view-local levels without mutating shared Mesh3D resources', () => {
  const fixture = createFixture();
  const { world, cameraTransform, mesh, system, resources } = fixture;

  world.update(0, 0);
  assert.equal(mesh.geometry, resources.original);
  assert.equal(mesh.material, resources.originalMaterial);
  assert.equal(system.getActiveLevel(fixture.entity), 0);
  assert.equal(system.stats.objectCount, 1);
  assert.equal(system.stats.candidateCount, 1);
  assert.equal(system.stats.rebuilt, true);
  assert.equal(system.stats.fullScanCount, 1);
  assert.equal(system.stats.updatedObjectCount, 1);

  cameraTransform.setPosition(0, 0, 20);
  world.update(1, 16);
  assert.equal(system.getActiveLevel(fixture.entity), 1);
  assert.equal(mesh.geometry, resources.original);
  assert.equal(mesh.material, resources.originalMaterial);
  assert.equal(system.stats.rebuilt, false, 'camera motion must not rebuild the object BVH');
  assert.equal(system.stats.updatedObjectCount, 0, 'camera-only motion does not revisit LOD object bounds');

  cameraTransform.setPosition(0, 0, 80);
  world.update(2, 16);
  assert.equal(mesh.geometry, resources.original);
  assert.equal(system.getActiveLevel(fixture.entity), 2);
  assert.equal(system.stats.candidateCount, 0);
});

test('BvhLodSystem incrementally refits object journals and clears selection on disable/destroy', () => {
  const fixture = createFixture();
  const { world, entity, mesh, lod, system, resources } = fixture;
  world.update(0, 0);

  entity.getComponent(CartesianTransform3D).setPosition(4, 0, 0);
  world.update(1, 16);
  assert.equal(system.stats.rebuilt, false);
  assert.equal(system.stats.updatedObjectCount, 1);
  assert.equal(system.stats.fullScanCount, 1, 'object motion consumes the transform journal without a scene scan');
  const refitCount = system.stats.refitCount;
  const rebuildCount = system.stats.rebuildCount;

  lod.setHysteresis(0.2);
  world.update(2, 16);
  assert.equal(system.stats.rebuilt, false);
  assert.equal(system.stats.rebuildCount, rebuildCount);
  assert.ok(system.stats.refitCount > refitCount);
  assert.equal(system.stats.fullScanCount, 1, 'LOD definition changes consume the component journal');

  lod.disabled = true;
  world.update(3, 16);
  assert.equal(mesh.geometry, resources.original);
  assert.equal(mesh.material, resources.originalMaterial);
  assert.equal(system.getActiveLevel(entity), -1);

  lod.disabled = false;
  world.update(4, 16);
  assert.notEqual(system.getActiveLevel(entity), -1);

  system.destroy();
  assert.equal(mesh.geometry, resources.original);
  assert.equal(mesh.material, resources.originalMaterial);
});

test('BVH candidate set remains local as scene object count grows', () => {
  const fixture = createFixture();
  const { world, system, lod, resources } = fixture;
  for (let i = 0; i < 128; i++) {
    const entity = new Entity(`Far LOD ${i}`)
      .addComponent(new CartesianTransform3D({ position: [200 + i * 8, 0, 0] }))
      .addComponent(new Mesh3D(resources.original, resources.originalMaterial))
      .addComponent(lod.clone());
    world.addEntity(entity);
  }
  world.update(0, 0);
  assert.equal(system.stats.objectCount, 129);
  assert.ok(system.stats.nodeCount > 1);
  assert.equal(system.stats.candidateCount, 1);
});

test('LOD selection never owns or restores user Mesh3D resource edits', () => {
  const fixture = createFixture();
  const { world, lod, mesh, resources } = fixture;
  world.update(0, 0);
  const replacementGeometry = geometry(2);
  const replacementMaterial = new BasicMaterial({ color: [0.2, 0.3, 0.4, 1] });
  mesh.geometry = replacementGeometry;
  mesh.material = replacementMaterial;

  world.update(1, 16);
  assert.equal(mesh.geometry, replacementGeometry);
  assert.equal(mesh.material, replacementMaterial);

  lod.disabled = true;
  world.update(2, 16);
  assert.equal(mesh.geometry, replacementGeometry);
  assert.equal(mesh.material, replacementMaterial);
});

test('cold BVH candidates select their initial level without inventing a fallback history', () => {
  for (const [distance, expected] of [[9.5, 0], [29.5, 1]]) {
    const f = createFixture();
    try {
      f.cameraTransform.setPosition(0, 0, distance + 1);
      f.world.update(0, 16);
      assert.equal(f.system.getActiveLevel(f.entity), expected, `initial surface distance ${distance}`);
      f.world.update(16, 16);
      assert.equal(f.system.getActiveLevel(f.entity), expected, 'a stationary camera must retain the initial exact choice');
    } finally { f.world.destroy(); }
  }
});

test('LOD revision and re-enable start a new exact selection instead of inheriting a synthetic fallback', () => {
  const f = createFixture();
  try {
    f.world.update(0, 16);
    f.cameraTransform.setPosition(0, 0, 10.5);
    f.world.update(16, 16);
    assert.equal(f.system.getActiveLevel(f.entity), 0);
    f.lod.setLevels(f.lod.levels);
    f.world.update(32, 16);
    assert.equal(f.system.getActiveLevel(f.entity), 0, 'new level definitions have no previous view selection');
    f.lod.disabled = true; f.world.update(48, 16);
    assert.equal(f.system.getActiveLevel(f.entity), -1);
    f.lod.disabled = false; f.world.update(64, 16);
    assert.equal(f.system.getActiveLevel(f.entity), 0);
    assert.equal(f.mesh.geometry, f.resources.original);
  } finally { f.world.destroy(); }
});

test('starting outside the BVH still establishes fallback history before a later approach', () => {
  const f = createFixture();
  try {
    for (const [frame, [z, expected]] of [[80, 2], [30.5, 2], [20, 1], [10.5, 1]].entries()) {
      f.cameraTransform.setPosition(0, 0, z); f.world.update(frame * 16, 16);
      assert.equal(f.system.getActiveLevel(f.entity), expected);
    }
  } finally { f.world.destroy(); }
});

test('a 361-object BVH follows spherical rotation and panning without rebuilding static bounds', () => {
  const f = createFixture(), transform = new SphericalTransform3D({radius: 42, phi: Math.PI * .26, theta: Math.PI * .17});
  const camera = new Entity('Orbit camera').addComponent(new Camera3D({far:500})).addComponent(transform);
  f.world.addEntity(camera); f.world.removeEntity(f.entity); f.system.setCameraEntity(camera);
  const objects = [];
  for (let z = 0; z < 19; z++) for (let x = 0; x < 19; x++) {
    const position = [(x - 9) * 4.2, 0, (z - 9) * 4.2], lod = f.lod.clone();
    const entity = new Entity(`LOD ${x}:${z}`).addComponent(new CartesianTransform3D({position}))
      .addComponent(new Mesh3D(f.resources.original, f.resources.originalMaterial)).addComponent(lod);
    f.world.addEntity(entity); objects.push({entity, position, lod, previous: -1});
  }
  const seen = new Set();
  try {
    for (let frame = 0; frame < 60; frame++) {
      const t = frame / 9;
      transform.setTarget(Math.sin(t) * 20, Math.cos(t * .7) * 12 - 8, Math.cos(t) * 20);
      transform.set(8 + (frame % 13) * 4, t, .4 + (frame % 7) * .08);
      f.world.update(frame * 16, 16);
      const eye = transform.eyePosition;
      for (const object of objects) {
        const distance = Math.max(0, Math.hypot(...object.position.map((v, i) => v - eye[i])) - 1);
        const expected = object.lod.selectLevel(distance, object.previous);
        assert.equal(f.system.getActiveLevel(object.entity), expected, `frame ${frame}: ${object.entity.name}`);
        object.previous = expected; seen.add(expected);
      }
      assert.equal(f.system.stats.fullScanCount, 1); assert.equal(f.system.stats.rebuildCount, 1);
      if (frame) assert.equal(f.system.stats.updatedObjectCount, 0, 'camera movement must not touch object activation bounds');
    }
    assert.deepEqual([...seen].sort(), [0, 1, 2]);
  } finally { f.world.destroy(); }
});
