import {lowerBoundCore, riveBindingPath} from './bound-properties.mjs';
import {numericExpression} from './computed-numbers.mjs';
import {converterRecords} from './live-conditions.mjs';
import {integerFormula,arithmeticTokens} from './integer-formula.mjs';

// A group item refers to the file's converter table, not the object index.
// Only admit complete, type-correct chains with supported formatting.
export function textConverter(records,programs=new Map()) {
  const table = converterRecords(records);
  const formulas=new Map();
  let tokens;
  for (const row of records) {
    const name=row.visit.sourceName;
    if (name==='DataConverterFormula') formulas.set(row,tokens=[]);
    else if (name.startsWith('FormulaToken') || name==='DataBindContext') tokens?.push(row);
    else tokens=undefined;
  }
  const groups = new Map();
  let group;
  for (const row of records) {
    if (row.visit.sourceName === 'DataConverterGroupItem') group?.push(row.fields.converterId);
    else {
      group = undefined;
      if (row.visit.sourceName === 'DataConverterGroup') groups.set(row, group = []);
    }
  }
  const eases=records.filter(r=>r.visit.sourceName.endsWith('Interpolator')&&!r.visit.sourceName.startsWith('DataConverter'));
  return (id, kind, leaf, related) => {
    const operations = [];
    const stack = new Set();
    let integerSource = kind === 'integer';
    let visited = 0, integerBound = integerSource ? 100_000 : undefined;
    function append(index) {
      const row = table[index];
      if (++visited > 128 || !Number.isSafeInteger(index) || !row || stack.has(index) || stack.size >= 32) return false;
      const children = groups.get(row);
      if (children) {
        stack.add(index);
        const ok = children.length > 0 && children.every(append);
        stack.delete(index);
        return ok;
      }
      const name = row.visit.sourceName;
      if(leaf && !integerSource && kind==='number' && ['DataConverterRangeMapper','DataConverterOperationValue','DataConverterInterpolator','DataConverterFormula'].includes(name)) {
        const expression=numericExpression(records,table,eases,index,leaf);
        if(!expression)return false;
        related.push(...expression.related);
        operations.push({op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',arguments:expression.args});
      } else if (kind==='string' && name==='ScriptedDataConverter' && programs.get(row.fields.scriptAssetId??0)?.kind==='strip-special-characters') {
        const at=records.indexOf(row), input=records[at+1], next=records[at+2]?.visit.sourceName;
        if (input?.visit.sourceName!=='ScriptInputBoolean' || input.fields.name!=='keepSpaces' ||
            next?.startsWith('ScriptInput') || next==='DataBindContext') return false;
        operations.push({op:'custom',protocol:'org.haiyue.text-filter',port:'ascii-alphanumeric',
          arguments:{keepSpaces:!!input.fields.propertyValue}});
      } else if(name==='DataConverterToNumber' && ['string','number','boolean','color','enum'].includes(kind)) {
        operations.push({op:'custom',protocol:'org.haiyue.formula-f32',port:'number',arguments:{}});
        kind='number';
      } else if(name==='DataConverterStringRemoveZeros' && kind==='string') {
        operations.push({op:'remove-trailing-zeros'});
      } else if(kind==='number' && name==='DataConverterRounder') {
        const places=row.fields.decimals??0;
        if(!Number.isInteger(places)||places<0||places>20) return false;
        operations.push({op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',
          arguments:{tokens:['input',10**places,'*','f2:1',10**places,'/']}});
      } else if(kind==='number' && name==='DataConverterInterpolator' && records[records.indexOf(row)+1]?.visit.sourceName!=='DataBindContext') {
        const {duration=1,interpolationType=1,interpolatorId}=row.fields;
        if(!Number.isFinite(duration)||duration<0 || interpolatorId!==undefined || ![1,2].includes(interpolationType)) return false;
        if(duration) operations.push({op:'interpolate',duration,easing:[0,0,1,1]});
      } else if(kind==='number' && name==='DataConverterOperationValue' && records[records.indexOf(row)+1]?.visit.sourceName!=='DataBindContext') {
        const tokens=arithmeticTokens(row.fields.operationType??0,['input'],row.fields.operationValue??1);
        if(!tokens) return false;
        operations.push({op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',arguments:{tokens}});
      } else if (kind === 'boolean' && name === 'DataConverterBooleanNegate') {
        operations.push({op:'boolean-not'});
      } else if (kind === 'boolean' && name === 'DataConverterToString') {
        operations.push({op:'to-number'}, {op:'to-string'});
        kind = 'string';
      } else if (kind === 'string' && name === 'DataConverterToString') {
        operations.push({op:'to-string'});
      } else if (kind === 'list' && name === 'DataConverterListToLength') {
        operations.push({op:'list-length'});
        kind = 'number';
        integerSource = true;
        integerBound = 100_000; // HYA composition list budget
      } else if (name==='DataConverterFormula') {
        if(!['integer','number'].includes(kind)) return false;
        const floating=!integerSource;
        const formula=integerFormula(formulas.get(row),integerBound,floating);
        if (!formula) return false;
        integerBound=formula.bound;
        operations.push(floating ? {op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',arguments:{tokens:formula.tokens.map(t=>t.value)}} :
          {op:'formula',tokens:formula.tokens});
      } else if (integerSource && (kind === 'number' || kind === 'integer') && name === 'DataConverterToString') {
        const flags = row.fields.flags ?? 0;
        if (!Number.isInteger(flags) || flags<0 || flags>7) return false;
        const decimals = flags & 1 ? row.fields.decimals ?? 0 : 6;
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 20) return false;
        operations.push({op:'to-string',decimals:(flags & 2) ? 0 : decimals});
        kind = 'string';
      } else if (kind === 'number' && name === 'DataConverterToString') {
        const flags=row.fields.flags??0, decimals=flags&1 ? row.fields.decimals??0 : 6;
        if(!Number.isInteger(flags) || flags<0 || flags>7 || !Number.isInteger(decimals) || decimals<0 || decimals>20) return false;
        operations.push({op:'custom',protocol:'org.haiyue.formula-f32',port:'format',arguments:{decimals}});
        if((flags&2) && decimals>0) operations.push({op:'remove-trailing-zeros'});
        kind = 'string';
      } else return false;
      if (name==='DataConverterToString' && (row.fields.flags & 4))
        operations.push({op:'custom',protocol:'org.haiyue.text-filter',port:'thousands',arguments:{}});
      return true;
    }
    return append(id) && kind === 'string' ? operations : undefined;
  };
}

export function lowerConvertedText(records,hierarchy,texts,{artifacts,coverageByObjectId,featureLedger,warnings},programs,shaping) {
  const part = artifacts.find(a=>a.capability==='data-binding');
  if (!part || !texts.size) return;
  const data = part.document;
  const compile = textConverter(records,programs);
  const formulas=new Map();
  const bindings = new Map();
  const boundRuns=new Set();
  let owner;
  for (const record of records) {
    if (record.visit.sourceName !== 'DataBindContext') { owner = record; continue; }
    const f = record.fields;
    if(owner?.visit.sourceName==='TextValueRun' && f.propertyKey===268) boundRuns.add(owner.visit.neutralObjectId);
    if (owner?.visit.sourceName !== 'TextValueRun' || f.propertyKey!==268 || f.flags || f.converterId===undefined) continue;
    const key = owner.visit.neutralObjectId;
    bindings.set(key,bindings.has(key) ? null : {owner,record});
  }
  if (!bindings.size) return;
  const outcomes = new Map();
  const address = (target,path) => JSON.stringify([target,path]);
  const occupied = new Set(data.bindings.filter(b=>b.direction!=='write').map(b=>address(b.target,b.targetPath)));
  const instances = new Map(data.instances.map(i=>[i.id,i]));
  const models = new Map(data.models.map(m=>[m.id,m]));
  const rows=new Map();
  const listSources=new Map(data.bindings.filter(b=>b.targetPath.length===1 && b.targetPath[0]==='items')
    .map(b=>[b.target,b.source]));
  for(const host of hierarchy.entries??[]) {
    const source=listSources.get(host.objectId);
    if(!host.listSlots || source?.mode!=='explicit') continue;
    for(const [index,slot] of host.listSlots.entries()) rows.set(slot.node,{source,
      op:{op:'custom',protocol:'org.haiyue.list-index',port:host.positionalList?'position':'item',
        arguments:host.positionalList?{index}:{item:slot.item}}});
  }
  for (const scope of hierarchy.bindingScopes) {
    const path = scope.modelPath ?? (scope.prefix ? undefined : []);
    const ref = path && (path.length ? hierarchy.resolvedModelPaths?.get(JSON.stringify(path))
      : {instance:data.instances[0]?.id,path:[]});
    let instance = instances.get(ref?.instance);
    for (const key of ref?.path ?? []) instance = instances.get(instance?.values[key]);
    const entries = [], byId = new Map();
    for (const slot of scope.slots.values()) {
      const binding = bindings.get(slot.sourceObjectId);
      if (!binding) continue;
      const {record} = binding;
      const id = record.visit.neutralObjectId;
      const indices = riveBindingPath(record.fields.sourcePathIds);
      const port=hierarchy.componentOperands?.get(scope.slots);
      const operand = port ? port(record.fields.sourcePathIds,path) : hierarchy.resolveOperand?.(path,record.fields.sourcePathIds);
      const local = indices.length===2 && indices[0]===scope.context.modelId;
      if(local && !operand?.countedIndex && scope.context.properties?.[indices[1]]?.sourceName==='ViewModelPropertySymbolListIndex') {
        const row=rows.get(scope.slots.get(0)?.objectId);
        const ops=row && compile(record.fields.converterId,'integer');
        if(!ops) {outcomes.set(id,false);continue;}
        const {instance,path:sourcePath}=row.source;
        entries.push({...binding,key:268,kind:'string',property:sourcePath.at(-1)});
        byId.set(id,{ops:[row.op,...ops],origin:{instance,path:sourcePath.slice(0,-1)}});
        continue;
      }
      const property = operand?.property ?? (local && scope.context.propertyNames[indices[1]]);
      const origin = operand ? hierarchy.resolvedModelPaths.get(JSON.stringify(operand.modelPath)) : ref;
      const declaration = operand?.declaration ?? models.get(instance?.model)?.properties.find(p=>p.id===property);
      const related=[];
      const ops = origin && declaration && compile(record.fields.converterId,declaration.kind,param=>{
        const field=param.fields.sourcePathIds;
        const leaf=port ? port(field,path) : hierarchy.resolveOperand?.(path,field);
        if(leaf?.kind!=='number')return;
        const from=hierarchy.resolvedModelPaths.get(JSON.stringify(leaf.modelPath));
        if(from)return {instance:from.instance,path:[...from.path,leaf.property]};
      },related);
      if (!ops) { outcomes.set(id,false); continue; }
      // A zero-length authored run has no style span. A homogeneous
      // paragraph with a single dynamic run can use the whole-text target.
      let wholeText=false;
      if(!slot.fields.text) {
        const runs=[...scope.slots.values()].filter(s=>s.sourceName==='TextValueRun' && s.fields.parentId===slot.fields.parentId);
        if(runs.length>1 && runs.every(s=>s===slot || (s.fields.styleId===slot.fields.styleId &&
            !boundRuns.has(s.sourceObjectId) && !s.keyedStrings))) {
          const at=runs.indexOf(slot), join=rs=>rs.map(r=>r.fields.text??'').join('');
          ops.push({op:'custom',protocol:'org.haiyue.text-filter',port:'surround',
            arguments:{prefix:join(runs.slice(0,at)),suffix:join(runs.slice(at+1))}});
          wholeText=true;
        }
      }
      entries.push({...binding,key:268,kind:'string',property,wholeText});
      byId.set(id,{ops,origin,related});
    }
    if (!entries.length) continue;
    const accepted = new Set();
    lowerBoundCore({entries,bind(id,property,target,targetPath) {
      const key = address(target,targetPath);
      if (occupied.has(key)) return;
      occupied.add(key);
      accepted.add(id);
      const {ops,origin} = byId.get(id);
      // A live number has no fixed set of strings. Retain the source font's
      // outlines and pair advances only for a single, unmodified value run.
      if (targetPath.join('.')==='components.0.text.value' && ops.some(op =>
          op.protocol==='org.haiyue.formula-f32' && op.port==='format')) {
        const plans=shaping?.textPlans.get(target);
        const plan=plans?.length===1 && plans[0];
        if (plan && !plan.transformedInk && !plan.opacityGroups && !plan.keyedForms && !plan.countForms) {
          const numeric=shaping.textShapers.get(target)?.get(plan.key)?.numericPlan?.();
          if (numeric) plan.numeric=numeric;
        }
      }
      let formulaId;
      if (ops.some(op=>op.op==='formula'||op.op==='custom')) {
        const signature=JSON.stringify(ops);
        if (!formulas.has(signature)) {
          let i=formulas.size;
          while (data.converters.some(c=>c.id==='rive-text-formula-'+i)) i++;
          formulas.set(signature,'rive-text-formula-'+i);
        }
        formulaId=formulas.get(signature);
      }
      const converter = formulaId ?? 'rive-text-'+ops.map(o=>o.op+(o.decimals===undefined?'':'-'+o.decimals)).join('-');
      if (!data.converters.some(c=>c.id===converter))
        data.converters.push({id:converter,version:1,operations:ops});
      data.bindings.push({id:scope.prefix+id,direction:'read',converter,target,targetPath,
        source:{mode:'explicit',instance:origin.instance,path:[...origin.path,property]}});
    }},scope.slots,new Map(),texts,true);
    for (const [id,entry] of byId) for(const member of [id,...(entry.related??[])])
      outcomes.set(member,(outcomes.get(member)??true) && accepted.has(id));
  }
  let count = 0;
  for (const [id,ok] of outcomes) if (ok) {
    coverageByObjectId.set(id,{capability:part.capability,artifactId:part.id});
    count++;
  }
  if (count) featureLedger.push({feature:'data-binding.converted-text',capability:part.capability,
    representation:'native-semantic',count,artifactId:part.id});
  // Only cover a script callback when every reference to that converter was lowered.
  const table=converterRecords(records);
  for(const [index,converter] of table.entries()) {
    if(converter.visit.sourceName!=='ScriptedDataConverter' ||
        programs?.get(converter.fields.scriptAssetId??0)?.kind!=='strip-special-characters') continue;
    const uses=records.filter(r=>r.visit.sourceName==='DataBindContext' && r.fields.converterId===index);
    if(!uses.length || !uses.every(r=>outcomes.get(r.visit.neutralObjectId)) ||
        records.some(r=>r.visit.sourceName==='DataConverterGroupItem' && r.fields.converterId===index)) continue;
    coverageByObjectId.set(converter.visit.neutralObjectId,{capability:part.capability,artifactId:part.id});
    const at=warnings.findIndex(w=>w.objectId===converter.visit.neutralObjectId &&
      w.message==='No native implementation for this embedded script callback');
    if(at>=0) warnings.splice(at,1);
  }
}
