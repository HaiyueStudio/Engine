// The official WASM returns changed state names without a layer index. Each
// name must have a unique layer owner. Never infer ambiguous or "unknown" names.
export function observableLayers(objects, boardName, machineName) {
  const value = (o,n) => o.properties.find(p => p.source.name === n);
  let onBoard = false, onMachine = false, layer;
  let animations = [], layers = [];
  for (const o of objects) {
    const type = o.source.name;
    if (type === 'Artboard') {
      if (onBoard) break;
      onBoard = value(o,'name')?.stringValue === boardName;
    }
    if (!onBoard) continue;
    if (type === 'LinearAnimation') animations.push(value(o,'name')?.stringValue);
    if (type === 'StateMachine') onMachine = value(o,'name')?.stringValue === machineName;
    if (!onMachine) continue;
    if (type === 'StateMachineLayer') { layer = {names:[], entryCount:0}; layers.push(layer); }
    if (!layer) continue;
    if (type === 'EntryState') layer.entryCount++;
    if (type === 'AnimationState') layer.names.push(animations[value(o,'animationId')?.numberValue]);
    if (o.source.lineage.includes('LayerState') && !['EntryState','AnyState','ExitState','AnimationState'].includes(type))
      return undefined;
  }
  if (layers.length < 2 || layers.some(l => l.entryCount !== 1 || !l.names.length)) return undefined;
  const owners = new Map();
  for (const [index,l] of layers.entries()) for (const name of l.names) {
    if (!name || ['entry','any','exit','unknown'].includes(name) || owners.has(name) && owners.get(name) !== index)
      return undefined;
    owners.set(name,index);
  }
  return layers.map(l => [...new Set(l.names)]);
}

export function observeLayerChanges(layers) {
  // StateMachineLayerInstance initializes at its own EntryState. Every
  // following non-entry state must be supplied by an actual WASM change.
  const active = layers.map(() => 'entry');
  let valid = true;
  return changes => {
    for (const name of changes) {
      const index = layers.findIndex(names => names.includes(name));
      if (index < 0) { valid = false; break; }
      active[index] = name;
    }
    return valid ? [...active] : undefined;
  };
}
