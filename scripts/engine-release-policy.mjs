export function createEngineSlowChecks(plan) {
  if (!['smoke', 'full'].includes(plan.tier) || plan.targets.some(target => !target.startsWith('example:'))) {
    throw new Error('Engine release requires an Engine example plan with smoke/full tier.');
  }
  return [
    ['run', 'verify:engine-render'],
    ['run', plan.tier === 'full' ? 'verify:ambient-occlusion:performance' : 'verify:ambient-occlusion:performance:smoke'],
    ['run', 'verify:shader-language-stage14'],
    ...(plan.targets.length ? [['run', 'build:target', '--', ...plan.targets]] : []),
    ['run', 'benchmark'],
  ];
}
export function useQualifiedAoDriver(tier, args, platform, driver) {
  if (!driver) return false;
  if (driver !== 'llvm' || platform !== 'linux' || tier !== 'full') {
    throw new Error('The hosted LLVM AO driver requires the Linux full gate.');
  }
  return args.length === 2 && args[0] === 'run' && args[1] === 'verify:ambient-occlusion:performance';
}

export function validateEngineEntryBudget(size, maximum) {
  if (!Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(maximum) || maximum <= 0) throw new Error('Invalid Engine entry byte measurement/budget.');
  if (size > maximum) throw new Error(`Engine entry ${size}B exceeds ${maximum}B`);
}

// Logical paths from the former Studio-wide structural checks.
export function includesGatePath(path, scope = 'studio') {
  if (!['engine', 'studio'].includes(scope)) throw new Error(`Unknown gate scope: ${scope}`);
  return scope === 'studio' || !['ui', 'editor', 'AnimationEditor', 'voxelEditor', 'games'].includes(path.split('/')[0]);
}

export function selectEngineRenderTargets(manifest) {
  return manifest.entries.filter(entry => ['smoke', 'full'].includes(entry.ci) && (
    entry.screenshot?.required
    || entry.capabilities.includes('ktx2-volume')
    || entry.capabilities.includes('render-pipeline')
    || entry.capabilities.includes('gui')
    || entry.capabilities.includes('2d')
  ));
}
