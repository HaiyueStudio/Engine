// Serialized into the real example by the native verifier. No product hooks or
// private renderer declarations are exposed by the example or public package.
export function installBvhLodProbe({scene, camera, cameraTransform, lodSystem, lodEntities, geometries, CartesianTransform3D, Mesh3D, Camera3D, BvhLod3D}) {
  const records = new Map(), history = new Map(), bindings = new Set(), failures = [];
  let failureCount = 0;
  const collector = scene.render3DSystem._sceneCollector, select = collector._selectResources.bind(collector);
  collector._selectResources = (item, view, position) => {
    const selected = select(item, view, position);
    const p = item.entity.getComponent(CartesianTransform3D).position, eye = cameraTransform.eyePosition;
    const distance = Math.max(0, Math.hypot(eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]) - 1.1);
    const hysteresis = item.entity.getComponent(BvhLod3D).hysteresis;
    const revision = item.entity.getComponent(BvhLod3D).revision;
    const record = history.get(item.entityId), previous = record?.revision === revision ? record.level : undefined;
    // Independent oracle for strict distance and the original optional 12% band.
    let expected;
    if (!hysteresis || previous === undefined) expected = distance <= 18 ? 0 : distance <= 34 ? 1 : 2;
    else if (previous === 0) expected = distance <= 20.16 ? 0 : distance <= 38.08 ? 1 : 2;
    else if (previous === 1) expected = distance < 15.84 ? 0 : distance <= 38.08 ? 1 : 2;
    else expected = distance < 15.84 ? 0 : distance < 29.92 ? 1 : 2;
    history.set(item.entityId, {level:expected, revision});
    const row = {expected, level: selected.level, distance, geometry: selected.geometry.id};
    records.set(item.entityId, row);
    if (selected.level !== expected || selected.geometry !== geometries[expected]
      || position.some((v, i) => Math.abs(v - eye[i]) > .0001)) {
      failureCount++;
      if (failures.length < 16) failures.push({...row, entity: item.entity.name, camera: [...position], eye: [...eye]});
    }
    return selected;
  };
  const prototype = GPURenderPassEncoder.prototype, vertex = prototype.setVertexBuffer, buffers = new WeakMap();
  prototype.setVertexBuffer = function(slot, buffer, ...args) {
    if (slot === 0) buffers.set(this, buffer);
    return vertex.call(this, slot, buffer, ...args);
  };
  for (const name of ['draw', 'drawIndexed', 'drawIndirect', 'drawIndexedIndirect']) {
    const original = prototype[name];
    prototype[name] = function(...args) {
      const buffer = buffers.get(this);
      if (buffer) bindings.add(buffer.size);
      return original.apply(this, args);
    };
  }
  window.bvhLodProbe = {
    clearBindings() { bindings.clear(); },
    snapshot() {
      const rows = lodEntities.map(entity => ({
        id: entity.id, name: entity.name,
        position: [...entity.getComponent(CartesianTransform3D).position],
        observer: lodSystem.getActiveLevel(entity), ...records.get(entity.id),
        baseMeshUnchanged: entity.getComponent(Mesh3D).geometry === geometries[2],
      }));
      const panel = document.querySelector('#panel').getBoundingClientRect();
      return {
        eye: [...cameraTransform.eyePosition], stats: {...lodSystem.stats}, rows, failureCount, failures,
        hysteresis: lodEntities[0].getComponent(BvhLod3D).hysteresis,
        matrix: [...scene.world.frameData.getCamera3D(camera, camera.getComponent(Camera3D)).viewProjectionMatrix],
        projection: [...camera.getComponent(Camera3D).projectionMatrix],
        positionBytes: geometries.map(geometry => geometry.positions.byteLength), bindings: [...bindings],
        panel: {left: panel.left, right: panel.right, top: panel.top, bottom: panel.bottom},
        hud: ['high-count', 'medium-count', 'low-count'].map(id => Number(document.getElementById(id).textContent)),
        nearestDistance: Number(document.getElementById('nearest-distance').textContent),
      };
    },
  };
}
