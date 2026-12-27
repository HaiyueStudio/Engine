import {eventIdentity} from '../../test/fixtures/event-audio.mjs';
import { workloadSteps } from '../oracle/workload-steps.mjs';
import { importFrozenRiv } from '../../dist/import/index.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, copyFile, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, dirname, join } from 'node:path';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../../dist/convert/index.js';
import { convert, readRiv, sha256 } from '../conversion.mjs';
import { prepareBrowser, stageReference } from '../p0/browser-kit.mjs';
import { makeTextPaintWitness } from './text-paint-witness.mjs';
import {variantPaintOwners,collectionPaintPartitions} from './paint-order.mjs';
import { nestedPaintWitness } from './nested-paint-witness.mjs';
import { imageOrderOwners, passiveImageInput } from './image-order-witness.mjs';
import { observableLayers } from './layer-state-observation.mjs';
import { readFrozenRiv } from '../../dist/import/read-riv.js';
import { RIVE_IMPORT_HARD_LIMITS } from '../../dist/import/index.js';
import { authoredControl, labels, numericSelection } from '../../test/fixtures/authored-control.mjs';
import { signalPanel } from '../../test/fixtures/signal-panel.mjs';
import {pointerAlignment} from '../../test/fixtures/pointer-alignment.mjs';
import {scopedMachine,timedChildInput} from '../../test/fixtures/scoped-machine.mjs';
import { liveList } from '../../test/fixtures/live-list.mjs';
import {editableField} from '../../test/fixtures/editable-field.mjs';
import {drawRulesFixture,animatedMasksFixture} from '../../test/fixtures/draw-rules.mjs';
import {longIK} from '../../test/fixtures/long-ik.mjs';
import {overlappingChain} from '../../test/fixtures/overlapping-chain.mjs';
import {texturedMesh,slicedImage} from '../../test/fixtures/textured-mesh.mjs';
import { strokeEffect, missingInterpolationMethod } from '../../test/fixtures/stroke-effects.mjs';
import {weightedPath} from '../../test/fixtures/weighted-path.mjs';
import { spatialMotion, dualAxisMotion, paintMotion } from '../../test/fixtures/spatial-motion.mjs';
import { boneChain } from '../../test/fixtures/bone-chain.mjs';
import { stateBlend } from '../../test/fixtures/state-blends.mjs';
import { signedControl } from '../../test/fixtures/live-script.mjs';
import { compareCase, firstFrameTraceDifference } from './results.mjs';
import { formatPaintProbe, paintProbe, shapeEdgeProbe, textProbe } from '../../test/fixtures/paint-probe.mjs';
import { classifyRgba,inspectFidelity } from '../p2/fidelity.mjs';
import { compareRiveRgba } from '../oracle/rive-oracle-channel-contract.mjs';

const here = dirname(fileURLToPath(import.meta.url)),
  tool = resolve(here, '../..');
const args = process.argv.slice(2);
const p2 = args.includes('--p2'),
  usePreview = args.includes('--preview');
const compareReference = args.includes('--compare-2.57.1');
const canvasReference = args.includes('--compare-canvas');
const gpuReference = args.includes('--compare-webgpu');
const requestShared = args.includes('--shared-target');
const isolated = args.includes('--isolated-target');
if ([canvasReference, gpuReference, compareReference].filter(Boolean).length > 1 || (canvasReference || gpuReference) && !p2)
  throw Error('Select one alternate P2 diagnostic reference');
if (compareReference && !p2) throw Error('Alternate reference is diagnostic only');
const [referenceRoot, engine, filter] = args.filter(
  (a) => !['--p2', '--preview', '--compare-2.57.1', '--compare-canvas', '--compare-webgpu', '--shared-target','--isolated-target'].includes(a),
);
const inventoryDetails = filter === 'inventory-details';
const compareAtlas = filter === 'inventory-atlas';
const fixedSurface = filter === 'inventory-fixed-surface';
const normalPresentation = p2 && usePreview && !fixedSurface && !compareAtlas && !inventoryDetails &&
  !compareReference && !canvasReference && !gpuReference;
if ((requestShared || isolated) && (!normalPresentation || requestShared && isolated))
  throw Error('Select one presentation mode for the frozen P2 preview reference');
// Rive keeps its renderer alive across both player mounts. Let the HYA host
// independently own a target for the same lifetime; isolated mounts remain reproducible.
const sharedTarget = normalPresentation && !isolated;
const insetFeather = filter === 'feather-inset';
if (insetFeather && (!p2 || !usePreview)) throw Error('Inset feather probes require --p2 --preview');
if ((compareAtlas || fixedSurface) && (!usePreview || !p2 || compareReference || canvasReference || gpuReference))
  throw Error('Inventory atlas comparison requires the default P2 preview');
if (inventoryDetails && (!p2 || !usePreview || compareReference || canvasReference || gpuReference))
  throw Error('Inventory details require the default --p2 --preview reference');
if (usePreview && !p2) throw Error('The P1 baseline only uses the published SDK');
if (!referenceRoot || !engine) throw Error('Supply the frozen rive-runtime and Engine checkouts');
const { runChromeWebGpuFixture } = await import(
  pathToFileURL(resolve(engine, 'scripts/webgpu-gate/chrome-runner.mjs'))
);
const corpus = JSON.parse(await readFile(join(tool, 'test/corpus.json')));
const plan = JSON.parse(await readFile(join(tool, 'scripts/oracle/workload-plan.json')));
const artifacts = join(tool, 'artifacts');
await mkdir(artifacts, { recursive: true });
const root = await mkdtemp(join(artifacts, 'p1-staging-')),
  report = {
    ...(normalPresentation && {sdkPresentation: sharedTarget ? 'shared render target per case' : 'isolated render target per replay'}),
    created: new Date().toISOString(),
    scope: fixedSurface ? 'Inventory independent backing surface diagnostic' : compareAtlas ? 'Inventory paired backing surface diagnostic' : inventoryDetails ? 'Inventory three-viewport diagnostic only' : compareReference || canvasReference || gpuReference
      ? 'Alternate reference diagnostic'
      : p2
        ? 'Single-device P2 fidelity'
        : 'Single-device P1 diagnostic',
    cases: [],
  };
const output = join(artifacts, (inventoryDetails ? 'inventory-details-' : p2 ? 'p2-' : 'p1-') + Date.now() + '-' + randomUUID().slice(0,8) + '.json');
const flush = () => writeFile(output, JSON.stringify(report, null, 2) + '\n');
try {
  const preview = usePreview
    ? await (await import('../p2/player-preview.mjs')).buildPlayerPreview(engine, root)
    : undefined;
  Object.assign(
    report,
    await prepareBrowser(root, resolve(engine), canvasReference ? 'canvas-2.40.0' : gpuReference ? 'webgpu-2.57.1' : compareReference ? '2.57.1' : '2.40.0', preview),
  );
  for (const [from, to] of [
    ['p0/official.mjs', 'official.mjs'], ['p0/load-file.mjs', 'load-file.mjs'],
    ['p1/browser.mjs', 'browser.mjs'],
    ['p2/render-panels.mjs', 'render-panels.mjs'],
    ['p1/render-observation.mjs', 'render-observation.mjs'],
    ['p1/resource-observation.mjs', 'resource-observation.mjs'],
    ['p1/paint-order.mjs', 'paint-order.mjs'],
    ['p1/paint-order.html', 'paint-order.html'],
    ['p1/image-order-probe.mjs', 'image-order-probe.mjs'],
    ['p1/layer-state-observation.mjs', 'layer-state-observation.mjs'],
  ])
    await copyFile(join(tool, 'scripts', from), join(root, to));
  await writeFile(
    join(root, 'index.html'),
    '<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./browser.mjs"></script>',
  );
  const assets = [];
  if(filter==='event-identity') for(const mode of ['missing','single','group'])
    assets.push({id:'event-identity-'+mode,selection:{artboard:'Identity',stateMachine:'Identity'},
      bytes:eventIdentity(mode),properties:[],license:'MIT',fidelityProbe:true,replays:2,
      steps:[0,.016,.016,.016].map((dt,i)=>({id:String(i),viewport:[64,64],dpr:1,dt}))});
  if(filter?.startsWith('model-binding-') || filter?.startsWith('model-index-')) {
    const mutations=(path,value)=>({actions:[{id:'write-'+path,kind:'data-mutation',payload:{path,value}}]});
    const timing=[{dt:0},{dt:.05},{dt:.05},{dt:.1},{dt:.12},{dt:.4},{dt:.5}];
    for(const [name,file,artboard,steps] of [
      ['source','bidirectional_precedence','source_first',[{},mutations('x',111),mutations('y',222),{}]],
      ['target','bidirectional_precedence','target_first',[{},mutations('x',111),mutations('y',222),{}]],
      ['nested','transition_duration_bind_nested','Manual Grid',timing.map((s,i)=>i===2?{...s,...mutations('icon1.delay',400)}:s)],
      ['timing','transition_duration_bind_list','List Grid',timing],
      ['change','transition_self_comparator_test','main',[{},mutations('num',1),{changeList:'add'},{},{changeList:'remove'},{}]],
      ['increment','trigger_fires_single_change','main',[{},{modelTrigger:'tri'},{},{modelTrigger:'tri'},{}]],
      ['cascade','listener_view_model','main',[{},{modelTrigger:'tri'},{},{modelTrigger:'tri'},{}]],
      ['event','vm_listener_fire_event','Artboard',[{},{modelTrigger:'go'},{},{modelTrigger:'go'},{}]],
      ['watch','trigger_based_listeners','main',[{},{modelTrigger:'vm1/tri1'},{},{modelTrigger:'vm1/tri2'},{}]],
      ['stateful','bidirectional_stateful_property','Main',[{},mutations('boundNum',150),{},mutations('outerBool',true),{dt:.2}]]
    ]) {
      const bytes=execFileSync('git',['-c','safe.directory='+resolve(referenceRoot).replaceAll('\\','/'),'show','3e488f07:tests/unit_tests/assets/'+file+'.riv'],{cwd:resolve(referenceRoot),maxBuffer:16000000});
      if(filter.startsWith('model-index-')) {
        if(!['timing','nested'].includes(name)) continue;
        const flags=readFrozenRiv(bytes,RIVE_IMPORT_HARD_LIMITS,{}).objects.flatMap(o=>o.properties)
          .filter(p=>p.source.name==='drawableFlags' && p.numberValue===1);
        assert.equal(flags.length,2);
        for(const p of flags) bytes[p.valueOffset]=0;
        if(name==='timing') {
          const group=Buffer.from(bytes);
          const targets=readFrozenRiv(group,RIVE_IMPORT_HARD_LIMITS,{}).objects.flatMap(o=>o.properties)
            .filter(p=>p.source.name==='converterId' && p.numberValue===3);
          assert.equal(targets.length,2);
          group[targets.at(-1).valueOffset]=1;
          assets.push({id:'model-index-formatted',indexProbe:true,bytes:group,license:'NOASSERTION',properties:[],fidelityProbe:true,
            selection:{artboard,stateMachine:'State Machine 1'},replays:2,listName:'listProperty',
            steps:[{},{dt:.2},{listEdit:'swap'},{}].map((step,i)=>({
              id:String(i),viewport:[320,320],dpr:1,dt:.016,actions:[],values:{},...step}))});
        }
        assets.push({id:'model-index-'+name,bytes,license:'NOASSERTION',properties:[],fidelityProbe:true,
          selection:{artboard,stateMachine:'State Machine 1'},replays:2,listName:'listProperty',
          steps:[{},{dt:.2},...(name==='timing'?[{listEdit:'swap'},{}]:[])].map((step,i)=>({
            id:String(i),viewport:[320,320],dpr:1,dt:.016,actions:[],values:{},...step}))});
        continue;
      }
      assets.push({id:'model-binding-'+name,bindingProbe:true,...(name==='change' && {modelList:'lis'}),...(name==='watch' && {modelStrings:['vm1/str1','vm1/str2']}),bytes,license:'NOASSERTION',properties:[],fidelityProbe:true,
        selection:{artboard,stateMachine:'State Machine 1'},replays:2,
        steps:steps.map((step,i)=>({id:String(i),viewport:[320,320],dpr:1,dt:.016,actions:[],values:{},...step}))});
    }
  }
  for (const [id, prefix] of [
    ['authored', 'Inventory'],
    ['renamed', 'renamed-417'],
  ]) {
    const n = labels(prefix),
      selection = { artboard: n.board, animation: n.animations[0], stateMachine: n.machine };
    assets.push({
      id,
      selection,
      bytes: authoredControl(n),
      license: 'MIT',
      properties: [n.property],
      steps: controlSteps(n.property, 48),
      replays: 1,
    });
  }
  const independent = signalPanel();
  assert.equal(sha256(independent), 'ccf3281104a6978f85ba39135e31b68e1cd49d518d92780e91987c7583f77454');
  assets.push({
    id: 'signal-panel',
    ...(p2 ? {paintProbe:true} : {}),
    selection: { artboard: 'Signal deck', stateMachine: 'Console logic', animation: 'Travel' },
    bytes: independent,
    license: 'MIT',
    properties: ['brightness'],
    steps: controlSteps('brightness', 56).map(step => {
      if (!Object.hasOwn(step.values, 'brightness')) return step;
      return {...step,values:{},actions:[{id:step.id,kind:'data-mutation',
        payload:{operation:'set',path:'brightness',value:step.values.brightness}}]};
    }),
    replays: 1,
  });
  if (p2) {
    if (filter==='timed-child') for(const numeric of [false,true]) assets.push({id:filter+(numeric?'-number':'-bool'),selection:{artboard:'Parent',stateMachine:'Play'},bytes:timedChildInput(numeric),
      properties:[],license:'MIT',paintProbe:true,fidelityProbe:true,replays:2,
      steps:[0,.125,.125,.125,.125,.125,.125,.125,.125,.25].map((dt,i)=>({id:'tick-'+i,dt,viewport:[96,40],dpr:1}))});
    if (filter==='format-paint') for (const kind of ['open','gradient','clips']) assets.push({
      id:'format-paint-'+kind, selection:{artboard:'Format paint'}, bytes:formatPaintProbe(kind),
      license:'MIT',paintProbe:true,fidelityProbe:true,properties:[],replays:2,
      steps:[0,.25].map((dt,i)=>({id:'sample-'+i,dt,viewport:[96,96],dpr:1})),
    });
    if (filter==='editable-field' || filter==='editable-password') assets.push({id:filter,selection:{artboard:'Editor',stateMachine:'Input'},bytes:editableField(filter==='editable-password'),properties:[],license:'MIT',paintProbe:true,fidelityProbe:true,replays:2,
      steps:[0,.016].map((dt,i)=>({id:'text-'+i,dt,viewport:[96,48],dpr:1}))});
    if(filter==='glyph-opacity') assets.push({id:filter,selection:{artboard:'Text probe',stateMachine:'Fade'},bytes:textProbe(false,{modifiers:'opacity'}),
      properties:[],license:'MIT',paintProbe:true,fidelityProbe:true,replays:2,steps:[0,.25,.25,.25,.25].map((dt,i)=>({id:'opacity-'+i,dt,viewport:[96,96],dpr:1}))});
    if (['glyph-transform','glyph-path','glyph-curve'].includes(filter)) assets.push({id:filter,selection:{artboard:'Text probe'},bytes:textProbe(false,{modifiers:filter==='glyph-path'?'path':filter==='glyph-curve'?'curve':true}),
      properties:[],license:'MIT',paintProbe:true,fidelityProbe:true,replays:2,
      steps:[0,.016].map((dt,i)=>({id:'text-'+i,dt,viewport:[96,96],dpr:1}))});
    if (filter==='animated-masks') assets.push({id:filter,selection:{artboard:'Masks',stateMachine:'Slide'},bytes:animatedMasksFixture(),
      properties:[],license:'MIT',paintProbe:true,fidelityProbe:true,replays:2,
      steps:[0,.25,.25,.25,.25].map((dt,i)=>({id:'mask-'+i,dt,viewport:[64,48],dpr:1}))});
    if (filter==='draw-rules') assets.push({id:filter,selection:{artboard:'Stack',stateMachine:'StackMachine'},bytes:drawRulesFixture(),
      properties:[],license:'MIT',paintProbe:true,fidelityProbe:true,replays:2,
      steps:[0,.25,.125,.25,.125,.125].map((dt,i)=>({id:'order-'+i,dt,viewport:[64,48],dpr:1}))});
    if (filter==='event-routing') for (const [nested,child] of [[true,false],[false,false],[true,true],[false,true]]) {
      const file=nested?'nested_event_test':'target_event';
      const steps=nested ? [null,'pointer-down',null,'pointer-up','pointer-down',null] : [.1,.5,.5,.016];
      assets.push({id:'event-routing-'+file+(child?'-child':''),selection:nested?{artboard:child?'Nested':'Main',stateMachine:'NestedState Machine 1'}:{artboard:child?'abb':'main',stateMachine:'State Machine 1'},
        bytes:execFileSync('git',['-c','safe.directory='+resolve(referenceRoot).replaceAll('\\','/'),'-C',referenceRoot,'show','621f2a2e295f79a52c5fcf8c617327803f28d3c7:tests/unit_tests/assets/'+file+'.riv']),
        properties:[],license:'MIT',paintProbe:true,fidelityProbe:true,replays:2,observeEventRouting:true,
        steps:steps.map((value,i)=>({id:'advance-'+i,dt:nested?1/60:value,viewport:nested?(child?[160,80]:[500,500]):(child?[500,500]:[914,735]),dpr:1,
          ...(typeof value==='string'&&{input:[{kind:value,point:child?[62,33]:[250,100],pointerId:1,button:0,consumed:false}]})}))});
    }
    if(filter==='paint-mix')for(const mode of [15,21,16,17,18,19,20,22,23,25,26,27,28])assets.push({
      id:filter+'-'+mode,selection:{artboard:'Guide',stateMachine:'Pose'},bytes:paintMotion(mode),
      license:'MIT',paintProbe:true,fidelityProbe:true,properties:[],replays:2,
      steps:Array.from({length:5},(_,i)=>({id:'move-'+i,dt:i ? .25 : 0,viewport:[96,96],dpr:1}))});
    if(filter==='dual-axis'||filter==='dual-collision')assets.push({id:filter,selection:{artboard:'Guide',stateMachine:'Pose'},
      bytes:dualAxisMotion(filter==='dual-collision'),license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
      steps:Array.from({length:9},(_,i)=>({id:'axis-'+i,dt:i ? .125 : 0,viewport:[96,96],dpr:1}))});
    if(filter==='spatial-motion')for(const follow of [false,true])assets.push({
      id:'spatial-motion-'+(follow?'follow':'distance'),selection:{artboard:'Guide',stateMachine:'Pose'},
      bytes:spatialMotion(follow),license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
      steps:Array.from({length:9},(_,i)=>({id:'move-'+i,dt:i ? .125 : 0,viewport:[96,96],dpr:1}))});
    if(filter?.startsWith('rig-motion')){
      const steps=Array.from({length:61},(_,frame)=>frame===0?0:1/60);
      for(const [id,count,options] of [['three',3,{}],['four-inverted',4,{invert:true}],['six-partial',6,{strength:.55}]]){
        assets.push({id:'rig-motion-'+id,selection:{artboard:'Rig',stateMachine:'Pose'},bytes:longIK(count,options),
          paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],license:'MIT',replays:2,
          steps:steps.map((dt,i)=>({id:'target-'+i,dt,viewport:[192,192],dpr:1}))});
      }
      for(const kind of ['vertex','vertex-skinned'])assets.push({id:'rig-motion-'+kind,selection:{artboard:'Mesh',stateMachine:'Pose'},
        bytes:texturedMesh(kind),paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],license:'MIT',replays:2,
        steps:steps.map((dt,i)=>({id:'vertex-'+i,dt,viewport:[64,64],dpr:1}))});
    }
    if(filter==='percent-layout'||filter==='grid-layout')assets.push({id:filter,selection:{artboard:'Panel',stateMachine:'Pose'},
      bytes:(await import('../../test/fixtures/flow-probe.mjs'))[filter==='grid-layout'?'gridProbe':'percentProbe'](),license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
      steps:[0,.25,.25,.25,.25].map((dt,i)=>({id:'move-'+i,dt,viewport:[200,80],dpr:1}))});
    if(filter==='mesh-space')for(const kind of ['sliced','cross-parent'])assets.push({id:'mesh-space-'+kind,selection:{artboard:'Mesh',stateMachine:'Pose'},
      bytes:kind==='sliced'?slicedImage():texturedMesh(kind),license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
      steps:[0,.25,.25,.25,.25].map((dt,i)=>({id:'move-'+i,dt,viewport:[64,64],dpr:1}))});
    if(filter==='textured-mesh'||filter==='rig-coverage') for(const kind of ['indexed','diagonal','skinned'])assets.push({id:'textured-mesh-'+kind,selection:{artboard:'Mesh',stateMachine:'Pose'},
      bytes:texturedMesh(kind),license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
      steps:[0,.25,.25,.25,.25].map((dt,i)=>({id:'move-'+i,dt,viewport:[64,64],dpr:1}))});
    if(filter==='scripted-grid'){
      const bytes=execFileSync('git',['-c','safe.directory='+resolve(referenceRoot).replaceAll('\\','/'),'-C',referenceRoot,'show',
        '621f2a2e295f79a52c5fcf8c617327803f28d3c7:tests/unit_tests/assets/script_layout_test.riv']);
      assets.push({id:filter,selection:{artboard:'LayoutScript',stateMachine:'State Machine 1'},bytes,
        license:'MIT',paintProbe:true,fidelityProbe:true,properties:['Rows','Columns'],replays:2,
        steps:[[5,5,0],[3,7,0],[1,1,0],[6,2,0],[6,2,.25],[6,2,.5],[6,2,.5],[6,2,.5]].map(([rows,columns,dt],i)=>({id:'grid-'+i,dt,viewport:[200,200],dpr:1,
          values:{Rows:rows,Columns:columns}}))});
    }
    if(filter==='scripted-interpolator-fallback') {
      const source=execFileSync('git',['-c','safe.directory='+resolve(referenceRoot).replaceAll('\\','/'),'-C',referenceRoot,'show',
        '621f2a2e295f79a52c5fcf8c617327803f28d3c7:tests/unit_tests/assets/reuse_path_in_effect.riv']);
      const asset=readFrozenRiv(source,RIVE_IMPORT_HARD_LIMITS,{}).objects.find(o=>o.source.name==='FileAssetContents');
      const contents=Object.fromEntries(asset.properties.filter(p=>['bytes','signature'].includes(p.source.name)).map(p=>[p.source.name,p.rawBytes]));
      assets.push({id:filter,selection:{artboard:'Motion',stateMachine:'Move'},bytes:missingInterpolationMethod(contents),
        license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
        steps:[0,.25,.25,.25, .25].map((dt,i)=>({id:'move-'+i,dt,viewport:[96,32],dpr:1}))});
    }
    if(filter==='scripted-flip'){
      const bytes=execFileSync('git',['-c','safe.directory='+resolve(referenceRoot).replaceAll('\\','/'),'-C',referenceRoot,'show',
        '621f2a2e295f79a52c5fcf8c617327803f28d3c7:tests/unit_tests/assets/reuse_path_in_effect.riv']);
      assets.push({id:filter,selection:{artboard:'Artboard',stateMachine:'State Machine 1'},bytes,
        license:'MIT',paintProbe:true,fidelityProbe:true,properties:[],replays:2,
        steps:[0,.25,.25].map((dt,i)=>({id:'path-'+i,dt,viewport:[160,160],dpr:1}))});
    }
    if(filter==='scripted-dash'){
      const bytes=execFileSync('git',['-c','safe.directory='+resolve(referenceRoot).replaceAll('\\','/'),'-C',referenceRoot,'show',
        '621f2a2e295f79a52c5fcf8c617327803f28d3c7:tests/unit_tests/assets/script_path_effects_test.riv']);
      const objects=readFrozenRiv(bytes,RIVE_IMPORT_HARD_LIMITS,{}).objects;
      const signed=objects.flatMap((o,i)=>o.source.name==='ScriptAsset'?[{
        name:o.properties.find(p=>p.source.name==='name').stringValue,
        bytes:objects[i+1].properties.find(p=>p.source.name==='bytes').rawBytes,
        signature:objects[i+1].properties.find(p=>p.source.name==='signature')?.rawBytes}]:[]);
      assets.push({id:filter,selection:{artboard:'Strokes',stateMachine:'Line'},bytes:strokeEffect('dash',signed),
        license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
        steps:[0,.25,.25,.25,.25].map((dt,i)=>({id:'width-'+i,dt,viewport:[96,32],dpr:1}))});
    }
    if (filter === 'stroke-effects' || filter==='rig-coverage') for (const kind of ['trim','dash']) {
      assets.push({id:'stroke-effects-'+kind,selection:{artboard:'Strokes',stateMachine:'Line'},
        bytes:strokeEffect(kind),license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
        steps:[0,.25,.25,.25,.25].map((dt,i)=>({id:'width-'+i,dt,viewport:[96,32],dpr:1}))});
    }
    if (filter==='numeric-selection-scoped') assets.push({
      id:filter,selection:{artboard:'List',stateMachine:'List choice'},bytes:numericSelection(true),
      license:'MIT',paintProbe:true,fidelityProbe:true,properties:['selected'],replays:2,
      steps:[0,1,-7.25,0,-7.25,1].map((selected,i)=>({id:'select-'+i,dt:1/60,viewport:[128,64],dpr:1,values:{selected}}))});
    if (filter==='numeric-selection') assets.push({
      id:'numeric-selection',selection:{artboard:'Row',stateMachine:'Choose'},bytes:numericSelection(),
      license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:['selected','index'],replays:2,
      steps:[{},{selected:1},{index:-7.25},{selected:-7.25},{selected:1048576,index:1048576},{index:0}]
        .map((values,i)=>({id:'write-'+i,dt:1/60,viewport:[64,64],dpr:1,values}))});
    if (filter === 'weighted-path') for (const kind of ['roots','chain','curve']) assets.push({id:kind==='roots'?'weighted-path':'weighted-path-'+kind,selection:{artboard:'Skin',stateMachine:'Pose'},
      bytes:weightedPath(kind==='chain',kind==='curve'),license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
      steps:[0,.25,.25,.25,.25].map((dt,i)=>({id:'stretch-'+i,dt,viewport:[96,96],dpr:1}))});
    if (filter === 'bone-ik' || filter==='bone-ik-overlap' || filter==='rig-coverage') for (const kind of filter==='bone-ik-overlap'?['overlap']:['single','double','reverse','partial','shared','shared-reversed','shared-ancestor','shared-tip','overlap'])
      assets.push({id:'bone-ik-'+kind,selection:{artboard:'Rig',stateMachine:'Pose'},bytes:kind==='overlap'?overlappingChain():boneChain(kind),
        license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
        steps:[0,.25,.25,.25,.25].map((dt,i)=>({id:'target-'+i,dt,viewport:[96,96],dpr:1}))});
    if (filter === 'bone-chain') assets.push({id:'bone-chain',selection:{artboard:'Rig',stateMachine:'Pose'},
      bytes:boneChain(),license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
      steps:[0,.25,.25,.25,.25].map((dt,i)=>({id:'pose-'+i,dt,viewport:[96,96],dpr:1}))});
    if (filter === 'event-mix') for (const id of ['event-mix','event-mix-zero']) {
      assets.push({id,selection:{artboard:'Stage',stateMachine:'Pose'},bytes:stateBlend(id),
        license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,observeEventRouting:true,properties:[],replays:2,
        steps:[0,0,.125,.125,.125,.125,0,.125,.125,0].map((dt,i)=>({id:'mix-'+i,dt,viewport:[96,32],dpr:1,
          ...((i===1 || i===6) && {actions:[{id:'switch-'+i,kind:'data-mutation',payload:{operation:'set',path:'stateMachine.axis',value:i===1?100:0}}]})}))});
    }
    if (filter === 'state-blends') for (const kind of ['direct','1d','1d-reset','reverse','model-direct','model-1d']) {
      const sequence = kind==='reverse' ? [[0,0],[100,.125],[100,.125],[100,.1],[0,.05],[0,.1]] :
        [[0,0],[100,1/60],[50,1/60],[25,1/60],[-10,1/60],[110,1/60],[0,1/60]];
      assets.push({id:'state-blends-'+kind,selection:{artboard:'Stage',stateMachine:'Pose'},bytes:stateBlend(kind),
        license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:kind.startsWith('model-')?['weight']:[],replays:2,
        steps:sequence.map(([value,dt],i)=>({id:'pose-'+i,dt,viewport:[96,32],dpr:1,
          ...(kind.startsWith('model-') ? {values:{weight:value}} :
            {actions:[{id:'axis-'+i,kind:'data-mutation',payload:{operation:'set',path:'stateMachine.axis',value}}]})}))});
    }
    if (filter === 'state-blends') {
      assets.push({id:'state-blends-nested-ports',selection:{artboard:'Parent',stateMachine:'Controller'},
        bytes:stateBlend('nested'),license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:[],replays:2,
        steps:[null,'pointer-down',null,'pointer-up',null,'pointer-down',null,'pointer-up'].map((kind,i)=>({
          id:'route-'+i,dt:1/60,viewport:[96,32],dpr:1,
          ...(kind && {input:[{kind,point:[24,16],pointerId:1,button:0,consumed:false}]})}))});
      const path = 'tests/unit_tests/assets/runtime_nested_inputs.riv';
      const bytes = execFileSync('git',['-c','safe.directory='+resolve(referenceRoot).replaceAll('\\','/'),'-C',referenceRoot,
        'show','621f2a2e295f79a52c5fcf8c617327803f28d3c7:'+path]);
      assets.push({id:'state-blends-nested-inputs',selection:{artboard:'MainArtboard',stateMachine:'MainStateMachine'},
        bytes,license:'MIT',paintProbe:true,fidelityProbe:true,properties:[],replays:2,
        steps:[null,[48,100],[100,100],[10,10],[100,100]].map((point,i)=>({id:'nested-'+i,dt:1/60,viewport:[200,200],dpr:1,
          ...(point && {input:[{kind:'pointer-move',point,pointerId:1,button:0,consumed:false}]})}))});
    }
    if(filter==='flow-width')for(const resize of [false,true])assets.push({
      id:resize?'flow-width-resize':'flow-width',selection:{artboard:'Panel'},bytes:(await import('../../test/fixtures/flow-probe.mjs')).flowProbe(resize),
      license:'MIT',paintProbe:true,fidelityProbe:true,oneDrawable:true,properties:['Width'],replays:2,
      steps:[32,64,12,32].map((Width,i)=>({id:'width-'+i,dt:1/60,viewport:[200,80],dpr:1,values:{Width}})),
    });
    if (filter === 'pointer-alignment') for (const relative of [false,true]) assets.push({
      id:'pointer-alignment-'+(relative?'offset':'absolute'), selection:{artboard:'Stage',stateMachine:'Live'},
      bytes:pointerAlignment(relative),license:'MIT',paintProbe:true,fidelityProbe:true,properties:[],replays:1,
      steps:[null,['pointer-down',14,12],['pointer-move',25,22],['pointer-move',41,37],['pointer-up',41,37]].map((e,i)=>({
        id:'pointer-'+i,dt:1/60,viewport:[96,96],dpr:1,...(e && {input:[{kind:e[0],point:e.slice(1),pointerId:1,button:0,consumed:false}]})})),
    });
    if (['scoped-machine','ancestor-enum','ancestor-copy'].includes(filter)) assets.push({id:filter,selection:{artboard:'Pair',stateMachine:'Pair machine'},
      bytes:scopedMachine(filter !== 'scoped-machine',filter === 'ancestor-copy'), license:'MIT',paintProbe:true,fidelityProbe:true,properties:[],replays:1,
      steps:[null,['pointer-down',52],['pointer-up',52],['pointer-down',10],['pointer-up',10]].map((e,i)=>({
        id:'scope-'+i,dt:1/60,viewport:[96,40],dpr:1,...(e && {input:[{kind:e[0],point:[e[1],14],pointerId:1,button:0,consumed:false}]})})),
    });
    if (filter === 'boolean-write-chain') {
      for (const [suffix, converter] of [['even', 1], ['odd', 2]]) {
        const steps = [null, ['pointer-down',52], ['pointer-up',52], ['pointer-down',10], ['pointer-up',10]];
        assets.push({id:filter+'-'+suffix, selection:{artboard:'Pair',stateMachine:'Pair machine'},
          bytes:scopedMachine(false,false,undefined,converter), properties:[], license:'MIT',
          paintProbe:true, fidelityProbe:true, replays:2, steps:steps.map((e,i)=>({
            id:'write-'+i, dt:1/60, viewport:[96,40], dpr:1,
            ...(e && {input:[{kind:e[0],point:[e[1],14],pointerId:1,button:0,consumed:false}]})
          }))});
      }
    }
    if (filter === 'model-listener') assets.push({id:'model-listener', selection:{artboard:'Stage',stateMachine:'Live'},
      bytes:signedControl(referenceRoot,'model-listener'),license:'MIT',paintProbe:true,fidelityProbe:true,properties:[],replays:1,
      steps:[null,'pointer-move','pointer-down',null,'pointer-up',null].map((kind,i)=>({id:'event-'+i,dt:1/60,
        viewport:[96,96],dpr:1,...(kind && {input:[{kind,point:[32,25],pointerId:1,button:0,consumed:false}]})})),
    });
    if (filter === 'list-hit') {
      const events = [null,'swap', ['pointer-down',5], ['pointer-up',5], 'remove', ['pointer-down',15],
        ['pointer-up',15], 'insert', ['pointer-down',15], ['pointer-up',15], 'replace', ['pointer-down',5], ['pointer-up',5],
        ['pointer-down',5],'swap',['pointer-move',15],['pointer-up',15],'remove','insert'];
      for (const rotated of [false,true]) assets.push({id:rotated?'list-hit-rotated':'list-hit',selection:{artboard:'Stage',stateMachine:'Live'},bytes:liveList([0,1],true,rotated),
        license:'MIT',paintProbe:true,fidelityProbe:true,properties:[],replays:1,observeListValues:true,
        steps:events.map((event,i)=>({id:'hit-'+i,dt:1/60,viewport:[60,60],dpr:1,
          ...(typeof event==='string' && {listEdit:event}),
          ...(Array.isArray(event) && {input:[{kind:event[0],point:[event[1],rotated?8:5],pointerId:1,button:0,consumed:false}]})}))});
    }
    if (filter === 'dynamic-list') for (const [rotated,clipped,rack] of [[false,false,false],[false,true,false],[true,true,false],[false,true,true],[false,true,'points']]) {
      const actions = [null,'create','change','swap',['pointer-down',5],['pointer-up',5],'remove-new','create'];
      assets.push({id:rack === 'points'?'dynamic-list-meter-gap':rack?'dynamic-list-meters':rotated?'dynamic-list-rotated':clipped?'dynamic-list-clipped':'dynamic-list-overlap',selection:{artboard:rack?'Meter rack':'Stage',stateMachine:'Live'},
        bytes:liveList([0,1],true,rotated,true,clipped,rack),...(rack && {listName:'meters',itemModel:'Meter'}),license:'MIT',properties:['picked'],listCapacity:3,
        paintProbe:true,fidelityProbe:true,replays:1,observeListValues:true,
        steps:actions.map((action,i)=>({id:'row-'+i,dt:1/60,viewport:[60,60],dpr:1,
          ...(typeof action==='string' && {listEdit:action}),
          ...(Array.isArray(action) && {input:[{kind:action[0],point:[action[1],5],pointerId:1,button:0,consumed:false}]})}))});
    }
    if (filter === 'list-mutations') assets.push({
      id:'list-mutations', selection:{artboard:'Stage'}, bytes:liveList(), license:'MIT',
      paintProbe:true, fidelityProbe:true, properties:[], replays:1,
      steps:[null,'swap','replace','remove','insert'].map((listEdit,i)=>({id:'list-'+i,listEdit,dt:1/60,viewport:[60,60],dpr:1})),
    });
    if (filter==='live-callbacks'||filter==='draw-motion') for (const variant of (filter==='draw-motion'?['draw-motion']:usePreview?['predicate','pointer-a','pointer-b','draw','enum']:['predicate','draw','enum'])) {
      const kind = variant.split('-')[0], points=variant==='pointer-b'?[26,58,69]:[12,44,76];
      const steps = Array.from({length:7},(_,i)=>{
        const step = {id:'step-'+i,dt:1/60,viewport:[96,96],dpr:1};
        if (variant==='draw-motion') step.dt=[1,2,0,3,1,2,1][i]/60;
        if (kind==='draw') {
          step.viewport=[400,96];
          if ([2,4,6].includes(i)) step.actions=[{id:'toLeft',kind:'data-mutation',payload:{operation:'set',path:'toLeft',value:i!==4}}];
        }
        if ([1,3,5].includes(i) && kind==='pointer')
          step.input=[{kind:'pointer-move',point:[points[(i-1)/2],25],pointerId:1,consumed:false}];
        if (kind==='predicate' && (i===2||i===4)) {
          const path=i===2?'timelineBool':'anyStateBool';
          step.actions=[{id:path,kind:'data-mutation',payload:{operation:'set',path,value:true}}];
        }
        if (kind==='enum' && (i===2||i===4))
          step.actions=[{id:'mode',kind:'data-mutation',payload:{operation:'set',path:'mode',value:i/2}}];
        return step;
      });
      assets.push({id:'live-callbacks-'+variant,selection:{artboard:'Stage',stateMachine:'Live'},
        bytes:signedControl(referenceRoot,variant==='draw-motion'?variant:kind),license:'MIT',paintProbe:true,fidelityProbe:true,steps,properties:[],replays:1});
    }
    const writes=(label,ink)=>Object.entries({label,ink}).map(([path,value])=>({id:path,kind:'data-mutation',payload:{operation:'set',path,value}}));
    for(const secondRun of [false,true])assets.push({id:secondRun?'direct-bindings-runs':'direct-bindings',selection:{artboard:'Text probe'},bytes:textProbe(false,{bindings:true,secondRun}),license:'MIT',
      paintProbe:true,fidelityProbe:true,properties:[],replays:1,steps:[
        {id:'default',dt:0,viewport:[96,96],dpr:1},
        {id:'write',dt:1/60,viewport:[96,96],dpr:1,actions:writes('AAAA',[0,1,0,1])},
        {id:'clear',dt:1/60,viewport:[96,96],dpr:2,actions:writes('',[1,0,0,1])},
        {id:'restore',dt:1/60,viewport:[96,96],dpr:1,actions:writes('AA',[64/255,64/255,64/255,1])},
      ]});
    // The machine and a separately selected clip share a shape. Seeking the clip
    // must not rewind the active machine layer's independently advancing time.
    const clockNames = labels('clock-probe');
    for (const independentTarget of [false, true]) assets.push({
      id: independentTarget ? 'probe-clocks-disjoint' : 'probe-clocks',
      fidelityProbe: true,
      separateTimeline: true,
      bytes: authoredControl(clockNames, {
        independentTarget,
        overlap: true,
        // Keep the independently animated pad in view and overlapping the actor.
        ...(independentTarget && { positions: [16, 48, 18] }),
      }),
      // Both opaque objects cover this pixel at each sampled time. Its red channel
      // identifies the top object in the reference framebuffer independently of GPU batches.
      orderWitness:{x:20,y:16,colors:[
        {red:255,name:clockNames.actor},{red:51,name:clockNames.pad},
      ]},
      license: 'MIT',
      properties: [clockNames.property],
      replays: 2,
      selection: {
        artboard: clockNames.board,
        stateMachine: clockNames.machine,
        animation: clockNames.animations[2],
      },
      steps: [
        { id: 'entry', dt: 0 },
        { id: 'running', dt: 0.25 },
        {
          id: 'linear-seek',
          dt: 0,
          actions: [{ id: 'seek-clip', kind: 'seek', payload: { timeMicros: 750000 } }],
        },
        { id: 'continue', dt: 0.25 },
      ].map((step) => ({ ...step, viewport: [96, 96], dpr: 1, values: {} })),
    });
    const probes = [
      ['probe-shape-triangle','Shape edges',shapeEdgeProbe('Triangle'),'c275fc83fb236e1f3540270a4b54670f68cc732567167066bacdeb0716a1f988'],
      ['probe-shape-polygon','Shape edges',shapeEdgeProbe('Polygon'),'9e3e423803360c2f9c23e3bf46df6aa2d8d6177e11bed1a3746562f3efcab185'],
      ['probe-shape-star','Shape edges',shapeEdgeProbe('Star'),'c7629d971f715ca331d7ded131958cddce5f55005b2e94ce1a3db11321c1a7ca'],
      ['probe-feather-clockwise', 'Paint probe', paintProbe(true,48,undefined,2),
        '71b4f4b0f1da11d0fd7030fdef17711d4f45f02e88b4556f09f722ddb83fc75c'],
      ['probe-feather-outer-clockwise', 'Paint probe', paintProbe('outer',48,undefined,2),
        '801003e6f3417218f263067377f5e1e7be2a29cf70973521ed1f8207336bbb56'],
      ['probe-background-overlap', 'Text probe', textProbe(true,{translucent:true,overlap:true}),
        'f3b2d19616ef8b7129134847b6aaf4fba92418a7cad1cf14476fccfbbf556ef8'],
      [
        'probe-gradient',
        'Paint probe',
        paintProbe(false),
        'b0a29e4382f8f3baa59085ea2d71a836e877c76095664787defd505bf7fde4bd',
      ],
      [
        'probe-feather',
        'Paint probe',
        paintProbe(true),
        '942fb936d62ed37750d81f8ffb58864c0c1fdcf3952812ec2d2c89664df2852c',
      ],
      [
        'probe-feather-outer',
        'Paint probe',
        paintProbe('outer'),
        '7cccacdde7b4af490baba703307e959244133f683b627ff9ea06775fba0b3228',
      ],
      [
        'probe-overflow',
        'Paint probe',
        paintProbe(false, 102),
        'beac413aab03bfb1a888bdbf5f9720d9b0fd3dafff7e8af2ae5d0bc456f798d0',
      ],
      [
        'probe-overflow-visible',
        'Paint probe',
        paintProbe(false, 102, false),
        '97d93dad3232e2e6ee0891fc51ff588521a1c6a4f8647662719dd1c77435e9f9',
      ],
      [
        'probe-glyph',
        'Text probe',
        textProbe(false),
        'e452e8ab0ebfd0327f3ff200d607647e6e4283010503c49136bd0f8d07778d7d',
      ],
      [
        'probe-background',
        'Text probe',
        textProbe(true),
        'e38a01d4c9b1b7c634ecc6675eb510f1cd105bbe3004047570c282d1c952720a',
      ],
    ];
    for (const [id, artboard, bytes, digest] of probes) {
      assert.equal(sha256(bytes), digest);
      assets.push({
        id,
        fidelityProbe: true,
        paintProbe: true,
        oneDrawable: artboard === 'Paint probe' || artboard === 'Shape edges',
        selection: { artboard },
        bytes,
        license: 'MIT',
        properties: [],
        replays: 1,
        steps: [
          [1, 96, 96],
          [2, 96, 96],
          [3, 80, 128],
        ].map(([dpr, w, h]) => ({ id: 'dpr-' + dpr, dt: 0, viewport: [w, h], dpr, values: {} })),
      });
    }
  }
  for (const a of corpus) {
    const bytes = await readRiv(join(resolve(referenceRoot), 'tests', a.source.split('/tests/')[1]));
    assert.equal(sha256(bytes), a.sha256);
    const raw = await readFile(join(tool, 'scripts/oracle/workloads', a.id + '.json')),
      scenario = JSON.parse(raw);
    if (filter==='scalar-item-size' && a.id==='official-inventory-demo-v2') {
      // LoadItem reads its enclosing item model and must be exercised through the mounted inventory.
      const steps=[1,0,1].flatMap((value,i)=>[
        {id:'select-'+i,actions:[{id:'size-'+i,kind:'data-mutation',payload:{path:'itemSizeProperty',value}}]},
        {id:'hold-'+i,actions:[]},
      ]).map(step=>({...step,viewport:[128,128],dpr:1,dt:1/60}));
      assets.push({...a,id:filter+'-ItemDrag',bytes,selection:{artboard:'ItemDrag',stateMachine:'Motion'},
        properties:[],steps,replays:2,fidelityProbe:true,observeRowLayout:true});
    }
    if (filter==='scalar-icon-light' && a.id==='official-inventory-demo-v2') {
      for(const board of ['Icon Weapon','Icon Shield','Icon Tool','Icon QuickUse']) {
        const sequence=[0,1,2,3,0].flatMap((value,i)=>[
          {id:'set-'+i,dt:1/60,values:{iconLight:value}},{id:'settle-'+i,dt:1/3}
        ]);
        assets.push({...a,id:filter+'-'+board.replaceAll(' ','-'),bytes,
          selection:{artboard:board,stateMachine:'State Machine 1'},properties:['iconLight'],replays:2,
          fidelityProbe:true,steps:sequence.map(step=>({...step,viewport:[64,64],dpr:1,actions:[]}))});
      }
    }
    assets.push({
      ...a,
      bytes,
      steps: workloadSteps(scenario),
      initialResources: scenario.initialResources,
      properties: [],
      scenarioSha256: sha256(raw),
      replays: scenario.replayCount,
    });
  }
  for (const { bytes, license, ...asset } of assets) {
    if (
      filter &&
      !asset.id.includes(filter) &&
      !(['scalar-police-new','scalar-police-states','police-portraits'].includes(filter) && asset.id==='official-game-menu-ad-police-files') &&
      !(['inventory-storage','inventory-mounted','inventory-slot-states','scalar-medical-edits','scalar-slot-size','scalar-glyph-edits','scalar-disabled-edits'].includes(filter) && asset.id==='official-inventory-demo-v2') &&
      !(['scalar-collections','scalar-row-edits'].includes(filter) && ['official-game-menu-ad-police-files','official-inventory-demo-v2'].includes(asset.id)) &&
      !(filter==='rig-coverage' && /^(?:stroke-effects|textured-mesh|bone-ik)-/.test(asset.id)) &&
      !((inventoryDetails || compareAtlas || fixedSurface) && asset.id === 'official-inventory-demo-v2') &&
      !(filter === 'paint-probes' && asset.paintProbe && asset.id.startsWith('probe-') && !asset.id.startsWith('probe-overflow')) &&
      !(filter === 'text-coverage' && asset.id.startsWith('probe-') && asset.selection.artboard === 'Text probe') &&
      !(filter === 'drawing-coverage' && asset.paintProbe && ['Signal deck','Text probe','Shape edges'].includes(asset.selection.artboard)) &&
      !(filter === 'feather-coverage' && (asset.id.startsWith('probe-feather') || asset.id === 'probe-gradient')) &&
      !(insetFeather && asset.id.startsWith('probe-feather')) &&
      !(filter === 'controls' && !asset.scenarioSha256 && !asset.fidelityProbe)
    )
      continue;
    if (inventoryDetails) {
      // Keep raw RGBA only for the first three distinct viewports. The full
      // acceptance run remains independent and retains every step and replay.
      asset.steps = asset.steps.slice(0,3);
      asset.replays = 1;
      asset.paintProbe = true;
    }
    if (['scalar-row-edits','scalar-medical-edits','scalar-slot-size','scalar-glyph-edits','scalar-police-new','scalar-disabled-edits'].includes(filter)) {
      const badge=filter==='scalar-police-new';
      const glyph=filter==='scalar-glyph-edits';
      const disabled=filter==='scalar-disabled-edits';
      const size=filter==='scalar-slot-size';
      const medical=filter==='scalar-medical-edits';
      const police=asset.id==='official-game-menu-ad-police-files';
      asset.scalarProbe=police?{listPath:['List property'],fields:{index:'number',hover:'boolean',NEW_tag:'boolean'}}:
        disabled ? {listPath:['propertyOfItemGrid','itemList'],fields:{isDeactivate:'boolean'}} :
        glyph ? {listPath:['propertyOfItemGrid','itemList'],fields:{'propertyOfCategoryIcon/enumProperty':'enum'}} :
        size ? {listPath:['propertyOfBackpackHealth','medicalList'],fields:{itemSize:'enum'}} :
        medical ? {listPath:['propertyOfBackpackHealth','medicalList'],fields:{isBoxTransparent:'boolean',isAddOn:'boolean'}} :
        {listPath:['propertyOfEquipment','weaponList'],fields:{isAddOn:'boolean',isHover:'boolean'}};
      const property=size?'itemSize':disabled?'isDeactivate':badge?'NEW_tag':police?'index':glyph?'propertyOfCategoryIcon/enumProperty':medical?'isBoxTransparent':'isAddOn';
      asset.scalarProbe.property=property;
      const edits=[{row:0,field:property,value:size?0:(badge || disabled)?true:police?97:glyph?6:false},{swap:true},
        {retained:true,field:property,value:size?1:badge?false:police?98:glyph?7:false},{retained:true,field:property,restore:true},{swap:true}];
      const last=asset.steps.at(-1);
      asset.steps.push(...edits.map((scalarEdit,i)=>({id:'edit-'+i,scalarEdit,
        viewport:last.viewport,dpr:last.dpr,dt:last.dt,actions:[]})));
      asset.scalarProbe.workload='two-row-edit-v1';
    }
    if (filter==='scalar-police-states' || filter==='police-portraits') {
      asset.observeRowLayout = true;
      asset.scalarProbe={listPath:['List property'],fields:{index:'number',click_open:'boolean',hover:'boolean',NEW_tag:'boolean'}};
      const pointer=kind=>({kind:'pointer-'+kind,point:[200,367],button:0,pointerId:1,consumed:false});
      const row=(field,value)=>({scalarEdit:{row:0,field,value}});
      asset.steps=[
        ['idle',{}], ['hover',row('hover',true)], ['hover-settled',{dt:.3}], ['unhover',row('hover',false)],
        ['select',{values:{is_selected_index:1}}], ['selected',{dt:.3}], ['open',row('click_open',true)],
        ['open-settled',{dt:.5}], ['swap',{scalarEdit:{swap:true}}], ['close-moved',{scalarEdit:{retained:true,field:'click_open',value:false}}],
        ['swap-back',{scalarEdit:{swap:true}}], ['deselect',{values:{is_selected_index:0}}], ['idle-again',{dt:.5}],
        ['click-first',{input:['move','down','up'].map(pointer)}], ['settle-click',{dt:.3}]
      ].map(([id,op])=>({id,viewport:[1080,1080],dpr:1,dt:1/60,actions:[],...op}));
      if (filter==='police-portraits') {
        asset.steps=asset.steps.slice(0,8);
        const base={viewport:[1080,1080],dpr:1,dt:0,actions:[]};
        asset.steps.push(...[
          {id:'replace-portrait',portraitEdit:1},{id:'move-portrait',scalarEdit:{swap:true}},
          {id:'clear-moved-portrait',portraitEdit:-1},{id:'restore-portrait',portraitEdit:8},
          {id:'return-row',scalarEdit:{swap:true}},
        ].map(s=>({...base,...s})));
      }
    }
    if (['inventory-mounted','inventory-storage','inventory-slot-states'].includes(filter)) {
      // Author coordinates use a 1920 x 1080 artboard, shown here at half scale.
      const input = (kind,x,y) => ({input:[{kind:'pointer-'+kind,point:[x/2,y/2],pointerId:1,button:0,consumed:false}]});
      const row = (field,value) => ({scalarEdit:{row:0,field,value}});
      const storage = filter === 'inventory-storage';
      const mounted = storage || filter === 'inventory-mounted';
      asset.slotProbe = ['propertyOfEquipment/weaponList','propertyOfEquipment/bottomList','propertyOfBackpackHealth/backpackList','propertyOfBackpackHealth/medicalList'];
      asset.scalarProbe = mounted
        ? {listPath:['propertyOfItemGrid','itemList'],fields:{itemSizeProperty:'enum',isDeactivate:'boolean','propertyOfCategoryIcon/enumProperty':'enum'}}
        : {listPath:['propertyOfEquipment','weaponList'],fields:{isHover:'boolean',isWarning:'boolean'}};
      const target=storage?[1405,345]:[916,802];
      const changes = mounted ? [
        ...(storage ? [['filter-tools',{actions:[{id:'tools',kind:'data-mutation',payload:{path:'propertyOfMenuGrid.enumCategory',value:5}}]}],['filtered',{}]] : []),
        ['large',row('itemSizeProperty',0)], ['down',input('down',248,347)],
        ['drag',input('move',600,400)], ['drag-settled',{}], ['small-during-drag',row('itemSizeProperty',1)],
        ['move-over-slot',input('move',...target)], ['drop',input('up',...target)], ['loaded',{dt:.65}],
        ['large-after-drop',row('itemSizeProperty',0)], ['ammo',row('propertyOfCategoryIcon/enumProperty',1)],
      ] : [
        ['hover',row('isHover',true)], ['hover-middle',{dt:.2}], ['hover-end',{dt:.5}],
        ['warning',row('isWarning',true)], ['warning-middle',{dt:.2}], ['warning-end',{dt:.5}],
        ['swap',{scalarEdit:{swap:true}}], ['clear-moved',{scalarEdit:{retained:true,field:'isWarning',value:false}}],
        ['swap-back',{scalarEdit:{swap:true}}], ['unhover',row('isHover',false)], ['settle',{dt:.6}],
      ];
      asset.steps=[...Array.from({length:12},(_,i)=>['warm-'+i,{}]),...changes]
        .map(([id,step])=>({id,viewport:[960,540],dpr:1,dt:1/60,actions:[],...step}));
    }
    if (sharedTarget && asset.scenarioSha256) asset.sharedTarget = true;
    if (compareAtlas) asset.pairBackingSurface = true;
    if (fixedSurface) {
      asset.dedicatedSurface = true;
      // Choose both targets before either playback. The shared renderer can
      // retain a larger atlas after switching from the tall mobile viewport.
      asset.steps = asset.steps.map(step => {
        const [width, height] = step.viewport.map(extent => Math.ceil(extent * step.dpr / 256) * 256);
        return {...step, backing: {width, height, x: 0, y: 0}};
      });
    }
    if (insetFeather) {
      asset.steps = asset.steps.map(step => ({...step,backing:{
        x:13,y:17,width:step.viewport[0]*step.dpr+64,height:step.viewport[1]*step.dpr+128,
      }}));
    }
    console.log('Capture ' + asset.id);
    if (gpuReference) asset.referenceBackend = 'webgpu';
    const row = { id: asset.id, inputSha256: sha256(bytes), scenarioSha256: asset.scenarioSha256 };
    report.cases.push(row);
    try {
      const build = () => convert(bytes, asset.selection, license, compareReference || gpuReference ? '2.57.1' : '2.40.0',
        usePreview ? 'candidate' : '0.3.0', gpuReference && usePreview ? 'webgpu' : 'webgl2',false,asset.listCapacity);
      const a = await build(), b = await build();
      row.hashes = [a, b].map((out) => ({
        core: sha256(out.hyaBytes),
        archive: sha256(out.packageBytes),
        report: sha256(out.reportBytes),
      }));
      assert.deepEqual(...row.hashes);
      row.warnings = a.report.diagnostics.map((d) => ({ path: d.path, message: d.message }));
      row.parts = a.manifest.composition ?? null;
      const dir = join(root, asset.id);
      await mkdir(dir);
      await writeFile(join(dir, 'source.riv'), bytes);
      if (asset.scenarioSha256 && passiveImageInput(readFrozenRiv(bytes,RIVE_IMPORT_HARD_LIMITS,{}).objects)) {
        asset.passiveImageInput=true;
        row.inputEvidence={kind:'passive-image-object-inventory',sourceSha256:row.inputSha256};
      }
      const textOrder = !compareReference && !canvasReference && !gpuReference &&
        ['official-text-fit','official-text-style-background'].includes(asset.id);
      const joystickOrder = !canvasReference && !gpuReference && asset.id === 'official-joystick-databound-keyframe';
      if (p2 && usePreview && !compareReference && !canvasReference && !gpuReference && asset.id === 'official-double-library-with-image')
        asset.imageOrderOwners = imageOrderOwners(bytes, asset.selection.artboard);
      const syntheticOrder = normalPresentation && asset.paintProbe &&
        ['Signal deck','Text probe'].includes(asset.selection.artboard);
      const boundPaint = asset.id === 'direct-bindings' || asset.id === 'direct-bindings-runs';
      const nestedOrder = (asset.bindingProbe && asset.id!=='model-binding-event') ||
        normalPresentation && (boundPaint || asset.observeRowLayout || asset.id.startsWith('scalar-icon-light-') || asset.id.startsWith('event-routing-') || asset.id==='state-blends-nested-inputs' ||
        ['official-eight-planets-grid','official-inventory-demo-v2','official-game-menu-ad-police-files'].includes(asset.id));
      if (p2 && usePreview && (textOrder || joystickOrder || nestedOrder || syntheticOrder)) {
        const blendOrder = nestedOrder && asset.id !== 'official-eight-planets-grid';
        asset.observeImageOrder = ['scalar-item-size','scalar-police-states','police-portraits'].includes(filter);
        const witness = nestedOrder ? nestedPaintWitness(bytes,asset.selection.artboard,blendOrder,asset.observeImageOrder)
          : makeTextPaintWitness(bytes, joystickOrder || syntheticOrder);
        if(nestedOrder)asset.nestedPaintWitness=true;
        asset.paintWitness = {colors: witness.colors, sha256: sha256(witness.bytes)};
        row.paintReference = {runtime: await stageReference(root, compareReference ? 'canvas-2.57.1' : 'canvas-2.40.0', 'order-'),
          colors: witness.colors, taggedSha256: asset.paintWitness.sha256, sourceSha256: row.inputSha256};
        await writeFile(join(dir, 'paint-witness.riv'), witness.bytes);
        if (blendOrder) {
          asset.blendWitness={owners:witness.blendOwners,files:[]};
          for (const [i,file] of witness.blendFiles.entries()) {
            const path = 'paint-mode-'+i+'.riv';
            await writeFile(join(dir,path),file);
            asset.blendWitness.files.push({path,sha256:sha256(file)});
          }
          row.paintReference.blendFiles=asset.blendWitness.files;
        }
      }
      for (const e of decodeRiveHyaArchive(a.packageBytes, RIVE_CONVERSION_HARD_LIMITS)) {
        if (asset.blendWitness && e.path==='composition.json') {
          const composition = JSON.parse(new TextDecoder().decode(e.bytes));
          const core=composition.parts.find(p=>p.id==='core')?.document;
          asset.variantOwners = variantPaintOwners(core);
          asset.paintPartitions = collectionPaintPartitions(core);
        }
        const file = join(dir, e.path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, e.bytes);
      }
      const { ir, report: importReport } = await importFrozenRiv(bytes);
      const boardIds = new Set(ir.artboards);
      const boards = new Map(ir.objects.filter((o) => boardIds.has(o.id)).map((o) => [o.id, o]));
      if (asset.slotProbe) {
        let mounted=false;
        asset.presenterObjects=importReport.objects.flatMap(o=>{
          if (o.sourceName==='Artboard') {
            const key=o.properties.find(p=>p.sourceName==='name')?.neutralFieldIds[0];
            const name=boards.get(o.neutralObjectId)?.properties.find(p=>p.id===key)?.value.value;
            mounted=['Item','ItemDrag','ItemGrid','Credits','MenuGrid','LoadItem','LoadItemA','LoadItemB','EquipmentTileA','EquipmentTileB','BackPackMedicalItem'].includes(name);
          }
          return mounted?[o.neutralObjectId]:[];
        });
      }
      const selected = importReport.objects
        .filter((o) => o.sourceName === 'Artboard')
        .find((o) => {
          const object = boards.get(o.neutralObjectId),
            field = o.properties.find((p) => p.sourceName === 'name')?.neutralFieldIds[0];
          return object?.properties.find((p) => p.id === field)?.value.value === asset.selection.artboard;
        });
      assert.ok(selected, 'Selected artboard must exist in the source ledger');
      const boardStart=importReport.objects.indexOf(selected);
      const nextBoard=importReport.objects.findIndex((o,i)=>i>boardStart && o.sourceName==='Artboard');
      const entries=importReport.objects.slice(boardStart+1,nextBoard<0?undefined:nextBoard);
      // The public WASM reports "unknown" for a blend. Resolve only when
      // the authored machine has a single concrete state and it is a blend.
      const concrete = entries.filter(e => /^(AnimationState|BlendStateDirect|BlendState1DInput|BlendState1DViewModel)$/.test(e.sourceName));
      if (asset.id.startsWith('state-blends-') && concrete.length===1 && concrete[0].sourceName.startsWith('BlendState'))
        asset.uniqueBlendState = concrete[0].neutralObjectId;
      const machineCount=entries.filter(o=>o.sourceName==='StateMachine').length;
      if (p2 && usePreview && (asset.scenarioSha256 || asset.observeEventRouting || asset.fidelityProbe) && entries.filter(o=>o.sourceName==='StateMachineLayer').length > 1)
        asset.observableLayers = observableLayers(readFrozenRiv(bytes,RIVE_IMPORT_HARD_LIMITS,{}).objects,
          asset.selection.artboard, asset.selection.stateMachine);
      if(asset.selection.stateMachine && machineCount===1 && entries.filter(o=>o.sourceName==='StateMachineLayer').length===1)
        asset.observeSingleLayer=true;
      if(asset.selection.stateMachine==='Auto Generated State Machine' && !machineCount && !entries.some(o=>o.sourceName==='LinearAnimation'))
        asset.observeStaticMachine=true;
      const linkedModel = selected.properties.some(
        (p) => p.sourceName === 'viewModelId' && p.neutralFieldIds.length,
      );
      await writeFile(
        join(root, 'asset.json'),
        JSON.stringify({ ...asset, directory: asset.id, inspect: true, linkedModel }),
      );
      const cap = await runChromeWebGpuFixture({
        root,
        fixture: 'index.html',
        acceptedStatuses: ['captured'],
        timeoutMs: 180000,
      });
      row.environment = cap.environment;
      row.phases = cap.phases;
      row.observations = cap.cases;
      if (normalPresentation && filter === 'glyph-curve') {
        // The leftmost antialiased edge determines the ink bounds at alpha 128.
        for (const backend of ['official', 'sdk']) {
          for (const replay of cap.cases[backend]) {
            for (const { image } of replay.observations) {
              assert.deepEqual(image.inkBounds, [13, 12, 37, 31], backend + ' curved text ink bounds');
              const rgba = Buffer.from(image.fullRgba, 'base64');
              assert.equal(rgba[(16 * 96 + 13) * 4 + 3], 128, backend + ' curved text edge alpha');
            }
          }
        }
      }
      if (fixedSurface) {
        for (const backend of ['official', 'sdk']) {
          const replays = cap.cases[backend];
          assert.equal(replays.length, asset.replays);
          for (const replay of replays) {
            assert.equal(replay.observations.length, asset.steps.length);
            for (const [i, frame] of replay.observations.entries()) {
              assert.equal(frame.id, asset.steps[i].id);
              assert.deepEqual(frame.atlas, asset.steps[i].backing);
              assert.match(frame.image.surfaceSha256, /^[0-9a-f]{64}$/);
              assert.equal(frame.image.surfaceSha256, replays[0].observations[i].image.surfaceSha256,
                backend + ' pixels changed across fixed-surface replays at ' + frame.id);
            }
          }
        }
      }
      if (['editable-field','editable-password'].includes(filter)) for (const run of cap.cases.sdk) {
        assert.equal(run.error,undefined);
        assert.deepEqual(run.observations.at(-1)?.editable,{focused:true,value:filter==='editable-password'?'••':'你好',selection:[0,1]});
      }
      row.channels = compareCase(row, asset, plan.requiredTraceChannels);
      if (asset.id.startsWith('flow-width')) {
        // The single green rectangle is clipped at the top. Its horizontal
        // center is independently observable on the official pixel surface.
        const {compareNodeGeometry}=await import('../p2/compare-node-geometry.mjs');
        const dot=entries.filter(e=>e.sourceName==='Shape');
        assert.equal(dot.length,1);
        const node=dot[0].neutralObjectId;
        row.layoutComparisons=[];
        for(let replay=0;replay<asset.replays;replay++)for(const [i,step] of asset.steps.entries()){
          const reference=cap.cases.official[replay].observations[i];
          const actual=cap.cases.sdk[replay].observations[i];
          const x=step.values.Width+8;
          const w=asset.id==='flow-width-resize'?step.values.Width:20;
          assert.deepEqual(reference.image.inkBounds,[x-w/2,0,x+w/2,18]);
          const diff=compareNodeGeometry([{part:'core',instance:'core',node,visual:node,
            bounds:[-w/2,-10,w,20],matrix:[1,0,0,1,x,8]}],actual.nodeGeometry);
          row.layoutComparisons.push({replay,id:step.id,...diff});
          assert.equal(diff.status,'matched-observations',JSON.stringify(diff));
        }
      }
      if ((joystickOrder || syntheticOrder) && asset.paintWitness) {
        assert.equal(row.channels.geometryAndDrawOrder.status, 'matched-observations');
        assert.equal(row.channels.geometryAndDrawOrder.samples, asset.steps.length * asset.replays);
      }
      if (textOrder && asset.paintWitness) {
        for (const [channel,result] of Object.entries(row.channels)) {
          assert.equal(result.status, 'matched-observations', channel + ': ' + JSON.stringify(result));
          assert.equal(result.samples, asset.steps.length * asset.replays);
        }
      }
      if (cap.cases.sdk.length > 1 && cap.cases.sdk[0].observations?.[0]?.trace) {
        row.traceReplays = cap.cases.sdk.slice(1).map(runtime =>
          firstFrameTraceDifference(cap.cases.sdk[0].observations, runtime.observations));
      }
      if (asset.separateTimeline && usePreview) {
        row.fullPixels = [];
        const withoutTrace = await runTraceOff();
        for (const [r, replay] of cap.cases.sdk.entries()) {
          const reference = cap.cases.official[r];
          assert.equal(replay.error, undefined);
          assert.equal(reference.error, undefined);
          assert.deepEqual(replay.errors, []);
          assert.equal(replay.cacheEntries, 0);
          assert.equal(replay.leases, 0);
          assert.deepEqual(replay.observations.map(frame => frame.trace.timelines[0].time),
            reference.observations.map(frame => frame.linearTime));
          assert.deepEqual(replay.observations.map(frame => frame.trace.machines[0].motions[0].localTime), [0,.25,.25,.5]);
          for (const [i, frame] of replay.observations.entries()) {
            const other = reference.observations[i];
            const pixels = compareRiveRgba(Buffer.from(frame.image.fullRgba,'base64'),Buffer.from(other.image.fullRgba,'base64'));
            row.fullPixels.push({replay:r,step:frame.id,...pixels,
              regions:classifyRgba(Buffer.from(frame.image.fullRgba,'base64'),Buffer.from(other.image.fullRgba,'base64'),...frame.surface)});
            assert.ok(pixels.matches, 'Full-resolution pixel budget at '+frame.id+': '+JSON.stringify(pixels));
            assert.deepEqual(frame.image.bounds, other.image.bounds);
            assert.deepEqual(frame.image.inkBounds, other.image.inkBounds);
            assert.equal(frame.image.surfaceSha256, withoutTrace.observations[i].image.surfaceSha256);
            assert.deepEqual(frame.events, withoutTrace.observations[i].events);
            assert.deepEqual(frame.draws, withoutTrace.observations[i].draws);
          }
        }
        assert.ok(row.traceReplays.every(replay => replay.status === 'matched-observations'));
        assert.equal(row.channels.stateMachineState.status,'matched-observations');
        if (asset.orderWitness) {
          assert.equal(row.channels.geometryAndDrawOrder.status,'matched-observations');
          // Keep the real pixels, bounds and reference unchanged. Corrupt just the
          // first SDK order to check the gate can detect an inversion at the overlap.
          const flipped = structuredClone(row);
          const first = flipped.observations.sdk[0].observations[0];
          assert.equal(new Set(first.logicalOrder).size, 2);
          first.logicalOrder.reverse();
          const failure = compareCase(flipped, asset, ['geometryAndDrawOrder']).geometryAndDrawOrder;
          assert.equal(failure.status, 'different');
          assert.equal(failure.step, first.id);
          assert.equal(inspectFidelity(flipped, asset.steps, asset.replays).result.geometry,'different');
          row.overlapOrderNegativeControl = {step:first.id, reference:cap.cases.official[0].observations[0].logicalOrder,
            reversedSdk:first.logicalOrder, status:failure.status};
        }
        row.clockTraceCheck = 'passed';
        async function runTraceOff() {
          await writeFile(join(root,'asset.json'),JSON.stringify({...asset,directory:asset.id,inspect:true,linkedModel,traceOff:true,replays:1}));
          const other = (await runChromeWebGpuFixture({root,fixture:'index.html',acceptedStatuses:['captured'],timeoutMs:180000})).cases.sdk[0];
          assert.equal(other.error,undefined);
          assert.deepEqual(other.errors,[]);
          assert.equal(other.leases,0);
          assert.equal(other.cacheEntries,0);
          assert.ok(other.observations.every(frame=>frame.trace===undefined));
          return other;
        }
      }
      if (p2 && (asset.scenarioSha256 || asset.fidelityProbe || asset.paintProbe)) {
        if (asset.paintProbe) {
          row.fullPixels = [];
          for (const [r, replay] of cap.cases.sdk.entries()) {
            for (const [i, frame] of replay.observations.entries()) {
              const other = cap.cases.official[r].observations[i];
              const bytes = Buffer.from(frame.image.fullRgba, 'base64');
              const reference = Buffer.from(other.image.fullRgba, 'base64');
              assert.deepEqual(frame.surface, other.surface);
              assert.equal(bytes.length,frame.surface[0]*frame.surface[1]*4);
              assert.equal(reference.length,bytes.length);
              // A dash in the middle can move one pixel while the union of bounds still matches.
              if(asset.id.startsWith('stroke-effects-')){
                let transitions=0;
                for(let k=3;k<bytes.length;k+=4)if((bytes[k]>=128)!==(reference[k]>=128))transitions++;
                row.halfAlphaMismatches=(row.halfAlphaMismatches??0)+transitions;
                assert.equal(transitions,0,asset.id+' endpoint silhouette at '+frame.id);
              }
              const pixels=compareRiveRgba(bytes,reference);
              row.fullPixels.push({replay:r,step:frame.id,...pixels,regions:classifyRgba(bytes,reference,...frame.surface),
                bothEmpty:bytes.every(v=>v===0)&&reference.every(v=>v===0)});
              if (!pixels.matches) process.exitCode=1;
            }
          }
        }
        const emptyGrid = asset.id === 'official-grid-placement-bound';
        if (emptyGrid) {
          const transparentHashes = new Map();
          row.fullPixels = cap.cases.sdk.flatMap((run, replay) => run.observations.map((frame, i) => {
            const reference = cap.cases.official[replay].observations[i];
            assert.equal(reference.id, frame.id);
            assert.deepEqual(reference.surface, frame.surface);
            const bytes = frame.surface[0] * frame.surface[1] * 4;
            if (!transparentHashes.has(bytes)) transparentHashes.set(bytes, sha256(Buffer.alloc(bytes)));
            const empty = transparentHashes.get(bytes);
            const bothEmpty = frame.image.surfaceSha256 === empty && reference.image.surfaceSha256 === empty;
            assert.ok(bothEmpty, 'Grid full surface contains a nonzero channel at ' + frame.id);
            return {replay, step:frame.id, bytes, sha256:empty, bothEmpty, matches:true};
          }));
        }
        const expectedEmpty = emptyGrid || asset.id === 'probe-feather' || (asset.id === 'probe-feather-outer' && !canvasReference);
        const { result, panels } = inspectFidelity(row, asset.steps, asset.replays, asset.oneDrawable, expectedEmpty);
        row.fidelity = result;
        if (asset.slotProbe) {
          for (const [i,run] of cap.cases.sdk.entries()) {
            const official=cap.cases.official[i].observations;
            const fields=frames=>frames.map(({id,scalarRows,slots})=>({id,scalarRows,slots}));
            assert.deepEqual(fields(run.observations),fields(official),'Mounted model values, slot flags and occupancy');
            const frame=id=>official.find(f=>f.id===id);
            if (frame('drop')) {
              const dest=filter==='inventory-storage'?2:1;
              assert.equal(frame('drop').slots[dest][0][2],1);
              assert.equal(frame('drop').scalarRows[0].isDeactivate,true);
              assert.equal(frame('large-after-drop').scalarRows[0].itemSizeProperty,0);
              assert.equal(frame('ammo').scalarRows[0]['propertyOfCategoryIcon/enumProperty'],1);
            } else {
              assert.equal(frame('hover-end').scalarRows[0].isHover,true);
              assert.equal(frame('swap').scalarRows[1].isWarning,true);
              assert.equal(frame('clear-moved').scalarRows[1].isWarning,false);
            }
          }
        }
        if (['scalar-row-edits','scalar-medical-edits','scalar-slot-size','scalar-glyph-edits','scalar-police-new','scalar-disabled-edits'].includes(filter)) {
          for (const [i,replay] of cap.cases.sdk.entries()) {
            assert.ok(replay.observations, replay.error ?? "Missing SDK replay");
            const sdk=replay.observations.map(f=>f.scalarRows),official=cap.cases.official[i].observations.map(f=>f.scalarRows);
            assert.deepEqual(sdk,official,'Per-frame model values and row order');
            const [changed,,written]=sdk.slice(-5);
            assert.equal(changed.length,2);
            const field=asset.scalarProbe.property;
            assert.equal(written[1][field],field==='itemSize'?1:field==='index'?98:filter==='scalar-glyph-edits'?7:false,'Write through retained identity landed on moved row');
            assert.equal(written[0][field],changed[1][field],'Sibling write isolation');
            if (filter==='scalar-slot-size') {
              for (const stream of [replay,cap.cases.official[i]]) {
                const [base,changed,swapped,,,restored]=stream.observations.slice(-6).map(f=>f.image.surfaceSha256);
                assert.notEqual(base,changed);
                assert.notEqual(changed,swapped);
                assert.equal(base,restored);
              }
            }
            if (filter==='scalar-police-new') {
              for (const stream of [replay,cap.cases.official[i]]) {
                const [base,on,moved,off,restore,back]=stream.observations.slice(-6).map(f=>f.image.surfaceSha256);
                assert.equal(new Set([base,on,moved,off]).size,4,'NEW tag and row position must both affect the picture');
                assert.equal(restore,off);
                assert.equal(back,base);
              }
            }
            if (filter==='scalar-disabled-edits') {
              for (const stream of [replay,cap.cases.official[i]]) {
                const [base,on,moved,off,restored,back]=stream.observations.slice(-6).map(f=>f.image.surfaceSha256);
                assert.notEqual(on,base,'Disabled foreground is visible');
                assert.notEqual(moved,off,'Retained write changes moved item');
                assert.equal(off,restored);
                assert.equal(back,base);
              }
            }
            if (filter==='scalar-glyph-edits') {
              for (const stream of [replay,cap.cases.official[i]]) {
                const [base,edit,swap,write,restore,back]=stream.observations.slice(-6).map(f=>f.image.surfaceSha256);
                assert.equal(new Set([base,edit,swap,write]).size,4,'The glyph and its screen position must respond independently');
                assert.equal(restore,base);
                assert.equal(back,base);
              }
            }
          }
          assert.equal(result.passed,result.expected,'Every scalar edit frame must satisfy the original pixel gate');
          assert.equal(row.channels.geometryAndDrawOrder.status,'matched-observations','Relative row paint order');
        }
        if (['numeric-selection','numeric-selection-scoped'].includes(filter)) {
          for (const [i,replay] of cap.cases.sdk.entries()) {
            const official=cap.cases.official[i].observations;
            assert.deepEqual(replay.observations.map(f=>f.values),official.map(f=>f.values));
            for(const run of [official,replay.observations]) {
              const hashes=run.map(f=>f.image.surfaceSha256);
              assert.ok(hashes.every(h=>typeof h==='string' && h.length===64));
              const poses=[...new Set(hashes)];
              assert.deepEqual(hashes.map(h=>poses.indexOf(h)),filter==='numeric-selection-scoped'?[0,1,2,0,2,1]:[0,1,0,1,1,0]);
            }
          }
          assert.equal(result.passed,result.expected,'Numeric comparison pixel fidelity');
        }
        if (filter==='scalar-item-size') {
          for (const side of [cap.cases.sdk,cap.cases.official]) for (const run of side) {
            assert.ok(!run.error,run.error);
            const settled=run.observations.filter(f=>f.id.startsWith('hold-')).map(f=>f.image.surfaceSha256);
            assert.equal(settled.length,3);
            assert.notEqual(settled[0],settled[1]);
            assert.equal(settled[0],settled[2]);
            assert.deepEqual(run.observations.flatMap(f=>f.actions).map(a=>[a.outcome,a.value]),
              [['written',1],['written',0],['written',1]]);
          }
          assert.equal(result.passed,result.expected,'Every size transition must match');
        }
        if (filter==='scalar-icon-light') {
          for (const [i,run] of cap.cases.sdk.entries()) {
            assert.ok(run.observations,run.error);
            const reference=cap.cases.official[i].observations;
            assert.deepEqual(run.observations.map(f=>f.values.iconLight),reference.map(f=>f.values.iconLight));
            // Compare which writes change pixels independently of the absolute raster gate.
            for (const stream of [reference,run.observations]) {
              const hashes=stream.map(f=>f.image.surfaceSha256);
              assert.ok(hashes.every(h=>typeof h==='string' && h.length===64));
              const poses=[...new Set(hashes)];
              const expected=asset.selection.artboard==='Icon Weapon' ? Array(10).fill(0) : [0,0,1,1,2,2,2,2,0,0];
              assert.deepEqual(hashes.map(h=>poses.indexOf(h)),expected,'iconLight pose after write and settle');
            }
          }
          assert.equal(result.passed,result.expected,'Isolated icon pixel fidelity');
        }
        if (filter==='police-portraits') {
          for(const replay of [...cap.cases.official,...cap.cases.sdk]) {
            assert.ok(replay.observations,replay.error);
            const image=id=>replay.observations.find(f=>f.id===id).image.surfaceSha256;
            assert.notEqual(image('replace-portrait'),image('open-settled'));
            assert.notEqual(image('move-portrait'),image('clear-moved-portrait'));
            assert.equal(image('return-row'),image('open-settled'));
          }
          assert.equal(result.passed,result.expected,'Police portrait frames');
          assert.equal(result.geometry,'matched-visible-bounds-and-order','Police portrait draw order');
          assert.equal(result.resourcesClean,true,'Police portrait resource lifetime');
        }
        if (filter==='scalar-police-states') {
          for (const [i,replay] of cap.cases.sdk.entries()) {
            assert.ok(replay.observations,replay.error);
            const official=cap.cases.official[i].observations;
            assert.deepEqual(replay.observations.map(f=>f.scalarRows),official.map(f=>f.scalarRows),'Police row writes and reorder');
            for(const stream of [replay.observations,official]){
              const frame=name=>stream.find(f=>f.id===name);
              assert.equal(frame('swap').scalarRows[1].click_open,true);
              assert.equal(frame('close-moved').scalarRows[1].click_open,false);
              assert.notEqual(frame('selected').image.surfaceSha256,frame('idle').image.surfaceSha256);
            }
          }
          assert.equal(result.passed,result.expected,'Police interaction frames');
        }
        if (asset.observeImageOrder) {
          assert.equal(result.resourcesClean, true, 'Release all replay resources');
          for (const run of cap.cases.official) for (const frame of run.observations) {
            assert.equal(frame.nestedOrder?.status, 'complete', 'Every submitted paint has the expected owner and order at '+frame.id);
          }
        }
        if (asset.paintProbe) {
          const frames = row.fullPixels;
          const matched = frames.length === result.expected && result.resourcesClean &&
            result.pixelStatus === 'passed' && result.geometry !== 'different' &&
            frames.every(frame => frame.matches && frame.bothEmpty === expectedEmpty);
          row.paintCoverage = {status: matched ? 'passed' : 'different', frames: frames.length};
        }
        // Focused paint runs measure complete surfaces. Keep the broader fidelity
        // result, including an unobserved logical draw order, in every report.
        const focusedPaint = ['paint-mix','format-paint','event-mix','boolean-write-chain','editable-field','editable-password','glyph-opacity','glyph-curve','glyph-path','glyph-transform','animated-masks','draw-rules','dynamic-list','ancestor-copy','ancestor-enum','list-hit','paint-probes','text-coverage','feather-coverage','drawing-coverage','signal-panel','direct-bindings','live-callbacks','draw-motion','list-mutations','model-listener','pointer-alignment','scoped-machine'].includes(filter);
        if (filter === 'format-paint' || filter==='timed-child') assert.ok(row.fullPixels.every(frame => !frame.bothEmpty), 'Paint probe must draw visible pixels');
        if (filter==='timed-child') for (const player of ['official','sdk']) for (const run of cap.cases[player])
          assert.ok(new Set(run.observations.map(f=>f.image.surfaceSha256)).size>=2,'Timed input must move the child');
        if (filter === 'dual-axis' || filter === 'dual-collision' || filter === 'paint-mix' || filter === 'mesh-space' || filter === 'percent-layout' || filter === 'grid-layout' || filter === 'spatial-motion' || filter === 'animated-masks' || filter === 'draw-rules' || filter === 'state-blends' || filter === 'bone-chain' || filter === 'bone-ik' || filter === 'bone-ik-overlap' || filter === 'weighted-path' || filter === 'stroke-effects' || filter === 'textured-mesh' || filter==='rig-coverage' || filter?.startsWith('rig-motion')) {
          assert.equal(result.state,'matched-active-names');
          assert.ok(['matched-visible-bounds','matched-visible-bounds-and-order'].includes(result.geometry),result.geometry);
          for (const side of ['official','sdk']) for (const replay of cap.cases[side]) {
            assert.ok(new Set(replay.observations.map(f=>f.image.surfaceSha256)).size >= 2,
              side+' did not change the visible pose');
          }
        }
        if(filter === 'animated-masks' && preview) {
          for (const replay of cap.cases.sdk) {
            const counts = replay.observations.map(f=>f.maskBitmap);
            assert.ok(counts.every(c=>c?.equal),'Repeated draw changed mask pixels');
            assert.ok(counts.some(c=>c.repeated<c.first),'Repeated draws never reused an immutable mask');
          }
        }
        if(filter==='scripted-dash'){
          assert.equal(result.compared,10);
          assert.equal(row.fullPixels.length,10);
          assert.ok(row.fullPixels.every(frame=>frame.matches && !frame.bothEmpty && frame.maxChannelDelta<=2/255));
          for (const side of ['official','sdk']) for (const replay of cap.cases[side])
            assert.ok(new Set(replay.observations.map(frame=>frame.image.surfaceSha256)).size>=2,
              side+' did not animate the dashed stroke');
        }
        if(filter?.startsWith('rig-motion')){
          assert.deepEqual(row.warnings,[]);
          assert.equal(row.fullPixels.length,result.expected);
          assert.ok(row.fullPixels.every(frame=>frame.matches && !frame.bothEmpty && frame.maxChannelDelta<=2/255));
        }
        const scriptedPaint = filter==='scripted-grid' || filter==='scripted-flip';
        if (scriptedPaint) {
          assert.ok(row.fullPixels.every(frame=>frame.matches && !frame.bothEmpty && frame.maxChannelDelta<=2/255));
          if(filter==='scripted-grid') for(const side of ['sdk','official']) for(const run of cap.cases[side]) {
            const frames=run.observations.map(o=>o.image.surfaceSha256);
            assert.equal(new Set(frames.slice(0,6)).size,6,'Live values and forward padding must change the image');
            assert.equal(frames[6],frames[5],'Reverse leg at 75%');
            assert.equal(frames[7],frames[4],'Reverse leg at 25%');
          }
        }
        if(filter==='scripted-interpolator-fallback') for(const side of ['sdk','official']) for(const run of cap.cases[side])
          assert.deepEqual(run.observations.map(o=>o.image.inkBounds),
            [8,24,40,56,72].map(x=>[x,12,x+8,20]),'Linear motion when the callback is absent');
        if(asset.id.startsWith('event-identity-')){
          assert.equal(result.pixelStatus,'passed');
          assert(result.resourcesClean);
          for(const [i,run] of cap.cases.official.entries()){
            const events=run.observations.map(o=>o.events);
            assert.deepEqual(cap.cases.sdk[i].observations.map(o=>o.events),events);
            assert.deepEqual(events.flat(),asset.id.endsWith('-missing')?['start']:['start','reply']);
          }
        } else if (asset.id.startsWith('model-index-')) {
          assert.equal(result.pixelStatus,'passed',asset.id);
          assert(result.resourcesClean && result.geometry!=='different' && result.state!=='different',asset.id);
          assert.equal(row.channels.dataValues.status,'matched-observations');
          if(asset.indexProbe) {
            assert.deepEqual(row.warnings,[]);
            for(const run of cap.cases.sdk) for(const [i,o] of run.observations.entries()){
              const labels=Array.from({length:12},(_,n)=>String(n*100+1));
              if(i>=2) [labels[0],labels[1]]=[labels[1],labels[0]];
              assert.deepEqual(o.labels,labels);
            }
          } else assert(row.warnings.some(w=>w.message.startsWith('Inactive numeric formula ')));
        } else if (asset.bindingProbe) {
          assert.equal(result.pixelStatus,'passed',asset.id);
          assert(result.resourcesClean && result.geometry!=='different' && result.state!=='different',asset.id);
          for (const key of ['dataValues','events'])
            assert.equal(row.channels[key].status,'matched-observations',asset.id+' '+key);
          for (const [i,run] of cap.cases.official.entries()) {
            const snapshots=r=>r.observations.map(({model,events})=>({model,events}));
            assert.deepEqual(snapshots(cap.cases.sdk[i]),snapshots(run),asset.id);
            const values=key=>run.observations.map(o=>o.model[key]);
            if(asset.modelList) assert.deepEqual(values('lis.length'),[0,0,1,1,0,0]);
            if(asset.id==='model-binding-increment') assert.deepEqual(values('num'),[0,1,1,2,2]);
            if(asset.id==='model-binding-cascade')
              for(const key of ['num1','num2','num3']) assert.deepEqual(values(key),[0,10,10,20,20]);
            if(asset.id==='model-binding-event') assert.deepEqual(run.observations.map(o=>o.events),[[],['ding'],[],['ding'],[]]);
            if(asset.id==='model-binding-stateful') assert.deepEqual(values('boundNum'),[12,150,150,50,70]);
          }
        } else if ((focusedPaint || scriptedPaint || filter==='timed-child' || insetFeather ? row.paintCoverage?.status : result.status) !== 'passed') process.exitCode = 1;
        if (asset.listCapacity) {
          const a = Math.fround(1/3), b = Math.fround(2/3);
          const expected = [[a,b],[a,0.5,b],[a,0.75,b],[0.75,a,b],[0.875,a,b],[0.875,a,b],[a,b],[a,0.5,b]];
          for (const side of ['official','sdk']) {
            const frames = cap.cases[side][0].observations;
            assert.deepEqual(frames.map(f=>f.itemValues),expected,side);
            assert.deepEqual(frames.map(f=>f.values.picked),[0,0,0,0,0,0.875,0.875,0.875],side);
          }
          assert.deepEqual(cap.cases.sdk[0].observations.map(f=>f.evaluationItemValues),expected);
          if (asset.id === 'dynamic-list-overlap') {
            // At x=10 red and green overlap. Source-over changes red from 21 to 85
            // when moving the green item behind red; a position-only swap cannot pass.
            row.painterOrder = {};
            for (const side of ['official','sdk']) {
              const colors = [2,3].map(i=>{
                const image = Buffer.from(cap.cases[side][0].observations[i].image.fullRgba,'base64');
                return Array.from(image.subarray(4*(5*60+10),4*(5*60+10)+4));
              });
              for (const [i,target] of [[0,[21,191,0,212]],[1,[85,128,0,212]]])
                assert.ok(target.every((v,ch)=>Math.abs(v-colors[i][ch])<=2),'incorrect overlap paint order '+side);
              row.painterOrder[side] = colors;
            }
          }
        } else if (asset.observeListValues) {
          const a=Math.fround(1/3), b=Math.fround(2/3), hit=0.875;
          const expected=[[a,b],[b,a],[hit,a],[hit,a],[hit],[hit],[hit],[hit,a],[hit,hit],[hit,hit],[1,hit],[hit,hit],[hit,hit],
            [hit,hit],[hit,hit],[hit,0.625],[hit,0.625],[hit],[hit,0.625]];
          for (const side of ['official','sdk']) {
            assert.deepEqual(cap.cases[side][0].observations.map(frame=>frame.itemValues),expected);
          }
          assert.deepEqual(cap.cases.sdk[0].observations.map(frame=>frame.evaluationItemValues),expected);
        }
        if (['ancestor-enum','ancestor-copy'].includes(asset.id)) {
          for (const side of ['official','sdk']) {
            const frames = cap.cases[side][0].observations;
            assert.deepEqual(frames.map(frame => frame.image.inkBounds), [[6,10,58,18], ...Array.from({length:4}, () => [22,10,74,18])]);
            assert.deepEqual(frames.map(frame => frame.model.on), [0,1,1,1,1]);
          }
        }
        if (asset.id.startsWith('event-mix')) {
          const events = [['rest'], ['leave','enter','mix-start'], [], [], [], ['mix-end'], ['rest'], [], [], []];
          if (asset.id === 'event-mix-zero') {
            events[1].push('mix-end');
            events[5] = [];
          }
          for (const backend of ['official','sdk']) for (const run of cap.cases[backend])
            assert.deepEqual(run.observations.map(f=>f.events),events,backend+' timed mix event order');
        }
        if (asset.id.startsWith('boolean-write-chain-')) {
          const original = [6,10,58,18], right = [6,10,74,18], both = [22,10,74,18];
          const expected = asset.id.endsWith('-odd') ? [original,right,right,both,both] : Array(5).fill(original);
          for (const backend of ['official','sdk']) for (const run of cap.cases[backend])
            assert.deepEqual(run.observations.map(f=>f.image.inkBounds),expected,asset.id+' '+backend);
        }
        if (asset.id === 'scoped-machine') {
          const bounds = [[6,10,58,18],[6,10,74,18],[6,10,74,18],[22,10,74,18],[22,10,74,18]];
          for (const side of ['official','sdk'])
            assert.deepEqual(cap.cases[side][0].observations.map(frame => frame.image.inkBounds), bounds);
        }
        if (asset.id==='model-listener' || asset.id==='list-mutations') {
          for (const side of ['official','sdk']) {
            const frames = cap.cases[side][0].observations;
            assert.equal(new Set(frames.map(f=>f.image.surfaceSha256)).size,asset.id==='model-listener'?3:5);
            if (asset.id==='model-listener') assert.deepEqual(frames.map(f=>f.model.timelineBool),[false,false,true,true,false,false]);
          }
        }
        if(asset.id.startsWith('direct-bindings')){
          for(const owner of ['official','sdk']){
            const frames=cap.cases[owner][0].observations;
            assert.equal(frames.length,4);
            assert.deepEqual(frames.map(f=>f.model.label),['AA','AAAA','','AA']);
            assert.equal(new Set(frames.map(f=>f.image.surfaceSha256)).size,3);
            for(const frame of frames.slice(1))assert.deepEqual(frame.actions.map(a=>a.outcome),['written','written']);
          }
        }
        if(asset.id.startsWith('live-callbacks')) {
          const frames = cap.cases.official[0].observations, sdk = cap.cases.sdk[0].observations;
          assert.deepEqual(sdk.map(f=>f.model),frames.map(f=>f.model));
          if (asset.id.endsWith('enum')) assert.deepEqual(frames.map(f=>f.model.mode),[0,0,1,1,2,2,2]);
          if (usePreview && (asset.id.endsWith('draw') || asset.id.endsWith('draw-motion'))) {
            for (const [i,frame] of sdk.entries()) {
              const layers=frame.trace.machines[0].layers;
              assert.deepEqual(frame.activeNames,frames[i].activeNames);
              assert.match(layers.at(-1).layerId,/^draw-/);
              assert.equal(layers.at(-1).stateId,String(frames[i].model.toLeft));
            }
            row.scriptDrawState = { authoredRootLayers: 'matched', placementLayers: 1 };
          }
          if(asset.id.endsWith('draw-motion')) assert.ok(new Set(frames.map(f=>f.image.inkBounds?.[0])).size>2);
          else assert.equal(new Set(frames.map(f=>f.image.inkBounds?.[0])).size,asset.id.endsWith('draw')?2:3);
          if (asset.id.includes('pointer')) assert.deepEqual(frames.map(f=>f.model.x),
            asset.id.endsWith('-b')?[0,26,26,58,58,69,69]:[0,12,12,44,44,76,76]);
        }
        if (panels) {
          const name = output.slice(0, -5) + '-' + asset.id + '.ppm';
          await writeFile(name, panels);
          const index = asset.steps.findIndex((step) => step.id === result.first.step);
          const record = {
            ...asset,
            directory: asset.id,
            inspect: true,
            linkedModel,
            fullStep: index,
            steps: asset.steps.slice(0, index + 1),
            replays: 1,
          };
          await writeFile(join(root, 'asset.json'), JSON.stringify(record));
          const repeated = await runChromeWebGpuFixture({
            root,
            fixture: 'index.html',
            acceptedStatuses: ['captured'],
            timeoutMs: 180000,
          });
          assert.ok(repeated.fullPanels, 'No paired full-resolution surfaces');
          const png = Buffer.from(repeated.fullPanels, 'base64'),
            full = name.slice(0, -4) + '.png';
          await writeFile(full, png);
          const reproduced = Object.fromEntries(
            ['official', 'sdk'].map((owner) => [
              owner,
              repeated.cases[owner][0].observations[index].image.surfaceSha256 ===
                row.observations[owner][result.first.replay].observations[index].image.surfaceSha256,
            ]),
          );
          result.fullPanels = {
            file: full.split(/[\\/]/).at(-1),
            sha256: sha256(png),
            reproduced,
            width: png.readUInt32BE(16),
            height: png.readUInt32BE(20),
          };
          result.panels = name.split(/[\\/]/).at(-1);
        }
      }
      if (!asset.scenarioSha256 && !asset.fidelityProbe) {
        const vertical = asset.id === 'signal-panel';
        const positions = vertical
          ? [13, 21, 73, 73, 13, 21, null, null, 29, 37]
          : [10, 13, 42, 42, 10, 13, null, null, 16, 19];
        for (const owner of ['official', 'sdk']) {
          const frames = row.observations[owner][0];
          assert.ok(!frames.error, frames.error);
          assert.deepEqual(
            frames.observations.map((s) => s.image.bounds?.[vertical ? 1 : 0] ?? null),
            positions,
            asset.id + ' ' + owner + ' visible trajectory',
          );
          assert.deepEqual(
            frames.observations.map((s) => s.values[asset.properties[0]]),
            [1, 1, 1, 1, 1, 1, 0.125, 0.125, 1, 1],
          );
        }
        row.behavior = 'passed';
        if (asset.id === 'signal-panel') {
          assert.deepEqual(row.channels.dataValues.actionOutcomes, {written:2});
          assert.deepEqual(row.channels.pointerKeyboardGamepadFocus.actionOutcomes, {dispatched:2});
        }
      }
    } catch (e) {
      row.error = String(e.stack ?? e);
      process.exitCode = 1;
    }
    await flush();
    console.log(
      row.error ??
        Object.entries(row.channels)
          .map(([k, v]) => k + '=' + v.status)
          .join(' '),
    );
  }
  if (report.cases.some((c) => c.id === 'authored') && report.cases.some((c) => c.id === 'renamed')) {
    const controls = report.cases.filter((c) => ['authored', 'renamed'].includes(c.id));
    report.controls = {};
    for (const owner of ['official', 'sdk']) {
      const hashes = controls.map((c) =>
        c.observations?.[owner][0]?.observations?.map((s) => s.image.surfaceSha256),
      );
      const bounds = controls[0].observations?.[owner][0]?.observations?.map((s) => s.image.bounds);
      report.controls[owner] = {
        rename:
          hashes.every((h) => h?.length === 10 && h.every((v) => /^[a-f0-9]{64}$/.test(v))) &&
          JSON.stringify(hashes[0]) === JSON.stringify(hashes[1]),
        bounds,
      };
    }
    if (!Object.values(report.controls).every((c) => c.rename)) process.exitCode = 1;
  }
  if (filter==='live-callbacks' && usePreview) {
    const paths = report.cases.filter(c=>c.id.startsWith('live-callbacks-pointer-'));
    assert.equal(paths.length,2);
    assert.equal(paths[0].hashes[0].archive,paths[1].hashes[0].archive);
  }
  if (insetFeather) {
    assert.equal(report.cases.length,4);
    for (const row of report.cases) {
      assert.equal(row.fullPixels?.length,3,row.id);
      assert.ok(row.fullPixels.every(frame=>frame.matches),row.id);
    }
  }
  if (filter==='scalar-icon-light' && normalPresentation) {
    assert.equal(report.cases.length,4);
    const cases=report.cases.map(row=>{
      assert(!row.error,row.error);
      const {expected,passed,frames,resourcesClean}=row.fidelity;
      assert.equal(expected,20);
      assert.equal(passed,expected);
      assert(resourcesClean && frames.every(f=>f.matches && f.maxChannelDelta<=2/255));
      assert.deepEqual(row.hashes[0],row.hashes[1]);
      return {id:row.id,input:row.inputSha256,archive:row.hashes[0].archive,passed,expected,
        maxDelta:Math.round(255*Math.max(...frames.map(f=>f.maxChannelDelta))),resourcesClean};
    });
    await writeFile(join(tool,'test/evidence/icon-light-replay.json'),JSON.stringify({
      runtime:report.runtime,player:report.playerPreview.sha256,raw:sha256(await readFile(output)),cases
    },null,2)+'\n');
  }
  if(filter==='event-identity'){
    assert.equal(report.runtime.version,'2.57.1');
    assert.equal(report.cases.length,3);
    const cases=report.cases.map(row=>{
      assert(!row.error,row.error);
      const {expected,passed,frames,resourcesClean}=row.fidelity;
      assert.equal(expected,8);
      assert.equal(passed,expected);
      assert(resourcesClean && frames.length===expected && frames.every(f=>f.matches && f.maxChannelDelta<=2/255));
      const events=row.observations.official.map(run=>run.observations.map(o=>o.events));
      assert.deepEqual(events,[events[0],events[0]]);
      return {id:row.id,source:row.inputSha256,expected,passed,resourcesClean,
        maxDelta:Math.round(255*Math.max(...frames.map(f=>f.maxChannelDelta))),events:events[0]};
    });
    await writeFile(join(tool,'test/evidence/event-identity.json'),JSON.stringify({
      runtime:report.runtime,player:report.playerPreview.sha256,raw:sha256(await readFile(output)),cases
    },null,2)+'\n');
  }
  if (filter==='model-index-') {
    assert.equal(report.runtime.version,'2.57.1');
    assert.equal(report.cases.length,3);
    const cases=report.cases.map(row=>{
      assert(!row.error,row.error);
      const asset=assets.find(a=>a.id===row.id);
      const {expected,passed,frames,resourcesClean}=row.fidelity;
      assert.equal(expected,asset.steps.length*2);
      assert.deepEqual(frames.map(f=>[f.replay,f.step]),[0,1].flatMap(i=>asset.steps.map(s=>[i,s.id])));
      assert.equal(passed,expected);
      assert(resourcesClean && frames.every(f=>f.matches && f.maxChannelDelta<=2/255));
      return {id:row.id,source:row.inputSha256,scenario:sha256(JSON.stringify([asset.selection,asset.steps])),
        expected,passed,resourcesClean,maxDelta:Math.round(255*Math.max(...frames.map(f=>f.maxChannelDelta))),
        labels:row.observations.sdk[0].observations.map(o=>o.labels).filter(Boolean)};
    });
    const frames=(name,side)=>report.cases.find(r=>r.id==='model-index-'+name).observations[side].flatMap(r=>r.observations);
    for(const side of ['official','sdk']) {
      const base=frames('timing',side);
      assert(frames('formatted',side).every((o,i)=>o.image.hash!==base[i].image.hash),side+' index labels must change the sampled pixels');
    }
    await writeFile(join(tool,'test/evidence/model-index-replay.json'),JSON.stringify({
      runtime:report.runtime,player:report.playerPreview.sha256,raw:sha256(await readFile(output)),cases
    },null,2)+'\n');
  }
  if (filter==='model-binding-') {
    assert.equal(report.runtime.version,'2.57.1');
    assert.equal(report.cases.length,10);
    const cases=report.cases.map(row=>{
      assert(!row.error,row.error);
      const asset=assets.find(a=>a.id===row.id);
      const {expected,passed,resourcesClean,frames}=row.fidelity;
      assert.deepEqual(frames.map(f=>[f.replay,f.step]),[0,1].flatMap(i=>asset.steps.map(s=>[i,s.id])));
      assert.equal(expected,asset.steps.length*2);
      assert.equal(passed,expected,row.id);
      const empty=row.id==='model-binding-event';
      const observations=row.observations.official.flatMap(r=>r.observations);
      const paintCounts=observations.map(o=>o.nestedOrder?.instancePaints??0);
      assert.equal(observations.length,expected);
      if(empty) assert(row.observations.sdk.every(r=>r.observations.every(o=>!o.trace.drawOrder.length)));
      else assert(observations.every(o=>o.nestedOrder?.status==='complete' && o.nestedOrder.instancePaints===o.nestedOrder.paints && o.nestedOrder.paints>0),row.id);
      assert.equal(row.fidelity.geometry,empty?'unobserved':'matched-visible-bounds-and-order',row.id);
      assert(resourcesClean && frames.every(f=>f.matches && f.maxChannelDelta<=2/255),row.id);
      for(const name of ['stateMachineState','dataValues','events'])
        assert.equal(row.channels[name].status,name==='stateMachineState' && ['model-binding-change','model-binding-event'].includes(row.id) ?
          'unobserved':'matched-observations',row.id+' '+name);
      return {id:row.id,source:row.inputSha256,scenario:sha256(JSON.stringify([asset.selection,asset.steps])),expected,passed,
        data:row.channels.dataValues.status,events:row.channels.events.status,
        resourcesClean,maxDelta:Math.round(255*Math.max(...frames.map(f=>f.maxChannelDelta))),
        paintCounts,state:row.channels.stateMachineState.status,geometry:row.fidelity.geometry,fidelity:row.fidelity.status};
    });
    await writeFile(join(tool,'test/evidence/model-binding-replay.json'),JSON.stringify({
      runtime:report.runtime,canvas:report.cases[0].paintReference.runtime,player:report.playerPreview.sha256,
      raw:sha256(await readFile(output)),cases
    },null,2)+'\n');
  }
  if (!filter) {
    assert.equal(report.cases.filter((c) => c.scenarioSha256).length, corpus.length);
    for (const c of report.cases.filter((c) => c.scenarioSha256))
      assert.deepEqual(Object.keys(c.channels ?? {}), plan.requiredTraceChannels);
    const slim = report.cases.map(
      ({ id, inputSha256, scenarioSha256, hashes, behavior, channels, error, environment, fidelity }) => ({
        id,
        inputSha256,
        scenarioSha256,
        hashes,
        behavior,
        channels,
        error,
        environment,
        fidelity,
      }),
    );
    const summary = {
      scope: report.scope,
      created: report.created,
      raw: output.split(/[\\/]/).at(-1),
      reference: report.runtime,
      sdk: report.sdkVersions,
      playerPreview: report.playerPreview,
      controls: report.controls,
      cases: slim,
    };
    await writeFile(output.replace('.json', '-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  }
} finally {
  await flush();
  console.log(output);
  if (dirname(root) === artifacts && root.startsWith(join(artifacts, 'p1-staging-')))
    await rm(root, { recursive: true, force: true });
}
function controlSteps(property, middle) {
  const pointer = (x, y) => [{ kind: 'pointer-move', pointerId: 1, point: [x, y], consumed: false }];
  return [
    { id: 'idle', dt: 0, values: {} },
    { id: 'advance', dt: 0.25, values: {} },
    { id: 'enter', dt: 0, input: pointer(middle, middle), values: {} },
    { id: 'hover', dt: 0.25, values: {} },
    { id: 'exit', dt: 0, input: pointer(2, 2), values: {} },
    { id: 'settle', dt: 0.25, values: {} },
    { id: 'write', dt: 0, values: { [property]: 0.125 } },
    { id: 'bound', dt: 0.25, values: {} },
    { id: 'restore', dt: 0, values: { [property]: 1 } },
    { id: 'restored', dt: 0.25, values: {} },
  ];
}
