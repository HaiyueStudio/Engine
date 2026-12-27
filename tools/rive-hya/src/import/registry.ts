import {FROZEN_OBJECTS,FROZEN_PROPERTIES,type FrozenObjectRecord,type FrozenPropertyRecord} from './generated/frozen-registry.js';
import {EXTRA_OBJECTS,EXTRA_FIELDS,REGISTRY_76} from './generated/registry-76.js';

// Runtime factories and wire versions evolve independently. A 7.3 export can
// already use ScriptModuleAsset. Keep legacy Folder and the read-only isMixed
// declaration while leaving the differential oracle's original table intact.
function classification(name:string) {
  const family = name.startsWith('Script') ? 'scripting-custom-rendering'
    : /^(PaintImage|LayerMask|BitmapCache|AngularGradient)$/.test(name) ? 'vector-paint-composite'
    : /^(Listener|StringTemplate|DataConverter|CustomProperty)/.test(name) ? 'data-interaction-accessibility'
    : 'text-layout-component-asset';
  const {goal}=FROZEN_OBJECTS.find(row=>row.family===family)!;
  return {family,goal};
}
export const RIVE_OBJECTS:readonly FrozenObjectRecord[]=Object.freeze([
  ...FROZEN_OBJECTS.map(row=>{
    if (!row.lineage.includes('TextStyle')) return row;
    const lineage=[...row.lineage];
    lineage.splice(lineage.indexOf('TextStyle')+1,0,'TextStyleReference');
    return Object.freeze({...row,lineage:Object.freeze(lineage)});
  }),
  ...EXTRA_OBJECTS.map(([typeKey,name,lineage])=>Object.freeze({
    typeKey,name,lineage:Object.freeze([...lineage]),...classification(name),
  })),
]);
export const RIVE_PROPERTIES:readonly FrozenPropertyRecord[]=Object.freeze([
  ...FROZEN_PROPERTIES,
  ...EXTRA_FIELDS.map(([key,name,owner,wireKind,serialized])=>{
    const base=RIVE_OBJECTS.find(o=>o.name===owner)??FROZEN_PROPERTIES.find(p=>p.owner===owner)??classification(owner);
    return Object.freeze({key,name,owner,wireKind,serialized,family:base.family,goal:base.goal});
  }),
]);
export const RIVE_READER_REGISTRY=Object.freeze({
  ...REGISTRY_76,legacyObjectKeys:Object.freeze([102]),legacyPropertyKeys:Object.freeze([999]),
  supportedMinorVersions:Object.freeze([0,1,2,3,4,5,6] as const),
});
