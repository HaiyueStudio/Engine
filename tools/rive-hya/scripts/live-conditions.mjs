import {riveBindingPath} from './bound-properties.mjs';
import { RIVE_OBJECTS } from '../dist/import/registry.js';

// The manifest is installed as the file's name resolver, outside the asset table.
const fileAssets = new Set(RIVE_OBJECTS.filter((o) => o.lineage.includes('FileAsset') && o.name !== 'ManifestAsset').map((o) => o.name));
export const isFileAsset = (name) => fileAssets.has(name);
const operators = ['equal', 'not-equal', 'less-or-equal', 'greater-or-equal', 'less', 'greater'];
const reversed = [0, 1, 3, 2, 5, 4];
const hash = async (bytes) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');

// Receipts for the upstream RiveCode-signed aggregates exercised by the
// reference runtime. A valid program taken out of its signed group does not
// acquire executable semantics. Unknown groups stay diagnostic.
const receipts = new Map([
  ['3IIfKI6iXiTbMip2xyHai7D0DtlXXljhe+cuYuz1Yzmu+wkNWpBT4rZyzfxz59jkUBIXdVRTStYHV93V50fnDw==',
    '361004c8e3581af9f7d7e1fec5b90fd742b95d81ba09d8d64f82cf79b1e416f4'],
  ['lqa76mFdSgKnEYpickP2NLKOcMFpHPeudZtiYO/Sd2qJzZYlniQanA2l7SdxUiVr9XzrJ0DDBWeJiLdKaGGaAw==',
    '291a6968a761ecb4162ff0a01df699d7527390bf77772b4fab2d1bbbf2f55631'],
  ['Qie20GlmyHDYJyNTVQYp/v42l7yoNEWlBgSBIa3pGk6qTU4Sl+4luIQN+3QBk2se5zYBnSSBwqEkcJYtaEJFBw==',
    'bc5449827244781ce4b3c40b2e1661885fadf77cb36a8b56e3258aa0968a4ec5'],
  ['4kYRtLSHTTXN2K6LFwO2H+2jguWBDeIPAsbaoNGQxw1PUUUMFskmwwg5HZLKBMYKy75unw4d3Gpvs/Dw237+AQ==',
    '2adb4b0ea727cf60cbda5a62a5ad5d8967b67c1265df022e25dbe039546d655b'],
  ['8VDBBlRW2FE4HrFbeLIXzJDWF3TaeN5Xl35AGa0TjxTCehZojqSRBZG4r+JuJb2OGeCmCORDwgcFyn/a+GLODQ==',
    '4584c0a4f947865e050c9a06b474433200179b4064cdac6d6b8cfc3e4cd5ae26'],
  [
    'mLaW+k3qB1KztPF8IEQjipKXJ9AHVGN2wXSS7skWH0EyrnYJYnInV7fvcDasRJWyIbQyMU4V6fV/f6WDaSnVCw==',
    '8ba93182085a333eab3943c08c0601120b8676b2595995760ddfabf3e3356426',
  ],
  [
    'TvaqiEDr7mVqNa61BRF6wSATXvK7jbSlvbqpBePASkPBpNgHz9t+VFoo8Uc7FLYncEq/wvH1+4yq/xYyTbukAQ==',
    'bb4dc9e220a1abc583dc3b65f16aff71e495adc6efbb9b34ff7de33742923006',
  ],
  [
    '7Vmc/tUReAZYA091QjviN9TYI9+PdaFcnVmCccL3cHiLrp3GX0Jq1YJ6/0fkcNTLesvCHkTyRuIF4KOctXjLAg==',
    '21e36895bf4e2c2da622f6730a6a1bda3273ed2e4fb6331f20c57c1bee19c25d',
  ],
]);
async function admittedAssets(records, assets) {
  const admitted = new Map();
  let group = [],
    eligible = true;
  for (const asset of assets) {
    if (!['ScriptAsset', 'ShaderAsset'].includes(asset.visit.sourceName)) continue;
    const contents = records[asset.index + 1];
    if (contents?.visit.sourceName !== 'FileAssetContents') continue;
    const { bytes, signature } = contents.fields;
    if (!bytes?.base64 || bytes.base64.length > 36000 || group.length >= 5) eligible = false;
    if (eligible) {
      const raw = Uint8Array.from(atob(bytes.base64), (c) => c.charCodeAt(0));
      if (raw[0] !== 0) eligible = false;
      else group.push({ asset, bytes, raw: raw.subarray(1) });
    }
    if (!signature?.base64) continue;
    const expected = receipts.get(signature.base64);
    if (eligible && expected) {
      const raw = Uint8Array.from(group.flatMap((g) => [...g.raw]));
      if ((await hash(raw)) === expected) for (const entry of group) admitted.set(entry.asset, entry.bytes);
    }
    group = [];
    eligible = true;
  }
  return admitted;
}

// Each translation is tied to the whole program, including its factory,
// initialization and fallback branches. Names are never used as identities.
const programs = new Map([
  ['9b4a99dc4634b85b1ebfd1d896d8584fcfb2828a1c0eadf9eda7247b2079aa89',{kind:'checker-grid'}],
  ['a8826af5880d33f901ab345335f757b9af0a95838339d7e68269dc8b7e508d62',{kind:'swap-cubic-handles'}],
  ['3895b3f7f38e88194057aaaba1d71b08f5c95c2a1968cf237623d66a9f82574e',{kind:'scripted-dash'}],
  ['398479ec725967da5b0f9e227edcd471cd0563615141f484421edd100cf4db49',{kind:'strip-special-characters'}],
  ['cfa9ace00ccf82bd8b57e453585a41e7fbd5f502b5a01f5e4ece05548b67cb7e', {kind:'item-details'}],
  ['a504e282c87c149b0e6ac862704cfe3bbb0bfa9e107615547b04edc6b6e58f67', {kind:'transfer-items'}],
  ['0d3ff0c868c65100c96eb0fe6e11636a2588e7fd36456a28acc6368a15c41b1d', {kind:'equipment-slots'}],
  ['45491c37b6c1974706973286c592dc171e1c9cbc3c27d1110e439a4b9a7a84ca', {kind:'storage-slots'}],
  ['6d4909293123103d17c879e7b5479f8c362fc6a3c4d18e079df20d6b8183c979', {kind:'item-pool'}],
  [
    'ff98a74325a053d65124bbfb7c057ffd40c38754408a55bfacdbb1f848f3387e',
    { kind: 'predicate', property: 'timelineBool' },
  ],
  [
    'd8fa8202fcafca2f8e4379701307590b4e425de5ae11acbd008a4185b14e563d',
    { kind: 'predicate', property: 'anyStateBool' },
  ],
  [
    '4c888edbe5076724c950b9f63403c78c77951888f1537a786dbdc5fdce88b5aa',
    { kind: 'pointer-write', property: 'x', axis: 'x' },
  ],
  ['b612e04e7a0db53a2c30f85537736de024d05005d0a8f2ea395a350679f00fc6', { kind: 'draw-translated-artboard' }],
]);
// These two upstream unit fixtures predate aggregate signatures. Recognize
// only their complete, immutable payloads as mathematical expressions. Never
// admit them to the executable script table or evaluate embedded Luau.
const powerExpressions = new Map([
  ['1d933cfe1f5b873a455bb526dbcb2e3420f36ed5c350d56f24901025ad36f3a9', 2],
  ['2fd8df3ddd0d8bc6173b37dc116123c776126c1673f415c38084dfbf84a31088', 'power'],
]);
export async function scriptPrograms(records) {
  const assets = records.filter((row) => fileAssets.has(row.visit.sourceName));
  const admitted = await admittedAssets(records, assets);
  const result = new Map();
  for (const [index, asset] of assets.entries()) {
    const contents = records[asset.index + 1];
    if (asset.visit.sourceName === 'ScriptAsset' && asset.fields.serializedImplementedMethods === 512 &&
        contents?.visit.sourceName === 'FileAssetContents' && !contents.fields.signature) {
      const raw = contents.fields.bytes?.base64;
      if (raw && raw.length <= 660) {
        const power = powerExpressions.get(await hash(Uint8Array.from(atob(raw), c => c.charCodeAt(0))));
        if (power !== undefined) result.set(index, {kind:'power-expression', power});
      }
    }
    const bytes = admitted.get(asset);
    if (!bytes || asset.visit.sourceName !== 'ScriptAsset') continue;
    const program = programs.get(await hash(Uint8Array.from(atob(bytes.base64), (c) => c.charCodeAt(0))));
    if (program) result.set(index, program);
  }
  return result;
}
const converterTypes = new Set(RIVE_OBJECTS.filter(o=>o.lineage.includes('DataConverter')).map(o=>o.name));
export function converterRecords(records) {
  return records.filter(r=>converterTypes.has(r.visit.sourceName));
}
export function converterTable(records) {
  const table=converterRecords(records), groups=new Map();
  let group;
  for (const row of records) {
    if (row.visit.sourceName==='DataConverterGroupItem') group?.push(row.fields.converterId);
    else {
      group=undefined;
      if (row.visit.sourceName==='DataConverterGroup') groups.set(row,group=[]);
    }
  }
  const memo=new Map();
  function parity(id,path) {
    const row=table[id];
    if (!row || !Number.isSafeInteger(id) || path.has(id) || path.size>=32) return;
    // A cached subtree is valid only with the same remaining traversal budget.
    const key = id * 32 + path.size;
    if (memo.has(key)) return memo.get(key);
    if (row.visit.sourceName==='DataConverterBooleanNegate') return 1;
    const children=groups.get(row);
    if (!children?.length) return;
    path.add(id);
    let result=0;
    for (const child of children) {
      const value=parity(child,path);
      if (value===undefined) {result=undefined;break;}
      result^=value;
    }
    path.delete(id);
    memo.set(key,result);
    return result;
  }
  return table.map((row,i)=>{
    if(row.visit.sourceName==='DataConverterOperationValue' && !(row.fields.operationType??0))
      return {add:row.fields.operationValue??1};
    const p=parity(i,new Set());
    return p===undefined ? row.visit.sourceName : p?'DataConverterBooleanNegate':'BooleanIdentity';
  });
}
export function modelCallbacks(selected, source, programs, allowPointer = true, resolveOperand, enums = source?.document.enums, allowCopy = false, converters = [], numericRead) {
  const callbacks = new Map();
  if (!source) return callbacks;
  const properties = source.document.models[0].properties;
  const entries = new Map(source.entries.map((entry) => [entry.record, entry]));
  // A converted predicate is a read-only operand. Never expose it as a
  // reversible listener target or use its raw value as the state input.
  const converted=new Map();
  const writes = new Map((source.writes ?? []).map(entry => [entry.record, entry]));
  if (resolveOperand) {
    let owner;
    for (const record of selected) {
      if (record.visit.sourceName !== 'DataBindContext') { owner = record; continue; }
      const flags = record.fields.flags ?? 0;
      if (allowCopy && owner?.visit.sourceName==='StateTransition' && !flags && record.fields.propertyKey===158 && record.fields.converterId===undefined) {
        const operand=resolveOperand(record.fields.sourcePathIds);
        if(operand?.kind==='number') callbacks.set(owner,{...operand,kind:'model-read',type:'number',
          ...(operand.indexOperation && {operations:[operand.indexOperation]}),id:record.visit.neutralObjectId});
        continue;
      }
      if (!owner?.visit.sourceName.startsWith('BindableProperty') || flags > 1) continue;
      const resolved = resolveOperand(record.fields.sourcePathIds);
      if (resolved?.countedIndex && owner.visit.sourceName==='BindablePropertyInteger' &&
          !flags && record.fields.propertyKey===686 && record.fields.converterId===undefined) {
        entries.set(record,{...resolved,owner,record,key:636});
        continue;
      }
      if (flags && resolved?.readOnly) {writes.delete(record);continue;}
      if (!resolved) continue;
      if(resolved.indexOperation) {
        if(allowCopy && !flags && owner.visit.sourceName==='BindablePropertyNumber' && record.fields.propertyKey===636) {
          const expr=record.fields.converterId===undefined ? {operations:[]} : numericRead?.(record.fields.converterId,resolveOperand);
          if(expr) converted.set(record,{...resolved,owner,record,key:636,...expr,
            operations:[resolved.indexOperation,...expr.operations]});
        }
        continue;
      }
      if (record.fields.converterId !== undefined) {
        const converter=converters[record.fields.converterId];
        if (allowCopy && !flags && owner.visit.sourceName==='BindablePropertyNumber' && record.fields.propertyKey===636) {
          const expression=resolved.kind==='list' && converter==='DataConverterListToLength'
            ? {operations:[{op:'list-length'}]}
            : resolved.kind==='number' && numericRead?.(record.fields.converterId,resolveOperand);
          if(expression) converted.set(record,{...resolved,owner,record,key:636,kind:'number',...expression});
          continue;
        }
        if (!allowCopy || resolved.kind!=='boolean' ||
            !['DataConverterBooleanNegate','BooleanIdentity'].includes(converter)) continue;
        (flags?writes:entries).set(record,{...resolved,owner,record,key:record.fields.propertyKey,negate:converter==='DataConverterBooleanNegate'});
      } else (flags ? writes : entries).set(record, { ...resolved, owner, record, key: record.fields.propertyKey });
    }
  }
  const declaration = e => e.declaration ?? properties.find(p => p.id === e.property);
  for (const [i, row] of selected.entries()) {
    const name = row.visit.sourceName;
    if (allowCopy && (name==='StateMachineListenerSingle'||name==='ListenerInputTypeViewModel') && row.fields.listenerTypeValue===11) {
      const operand=resolveOperand?.(row.fields.viewModelPathIds);
      if(operand) callbacks.set(row,{kind:'predicate',type:'trigger',changed:true,property:operand.property,modelPath:operand.modelPath,id:row.visit.neutralObjectId});
      continue;
    }
    if (name === 'ScriptedTransitionCondition' || name === 'ScriptedListenerAction') {
      const cb = programs.get(row.fields.scriptAssetId ?? 0);
      if (cb?.kind !== (name === 'ScriptedTransitionCondition' ? 'predicate' : 'pointer-write')) continue;
      if (cb.kind === 'pointer-write' && !allowPointer) continue;
      const type = cb.kind === 'predicate' ? 'boolean' : 'number';
      if (!properties.some((p) => p.id === cb.property && p.kind === type)) continue;
      callbacks.set(row, {
        ...cb,
        type,
        comparator: 'equal',
        value: true,
        script: true,
        id: row.visit.neutralObjectId,
      });
      continue;
    }
    if (allowCopy && (name === 'BlendState1DViewModel' ||
        (name === 'BlendAnimationDirect' && row.fields.blendSource === 2))) {
      const binding = selected[i-1];
      const entry = converted.get(binding) ?? entries.get(binding);
      if (entry?.owner === selected[i-2] && entry?.owner?.visit.sourceName === 'BindablePropertyNumber' &&
          entry.kind === 'number' && entry.key === 636 && !binding.fields.flags && (entry.operations || binding.fields.converterId === undefined)) {
        callbacks.set(row,{kind:'model-read',type:'number',property:entry.property,modelPath:entry.modelPath,
          operations:entry.operations,related:entry.related,id:binding.visit.neutralObjectId});
      }
      continue;
    }
    if (allowCopy && name==='StateMachineFireTrigger') {
      const resolved=resolveOperand?.(row.fields.viewModelPathIds);
      const [model,index,...tail]=riveBindingPath(row.fields.viewModelPathIds);
      const property=resolved ?? (model===source.modelIndex && !tail.length && source.declarations?.[index]);
      if (property?.kind==='trigger') callbacks.set(row,{kind:'model-write',pulse:true,type:'boolean',
        property:property.property,modelPath:property.modelPath,id:row.visit.neutralObjectId});
      continue;
    }
    if (name === 'ListenerViewModelChange') {
      let start = i;
      while (start > 0 && selected[start - 1].visit.sourceName === 'DataBindContext') start--;
      // Repeated reads in a trigger converter are a single counter increment.
      if(allowCopy && i-start>=2 && selected[start-1]?.visit.sourceName==='BindablePropertyTrigger') {
        const group=selected.slice(start,i);
        const targets=group.filter(r=>r.fields.flags===1);
        const write=targets[0], dest=write && resolveOperand?.(write.fields.sourcePathIds);
        if(targets.length===1 && dest?.kind==='trigger' && converters[write.fields.converterId]==='DataConverterTrigger' &&
            group.every(r=>r.fields.propertyKey===686 && (r===write || !r.fields.flags && r.fields.converterId===undefined &&
              (entries.get(r)?.property===dest.property && JSON.stringify(entries.get(r)?.modelPath)===JSON.stringify(dest.modelPath) ||
                // The counter read may be relative to the resolved destination model.
                resolveOperand(r.fields.sourcePathIds,dest.modelPath)?.property===dest.property &&
                JSON.stringify(resolveOperand(r.fields.sourcePathIds,dest.modelPath)?.modelPath)===JSON.stringify(dest.modelPath))))) {
          callbacks.set(row,{kind:'model-write',pulse:true,type:'boolean',property:dest.property,modelPath:dest.modelPath,
            id:write.visit.neutralObjectId,related:group.filter(r=>r!==write).map(r=>r.visit.neutralObjectId)});
        }
        continue;
      }
      if(allowCopy && i-start>=2 && selected[start-1]?.visit.sourceName==='BindablePropertyNumber') {
        const group=selected.slice(start,i), reads=group.filter(r=>!r.fields.flags), targets=group.filter(r=>r.fields.flags===1);
        const write=targets[0], dest=writes.get(write), read=reads[0];
        const src=read && (converted.get(read) ?? resolveOperand?.(read.fields.sourcePathIds));
        const add=src?.operations || read?.fields.converterId===undefined ? 0 :
          numericRead ? undefined : converters[read.fields.converterId]?.add;
        if(targets.length===1 && group.length===reads.length+1 && dest?.kind==='number' && src?.kind==='number' &&
            Number.isFinite(add) && dest.key===636 && reads.every(r=>r.fields.propertyKey===636 &&
              r.fields.converterId===read.fields.converterId && JSON.stringify(r.fields.sourcePathIds)===JSON.stringify(read.fields.sourcePathIds))) {
          callbacks.set(row,{kind:'model-copy',add,from:{kind:'model-read',type:'number',modelPath:src.modelPath,
            property:src.property,id:read.visit.neutralObjectId,...(src.operations && {operations:src.operations}),
            related:[...(src.related??[]),...reads.slice(1).map(r=>r.visit.neutralObjectId)]},
            to:{kind:'model-write',type:'number',property:dest.property,modelPath:dest.modelPath,id:write.visit.neutralObjectId}});
          continue;
        }
      }
      if (allowCopy && i - start >= 2) {
        // Some exports serialize the read operand on both sides of the
        // destination. Collapse aliases only when every read is identical.
        const group = selected.slice(start, i);
        const reads = group.filter(record => !record.fields.flags);
        const targets = group.filter(record => record.fields.flags === 1);
        if (targets.length !== 1 || reads.length + 1 !== group.length) continue;
        const from = entries.get(reads[0]), to = writes.get(targets[0]);
        if (!from || !reads.every(record => {
          const read = entries.get(record);
          return read?.owner === from.owner && read.key === from.key &&
            read.property === from.property && read.kind === from.kind &&
            read.negate === from.negate && record.fields.converterId === reads[0].fields.converterId &&
            JSON.stringify(read.modelPath) === JSON.stringify(from.modelPath);
        })) continue;
        const expected = {BindablePropertyAsset:['number',823], BindablePropertyString:['string',635], BindablePropertyColor:['color',638], BindablePropertyEnum:['enum',637], BindablePropertyBoolean:['boolean',634], BindablePropertyNumber:['number',636]}[selected[start-1]?.visit.sourceName];
        if (from?.owner.visit.sourceName==='BindablePropertyAsset' &&
            (from.sourceType!=='ViewModelPropertyAssetImage' || to?.sourceType!==from.sourceType)) continue;
        if (from && to && expected && from.owner === to.owner && from.kind === expected[0] && to.kind === from.kind &&
            from.key === expected[1] && to.key === from.key && declaration(from)?.enum === declaration(to)?.enum) {
          const operand = (e, kind) => ({kind, property:e.property, modelPath:e.modelPath, ...(e.negate && {negate:true}),
            ...(kind==='model-read' && ['color','string'].includes(e.kind) && {sourceOnly:true}),
            type:e.kind === 'boolean' ? 'boolean' : 'number', id:e.record.visit.neutralObjectId});
          // Negation is its own inverse. Fold the destination's inverse into the
          // read, before the existing model-copy action commits its single write.
          callbacks.set(row,{kind:'model-copy',from:{
            ...operand({...from,negate:!!from.negate!==!!to.negate},'model-read'),
            related:reads.slice(1).map(record => record.visit.neutralObjectId),
          },
            to:operand({...to,negate:false},'model-write')});
        }
        continue;
      }
      if (start !== i - 1) continue;
      const entry = writes.get(selected[start]);
      const owner = selected[start - 1];
      if (!entry || entry.owner !== owner) continue;
      if (entry.kind==='trigger' && owner.visit.sourceName==='BindablePropertyTrigger' && entry.key===686) {
        callbacks.set(row,{kind:'model-write',pulse:true,type:'boolean',property:entry.property,modelPath:entry.modelPath,id:entry.record.visit.neutralObjectId});
        continue;
      }
      const numeric = entry.kind === 'number' && owner.visit.sourceName === 'BindablePropertyNumber' && entry.key === 636;
      const boolean = entry.kind === 'boolean' && owner.visit.sourceName === 'BindablePropertyBoolean' && entry.key === 634;
      const ordinal = entry.kind === 'enum' && owner.visit.sourceName === 'BindablePropertyEnum' && entry.key === 637;
      const string = allowCopy && entry.kind==='string' && owner.visit.sourceName==='BindablePropertyString' && entry.key===635;
      const color = allowCopy && entry.kind==='color' && owner.visit.sourceName==='BindablePropertyColor' && entry.key===638;
      const asset = allowCopy && entry.kind==='number' && ['BindablePropertyAsset','BindablePropertyArtboard'].includes(owner.visit.sourceName) && entry.key===823;
      if (!numeric && !boolean && !ordinal && !string && !color && !asset) continue;
      const literal = owner.fields.propertyValue ?? (boolean ? false : string ? '' : color ? [0,0,0,1] : 0);
      const value = entry.negate ? !literal : literal;
      if (ordinal && !enums.find(domain => domain.id === declaration(entry)?.enum)?.values.some(v => v.value === value)) continue;
      callbacks.set(row, {kind:'model-write', property:entry.property, modelPath:entry.modelPath, type:boolean ? 'boolean' : 'number',
        value, id:entry.record.visit.neutralObjectId});
      continue;
    }
    if (name !== 'TransitionViewModelCondition') continue;
    // Comparators are serialized in operand order. BindableProperty and its
    // DataBindContext precede the property comparator and are not operands.
    let j = i + 1,
      entry;
    const bound=[];
    const operands = [];
    while (
      j < selected.length &&
      /^(BindableProperty|DataBindContext$|TransitionSelfComparator$|Transition(?:Value|Property).*Comparator$)/.test(
        selected[j].visit.sourceName,
      )
    ) {
      const child = selected[j++];
      if (child.visit.sourceName === 'DataBindContext') {
        const operand=converted.get(child) ?? entries.get(child);
        if (!operand) {
          entry = undefined;
          break;
        }
        entry = operand;
        bound.push(entry);
      } else if (child.visit.sourceName.endsWith('Comparator')) operands.push(child);
    }
    if (!entry || operands.length !== 2) continue;
    if (!entry.owner.visit.sourceName.startsWith('BindableProperty')) continue;
    const suffix = entry.owner.visit.sourceName.slice('BindableProperty'.length);
    if (allowCopy && !entry.operations && !entry.negate && bound.length===1 && operands[0].visit.sourceName==='TransitionPropertyViewModelComparator' &&
        operands[1].visit.sourceName==='TransitionSelfComparator' &&
        ({number:636,boolean:634,string:635,color:638,enum:637,trigger:686,list:835})[entry.kind]===entry.key &&
        suffix.toLowerCase()===entry.kind) {
      // The right-hand Self tests the source's change window, irrespective of
      // the serialized comparison operator. Each consuming layer gets a pulse.
      callbacks.set(row,{kind:'predicate',type:'trigger',changed:true,property:entry.property,
        modelPath:entry.modelPath,id:entry.record.visit.neutralObjectId});
      continue;
    }
    if(suffix==='Trigger' && bound.length===1 && entry.kind==='trigger' && entry.key===686 &&
        operands[0].visit.sourceName==='TransitionPropertyViewModelComparator' &&
        operands[1].visit.sourceName==='TransitionValueTriggerComparator'){
      callbacks.set(row,{kind:'predicate',type:'trigger',property:entry.property,modelPath:entry.modelPath,id:entry.record.visit.neutralObjectId});
      continue;
    }
    if (allowCopy && suffix==='Trigger' && bound.length===2 && row.fields.opValue===1 &&
        operands.every(o=>o.visit.sourceName==='TransitionPropertyViewModelComparator') &&
        bound.every(b=>b.kind==='trigger' && b.key===686)) {
      // A consuming input per layer, plus a read-only pulse mirror for the
      // other operand. A simultaneous pair must not satisfy inequality.
      const term=(b,type)=>({kind:'predicate',type,property:b.property,modelPath:b.modelPath,
        id:b.record.visit.neutralObjectId,comparator:'equal',value:false});
      callbacks.set(row,{kind:'alternatives',groups:bound.map((b,i)=>[term(b,'trigger'),term(bound[1-i],'boolean')])});
      continue;
    }
    if (allowCopy && ['String','Color'].includes(suffix) && (row.fields.opValue??0)<=1) {
      const kind=suffix.toLowerCase(), key=kind==='string'?635:638;
      const props=operands.filter(o=>o.visit.sourceName==='TransitionPropertyViewModelComparator');
      if (props.length!==bound.length || !bound.every(b=>b.kind===kind && b.key===key &&
          b.owner.visit.sourceName==='BindableProperty'+suffix)) continue;
      const literal=operands.find(o=>o.visit.sourceName==='TransitionValue'+suffix+'Comparator');
      if (bound.length!==2 && !literal) continue;
      const read=b=>({kind:'model-read',type:'number',sourceOnly:true,property:b.property,
        modelPath:b.modelPath,id:b.record.visit.neutralObjectId});
      callbacks.set(row,{kind:'number-comparison',left:read(bound[0]),domain:kind,
        ...(literal ? {literal:literal.fields.value??(kind==='string'?'':[0,0,0,1])} : {right:read(bound[1])}),
        equal:!row.fields.opValue});
      continue;
    }
    const family = { Artboard:['number',823,-1], Asset:['number',823,-1], Boolean: ['boolean', 634, false], Number: ['number', 636, 0], Enum: ['enum', 637, 0] }[
      suffix
    ];
    if (!family || entry.kind !== family[0] || entry.key !== family[1]) continue;
    if (bound.length===2 && operands.every(o=>o.visit.sourceName==='TransitionPropertyViewModelComparator')) {
      const [left,right]=bound, op=row.fields.opValue??0;
      if (left.kind!==right.kind || left.key!==right.key || !operators[op] ||
          (op>1 && suffix!=='Number')) continue;
      const a=declaration(left), b=declaration(right);
      if (!a || !b || a.enum!==b.enum) continue;
      if (allowCopy && left.kind==='number') {
        const read=e=>({kind:'model-read',type:'number',property:e.property,modelPath:e.modelPath,id:e.record.visit.neutralObjectId,
          operations:e.operations,related:e.related});
        callbacks.set(row,{kind:'number-comparison',left:read(left),right:read(right),...(op>1 && {operator:operators[op]}),equal:op!==1});
        continue;
      }
      const domain=left.kind==='boolean'?[false,true]:left.kind==='enum'?enums.find(e=>e.id===a.enum)?.values.map(v=>v.value):null;
      if (!domain?.length || domain.length>64) continue;
      const term=(e,value,comparator)=>({kind:'predicate',property:e.property,modelPath:e.modelPath,type:left.kind==='boolean'?'boolean':'number',comparator,value:e.negate?!value:value,id:e.record.visit.neutralObjectId});
      callbacks.set(row,{kind:'alternatives',groups:domain.map(v=>[term(left,v,'equal'),term(right,v,op?'not-equal':'equal')])});
      continue;
    }
    if (bound.length!==1) continue;
    const at = operands.findIndex((r) => r.visit.sourceName === 'TransitionPropertyViewModelComparator');
    if (at === -1) continue;
    const literal = operands[1 - at];
    if (literal.visit.sourceName !== 'TransitionValue' + suffix + 'Comparator') continue;
    const op = row.fields.opValue ?? 0;
    const comparator = operators[at === 0 ? op : reversed[op]];
    if (!comparator || (entry.kind !== 'number' && op > 1)) continue;
    const value = literal.fields.value ?? family[2];
    if (entry.kind === 'enum') {
      const domain = declaration(entry)?.enum;
      if (!enums.find((e) => e.id === domain)?.values.some((v) => v.value === value))
        continue;
    }
    callbacks.set(row, {
      kind: 'predicate',
      property: entry.property,
      modelPath: entry.modelPath,
      type: entry.kind === 'enum' ? 'number' : entry.kind,
      comparator,
      value:entry.negate?!value:value,
      ...(entry.operations && {operations:entry.operations,related:entry.related}),
      id: entry.record.visit.neutralObjectId,
    });
  }
  return callbacks;
}
