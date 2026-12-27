import {isFloat32Formula,computedNumberPort} from '../FormulaProtocol.js';
export {isFloat32Formula};
import { DataResourceOwner, InteractionRuntimeError } from './DataResourceOwner.js';
import type { CustomConverterPort, DataChange, DataObservationBatch, DataResourcePort, DataSubscription, RuntimeBinding, RuntimeConverter, RuntimeDataComponent, RuntimeDataDocument, RuntimeInstance, RuntimeModel, RuntimePath, RuntimeProperty, RuntimeValue } from './runtime-types.js';

interface MutableInstance { liveRow?: true; id: string; model: string; scope: 'default' | 'global' | 'local'; values: Record<string, RuntimeValue> }
interface Observer { instance?: string; path?: RuntimePath; listener: (batch: DataObservationBatch) => void; active: boolean }
interface Checkpoint { instances: Map<string, MutableInstance>; changes: DataChange[]; transactionId: number; triggers: Set<string> }
interface InterpolationState { start: number; current: number; target: number; elapsed: number; duration: number; easing: readonly [number, number, number, number] }
interface ConverterTriggerState { previous: RuntimeValue }
interface ComponentOwnerState { instance: string; component: RuntimeDataComponent; disposed: boolean }
export interface StatefulDataComponentBinding { readonly component: string; readonly instance: string; read(property: string): RuntimeValue; set(property: string, value: RuntimeValue): void; trigger(property: string): void; rebind(instance: string): void; dispose(): void }
export interface DataListTemplate {binding:string;slots:readonly string[];capacity?:number;variants?:readonly {slot:string;template:string}[]}
export interface DataBindingRuntimeOptions { readonly listTemplates?: readonly DataListTemplate[]; readonly frameConverters?: boolean; readonly converterPort?: CustomConverterPort; readonly resourcePort?: DataResourcePort; readonly maxListItems?: number; readonly maxObservers?: number }

interface FrameState {
  readonly token: object;
  readonly instances: Map<string, MutableInstance>;
  readonly pending: readonly DataChange[];
  readonly triggers: ReadonlySet<string>;
  readonly interpolations: ReadonlyMap<string, InterpolationState>;
  readonly converterTriggers: ReadonlyMap<string, ConverterTriggerState>;
  readonly components: ReadonlyMap<ComponentOwnerState, Readonly<{instance: string; disposed: boolean}>>;
}

export function isListIndex(op:Readonly<Record<string,unknown>>):boolean {
  if(op.op!=='custom'||op.protocol!=='org.haiyue.list-index') return false;
  const args=op.arguments as {item?:unknown;index?:number}|undefined;
  return op.port==='item' ? typeof args?.item==='string' && !!args.item :
    op.port==='position' && typeof args?.index==='number' && Number.isSafeInteger(args.index) && args.index>=0;
}
export function isTextFilter(op:Readonly<Record<string,unknown>>):boolean {
  if(op.op==='custom' && op.protocol==='org.haiyue.text-filter' && op.port==='thousands') return true;
  if(op.op==='custom' && op.protocol==='org.haiyue.text-filter' && op.port==='surround') {
    const args=op.arguments as {prefix?:unknown;suffix?:unknown}|undefined;
    return typeof args?.prefix==='string' && typeof args.suffix==='string';
  }
  return op.op==='custom' && op.protocol==='org.haiyue.text-filter' && op.port==='ascii-alphanumeric' &&
    typeof (op.arguments as {keepSpaces?:unknown}|undefined)?.keepSpaces==='boolean';
}
// Convert the exact binary32 fraction to fixed decimal, including halfway-even ties.
function formatFloat32(args:unknown,input:RuntimeValue):string {
  const decimals=(args as {decimals?:number}|null)?.decimals;
  if(decimals===undefined || !Number.isInteger(decimals)||decimals<0||decimals>20)
    throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE','$.converter.format','invalid decimal precision');
  const value=Math.fround(number(input));
  if(!Number.isFinite(value)) throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE','$.converter.format','expected finite float32');
  const f=new DataView(new ArrayBuffer(4));f.setFloat32(0,Math.abs(value));
  const bits=f.getUint32(0), exponent=bits>>>23;
  const mantissa=BigInt((bits&0x7fffff)+(exponent?0x800000:0));
  const power=(exponent||1)-150;
  const numerator=(mantissa<<BigInt(Math.max(0,power)))*10n**BigInt(decimals);
  const denominator=1n<<BigInt(Math.max(0,-power));
  const whole=numerator/denominator, twice=(numerator%denominator)*2n;
  const digits=String(whole+BigInt(twice>denominator || (twice===denominator && (whole&1n)===1n))).padStart(decimals+1,'0');
  return (value<0||Object.is(value,-0)?'-':'')+(decimals?digits.slice(0,-decimals)+'.'+digits.slice(-decimals):digits);
}
// Function IDs are serialized formula opcodes. Random requires per-instance RNG
// state and is deliberately excluded from this pure converter.
const formulaFunctions: ReadonlyArray<(...args:number[])=>number> = [
  Math.min, Math.max, x=>Math.sign(x)*Math.round(Math.abs(x)), Math.ceil, Math.floor,
  Math.sqrt, Math.pow, Math.exp, Math.log, Math.cos, Math.sin, Math.tan,
  Math.acos, Math.asin, Math.atan, Math.atan2,
];
function evaluateFloat32Formula(args:unknown,input:RuntimeValue,refs:readonly number[]=[]):number {
  const tokens=(args as {tokens?:unknown}|null)?.tokens, stack:number[]=[];
  const fail=():never=>{throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE','$.converter.formula','invalid float32 formula');};
  if(!Array.isArray(tokens)||tokens.length>128) return fail();
  for(const token of tokens){
    if(token==='input') stack.push(Math.fround(number(input)));
    else if(typeof token==='number' && Number.isFinite(token)) stack.push(Math.fround(token));
    else if(typeof token==='string' && /^ref[0-9]{1,3}$/.test(token)) {
      const value=refs[Number(token.slice(3))];
      if(value===undefined) return fail();
      stack.push(Math.fround(value));
    } else if(typeof token==='string' && /^range[0-3]$/.test(token)) {
      if(stack.length<5) return fail();
      const hi=stack.pop()!, lo=stack.pop()!, max=stack.pop()!, min=stack.pop()!;
      let value=stack.pop()!;
      const flags=Number(token.at(-1));
      if(value<min && (flags&1)) value=min;
      else if(value>max && (flags&2)) value=max;
      const f=Math.fround, t=f(f(value-min)/f(max-min));
      stack.push(lo===hi?lo:f(f(t*hi)+f(f(1-t)*lo)));
    } else if(typeof token==='string' && token.startsWith('f')) {
      const match=/^f(1[0-5]|[0-9]):([1-9][0-9]{0,2})$/.exec(token);
      if(!match) return fail();
      const id=Number(match[1]), count=Number(match[2]);
      if(count>stack.length || (id>=2 && count!==(id===6||id===15?2:1))) return fail();
      stack.push(Math.fround(formulaFunctions[id]!(...stack.splice(-count))));
    } else {
      const b=stack.pop(),a=stack.pop();
      if(a===undefined||b===undefined) return fail();
      let n:number;
      switch(token){
        case '+':n=a+b;break;
        case '-':n=a-b;break;
        case '*':n=a*b;break;
        case '/':n=a/b;break;
        case '%':n=Math.fround(a%Math.abs(b));if(n<0)n+=Math.abs(b);break;
        default:return fail();
      }
      stack.push(Math.fround(n));
    }
  }
  return stack.length===1 && Number.isFinite(stack[0]) ? stack[0]! : fail();
}

export class DataBindingRuntime {
  private readonly models: Map<string, RuntimeModel>; private readonly properties = new Map<string, Map<string, RuntimeProperty>>(); private readonly enums: Map<string, Set<number>>;
  private readonly converters: Map<string, RuntimeConverter>; private readonly bindings: Map<string, RuntimeBinding>; private readonly groups: Map<string, RuntimeDataDocument['propertyGroups'][number]>; private readonly components: Map<string, RuntimeDataComponent>;
  // A layout position follows the item currently occupying it; model IDs survive moves.
  private readonly rowPrototypes = new Map<string,string>();
  private readonly authoredRows = new Map<string,RuntimeInstance>();
  private readonly rowSources = new Map<string, {instance:string; path:RuntimePath; index:number}>();
  private readonly rowCapacities = new Map<string, number>();
  private readonly variantRows=new Map<string,{slot:string;template:string;child:string;defaults:Readonly<Record<string,RuntimeValue>>}[]>();
  private nextRow = 0;
  // The public change keeps the caller's path. Preserve the actual leaf
  // identity separately so a move or rebind cannot replay its pulse elsewhere.
  private readonly changedLeaves=new WeakMap<DataChange,string>();
  private readonly changeWindows=new WeakMap<DataObservationBatch,Set<string>>();
  private readonly observeChanges:boolean;
  private instances: Map<string, MutableInstance>; private readonly observers = new Set<Observer>(); private readonly pending: DataChange[] = []; private readonly triggers = new Set<string>();
  private readonly interpolations = new Map<string, InterpolationState>(); private readonly converterTriggers = new Map<string, ConverterTriggerState>(); private readonly componentOwners = new Set<ComponentOwnerState>();
  private transaction: Checkpoint | undefined; private transactionSequence = 0; private changeSequence = 0; private advanceSequence = 0; private disposed = false;
  private frameState: FrameState | undefined;
  private readonly computedNumbers:RuntimeBinding[]=[];
  private preparedAdvance: DataObservationBatch | undefined;
  readonly resourceOwner: DataResourceOwner | undefined; private readonly maxListItems: number; private readonly maxObservers: number;
  constructor(readonly document: RuntimeDataDocument, private readonly options: DataBindingRuntimeOptions = {}) {
    this.observeChanges=document.bindings.some(b=>b.targetPath?.length===1 && b.targetPath[0]==='changed');
    this.models = new Map(document.models.map(model => [model.id, model])); for (const model of document.models) this.properties.set(model.id, new Map(model.properties.map(property => [property.id, property])));
    this.enums = new Map(document.enums.map(item => [item.id, new Set(item.values.map(value => value.value))])); this.converters = new Map(document.converters.map(converter => [converter.id, converter])); this.bindings = new Map(document.bindings.map(binding => [binding.id, binding])); this.groups = new Map(document.propertyGroups.map(group => [group.id, group])); this.components = new Map(document.components.map(component => [component.id, component])); this.instances = new Map(document.instances.map(instance => [instance.id, mutableInstance(instance, this.properties.get(instance.model)!)]));
    if (options.listTemplates?.length) for (const row of document.instances) this.authoredRows.set(row.id,row);
    for (const template of options.listTemplates ?? []) {
      const source = this.bindings.get(template.binding)?.source;
      if (source?.mode !== 'explicit' || !source.instance) this.typeError(template.binding,'expected an explicit model list');
      const location = this.locate(source.instance,source.path,false);
      if (location.property.item?.kind !== 'model' || !Array.isArray(location.value) || location.value.length > template.slots.length)
        this.typeError(template.binding,'invalid template list or capacity');
      const address = key(source.instance,source.path);
      this.rowCapacities.set(address,Math.min(this.rowCapacities.get(address) ?? Infinity,template.capacity??template.slots.length));
      if(template.variants){
        const rows=template.variants.map(({slot,template:name})=>{
          const child=this.instance(slot).values[name];
          if(typeof child!=='string'||!template.slots.includes(slot)) return this.typeError(slot,'invalid typed list template');
          return {slot,template:name,child,defaults:{...this.instance(child).values}};
        });
        this.variantRows.set(address,rows);
        continue;
      }
      if (template.slots.length) this.rowPrototypes.set(address,template.slots.at(-1)!);
      template.slots.forEach((id,index) => {
        if (this.instance(id).model !== location.property.item?.model || this.rowSources.has(id))
          this.typeError(template.binding,'invalid or shared visual slot');
        this.rowSources.set(id,{instance:source.instance!,path:source.path,index});
      });
    }
    for(const binding of document.bindings) {
      if(binding.targetPath?.[0]!=='computedNumber') continue;
      const converter=binding.converter && this.converters.get(binding.converter);
      if(!converter || converter.operations.length!==1 || !isFloat32Formula(converter.operations[0]!) ||
          converter.operations[0]!.port!==computedNumberPort || binding.direction!=='write' || binding.source.mode!=='explicit')
        this.typeError(binding.id,'invalid computed number binding');
      this.computedNumbers.push(binding);
    }
    this.resourceOwner = options.resourcePort ? new DataResourceOwner(options.resourcePort) : undefined; this.maxListItems = options.maxListItems ?? 100_000; this.maxObservers = options.maxObservers ?? 1_000_000;
  }
  beginTransaction(): number { this.assertLive(); if (this.transaction) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE', '$', 'nested transactions are not allowed'); const transactionId = ++this.transactionSequence; this.transaction = { instances: new Map(this.instances), changes: [], transactionId, triggers: new Set(this.triggers) }; return transactionId; }
  commit(transactionId: number): void {
    const transaction = this.requireTransaction(transactionId);
    if (this.nextRow && transaction.changes.some(change => change.kind === 'list-remove' || change.kind === 'rebind' ||
        (change.kind === 'set' && (Array.isArray(change.previous) ||
          (typeof change.previous === 'string' && this.hasLiveRow(change.previous)))))) this.releaseDetachedRows();
    for (const change of transaction.changes) this.pending.push(change);
    this.transaction = undefined;
  }
  rollback(transactionId: number): void { const transaction = this.requireTransaction(transactionId); this.instances = transaction.instances; this.triggers.clear(); for (const trigger of transaction.triggers) this.triggers.add(trigger); this.transaction = undefined; }
  runTransaction(callback: (transactionId: number) => void): number { const id = this.beginTransaction(); try { callback(id); this.commit(id); return id; } catch (error) { this.rollback(id); throw error; } }
  set(instance:string,path:RuntimePath,value:RuntimeValue,transactionId:number):void {
    this.requireTransaction(transactionId);
    const index=path.at(-1);
    if(typeof index==='number' && value && typeof value==='object' && !Array.isArray(value)){
      const list=path.slice(0,-1), variants=this.variantRows.get(key(instance,list));
      if(!variants && this.rowPrototypes.has(key(instance,list))){
        const order=this.locate(instance,list,false).value as readonly RuntimeValue[];
        if(!Number.isSafeInteger(index)||index<0||index>=order.length) return this.pathError(instance,path,'list index is out of range');
        const next=this.createRow(this.rowPrototypes.get(key(instance,list))!,value);
        this.set(instance,list,order.map((id,i)=>i===index?next:id),transactionId);
        return;
      }
      if(variants){
        const order=this.locate(instance,list,false).value as readonly RuntimeValue[];
        if(!Number.isSafeInteger(index)||index<0||index>=order.length) return this.pathError(instance,path,'list index is out of range');
        const previous=this.instance(String(order[index]));
        const source=Object.values(previous.values).find(v=>typeof v==='string');
        const next=this.prepareTypedRow(instance,list,value,order,typeof source==='string'?source:undefined,transactionId,index);
        if(next!==order[index]) this.set(instance,list,order.map((id,i)=>i===index?next:id),transactionId);
        return;
      }
    }
    const location=this.locate(instance,path,true), next=cloneValue(value);
    this.validateValue(location.property,next,`instances.${instance}.${path.join('.')}`);
    if(Array.isArray(next)) this.validateRowOrder(instance,path,next);
    const previous=location.value;
    location.set(next);
    const pulse=location.property.kind==='trigger' && next===true;
    this.record(transactionId,instance,path,pulse?'trigger':'set',previous,next);
    if(this.observeChanges && (pulse || (previous!==next && (!Array.isArray(previous) || !Array.isArray(next) ||
        previous.length!==next.length || previous.some((v,i)=>v!==next[i]))))) {
      this.changedLeaves.set(this.transaction!.changes.at(-1)!,key(location.owner,[location.property.id]));
    }
    if(pulse) this.triggers.add(key(instance,path));
  }
  // Build the entire graph privately. Only publish validated instances. Authored
  // ids determine the defaults, even after a previous occupant edited the slot.
  private createRow(prototype:string, fields:RuntimeValue, nestedRoot=false):string {
    const pending:MutableInstance[]=[];
    const build=(seed:string,input:RuntimeValue,depth:number):string=>{
      if(depth>32 || pending.length>=16384 || this.instances.size+pending.length>=100000)
        throw new InteractionRuntimeError('E_DATA_RUNTIME_LIMIT',seed,'row expansion limit exceeded');
      const origin=this.authoredRows.get(seed);
      if(!origin || !input || typeof input!=='object' || Array.isArray(input)) return this.typeError(seed,'expected nested row fields');
      const properties=this.properties.get(origin.model)!;
      for(const name of Object.keys(input)) if(!properties.has(name)) this.typeError(name,'unknown row property');
      let id:string;
      do { id='live-row-'+ ++this.nextRow; } while(this.instances.has(id));
      const row=mutableInstance({id,model:origin.model,scope:'local',values:{}},properties);
      row.liveRow=true;
      pending.push(row);
      for(const [name,property] of properties) {
        const supplied=Object.hasOwn(input,name);
        let field=supplied?(input as Record<string,RuntimeValue>)[name]!:row.values[name]!;
        if(property.kind==='model') {
          const nested=origin.values[name];
          if(typeof nested!=='string') return this.typeError(name,'missing nested prototype');
          field=build(nested,supplied?field:{},depth+1);
        } else if(property.kind==='list') return this.typeError(name,'nested visual lists need their own factory');
        else if(!supplied && (depth>0 || nestedRoot) && property.kind!=='trigger') field=origin.values[name]??field;
        if(property.kind!=='model') this.validateValue(property,field,id+'.'+name);
        row.values[name]=cloneValue(field);
      }
      return id;
    };
    const id=build(prototype,fields,0);
    for(const row of pending) this.instances.set(row.id,row);
    return id;
  }
  private prepareTypedRow(instance:string,path:RuntimePath,value:RuntimeValue,order:readonly RuntimeValue[],source:string|undefined,tx:number,index?:number):string {
    const payload=value as Record<string,RuntimeValue>, variants=this.variantRows.get(key(instance,path))!;
    const same=index===undefined?undefined:variants.find(r=>r.slot===order[index] && r.template===payload.template);
    const row=same??variants.find(r=>r.template===payload.template && !order.includes(r.slot));
    if(!row || !payload.fields || typeof payload.fields!=='object' || Array.isArray(payload.fields))
      return this.pathError(instance,path,'expected an available template and row fields');
    const fields=payload.fields as Record<string,RuntimeValue>, model=this.properties.get(this.instance(row.child).model)!;
    for(const [name,field] of Object.entries(fields)){
      const property=model.get(name);
      if(!property) return this.typeError(name,'unknown row field');
      if(property.kind!=='model') this.validateValue(property,field,name);
    }
    const previous=source?this.instance(source):undefined;
    const oldModel=previous && this.properties.get(previous.model);
    for(const [name,fallback] of Object.entries(row.defaults)){
      const prop=model.get(name)!, old=oldModel?.get(name);
      if(prop.kind==='model') {
        if(typeof fallback!=='string') return this.typeError(name,'missing nested template');
        const nested=this.createRow(fallback,Object.hasOwn(fields,name)?fields[name]!: {},true);
        this.set(row.child,[name],nested,tx);
        continue;
      }
      const retained=previous && old?.kind===prop.kind && old.enum===prop.enum && prop.kind!=='trigger' ? previous.values[name] : undefined;
      this.set(row.child,[name],Object.hasOwn(fields,name)?fields[name]!:retained??fallback,tx);
    }
    return row.slot;
  }
  trigger(instance: string, path: RuntimePath, transactionId: number): void { this.set(instance, path, true, transactionId); }
  hasLiveRow(id:string):boolean {return this.instances.get(id)?.liveRow === true;}
  listInsert(instance: string, path: RuntimePath, index: number, value: RuntimeValue, transactionId: number): void {
    this.requireTransaction(transactionId);
    const variants=this.variantRows.get(key(instance,path));
    if(variants && value && typeof value==='object' && !Array.isArray(value)){
      const order=this.locate(instance,path,false).value as readonly RuntimeValue[];
      if(!Number.isSafeInteger(index)||index<0||index>order.length) return this.pathError(instance,path,'list insert index is out of range');
      if(order.length>=Math.min(this.maxListItems,this.rowCapacities.get(key(instance,path))!))
        throw new InteractionRuntimeError('E_DATA_RUNTIME_LIMIT',instance,'visual list capacity exceeded');
      value=this.prepareTypedRow(instance,path,value,order,undefined,transactionId);
    }
    if (this.rowCapacities.has(key(instance,path)) && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const location = this.locate(instance,path,false);
      const length = (location.value as readonly RuntimeValue[]).length;
      if (!Number.isSafeInteger(index) || index < 0 || index > length) this.pathError(instance,path,'list insert index is out of range');
      if (length >= Math.min(this.maxListItems,this.rowCapacities.get(key(instance,path))!))
        throw new InteractionRuntimeError('E_DATA_RUNTIME_LIMIT',instance,'visual list capacity exceeded');
      value=this.createRow(this.rowPrototypes.get(key(instance,path))!,value);
    }
    this.mutateList(instance, path, transactionId, 'list-insert', list => { if (!Number.isSafeInteger(index) || index < 0 || index > list.length) this.pathError(instance, path, 'list insert index is out of range'); list.splice(index, 0, cloneValue(value)); }, value); }
  listRemove(instance: string, path: RuntimePath, index: number, transactionId: number): void { this.mutateList(instance, path, transactionId, 'list-remove', list => { if (!Number.isSafeInteger(index) || index < 0 || index >= list.length) this.pathError(instance, path, 'list remove index is out of range'); list.splice(index, 1); }); }
  listMove(instance: string, path: RuntimePath, from: number, to: number, transactionId: number): void { this.mutateList(instance, path, transactionId, 'list-move', list => { if (![from, to].every(value => Number.isSafeInteger(value) && value >= 0 && value < list.length)) this.pathError(instance, path, 'list move index is out of range'); const [entry] = list.splice(from, 1); list.splice(to, 0, entry!); }); }
  applyGroup(groupId: string, instance: string, transactionId: number): void { const group = this.groups.get(groupId); if (!group) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', groupId, 'unknown property group'); for (const operation of group.operations) { const op = operation.op; if (op === 'set') this.set(instance, operation.path as RuntimePath, operation.value as RuntimeValue, transactionId); else if (op === 'copy') this.set(instance, operation.path as RuntimePath, this.read(instance, operation.from as RuntimePath), transactionId); else if (op === 'trigger') this.trigger(instance, operation.path as RuntimePath, transactionId); else if (op === 'list-insert') this.listInsert(instance, operation.path as RuntimePath, operation.index as number, operation.value as RuntimeValue, transactionId); else if (op === 'list-remove') this.listRemove(instance, operation.path as RuntimePath, operation.index as number, transactionId); else if (op === 'list-move') this.listMove(instance, operation.path as RuntimePath, operation.from as number, operation.to as number, transactionId); }
  }
  rebind(instance: string, values: Readonly<Record<string, RuntimeValue>>, transactionId: number): void { this.requireTransaction(transactionId); const current = this.instance(instance), previous = cloneValue(current.values) as RuntimeValue, properties = this.properties.get(current.model)!, replacement = mutableInstance({ ...current, values }, properties); for (const property of properties.values()) this.validateValue(property, replacement.values[property.id]!, `instances.${instance}.${property.id}`); current.values = replacement.values; this.record(transactionId, instance, [], 'rebind', previous, cloneValue(current.values) as RuntimeValue); }
  read(instance: string, path: RuntimePath): RuntimeValue {
    this.assertLive();
    // A direct property read needs no writable path closure.
    const segment = path[0];
    if (path.length === 1 && typeof segment === 'string') {
      const row = this.instance(instance);
      const property = this.properties.get(row.model)!.get(segment);
      if (property) {
        const value = row.values[segment];
        return cloneValue(value === undefined ? defaultValue(property) : value);
      }
    }
    return cloneValue(this.locate(instance, path, false).value);
  }
  // List mutations replace the backing array. Share its index across all
  // labels in a frame without exposing the backing value to a host converter.
  private readonly rowIndices = new WeakMap<readonly unknown[],Map<string,number>>();
  private bindingValue(instance:string,path:RuntimePath,converter?:string):RuntimeValue {
    const first=converter && this.converters.get(converter)?.operations[0];
    return first && isListIndex(first) ? this.locate(instance,path,false).value : this.read(instance,path);
  }
  readBinding(bindingId: string, autoContext: readonly string[] = []): RuntimeValue { this.assertLive(); const binding = this.bindings.get(bindingId); if (!binding) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', bindingId, 'unknown binding'); const instance = this.resolveSource(binding, autoContext), value = this.bindingValue(instance,binding.source.path,binding.converter); return binding.converter ? this.convert(binding.converter, value, JSON.stringify([bindingId, instance])) : value; }
  /** @internal Retain model-reference identity without guessing from string values. */
  bindingHasModelItems(bindingId: string, autoContext: readonly string[] = []): boolean {
    this.assertLive(); const binding = this.bindings.get(bindingId);
    if (!binding) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', bindingId, 'unknown binding');
    if (binding.converter) return this.converters.get(binding.converter)?.operations.at(-1)?.op === 'number-to-list';
    const property = this.locate(this.resolveSource(binding, autoContext), binding.source.path, false).property;
    return property.kind === 'list' && property.item?.kind === 'model';
  }
  /** @internal Canonical converter/cache identity is the resolved model, not the lookup path. */
  bindingInstance(bindingId: string, autoContext: readonly string[] = []): string {
    this.assertLive(); const binding = this.bindings.get(bindingId);
    if (!binding) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', bindingId, 'unknown binding');
    return this.resolveSource(binding, autoContext);
  }
  /** @internal Composition evaluates each known binding once after applying queued writes. */
  readBindingFrame(bindingId: string, autoContext: readonly string[], deltaSeconds: number): RuntimeValue {
    this.assertLive();
    if (!this.options.frameConverters || !this.preparedAdvance) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE', '$.binding', 'frame binding evaluation requires a prepared composition advance');
    const binding = this.bindings.get(bindingId);
    if (!binding) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', bindingId, 'unknown binding');
    const instance = this.resolveSource(binding, autoContext);
    if(binding.targetPath?.length===1 && binding.targetPath[0]==='changed') {
      const batch=this.preparedAdvance;
      let leaves=this.changeWindows.get(batch);
      if(!leaves) {
        leaves=new Set<string>();
        for(const change of batch.changes) {
          const leaf=this.changedLeaves.get(change);
          if(leaf!==undefined) leaves.add(leaf);
        }
        this.changeWindows.set(batch,leaves);
      }
      const location=this.locate(instance,binding.source.path,false);
      return leaves.has(key(location.owner,[location.property.id]));
    }
    const value=this.bindingValue(instance,binding.source.path,binding.converter);
    return binding.converter ? this.convert(binding.converter, value, JSON.stringify([bindingId, instance]), deltaSeconds) : value;
  }
  writeBinding(bindingId: string, value: RuntimeValue, transactionId: number, autoContext: readonly string[] = []): void { const binding = this.bindings.get(bindingId); if (!binding || binding.direction === 'read') throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', bindingId, 'binding is not writable'); if (binding.converter) {
      const operations=this.converters.get(binding.converter)?.operations??[];
      for(let i=operations.length-1;i>=0;i--) {
        const op=operations[i]!;
        if(isFloat32Formula(op) && op.port==='evaluate') {
          const inverse=(op.arguments as {inverse?:unknown}|undefined)?.inverse;
          if(inverse!==undefined)value=evaluateFloat32Formula({tokens:inverse},value,this.formulaOperands(bindingId,op.arguments));
        }
      }
    }
    this.set(this.resolveSource(binding, autoContext), binding.source.path, value, transactionId);
  }
  subscribe(listener: (batch: DataObservationBatch) => void, filter: Readonly<{ instance?: string; path?: RuntimePath }> = {}): DataSubscription { this.assertLive(); if (this.observers.size >= this.maxObservers) throw new InteractionRuntimeError('E_DATA_RUNTIME_LIMIT', '$.observers', 'observer budget exceeded'); const observer: Observer = { ...filter, listener, active: true }; this.observers.add(observer); let active = true; return Object.freeze({ unsubscribe: () => { if (!active) return; active = false; observer.active = false; this.observers.delete(observer); } }); }
  // Computed outputs are written in dependency order, inside the same
  // data barrier as the UI edits. Observers never see intermediate totals.
  private formulaOperands(id:string, args:unknown, required=false):number[] {
    const refs=(args as {refs?:{instance:string;path:string[]}[]}|undefined)?.refs;
    if(refs===undefined && !required) return [];
    if(!Array.isArray(refs)||refs.length>128) return this.typeError(id,'invalid operand table');
    return refs.map(ref=>{
      if(typeof ref?.instance!=='string'||!Array.isArray(ref.path)||!ref.path.length||ref.path.length>128||
          !ref.path.every(k=>typeof k==='string')) return this.typeError(id,'invalid operand address');
      return number(this.read(ref.instance,ref.path));
    });
  }
  private computeNumbers(deltaSeconds:number):void {
    if(!this.computedNumbers.length) return;
    this.runTransaction(tx=>{
      for(const binding of this.computedNumbers) {
        const {instance,path}=binding.source;
        const current=this.read(instance!,path);
        const value=this.convert(binding.converter!,current,JSON.stringify([binding.id,instance]),deltaSeconds);
        if(value!==current) this.writeBinding(binding.id,value,tx);
      }
    });
  }
  advance(deltaSeconds = 0, mode: 'publish' | 'prepare' = 'publish'): DataObservationBatch { this.assertLive(); if (this.preparedAdvance) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE', '$.advance', 'a prepared advance must be completed or rolled back'); if (this.transaction) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE', '$', 'cannot advance during a transaction'); if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE', '$.advance', 'delta must be a finite non-negative number'); if (!this.options.frameConverters) for (const state of this.interpolations.values()) advanceInterpolation(state, deltaSeconds); this.computeNumbers(deltaSeconds); const changes = Object.freeze(this.pending.splice(0)), batch = Object.freeze({ advance: ++this.advanceSequence, changes }); if (mode === 'prepare') { this.preparedAdvance = batch; return batch; } this.publishBatch(batch); return batch; }

  /** @internal A state action joins the existing rollback checkpoint. */
  writePrepared(binding:string,value:RuntimeValue):DataObservationBatch {
    const batch=this.preparedAdvance;
    if(!batch || !this.frameState || this.pending.length) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE',binding,'state action outside frame');
    this.runTransaction(tx=>this.writeBinding(binding,value,tx));
    return this.preparedAdvance=Object.freeze({...batch,changes:Object.freeze([...batch.changes,...this.pending.splice(0)])});
  }
  /** @internal Commit solved geometry to text-only consumers in the active checkpoint. */
  writeGeometry(values:readonly {instance:string;path:RuntimePath;value:number}[]):DataObservationBatch {
    const batch=this.preparedAdvance;
    if(!batch || !this.frameState || this.pending.length) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE','geometry','geometry outside frame');
    this.runTransaction(tx=>{for(const v of values)this.set(v.instance,v.path,v.value,tx);});
    return this.preparedAdvance=Object.freeze({...batch,changes:Object.freeze([...batch.changes,...this.pending.splice(0)])});
  }
  /** Internal composition barrier: state/layout may read triggers before observers consume them. */
  publishPreparedAdvance(batch: DataObservationBatch): void {
    this.assertLive();
    if (this.preparedAdvance !== batch) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE', '$.advance', 'prepared batch identity does not match');
    try {this.publishBatch(batch);} finally {this.preparedAdvance = undefined; this.clearTriggers();}
  }

  /** One bounded rollback checkpoint for a complete composition frame; never a public serialization. */
  captureFrame(): object {
    this.assertLive();
    if (this.frameState || this.transaction || this.preparedAdvance)
      throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE', '$.frame', 'a frame checkpoint requires an idle data owner');
    const token = Object.freeze({});
    this.frameState = {token, instances: new Map(this.instances), pending: [...this.pending], triggers: new Set(this.triggers),
      interpolations: new Map([...this.interpolations].map(([key, value]) => [key, {...value}])),
      converterTriggers: new Map([...this.converterTriggers].map(([key, value]) => [key, {previous: cloneValue(value.previous)}])),
      components: new Map([...this.componentOwners].map(owner => [owner, {instance: owner.instance, disposed: owner.disposed}]))};
    return token;
  }
  releaseFrame(token: object): void {this.requireFrame(token); this.frameState = undefined;}
  restoreFrame(token: object): void {
    const state = this.requireFrame(token);
    this.instances = state.instances;
    this.pending.length = 0; for (const change of state.pending) this.pending.push(change);
    this.triggers.clear(); for (const key of state.triggers) this.triggers.add(key);
    this.interpolations.clear(); for (const [key, value] of state.interpolations) this.interpolations.set(key, value);
    this.converterTriggers.clear(); for (const [key, value] of state.converterTriggers) this.converterTriggers.set(key, value);
    for (const owner of this.componentOwners) if (!state.components.has(owner)) owner.disposed = true;
    this.componentOwners.clear();
    for (const [owner, value] of state.components) {owner.instance = value.instance; owner.disposed = value.disposed; this.componentOwners.add(owner);}
    this.transaction = undefined; this.preparedAdvance = undefined; this.frameState = undefined;
  }
  private requireFrame(token: object): FrameState {
    this.assertLive();
    if (!this.frameState || this.frameState.token !== token) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE', '$.frame', 'frame checkpoint identity does not match');
    return this.frameState;
  }
  private publishBatch(batch: DataObservationBatch): void { const changes = batch.changes; for (const observer of [...this.observers]) { if (!observer.active) continue; const selected = changes.filter(change => (!observer.instance || observer.instance === change.instance) && (!observer.path || prefix(observer.path, change.path))); if (selected.length) observer.listener(Object.freeze({ advance: batch.advance, changes: Object.freeze(selected) })); } this.clearTriggers(); }
  private clearTriggers(): void { for (const triggerKey of this.triggers) { const [instance, path] = JSON.parse(triggerKey) as [string, RuntimePath]; const location = this.locate(instance, path, true); location.set(false); } this.triggers.clear(); }

  createComponentBinding(componentId: string, instanceId: string): StatefulDataComponentBinding { this.assertLive(); const component = this.components.get(componentId); if (!component) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', componentId, 'unknown stateful component'); const state: ComponentOwnerState = { component, instance: instanceId, disposed: false }; this.componentOwners.add(state); try { this.validateComponentInstance(state); } catch (error) { this.componentOwners.delete(state); throw error; } const runtime = this; return Object.freeze({ component: componentId, get instance() { return state.instance; }, read(property: string) { runtime.validateExposed(state, property); return runtime.read(state.instance, [property]); }, set(property: string, value: RuntimeValue) { runtime.validateExposed(state, property); runtime.runTransaction(id => runtime.set(state.instance, [property], value, id)); }, trigger(property: string) { runtime.validateExposed(state, property); runtime.runTransaction(id => runtime.trigger(state.instance, [property], id)); }, rebind(instance: string) { runtime.assertComponentLive(state); const previous = state.instance; state.instance = instance; try { runtime.validateComponentInstance(state); } catch (error) { state.instance = previous; throw error; } }, dispose() { if (state.disposed) return; state.disposed = true; runtime.componentOwners.delete(state); } }); }
  async replaceResource(slot: string, kind: 'image' | 'artboard' | 'font' | 'blob', id: string): Promise<unknown> { if (!this.resourceOwner) throw new InteractionRuntimeError('E_DATA_RUNTIME_PORT', slot, 'resource port is required'); return this.resourceOwner.replace(slot, kind, id); }
  dispose(): void { if (this.disposed) return; this.disposed = true; this.transaction = undefined; this.frameState = undefined; this.preparedAdvance = undefined; this.pending.length = 0; this.triggers.clear(); this.observers.clear(); this.interpolations.clear(); this.converterTriggers.clear(); for (const owner of this.componentOwners) owner.disposed = true; this.componentOwners.clear(); this.resourceOwner?.dispose(); this.options.converterPort?.dispose?.(); }
  get stats(): Readonly<{ instances: number; observers: number; pendingChanges: number; componentOwners: number; interpolations: number; transactionActive: boolean; disposed: boolean }> { return Object.freeze({ instances: this.instances.size, observers: this.observers.size, pendingChanges: this.pending.length, componentOwners: this.componentOwners.size, interpolations: this.interpolations.size, transactionActive: !!this.transaction, disposed: this.disposed }); }
  get hasActiveInterpolation(): boolean {return [...this.interpolations.values()].some(state => state.elapsed < state.duration);}

  private validateRowOrder(instance:string,path:RuntimePath,list:readonly RuntimeValue[]):void {
    if (!this.rowCapacities.size) return;
    const limit = this.rowCapacities.get(key(instance,path));
    if (limit === undefined) return;
    if (list.length > limit) throw new InteractionRuntimeError('E_DATA_RUNTIME_LIMIT',instance,'visual list capacity exceeded');
    if (new Set(list).size !== list.length) this.pathError(instance,path,'duplicate list identity');
  }
  private releaseDetachedRows():void {
    const detached = new Set<string>();
    for (const row of this.instances.values()) if (row.liveRow) detached.add(row.id);
    if (!detached.size) return;
    // Variant holders are permanent. Drop transient child references as soon
    // as the holder leaves its list, before tracing other live references.
    for(const [address,variants] of this.variantRows) {
      const [instance,path]=JSON.parse(address) as [string,RuntimePath];
      const order=this.locate(instance,path,false).value as readonly RuntimeValue[];
      const active=new Set(order);
      for(const row of variants) if(!active.has(row.slot)) {
        const child=this.instance(row.child);
        for(const [name,fallback] of Object.entries(row.defaults)) {
          const value=child.values[name];
          if(this.properties.get(child.model)!.get(name)?.kind==='model' &&
              typeof value==='string' && detached.has(value)) this.writableValues(child.id)[name]=fallback;
        }
      }
    }
    const pending=[...this.instances.values()].filter(row=>!row.liveRow);
    const retain=(id:string)=>{if(detached.delete(id)) pending.push(this.instance(id));};
    for(const owner of this.componentOwners) retain(owner.instance);
    while(pending.length) {
      const instance=pending.pop()!;
      for (const property of this.properties.get(instance.model)!.values()) {
        const value = instance.values[property.id];
        if (property.kind === 'model' && typeof value === 'string') retain(value);
        if (property.item?.kind === 'model' && Array.isArray(value)) for (const id of value) retain(id);
      }
    }
    for (const id of detached) this.instances.delete(id);
    for (const trigger of this.triggers) if (detached.has(JSON.parse(trigger)[0])) this.triggers.delete(trigger);
    if (detached.size && (this.interpolations.size || this.converterTriggers.size)) {
      for (const id of detached) for (const binding of this.bindings.values()) {
        const converter = binding.converter && this.converters.get(binding.converter);
        if (!converter) continue;
        for (const index of converter.operations.keys()) {
          const state = JSON.stringify([binding.id,id]) + ':' + converter.id + ':' + index;
          this.interpolations.delete(state);
          const args=converter.operations[index]!.arguments as {motions?:unknown[]}|undefined;
          if(Array.isArray(args?.motions)) for(let i=1;i<Math.min(128,args.motions.length);i++)
            this.interpolations.delete(state+':'+i);
          this.converterTriggers.delete(state);
        }
      }
    }
  }
  private mutateList(instance: string, path: RuntimePath, transactionId: number, kind: DataChange['kind'], mutate: (list: RuntimeValue[]) => void, inserted?: RuntimeValue): void { this.requireTransaction(transactionId); const location = this.locate(instance, path, true); if (location.property.kind !== 'list' || !Array.isArray(location.value)) this.pathError(instance, path, 'target is not a list'); const previous = cloneValue(location.value), list = [...location.value] as RuntimeValue[]; mutate(list); this.validateRowOrder(instance,path,list); if (list.length > this.maxListItems) throw new InteractionRuntimeError('E_DATA_RUNTIME_LIMIT', `instances.${instance}.${path.join('.')}`, 'list item budget exceeded'); if (inserted !== undefined) this.validateListItem(location.property, inserted, `instances.${instance}.${path.join('.')}`); location.set(list); this.record(transactionId, instance, path, kind, previous, cloneValue(list));
    if(this.observeChanges && (previous.length!==list.length || previous.some((v,i)=>v!==list[i])))
      this.changedLeaves.set(this.transaction!.changes.at(-1)!,key(location.owner,[location.property.id]));
  }
  // Checkpoints share untouched instances. Values are replaced wholesale
  // (including list edits), so copy just the owning record on first write
  // at each level. A transaction can run inside a frame checkpoint.
  private writableValues(id: string): MutableInstance['values'] {
    const instance = this.instance(id);
    if (this.frameState?.instances.get(id) !== instance && this.transaction?.instances.get(id) !== instance)
      return instance.values;
    const values = {...instance.values};
    this.instances.set(id, {...instance, values});
    return values;
  }

  private locate(instanceId: string, path: RuntimePath, writable: boolean): { owner:string; value: RuntimeValue; property: RuntimeProperty; set(value: RuntimeValue): void } { if (path.length === 0) this.pathError(instanceId, path, 'path must not be empty'); let instance = this.instance(instanceId), values = instance.values, model = instance.model, property: RuntimeProperty | undefined, value: RuntimeValue = null; for (let index = 0; index < path.length; index++) { const segment = path[index]!, props = this.properties.get(model)!; if (typeof segment !== 'string') this.pathError(instanceId, path, 'model property segment must be a string'); property = props.get(segment); if (!property) this.pathError(instanceId, path, `unknown property ${segment}`); value = (values[segment] === undefined ? defaultValue(property) : values[segment]!); if (index === path.length - 1) return { owner:instance.id, value, property, set: next => { this.writableValues(instance.id)[segment] = cloneValue(next); } }; if (property.kind === 'model') { if (typeof value !== 'string') this.pathError(instanceId, path, 'nested model value must reference an instance'); instance = this.instance(value); model = instance.model; values = instance.values; continue; } if (property.kind === 'list') { const itemIndex = path[++index]; if (typeof itemIndex !== 'number' || !Array.isArray(value) || itemIndex < 0 || itemIndex >= value.length) this.pathError(instanceId, path, 'list index is out of range'); const item = value[itemIndex]; if (index === path.length - 1) return { owner:instance.id, value: item!, property, set: next => { if (!writable) return; const list = [...value as readonly RuntimeValue[]]; list[itemIndex] = cloneValue(next); this.writableValues(instance.id)[segment] = list; } }; if (property.item?.kind !== 'model' || typeof item !== 'string') this.pathError(instanceId, path, 'list item is not a model reference'); instance = this.instance(item); model = instance.model; values = instance.values; continue; } this.pathError(instanceId, path, 'path continues through a scalar property'); } throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', instanceId, 'invalid path'); }
  private resolveSource(binding: RuntimeBinding, autoContext: readonly string[]): string { const source = binding.source; if (source.mode === 'explicit') {
      const id = source.instance!, slot = this.rowSources.get(id);
      if (!slot) return id;
      const list = this.locate(slot.instance,slot.path,false).value as readonly string[];
      return list[slot.index] ?? id;
    } const model = source.model!; if (source.mode === 'default') { const id = this.models.get(model)?.defaultInstance; if (!id) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', binding.id, 'model has no default instance'); return id; } if (source.mode === 'global') { const item = [...this.instances.values()].find(instance => instance.model === model && instance.scope === 'global'); if (!item) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', binding.id, 'model has no global instance'); return item.id; } for (const id of autoContext) { const item = this.instances.get(id); if (item?.model === model) return item.id; } return [...this.instances.values()].find(instance => instance.model === model && instance.scope === 'global')?.id ?? this.models.get(model)?.defaultInstance ?? (() => { throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', binding.id, 'auto binding could not resolve an instance'); })(); }
  private convert(id:string,initial:RuntimeValue,stateKey:string,deltaSeconds?:number):RuntimeValue {
    const converter=this.converters.get(id);
    if(!converter) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH',id,'unknown converter');
    let value=initial;
    for(const [index,operation] of converter.operations.entries()){
      if(isListIndex(operation)){
        if(!Array.isArray(value)) throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE','$.converter','expected a model list');
        const args=operation.arguments as {item:string;index:number};
        // Identity-bound rows move. A positional template follows the occupying model.
        let position=args.index;
        if(operation.port==='item'){
          let indices=this.rowIndices.get(value);
          if(!indices){
            indices=new Map();
            for(const [i,item] of value.entries()) if(typeof item==='string' && !indices.has(item)) indices.set(item,i);
            this.rowIndices.set(value,indices);
          }
          position=indices.get(args.item)??-1;
        }
        value=position>=0 && position<value.length ? position : 0;
        continue;
      }
      if(isTextFilter(operation)){
        if(typeof value!=='string') throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE','$.converter','expected a string');
        if(operation.port==='thousands') {
          // Apply grouping after rounding and trimming, without parsing back to a double.
          value=value.replace(/^(-?)([0-9]+)/u,(_,sign,digits:string)=>{
            let result=sign;
            for(let i=0;i<digits.length;i++) result+=(i && (digits.length-i)%3===0?',':'')+digits[i];
            return result;
          });
          continue;
        }
        if(operation.port==='surround') {
          const {prefix,suffix}=operation.arguments as {prefix:string;suffix:string};
          value=prefix+value+suffix;
          continue;
        }
        value=value.replace((operation.arguments as {keepSpaces:boolean}).keepSpaces ? /[^A-Za-z0-9 ]/g : /[^A-Za-z0-9]/g,'');
        continue;
      }
      if(isFloat32Formula(operation) && operation.port==='rgba8') {
        const channels=this.formulaOperands(id,operation.arguments,true);
        if(channels.length!==4) return this.typeError(id,'expected four color channels');
        value=channels.map(c=>Math.min(255,Math.max(0,Math.round(Math.fround(c))))/255);
        continue;
      }
      if(isFloat32Formula(operation) && operation.port==='number') {
        // Cast the unsigned packed ARGB value directly.
        if(Array.isArray(value) && value.length===4) {
          const rgba=value;
          value=Math.fround([3,0,1,2].reduce((bits,i)=>bits*256+Math.round(number(rgba[i])*255),0));
        } else if(typeof value==='string') {
          const parsed=Number.parseFloat(value);
          value=Number.isFinite(Math.fround(parsed)) ? Math.fround(parsed) : 0;
        } else value=Math.fround(typeof value==='boolean'?Number(value):number(value));
        continue;
      }
      if(isFloat32Formula(operation) && (operation.port===computedNumberPort || operation.port==='evaluate')) {
        type Motion={duration:number|string;easing:number[];after?:unknown[]};
        const args=operation.arguments as {motion?:Motion;motions?:Motion[]};
        const refs=this.formulaOperands(id,args,operation.port===computedNumberPort);
        value=evaluateFloat32Formula(args,value,refs);
        const stages=args.motions ?? (args.motion ? [args.motion] : []);
        if(!Array.isArray(stages)||stages.length>128) return this.typeError(id,'invalid interpolation stages');
        for(const [stage,motion] of stages.entries()) {
          if(!motion) return this.typeError(id,'invalid interpolation stage');
          const key=stage===0 ? `${stateKey}:${id}:${index}` : `${stateKey}:${id}:${index}:${stage}`;
          const duration:number=typeof motion?.duration==='string'
            ? evaluateFloat32Formula({tokens:[motion.duration]},value,refs) : motion?.duration??0;
          if(motion && (!Number.isFinite(duration)||duration<0||!Array.isArray(motion.easing)||
              motion.easing.length!==4||!motion.easing.every(Number.isFinite))) return this.typeError(id,'invalid interpolation');
          const target:number=number(value);
          value=motion && duration>0 ? Math.fround(number(this.convertOperation({...motion,duration,op:'interpolate'},target,
            key,this.options.frameConverters?deltaSeconds:undefined))) : target;
          if(motion && !duration) this.interpolations.delete(key);
          if(motion?.after) value=evaluateFloat32Formula({tokens:motion.after},value,refs);
        }
        continue;
      }
      value=isFloat32Formula(operation) ? (operation.port==='format'?formatFloat32(operation.arguments,value):evaluateFloat32Formula(operation.arguments,value)) :
        this.convertOperation(operation,value,`${stateKey}:${id}:${index}`,deltaSeconds);
    }
    return value;
  }
  private convertOperation(operation: Readonly<Record<string, unknown>>, value: RuntimeValue, stateKey: string, deltaSeconds?: number): RuntimeValue { const op = operation.op; if (op === 'round') return Math.round(number(value) * 10 ** (operation.decimals as number)) / 10 ** (operation.decimals as number); if (op === 'to-string') { if (Array.isArray(value) && operation.colorFormat === 'hex') return `#${value.slice(0, 4).map(entry => Math.round(number(entry) * 255).toString(16).padStart(2, '0')).join('')}`; return typeof value === 'number' && operation.decimals !== undefined ? value.toFixed(operation.decimals as number) : String(value ?? ''); } if (op === 'to-number') { const result = Number(value); if (!Number.isFinite(result)) throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE', '$.converter', 'value cannot convert to number'); return result; } if (op === 'boolean-not') return !value; if (op === 'degrees-to-radians') return number(value) * Math.PI / 180; if (op === 'normalize') return (number(value) - (operation.minimum as number)) / ((operation.maximum as number) - (operation.minimum as number)); if (op === 'range-map') { const input = operation.input as readonly number[], output = operation.output as readonly number[]; let amount = (number(value) - input[0]!) / (input[1]! - input[0]!); if (operation.clamp) amount = Math.max(0, Math.min(1, amount)); return output[0]! + (output[1]! - output[0]!) * amount; } if (op === 'string-pad') return operation.side === 'start' ? String(value).padStart(operation.length as number, operation.text as string) : String(value).padEnd(operation.length as number, operation.text as string); if (op === 'string-trim') return operation.side === 'start' ? String(value).trimStart() : operation.side === 'end' ? String(value).trimEnd() : String(value).trim(); if (op === 'remove-trailing-zeros') return String(value).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1'); if (op === 'list-length') { if (!Array.isArray(value)) throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE', '$.converter', 'list-length requires a list'); return value.length; } if (op === 'number-to-list') { const count = Math.max(0, Math.floor(number(value))), model = operation.model as string; return [...this.instances.values()].filter(instance => instance.model === model).slice(0, count).map(instance => instance.id); } if (op === 'to-trigger') { const state = this.converterTriggers.get(stateKey); if (!state) { this.converterTriggers.set(stateKey, { previous: cloneValue(value) }); return operation.mode === 'truthy' ? !!value : false; } const previous = state.previous, mode = operation.mode, fired = mode === 'change' ? !equivalent(previous, value) : mode === 'rising' ? !previous && !!value : mode === 'falling' ? !!previous && !value : !!value; state.previous = cloneValue(value); return fired; } if (op === 'interpolate') { const target = number(value), duration = operation.duration as number, easing = operation.easing as readonly [number, number, number, number], state = this.interpolations.get(stateKey); if (!state) { this.interpolations.set(stateKey, { start: target, current: target, target, elapsed: duration, duration, easing }); return target; } if (state.target !== target) { state.start = state.current; state.target = target; state.elapsed = 0; state.duration = duration; state.easing = easing; } else if (state.duration !== duration) {
      // Retiming a live segment preserves normalized progress, including on a zero-delta frame.
      state.elapsed=duration*Math.min(1,state.elapsed/state.duration);state.duration=duration;
    } if (deltaSeconds !== undefined) advanceInterpolation(state, deltaSeconds); return state.current; } if (op === 'formula') return evaluateFormula(operation.tokens as readonly Readonly<Record<string, unknown>>[], value); if (op === 'custom') { const port = this.options.converterPort; if (!port) throw new InteractionRuntimeError('E_DATA_RUNTIME_PORT', '$.converter.custom', 'custom converter port is required'); const id = ++this.transactionSequence; port.begin(id); try { const result = port.invoke({ protocol: operation.protocol as string, port: operation.port as string, value, arguments: (operation.arguments ?? {}) as Readonly<Record<string, RuntimeValue>> }); port.commit(id); return result; } catch (error) { port.rollback(id); throw error; } } return value; }
  private validateValue(property: RuntimeProperty, value: RuntimeValue, path: string): void { if (value === null && property.nullable) return; if (property.kind === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) this.typeError(path, 'expected finite number'); if (property.kind === 'integer' && (typeof value !== 'number' || !Number.isSafeInteger(value))) this.typeError(path, 'expected integer'); if (property.kind === 'string' && typeof value !== 'string') this.typeError(path, 'expected string'); if ((property.kind === 'boolean' || property.kind === 'trigger') && typeof value !== 'boolean') this.typeError(path, 'expected boolean'); if (property.kind === 'color' && (!Array.isArray(value) || value.length !== 4 || value.some(item => typeof item !== 'number' || !Number.isFinite(item) || item < 0 || item > 1))) this.typeError(path, 'expected RGBA color'); if (property.kind === 'enum' && (typeof value !== 'number' || !this.enums.get(property.enum!)?.has(value))) this.typeError(path, 'enum value is outside its domain'); if (property.kind === 'model' && value !== null && (typeof value !== 'string' || this.instances.get(value)?.model !== property.model)) this.typeError(path, `expected ${property.model ?? 'model'} instance reference`); if (property.kind === 'list') { if (!Array.isArray(value)) this.typeError(path, 'expected list'); if (value.length > this.maxListItems) throw new InteractionRuntimeError('E_DATA_RUNTIME_LIMIT', path, 'list item budget exceeded'); value.forEach(entry => this.validateListItem(property, entry, path)); } if (['image', 'artboard', 'font', 'blob'].includes(property.kind) && value !== null && typeof value !== 'string') this.typeError(path, 'expected resource identity'); }
  private validateListItem(property: RuntimeProperty, value: RuntimeValue, path: string): void { const kind = property.item?.kind; if (kind === 'model' && (typeof value !== 'string' || this.instances.get(value)?.model !== property.item?.model)) this.typeError(path, `expected ${property.item?.model ?? 'model'} instance list item`); if (kind === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) this.typeError(path, 'expected numeric list item'); if (kind === 'integer' && (typeof value !== 'number' || !Number.isSafeInteger(value))) this.typeError(path, 'expected integer list item'); if (kind === 'string' && typeof value !== 'string') this.typeError(path, 'expected string list item'); if (kind === 'boolean' && typeof value !== 'boolean') this.typeError(path, 'expected boolean list item'); if (kind === 'enum' && (typeof value !== 'number' || !this.enums.get(property.item?.enum!)?.has(value))) this.typeError(path, 'enum list item is outside its domain'); }
  private record(transactionId: number, instance: string, path: RuntimePath, kind: DataChange['kind'], previous: RuntimeValue | undefined, value: RuntimeValue | undefined): void { this.transaction!.changes.push(Object.freeze({ sequence: ++this.changeSequence, transactionId, instance, path: Object.freeze([...path]), kind, previous: previous === undefined ? undefined : cloneValue(previous), value: value === undefined ? undefined : cloneValue(value) })); }
  private requireTransaction(transactionId: number): Checkpoint { this.assertLive(); if (!this.transaction || this.transaction.transactionId !== transactionId) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE', '$', 'transaction identity mismatch'); return this.transaction; }
  private instance(id: string): MutableInstance { const instance = this.instances.get(id); if (!instance) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', id, 'unknown model instance'); return instance; }
  private pathError(instance: string, path: RuntimePath, message: string): never { throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', `instances.${instance}.${path.join('.')}`, message); }
  private typeError(path: string, message: string): never { throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE', path, message); }
  private validateComponentInstance(state: ComponentOwnerState): void { this.assertComponentLive(state); const instance = this.instance(state.instance); if (instance.model !== state.component.model) throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE', state.component.id, 'component instance model mismatch'); }
  private validateExposed(state: ComponentOwnerState, property: string): void { this.assertComponentLive(state); if (!state.component.exposedProperties?.includes(property)) throw new InteractionRuntimeError('E_DATA_RUNTIME_PATH', `${state.component.id}.${property}`, 'property is not exposed'); }
  private assertComponentLive(state: ComponentOwnerState): void { this.assertLive(); if (state.disposed || !this.componentOwners.has(state)) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE', state.component.id, 'component binding is disposed'); }
  private assertLive(): void { if (this.disposed) throw new InteractionRuntimeError('E_DATA_RUNTIME_STATE', '$', 'data runtime is disposed'); }
}

function mutableInstance(instance: Pick<RuntimeInstance, 'id' | 'model' | 'scope' | 'values'>, properties: Map<string, RuntimeProperty>): MutableInstance { const values: Record<string, RuntimeValue> = {}; for (const property of properties.values()) values[property.id] = cloneValue((instance.values[property.id] === undefined ? defaultValue(property) : instance.values[property.id]!)); return { id: instance.id, model: instance.model, scope: instance.scope, values }; }
function defaultValue(property: RuntimeProperty): RuntimeValue { if (property.defaultValue !== undefined) return cloneValue(property.defaultValue); if (property.kind === 'number' || property.kind === 'integer' || property.kind === 'enum') return 0; if (property.kind === 'string') return ''; if (property.kind === 'boolean' || property.kind === 'trigger') return false; if (property.kind === 'color') return [0, 0, 0, 1]; if (property.kind === 'list') return []; return null; }
function cloneValue<T extends RuntimeValue>(value: T): T {
  return value !== null && typeof value === 'object' ? structuredClone(value) : value;
}
function prefix(expected: RuntimePath, actual: RuntimePath): boolean { return expected.length <= actual.length && expected.every((entry, index) => entry === actual[index]); }
function key(instance: string, path: RuntimePath): string { return JSON.stringify([instance, path]); }
function number(value: RuntimeValue): number { if (typeof value !== 'number' || !Number.isFinite(value)) throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE', '$.converter', 'converter requires a finite number'); return value; }
function evaluateFormula(tokens: readonly Readonly<Record<string, unknown>>[], input: RuntimeValue): RuntimeValue { const stack: number[] = []; for (const token of tokens) { if (token.kind === 'input') stack.push(number(input)); else if (token.kind === 'value') stack.push(Number(token.value)); else if (token.kind === 'operator') { const right = stack.pop()!, left = stack.pop()!; if (![left, right].every(Number.isFinite)) throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE', '$.converter.formula', 'formula stack underflow'); stack.push(token.value === '+' ? left + right : token.value === '-' ? left - right : token.value === '*' ? left * right : token.value === '/' ? left / right : token.value === '%' ? left % right : token.value === '^' ? left ** right : NaN); } else if (token.kind === 'function') { const value = stack.pop()!; stack.push(token.value === 'abs' ? Math.abs(value) : token.value === 'floor' ? Math.floor(value) : token.value === 'ceil' ? Math.ceil(value) : token.value === 'sqrt' ? Math.sqrt(value) : NaN); } } if (stack.length !== 1 || !Number.isFinite(stack[0])) throw new InteractionRuntimeError('E_DATA_RUNTIME_TYPE', '$.converter.formula', 'invalid formula result'); return stack[0]!; }
function cubicBezier(easing: readonly [number, number, number, number], x: number): number { let low = 0, high = 1, t = x; for (let index = 0; index < 16; index++) { t = (low + high) / 2; const estimate = cubic(0, easing[0], easing[2], 1, t); if (estimate < x) low = t; else high = t; } return cubic(0, easing[1], easing[3], 1, t); }
function cubic(a: number, b: number, c: number, d: number, t: number): number { const inverse = 1 - t; return inverse ** 3 * a + 3 * inverse ** 2 * t * b + 3 * inverse * t ** 2 * c + t ** 3 * d; }
function equivalent(a: RuntimeValue, b: RuntimeValue): boolean { return JSON.stringify(a) === JSON.stringify(b); }

function advanceInterpolation(state: InterpolationState, delta: number): void {
  state.elapsed = Math.min(state.duration, state.elapsed + delta);
  const amount = state.duration <= 0 ? 1 : cubicBezier(state.easing, state.elapsed / state.duration);
  state.current = state.start + (state.target - state.start) * amount;
}
