// Lower authored linear keyframe values to additive HYA layers. Each signed value is the
// difference of two nonnegative weights, so the public mixer also supports negative coordinates.
const floatMax = 3.4028234663852886e38;
const axes = [
  { name: 'x', property: 13, joystickKey: 299, index: 0 },
  { name: 'y', property: 14, joystickKey: 300, index: 1 },
];

export function lowerBoundTimeline(source, records, hierarchy, selection, referenceRuntime, sdkTarget) {
  if (!source?.entries.length || !source.entries.every((b) => b.kind !== 'string' && b.kind !== 'color' && b.kind !== 'boolean' && b.owner.visit.sourceName === 'KeyFrameDouble' && b.key === 70))
    return null;
  const animations = [];
  let animation, target, curve;
  for (const record of records) {
    const kind = record.visit.sourceName,
      f = record.fields;
    if (kind === 'LinearAnimation') {
      animation = { fields: f, curves: [] };
      animations.push(animation);
      target = undefined;
      curve = undefined;
    } else if (kind === 'KeyedObject') {
      target = f.objectId;
      curve = undefined;
    } else if (kind === 'KeyedProperty' && animation) {
      curve = { target, key: f.propertyKey, keys: [] };
      animation.curves.push(curve);
    } else if (kind === 'KeyFrameDouble' && curve) curve.keys.push(record);
  }
  const activeStates = records.filter((r) => r.visit.sourceName === 'AnimationState');
  if (
    activeStates.length !== 1 ||
    records.filter((r) => r.visit.sourceName === 'StateMachine').length !== 1 ||
    records.filter((r) => r.visit.sourceName === 'StateTransition').length !== 1
  )
    return null;
  const driver = animations[activeStates[0].fields.animationId ?? 0];
  if (!driver || (selection?.animation && selection.animation !== driver.fields.name)) return null;
  const bySlot = new Map(hierarchy.entries.map((n) => [n.componentIndex, n]));
  const specs = [];
  const handled = new Set();
  for (const joystick of hierarchy.entries.filter((n) => n.sourceName === 'Joystick'))
    for (const axis of axes) {
      const f = joystick.fields,
        driven = animations[f[axis.name + 'Id']];
      if (!driven) continue;
      const control = driver.curves.find(
        (c) => c.target === joystick.componentIndex && c.key === axis.joystickKey,
      );
      const handle = bySlot.get(f.handleSourceId);
      const inverted = Boolean((f.joystickFlags ?? 0) & (1 << axis.index));
      const normalized = (v) => Math.min(1, Math.max(0, ((inverted ? -v : v) + 1) / 2));
      let weights, duration, port;
      if (control) {
        duration = (driver.fields.duration ?? 60) / (driver.fields.fps ?? 60);
        if (
          !(duration > 0) ||
          control.keys.length !== 2 ||
          (control.keys[0].fields.frame ?? 0) !== 0 ||
          control.keys[1].fields.frame !== (driver.fields.duration ?? 60) ||
          control.keys[0].fields.interpolationType !== 1
        )
          return null;
        weights = control.keys.map((k) => normalized(k.fields.value ?? 0));
      } else if (handle) {
        const dimension = axis.index ? 'height' : 'width',
          suffix = axis.name.toUpperCase();
        const length = f[dimension] ?? 100,
          origin = f['origin' + suffix] ?? 0.5,
          offset = f['pos' + suffix] ?? 0;
        if (!(length > 0)) return null;
        port = {
          id: 'handle-' + handle.componentIndex + '-' + axis.name,
          handle: handle.componentIndex, axis:axis.name, rootSpace:handle.fields.parentId === 0 && f.parentId === 0,
          value: handle.fields[axis.name] ?? 0,
          left: offset - length * origin,
          length,
          inverted,
        };
        duration = 1;
        weights = [0, 1];
      } else {
        duration = 1;
        weights = [normalized(f[axis.name] ?? 0), normalized(f[axis.name] ?? 0)];
      }
      for (const c of driven.curves) {
        const position = axes.find((a) => a.property === c.key),
          node = bySlot.get(c.target);
        if (
          !position ||
          !node?.transformTarget ||
          c.keys.length !== 2 ||
          (c.keys[0].fields.frame ?? 0) !== 0 ||
          c.keys[1].fields.frame !== (driven.fields.duration ?? 60) ||
          c.keys[0].fields.interpolationType !== 1
        )
          return null;
        const endpoints = c.keys.map((k) => source.entries.find((b) => b.owner === k));
        if (endpoints.some((e) => !e) || endpoints.some((e) => handled.has(e))) return null;
        for (const e of endpoints) handled.add(e);
        specs.push({
          node: node.objectId,
          axis: position.index,
          endpoints,
          weights,
          duration,
          port,
          playback: ['one-shot', 'loop', 'ping-pong'][driver.fields.loopValue ?? 0],
        });
      }
    }
  if (!specs.length || handled.size !== source.entries.length || specs.some((s) => !s.playback)) return null;
  // This projection replaces the whole position. Both axes must have exactly one author.
  const nodes = [...new Set(specs.map((s) => s.node))];
  if (
    nodes.some((id) =>
      axes.some((a) => specs.filter((s) => s.node === id && s.axis === a.index).length !== 1),
    )
  )
    return null;
  const machine = records.find(r => r.visit.sourceName === 'StateMachine').fields.name || 'bound-motion',
    inputs = [],
    layers = [],
    clips = [];
  const channels = nodes.map((target) => ({
    id: target + '-position',
    target,
    path: 'transform.position',
    family: 'transform',
    valueKind: 'vector',
    valueSize: 2,
    policy: 'additive',
    defaultValue: [0, 0],
  }));
  const vm = source.document.instances[0];
  function addInput(id, property, operations, initial) {
    if (inputs.some((i) => i.id === id)) return;
    inputs.push({ id, type: 'number', defaultValue: initial });
    source.document.converters.push({ id, version: 1, operations });
    source.bind('bind-' + id, property, machine + '/' + id, ['value'], id);
  }
  for (const s of specs) {
    const frozen = referenceRuntime === '2.40.0';
    if (sdkTarget === 'candidate' && s.port && !inputs.some(i => i.id === s.port.id)) {
      const p = s.port, u = Math.max(0, Math.min(1, (p.value - p.left) / p.length));
      inputs.push({ id:p.id, type:'number', defaultValue:p.inverted ? 1 - u : u });
    } else if (s.port && !inputs.some((i) => i.id === s.port.id)) {
      const p = s.port;
      if (p.id in vm.values) return null;
      vm.values[p.id] = p.value;
      source.document.models[0].properties.push({ id: p.id, kind: 'number', defaultValue: p.value });
      addInput(
        p.id,
        p.id,
        [
          {
            op: 'range-map',
            input: [p.left, p.left + p.length],
            output: p.inverted ? [1, 0] : [0, 1],
            clamp: true,
          },
        ],
        0,
      );
    }
    // WebGL2 2.40 plays the serialized key values. Later runtimes evaluate their view-model bindings.
    if (frozen) {
      const id = 'axis-' + layers.length;
      const [start, end] = s.endpoints.map(e => e.owner.fields.value ?? 0);
      const keys = s.weights.map((weight, i) => {
        const value = [0, 0];
        value[s.axis] = start + weight * (end - start);
        return { time: i * s.duration, value, ...(i === 0 ? { interpolation: { kind: 'linear' } } : {}) };
      });
      clips.push({ id, duration:s.duration, tracks:[{ id, channel:s.node + '-position', keys }] });
      const motion = { kind:'clip', clip:id, playback:s.playback, ...(s.port ? { timeRemapInput:s.port.id } : {}) };
      layers.push({ id, order:layers.length, mode:'additive', states:[{ id:'playing', motion }],
        transitions:[{ id:'enter', from:'@entry', to:'playing', duration:0, conditionGroups:[] }] });
      continue;
    }
    for (const [index, e] of s.endpoints.entries())
      for (const sign of [1, -1]) {
        const id = 'basis-' + layers.length,
          input = e.record.visit.neutralObjectId + (sign > 0 ? '-positive' : '-negative');
        const ops =
          sign > 0
            ? []
            : [
                {
                  op: 'formula',
                  tokens: [
                    { kind: 'input', value: 'value' },
                    { kind: 'value', value: -1 },
                    { kind: 'operator', value: '*' },
                  ],
                },
              ];
        ops.push({ op: 'range-map', input: [0, floatMax], output: [0, 1], clamp: true });
        addInput(input, e.property, ops, Math.max(0, sign * vm.values[e.property]) / floatMax);
        const keys = s.weights.map((w, i) => {
          const value = [0, 0];
          value[s.axis] = (index ? w : 1 - w) * sign * floatMax;
          return { time: i * s.duration, value, ...(i === 0 ? { interpolation: { kind: 'linear' } } : {}) };
        });
        clips.push({ id, duration: s.duration, tracks: [{ id, channel: s.node + '-position', keys }] });
        const motion = {
          kind: 'clip',
          clip: id,
          playback: s.playback,
          ...(s.port ? { timeRemapInput: s.port.id } : {}),
        };
        layers.push({
          id,
          order: layers.length,
          mode: 'additive',
          weightInput: input,
          states: [{ id: 'playing', motion }],
          transitions: [{ id: 'enter', from: '@entry', to: 'playing', duration: 0, conditionGroups: [] }],
        });
      }
  }
  return { animationName: driver.fields.name, ports: specs.flatMap(s => s.port && s.port.rootSpace ? [s.port] : []), state: {
    format: 'haiyue-animation-state-machine@2',
    extension: 'org.haiyue.animation-state-machine@2',
    stateMachines: [{ id: machine, inputs, layers }],
    channels,
    clips,
  } };
}
