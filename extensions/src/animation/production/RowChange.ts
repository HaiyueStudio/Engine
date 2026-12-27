import type {ProductionDataOwner, ProductionDataCommand} from './DataOwner.js';
import {ProductionFrameError, type ProductionFrameStage} from './FrameTransaction.js';

interface Rule {
  owner:string; path:string[]; index?:number; item?:string;
  machine:string; layers:string[]; watch:string; write:string; value:boolean;
  inputs:{id:string;value:boolean|number}[];
}
function check(value:unknown):asserts value is Rule {
  const r=value as Rule;
  const name=(s:unknown)=>typeof s==='string' && s.length>0;
  if(!r || !name(r.owner) || !Array.isArray(r.path) || !r.path.length || !r.path.every(name) ||
     (r.index===undefined ? !name(r.item) : !Number.isSafeInteger(r.index) || r.index<0 || r.item!==undefined) ||
     !name(r.watch) || !name(r.write) || r.watch===r.write || typeof r.value!=='boolean' ||
     !name(r.machine) || !Array.isArray(r.layers) || !r.layers.every(name) ||
     !Array.isArray(r.inputs) || r.inputs.some(i=>!i || !name(i.id) || !(typeof i.value==='boolean'||Number.isFinite(i.value))))
    throw new ProductionFrameError('E_HYA_RUNTIME_BINDING','rowChangeV1','invalid list row listener');
}

// The old row is never observed through a replacement's index. Only a
// successful frame advances the baseline used by the next change event.
export class RowChanges {
  private rules:Rule[]=[];
  private committed=new Map<Rule,{item:string; value:unknown}>();
  private resetting=new Set<Rule>();
  get active(){return this.rules.length>0;}
  register(raw:unknown,machine:string,targets:Map<string,()=>boolean>) {
    if(raw===undefined)return;
    check(raw);
    if(raw.machine!==machine)return;
    this.rules.push(raw);
    for(const layer of raw.layers) targets.set(layer,()=>!this.resetting.has(raw));
  }
  stage(data:ProductionDataOwner):ProductionFrameStage {
    const resets=new Map<string,ProductionDataCommand>();
    const instances=new Map(data.document.instances.map(i=>[i.id,i]));
    for(const binding of data.document.bindings) {
      if(binding.source.mode!=='explicit'||!binding.source.instance||binding.targetPath[0]!=='value')continue;
      const source=binding.source;
      const model=instances.get(binding.source.instance);
      if(!model?.model.startsWith('rive-state-scalar-model-'))continue;
      const value=model.values[source.path[0] as string];
      if(typeof value==='boolean'||typeof value==='number')
        resets.set(binding.target,{op:'set',instance:model.id,path:source.path,value});
    }
    return {id:'row-changes',phase:'atomic-data',prepare:()=>{
      const next=new Map<Rule,{item:string;value:unknown}>(),commands:ProductionDataCommand[]=[];
      const lists=new Map<string,{rows:readonly unknown[];members:Set<unknown>}>();
      this.resetting.clear();
      for(const rule of this.rules) {
        const key=JSON.stringify([rule.owner,rule.path]);
        let list=lists.get(key);
        if(!list) {
          const rows=data.readDuringFrame(rule.owner,rule.path);
          if(!Array.isArray(rows))throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',rule.owner,'expected a row list');
          lists.set(key,list={rows,members:new Set(rows)});
        }
        const item=rule.index===undefined ? list.members.has(rule.item)?rule.item:undefined : list.rows[rule.index];
        const prev=this.committed.get(rule);
        if(item===undefined || (prev && prev.item!==item)) {
          this.resetting.add(rule);
          if(prev)for(const input of rule.inputs) {
            const reset=resets.get(rule.machine+'/'+input.id);
            if(reset)commands.push(reset);
          }
        }
        if(item===undefined)continue;
        if(typeof item!=='string')throw new ProductionFrameError('E_HYA_RUNTIME_BINDING',rule.owner,'expected a row instance');
        const value=data.readDuringFrame(item,[rule.watch]);
        if(prev?.item===item && prev.value!==value)
          commands.push({op:'set',instance:item,path:[rule.write],value:rule.value});
        next.set(rule,{item,value});
      }
      if(commands.length)data.prepareCommands(commands).commit();
      return {commit:()=>{this.committed=next;},rollback:()=>{this.resetting.clear();}};
    }};
  }
}
