function unusedId(base, records) {
  const ids = new Set(records.map((record) => record.id));
  let id = base;
  for (let suffix = 1; ids.has(id); suffix++) id = base + '-' + suffix;
  return id;
}

// Scalar inputs controlled externally share the existing data -> state-input projection.
// Listener-owned inputs retain their persistent state inside the state machine.
export function addExternalStateInputs(data, graph) {
  if (!graph?.state) return data;
  const listenerOwned = new Set(
    (graph.interaction?.listeners ?? []).flatMap((listener) =>
      listener.actions
        .filter((action) => action.kind === 'state-input')
        .map((action) => JSON.stringify([action.machine, action.input])),
    ),
  );
  for (const [index, machine] of graph.state.stateMachines.entries()) {
    const inputs = machine.inputs.filter(
      (input) =>
        ['number', 'boolean'].includes(input.type) &&
        !listenerOwned.has(JSON.stringify([machine.id, input.id])) &&
        !data?.bindings.some(
          (b) => b.target === machine.id + '/' + input.id && ['value','modelSource','changed'].includes(b.targetPath?.[0]),
        ),
    );
    if (!inputs.length) continue;
    data ??= {
      format: 'haiyue-data-binding',
      version: 1,
      extension: 'org.haiyue.data-binding@1',
      enums: [],
      models: [],
      instances: [],
      bindings: [],
      converters: [],
      propertyGroups: [],
      components: [],
    };
    const model = unusedId('rive-state-scalar-model-' + index, data.models);
    const instance = unusedId('rive-state-scalar-inputs-' + index, data.instances);
    data.models.push({
      id: model,
      defaultInstance: instance,
      properties: inputs.map((input) => ({
        id: input.id,
        kind: input.type,
        defaultValue: input.defaultValue,
      })),
    });
    data.instances.push({
      id: instance,
      model,
      scope: 'default',
      values: Object.fromEntries(inputs.map((i) => [i.id, i.defaultValue])),
    });
    for (const [i, input] of inputs.entries()) {
      data.bindings.push({
        id: unusedId('rive-state-scalar-' + index + '-' + i, data.bindings),
        direction: 'read',
        source: { mode: 'explicit', instance, path: [input.id] },
        target: machine.id + '/' + input.id,
        targetPath: ['value'],
      });
    }
  }
  return data;
}
