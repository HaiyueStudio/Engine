import { riveBindingPath } from './bound-properties.mjs';

// The signed "MainScript" advances an artboard instance and draws it at
// (toLeft ? 0 : 300, 0). The candidate player presents a newly created
// animated child at its first pose before ticking its default machine.
export function planScriptDraw(programs, records, host, nodes, boards, context, candidate = false) {
  if (programs.get(host.fields.scriptAssetId ?? 0)?.kind !== 'draw-translated-artboard') return;
  const children = nodes.filter((n) => n.fields.parentId === host.componentIndex);
  const ab = children.find((n) => n.sourceName === 'ScriptInputArtboard' && n.fields.name === 'ab');
  const flag = children.find((n) => n.sourceName === 'ScriptInputBoolean' && n.fields.name === 'toLeft');
  if (!ab || !flag || children.length !== 2) return;
  const board = boards.get(ab.fields.artboardId);
  const start = records.findIndex((r) => r.visit.neutralObjectId === board);
  if (start < 0 || records[start].fields.originX || records[start].fields.originY) return;
  const staticTypes = new Set([
    'Node',
    'Shape',
    'Fill',
    'Stroke',
    'SolidColor',
    'Rectangle',
    'Ellipse',
    'LayoutComponentStyle', 'LinearAnimation','KeyedObject','KeyedProperty','KeyFrameDouble',
    'StateMachine','StateMachineLayer','EntryState','ExitState','AnyState','StateTransition','AnimationState',
  ]);
  for (let i = start + 1; i < records.length && records[i].visit.sourceName !== 'Artboard'; i++) {
    const row=records[i];
    if (!staticTypes.has(row.visit.sourceName)) return;
    if (row.visit.sourceName==='KeyedProperty' && ![13,14,15,16,17,18].includes(row.fields.propertyKey)) return;
  }
  const end=records.findIndex((r,i)=>i>start && r.visit.sourceName==='Artboard');
  const childRows=records.slice(start+1,end<0?records.length:end);
  const animated = childRows.some(r => r.visit.sourceName === 'LinearAnimation');
  if (animated && (!candidate || !childRows.filter(r => r.visit.sourceName === 'StateMachine')[records[start].fields.defaultStateMachineId])) return;
  const hostIndex = records.findIndex((r) => r.visit.neutralObjectId === host.sourceObjectId);
  const boardStart = records.findLastIndex((r) => r.visit.sourceName === 'Artboard' && r.index <= hostIndex);
  for (let i = boardStart + 1; i < records.length && records[i].visit.sourceName !== 'Artboard'; i++) {
    if (
      records[i].visit.sourceName === 'KeyedObject' &&
      [ab.componentIndex, flag.componentIndex].includes(records[i].fields.objectId)
    )
      return;
  }
  function bindings(n) {
    const i = records.findIndex((r) => r.visit.neutralObjectId === n.sourceObjectId),
      rows = [];
    for (let j = i + 1; records[j]?.visit.sourceName === 'DataBindContext'; j++) rows.push(records[j]);
    return rows;
  }
  const refs = bindings(flag);
  if (bindings(ab).length || refs.length > 1) return;
  if (!refs.length) return { board, animated, initial: Boolean(flag.fields.propertyValue) };
  const [row] = refs,
    f = row.fields,
    path = riveBindingPath(f.sourcePathIds);
  if (
    f.flags ||
    f.converterId !== undefined ||
    f.propertyKey !== 245 ||
    path.length !== 2 ||
    path[0] !== context?.modelId
  )
    return;
  const prop = context.properties[path[1]];
  if (prop?.sourceName !== 'ViewModelPropertyBoolean') return;
  return {
    board,
    animated,
    initial: context.values[prop.name] ?? false,
    property: prop.name,
    binding: row.visit.neutralObjectId,
  };
}

export function installDrawLayers(graph, draws) {
  for (const draw of draws) {
    if (!draw.binding) continue;
    graph.state ??= {
      format: 'haiyue-animation-state-machine@2',
      extension: 'org.haiyue.animation-state-machine@2',
      channels: [],
      clips: [],
      stateMachines: [{ id: 'script-drawing', inputs: [], layers: [] }],
    };
    const state = graph.state,
      machine = state.stateMachines[0],
      id = 'draw-' + draw.id,
      channel = id + '-position';
    let input = id;
    while (machine.inputs.some((i) => i.id === input)) input += '-';
    machine.inputs.push({ id: input, type: 'boolean', defaultValue: draw.initial });
    state.channels.push({
      id: channel,
      target: draw.target,
      path: 'transform.position',
      family: 'transform',
      policy: 'override',
      valueKind: 'vector',
      valueSize: 2,
      defaultValue: [draw.initial ? 0 : 300, 0],
    });
    const states = [],
      transitions = [
        { id: 'enter', from: '@entry', to: String(draw.initial), duration: 0, conditionGroups: [] },
      ];
    for (const value of [false, true]) {
      const clip = id + '-' + value,
        name = String(value);
      state.clips.push({
        id: clip,
        duration: 0,
        tracks: [{ id: clip, channel, keys: [{ time: 0, value: [value ? 0 : 300, 0] }] }],
      });
      states.push({ id: name, motion: { kind: 'clip', clip, playback: 'one-shot', speed: 1 } });
      const when = [[{ kind: 'input', input, comparator: 'equal', value }]];
      transitions.push({
        id: 'change-' + name,
        from: String(!value),
        to: name,
        conditionGroups: when,
        duration: 0,
      });
    }
    machine.layers.push({ id, order: machine.layers.length, states, transitions });
    (graph.modelLinks ??= []).push({
      binding: draw.binding,
      property: draw.property,
      target: machine.id + '/' + input,
    });
    (graph.mappedCallbacks ??= []).push({ id: draw.binding });
  }
}
