export type ScriptKind = 'number'|'string'|'boolean'|'enum'|'color';
export type ScriptValue = number|string|boolean|readonly [number,number,number,number];
export type ScriptPath = readonly (string|number)[];
export type ScriptNumber = number|{read:ScriptPath}|{
  op:'+'|'-'|'*'|'/'|'min'|'max'; left:ScriptNumber; right:ScriptNumber
};
export type ScriptTest = {
  op:'<'|'<='|'=='|'!='|'>='|'>'; left:ScriptNumber; right:ScriptNumber
};
export type ScriptStep = {op:'wait';seconds:number}|{op:'emit';name:string}|
  {op:'if';test:ScriptTest;then:readonly ScriptStep[];else?:readonly ScriptStep[]}|
  {op:'compute';path:ScriptPath;value:ScriptNumber}|
  {op:'set';kind:ScriptKind;path:ScriptPath;value:ScriptValue}|
  {op:'copy';kind:ScriptKind;path:ScriptPath;from:ScriptPath};
export interface ScriptShape {
  type:'rect'|'ellipse'|'polygon'; values:readonly ScriptNumber[];
  color:readonly [number,number,number,number]|{read:ScriptPath}; when?:ScriptTest;
}
export function createScriptDrawing(shapes:readonly ScriptShape[],host:Pick<ScriptHost,'read'>):
  (context:CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D)=>number;
export interface ScriptHost {
  read(kind:ScriptKind,path:ScriptPath):ScriptValue;
  write(kind:ScriptKind,path:ScriptPath,value:ScriptValue):void;
  emit?(name:string):void;
}
export function createHyaScriptHost(data:{
  read(instance:string|Readonly<{part:string;id:string}>,path:readonly (string|number)[]):unknown;
  run(transaction:(tx:{set(instance:string|Readonly<{part:string;id:string}>,path:readonly (string|number)[],value:ScriptValue):void})=>void):number;
},instance:string|Readonly<{part:string;id:string}>,emit?:(name:string)=>void):ScriptHost;
export function createScriptRunner(program:readonly ScriptStep[],host:ScriptHost):{
  readonly state:'ready'|'running'|'complete'|'failed'|'disposed';
  advance(seconds:number):'running'|'complete';
  dispose():void;
};
