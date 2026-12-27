import { getSceneRenderPipeline } from '@haiyue/engine/experimental';
import { beginRenderCommandPass } from '@haiyue/engine/extension-authoring';

export function attachShaderSchedule(scene,schedule,order,signal) {
  signal.throwIfAborted();
  const pipeline=getSceneRenderPipeline(scene);
  const command={record(_world,context) {
    const {passEncoder,ownsPass}=beginRenderCommandPass(context);
    try {schedule.record(passEncoder);} finally {if(ownsPass) passEncoder.end();}
  }};
  pipeline.add(command,{order,pass:'isolated',loadOp:'load',depth:false});
  let attached=true;
  function detach() {
    if (!attached) return;
    attached=false;
    signal.removeEventListener('abort',detach);
    pipeline.remove(command);
  }
  signal.addEventListener('abort',detach,{once:true});
  return detach;
}
