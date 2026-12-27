import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readFrozenRiv} from '../../dist/import/read-riv.js';
import {RIVE_IMPORT_HARD_LIMITS} from '../../dist/import/index.js';
import {observableLayers} from '../p1/layer-state-observation.mjs';
import {passiveImageInput,imageOrderOwners} from '../p1/image-order-witness.mjs';
import {makeTextPaintWitness} from '../p1/text-paint-witness.mjs';
import {nestedPaintWitness} from '../p1/nested-paint-witness.mjs';
import {variantPaintOwners,collectionPaintPartitions} from '../p1/paint-order.mjs';
import {sha} from './identity.mjs';

// The frozen ListenerType enum defaults to enter. Reject unknown or composite
// listeners, focus targets and editable nodes even on nested artboards.
export function pointerOnly(objects) {
  const listeners=objects.filter(o=>o.source.name==='StateMachineListenerSingle');
  return listeners.length>0 && !objects.some(o=>/Focus|Keyboard|Gamepad|TextInput|Editable|^StateMachineListener(?!Single$)/u.test(o.source.name)) &&
    listeners.every(o=>{
      const field=o.properties.find(p=>p.source.name==='listenerTypeValue');
      return !field || [0,1,2,3,4,6,9,10,12].includes(field.numberValue);
    });
}

const layoutOnly=new Set(['Backboard','ViewModel','ViewModelPropertyNumber','ViewModelInstance',
  'ViewModelInstanceNumber','Artboard','LayoutComponent','GridTrack','LayoutComponentStyle',
  'GridItemPlacement','DataBindContext']);

// Stage the same diagnostic replays used for development. Only browser.mjs
// reads this sidecar. The timing and RGBA replays always load the original.
export async function stageObservations(directory,item,bytes,entries,files) {
  const {artboard,stateMachine}=item.selection;
  const {objects}=readFrozenRiv(bytes,RIVE_IMPORT_HARD_LIMITS,{}), probe={};
  const count=name=>entries.filter(e=>e.sourceName===name).length;
  const machines=count('StateMachine'),layers=count('StateMachineLayer');
  if (stateMachine && machines===1 && layers===1) probe.observeSingleLayer=true;
  if (layers>1) probe.observableLayers=observableLayers(objects,artboard,stateMachine);
  if (stateMachine==='Auto Generated State Machine' && !machines && !count('LinearAnimation'))
    probe.observeStaticMachine=true;
  if (pointerOnly(objects)) probe.pointerOnly=true;
  if (passiveImageInput(objects)) {
    probe.passiveImageInput=true;
    probe.imageOrderOwners=imageOrderOwners(bytes,artboard);
  } else if (objects.every(o=>layoutOnly.has(o.source.name))) {
    probe.emptyPaintProbe=true;
    probe.nestedPaintWitness=true;
  } else {
    const nested=['official-eight-planets-grid','official-inventory-demo-v2','official-game-menu-ad-police-files'].includes(item.id);
    const blend=nested && item.id!=='official-eight-planets-grid';
    const witness=nested ? nestedPaintWitness(bytes,artboard,blend,false)
      : makeTextPaintWitness(bytes,item.id==='official-joystick-databound-keyframe');
    if (nested) probe.nestedPaintWitness=true;
    probe.paintWitness={colors:witness.colors,sha256:sha(witness.bytes)};
    await writeFile(join(directory,'paint-witness.riv'),witness.bytes);
    if (blend) {
      const composition=JSON.parse(new TextDecoder().decode(files.find(f=>f.path==='composition.json').bytes));
      const core=composition.parts.find(p=>p.id==='core').document;
      probe.variantOwners=variantPaintOwners(core);
      probe.paintPartitions=collectionPaintPartitions(core);
      probe.blendWitness={owners:witness.blendOwners,files:[]};
      for (const [index,file] of witness.blendFiles.entries()) {
        const path='paint-mode-'+index+'.riv';
        await writeFile(join(directory,path),file);
        probe.blendWitness.files.push({path,sha256:sha(file)});
      }
    }
  }
  await writeFile(join(directory,'observations.json'),JSON.stringify(probe)+'\n');
}
