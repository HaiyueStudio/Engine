import type {ParsedAnimation} from '@haiyue/animation-spec';
import type {ProductionDataCommand} from './DataOwner.js';
import {ProductionFrameError} from './FrameTransaction.js';

type Key = [number,number,number] | [number,string,0];
type Track = {instance:string;path:string[];duration:number;loop:boolean;keys?:Key[];times?:number[]};

function invalid():never {
  throw new ProductionFrameError('E_HYA_RUNTIME_BINDING','entryModelTracksV1','invalid model timeline');
}

export function readEntryTracks(core:ParsedAnimation):Track[] {
  const result:Track[]=[];
  for(const node of core.nodes){
    const tracks=node.extensions?.entryModelTracksV1 as Track[]|undefined;
    if(tracks===undefined)continue;
    if(node.parent || !Array.isArray(tracks) || result.length+tracks.length>4096)invalid();
    for(const t of tracks){
      if(!t || typeof t.instance!=='string' || !t.instance || !Array.isArray(t.path) || !t.path.length ||
          !t.path.every(k=>typeof k==='string' && k.length) || typeof t.loop!=='boolean' ||
          !Number.isFinite(t.duration) || t.duration<=0 || !!t.keys===!!t.times)invalid();
      const rows=t.keys??t.times;
      if(!Array.isArray(rows)||!rows.length||rows.length>16384)invalid();
      const strings=t.keys && typeof t.keys[0]?.[1]==='string';
      let last=-1;
      for(const row of rows){
        if(t.keys ? !Array.isArray(row)||row.length!==3||
          (strings ? typeof row[1]!=='string'||row[2]!==0 : !Number.isFinite(row[1])||![0,1].includes(row[2]))
          : typeof row!=='number')invalid();
        const time=typeof row==='number'?row:row[0];
        if(!Number.isFinite(time)||time<0||time<=last||time>t.duration)invalid();
        last=time;
      }
      result.push(t);
    }
  }
  return result;
}

// The owner prepares these writes in its existing atomic data transaction.
// No cursor is mutated during preparation, so a retried frame samples the same interval.
export function sampleEntryTracks(tracks:readonly Track[],from:number,to:number,seek:boolean):ProductionDataCommand[] {
  const changes:ProductionDataCommand[]=[];
  for(const {instance,path,duration,loop,keys,times} of tracks){
    if(times){
      // Callbacks at the origin fire on the first positive advance, never on settle.
      if(!seek && to>from && times.some(t=>{
        const next=loop?t+Math.max(0,Math.ceil((from-t)/duration))*duration:t;
        return next>=from && next<to;
      }))changes.push({op:'trigger',instance,path});
    } else if(keys && (loop || from<duration || seek)){
      const time=loop?to%duration:Math.min(duration,to);
      const discrete=typeof keys[0]![1]==='string';
      // Rive compares the discrete key and clock at float precision. In
      // particular, ten successive 0.1 s advances must reach the last key.
      const clock=discrete?Math.fround(time):time;
      let i=0;
      while(i+1<keys.length && (discrete?Math.fround(keys[i+1]![0]):keys[i+1]![0])<=clock)i++;
      const [start,value,linear]=keys[i]!,end=keys[i+1];
      if(typeof value==='string'){
        changes.push({op:'set',instance,path,value});
        continue;
      }
      const mix=linear && end && time>start?(time-start)/(end[0]-start):0;
      changes.push({op:'set',instance,path,value:Math.fround(value+(end && typeof end[1]==='number'?mix*(end[1]-value):0))});
    }
  }
  return changes;
}
