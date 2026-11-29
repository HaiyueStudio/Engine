/** Inspect only the annulus outside the control; selection and input borders are intentionally excluded. */
export function validateGuiFocusPixels(image,{focus,phase}){
  if(!focus||image.width!==640||image.height!==480)return['Missing native focus geometry or 640×480 screenshot'];
  const {data,width,height}=image;let pixels=0;
  for(let y=Math.max(0,Math.floor(focus.y-7));y<Math.min(height,Math.ceil(focus.y+focus.height+7));y++){
    for(let x=Math.max(0,Math.floor(focus.x-7));x<Math.min(width,Math.ceil(focus.x+focus.width+7));x++){
      if(x>=focus.x&&x<focus.x+focus.width&&y>=focus.y&&y<focus.y+focus.height)continue;
      const index=(y*width+x)*4;
      if(data[index]>170&&data[index+1]<60&&data[index+2]>150)pixels++;
    }
  }
  return phase==='pointer'?(pixels?['Pointer interaction painted '+pixels+' outer focus pixels']:[]):pixels<12?['Tab navigation focus ring is missing ('+pixels+' pixels)']:[];
}
