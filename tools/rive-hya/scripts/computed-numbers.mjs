import {converterRecords} from './live-conditions.mjs';
import {integerFormula,arithmeticTokens} from './integer-formula.mjs';

// A custom number with a to-source bind is a producer, not a visual target.
// Compile its converter graph separately for each mount. Never turn an
// unresolvable operand into a constant or share it with a sibling mount.
export function lowerComputedNumbers(records,hierarchy,source,outcomes) {
  const candidates=[];
  let board;
  for (const [i,row] of records.entries()) {
    if(row.visit.sourceName==='Artboard') board=row.visit.neutralObjectId;
    const binding=records[i+1];
    if(row.visit.sourceName==='CustomPropertyNumber' && binding?.visit.sourceName==='DataBindContext' &&
        binding.fields.propertyKey===243 && binding.fields.flags===1 && binding.fields.converterId!==undefined)
      candidates.push({board,row,binding});
  }
  if(!candidates.length) return;
  const eases=records.filter(r=>r.visit.sourceName.endsWith('Interpolator')&&!r.visit.sourceName.startsWith('DataConverter'));
  const table=converterRecords(records), plans=[], writers=new Map();
  const address=ref=>JSON.stringify([ref.instance,...ref.path]);
  for(const scope of hierarchy.bindingScopes) for(const entry of candidates) {
    if(scope.board!==entry.board) continue;
    const {row,binding}=entry, id=binding.visit.neutralObjectId;
    const resolve=hierarchy.componentOperands.get(scope.slots);
    function leaf(record,output=false) {
      const field=record.fields.sourcePathIds;
      const op=resolve ? resolve(field) : hierarchy.resolveOperand(scope.modelPath,field);
      if(op?.kind!=='number'||(output&&op.readOnly)) return;
      const ref=hierarchy.resolvedModelPaths.get(JSON.stringify(op.modelPath));
      if(ref) return {instance:ref.instance,path:[...ref.path,op.property]};
    }
    const destination=leaf(binding,true);
    const expression=destination && numericExpression(records,table,eases,binding.fields.converterId,leaf,[row.fields.propertyValue??0]);
    if(!expression?.args.refs.length) { outcomes.set(id,false); continue; }
    const plan={id,destination,scope,related:expression.related,refs:expression.args.refs,row,args:expression.args};
    plans.push(plan);
    const key=address(destination);
    writers.set(key,writers.has(key)?null:plan);
  }

  // Kahn order: ambiguous writers and cycles (including their dependents)
  // must remain diagnostics, even when the author declared consumers first.
  const ready=[];
  for(const plan of plans) {
    plan.dependencies=new Set(plan.refs.map(r=>writers.get(address(r))).filter(v=>v!==undefined));
    if(writers.get(address(plan.destination))!==plan) plan.dependencies.add(null);
    if(!plan.dependencies.size) ready.push(plan);
    for(const parent of plan.dependencies) if(parent) (parent.children??=[]).push(plan);
  }
  for(const plan of ready) {
    const {scope,id,destination,row}=plan;
    const converter='computed-'+scope.prefix+id;
    source.document.converters.push({id:converter,version:1,operations:[{op:'custom',
      protocol:'org.haiyue.formula-f32',port:'derive',arguments:plan.args}]});
    source.bind(scope.prefix+id,destination.path.at(-1),scope.slots.get(0).objectId,
      ['computedNumber',row.visit.neutralObjectId,row.fields.name||id],converter);
    Object.assign(source.document.bindings.at(-1),{source:{mode:'explicit',...destination},direction:'write'});
    for(const child of plan.children??[]) {
      child.dependencies.delete(plan);
      if(!child.dependencies.size) ready.push(child);
    }
  }
  for(const plan of plans) for(const id of [plan.id,...plan.related])
    outcomes.set(id,(outcomes.get(id)??true) && !plan.dependencies.size);
}

// Compile the same expression for custom producers, drawing and reverse
// bindings. Every invocation owns its operand addresses and interpolation state.
export function numericExpression(records,table,eases,index,leaf,input=['input']) {
  const refs=[], related=[], stack=new Set();
  let budget=128;
  const motions=[], operands=new Map();
  function operand(record,key) {
    if(record.fields.propertyKey!==key || record.fields.converterId!==undefined || record.fields.flags) return;
    const ref=leaf(record);
    if(!ref) return;
    related.push(record.visit.neutralObjectId);
    const token='ref'+(refs.push(ref)-1);
    operands.set(record,token);
    return token;
  }
  function compile(index,initial) {
    const converter=table[index];
    if(!converter || --budget<0 || stack.has(index) || stack.size>=32) return;
    const f=converter.fields;
    let i=converter.index+1;
    const type=()=>records[i]?.visit.sourceName;
    switch(converter.visit.sourceName) {
      case 'DataConverterGroup': {
        stack.add(index);
        let result=initial;
        while(type()==='DataConverterGroupItem') {
          result=compile(records[i++].fields.converterId,result);
          if(!result || result.length>128) return;
        }
        stack.delete(index);
        return result!==initial ? result : undefined;
      }
      case 'DataConverterFormula': {
        const rows=[], values=[];
        while(type()?.startsWith('FormulaToken')) {
          const token=records[i++];
          rows.push(token);
          if(token.visit.sourceName==='FormulaTokenValue') {
            const v=type()==='DataBindContext' ? operand(records[i++],777) : token.fields.operationValue??1;
            if(v===undefined) return;
            values.push(v);
          }
        }
        const code=integerFormula(rows,undefined,true);
        if(!code) return;
        let offset=0;
        const result=[];
        for(const token of code.tokens) {
          if(token.kind==='input') result.push(...initial);
          else result.push(token.kind==='value'?values[offset++]:token.value);
          if(result.length>128) return;
        }
        return result;
      }
      case 'DataConverterSystemNormalizer':
      case 'DataConverterSystemDegsToRads':
      case 'DataConverterOperationValue': {
        const v=type()==='DataBindContext'?operand(records[i++],681):f.operationValue??1;
        if(v!==undefined && type()!=='DataBindContext') return arithmeticTokens(f.operationType??0,initial,v);
        return;
      }
      case 'DataConverterInterpolator': {
        const duration=type()==='DataBindContext'?operand(records[i++],756):f.duration??1;
        if(duration===undefined || type()==='DataBindContext' ||
            (typeof duration==='number' && (!Number.isFinite(duration)||duration<0)))return;
        let easing=[0,0,1,1];
        if(f.interpolationType===2 && f.interpolatorId!==undefined) {
          const ease=eases[f.interpolatorId];
          if(ease?.visit.sourceName!=='CubicEaseInterpolator') return;
          const {x1=.42,y1=0,x2=.58,y2=1}=ease.fields;
          easing=[x1,y1,x2,y2];
        // An absent interpolator id leaves the SDK interpolator null.
        } else if(![1,2].includes(f.interpolationType??1)) return;
        if(!duration)return initial;
        motions.push({initial,duration,easing});
        return ['input'];
      }
      case 'DataConverterRangeMapper': {
        if((f.interpolationType??1)!==1 || f.interpolatorId!==undefined || (f.flags??0)>3) return;
        const range=[f.minInput??1,f.maxInput??1,f.minOutput??1,f.maxOutput??1];
        while(type()==='DataBindContext') {
          const record=records[i++], key=record.fields.propertyKey;
          const value=operand(record,key);
          if(value===undefined || key<716 || key>719) return;
          range[key-716]=value;
        }
        return [...initial,...range,'range'+(f.flags??0)];
      }
    }
  }
  const result=compile(index,input);
  if(!result || result.length>128 || refs.length>128 || motions.some(m=>m.initial.length>128)) return;
  const tokens=motions[0]?.initial??result;
  const stages=motions.map(({duration,easing},i)=>{
    const after=motions[i+1]?.initial??result;
    return {duration,easing,...((after.length!==1 || after[0]!=='input') && {after})};
  });
  const timing=stages.length>1 ? {motions:stages} : stages.length ? {motion:stages[0]} : {};
  return {args:{tokens,refs,...timing},related,operands};
}
