const identity=f=>(f.x??0)===0 && (f.y??0)===0 && (f.rotation??0)===0 && (f.scaleX??1)===1 && (f.scaleY??1)===1;
const affine=f=>[f.xx??1,f.xy??0,f.yx??0,f.yy??1,f.tx??0,f.ty??0];

export function lowerWeightedPaths(entries,components,warnings,vertexHandles,images) {
  const programs=new Map();
  if (!entries.some(e=>e.sourceName==='Skin')) return programs;
  const scopes=Map.groupBy(entries,e=>e.scopeKey);
  for (const rows of scopes.values()) {
    const byIndex=new Map(rows.map(row=>[row.componentIndex,row]));
    const children=Map.groupBy(rows,e=>e.fields.parentId);
    const owned=e=>children.get(e.componentIndex)??[];
    const contours=new Map();
    for (const skin of rows.filter(row=>row.sourceName==='Skin')) {
      const path=byIndex.get(skin.fields.parentId), shape=path && byIndex.get(path.fields.parentId);
      const paints=shape && components.get(shape.objectId);
      const isMesh=path?.sourceName==='Mesh' && shape?.sourceName==='Image';
      function program() {
        if(isMesh){
          if(!shape.imageMesh || !identity(shape.fields) ||
             shape.liveFields || skin.liveFields || owned(path).filter(e=>e.sourceName==='Skin').length!==1)return;
        } else {
        if (path?.sourceName!=='PointsPath'||shape?.sourceName!=='Shape' ||
            path.liveFields||shape.liveFields||skin.liveFields||
            !(Math.abs((shape.fields.scaleX??1)*(shape.fields.scaleY??1))>1e-10) ||
            !paints?.length || paints.some(p=>p.morph||p.modifiers||p.feather||
              !(p.fill?.kind==='solid'||p.stroke?.color)||
              !/^(M[LC]+Z?)+$/.test(p.commands)||p.commands!==paints[0].commands||
              p.values.length!==paints[0].values.length||p.values.some((v,i)=>v!==paints[0].values[i]))) return;
        if (owned(shape).some(e=>!['PointsPath','Fill','Stroke','SolidColor'].includes(e.sourceName)) ||
            owned(path).filter(e=>e.sourceName==='Skin').length!==1) return;
        }
        const basis=affine(skin.fields), palette=[null];
        for(const t of owned(skin).filter(e=>e.sourceName==='Tendon')) {
          const bone=byIndex.get(t.fields.boneId);
          if (t.liveFields || !bone || palette.length>=256) return;
          const ancestors=new Set();
          let ancestor=bone;
          while (ancestor?.sourceName==='Bone' && !ancestors.has(ancestor)) {
            ancestors.add(ancestor);
            ancestor=byIndex.get(ancestor.fields.parentId);
          }
          if (ancestor?.sourceName!=='RootBone') return;
          // Both branches must converge inside this instance, without walking through the skin.
          function rootOf(item) {
            const visited=new Set([shape,skin,path]);
            let id=item.fields.parentId??0;
            while(id!==0) {
              const parent=byIndex.get(id);
              if(!parent||visited.has(parent))return false;
              visited.add(parent);
              id=parent.fields.parentId??0;
            }
            return true;
          }
          if(!rootOf(ancestor)||!rootOf(shape))return;
          const [a,b,c,d,tx,ty]=affine(t.fields), det=a*d-b*c;
          if (!Number.isFinite(det)||Math.abs(det)<1e-10) return;
          palette.push({id:bone.objectId,inverse:[d/det,-b/det,-c/det,a/det,(c*ty-d*tx)/det,(b*tx-a*ty)/det]});
        }
        const points=new Map(), meshVertices=[];
        function mapPoint(x,y,indices=1,values=255) {
          const bx=basis[0]*x+basis[2]*y+basis[4], by=basis[1]*x+basis[3]*y+basis[5];
          const influences=[];
          let total=0;
          for(let j=0;j<4;j++) {
            const weight=(values>>>(8*j))&255, index=(indices>>>(8*j))&255;
            if (!weight) continue;
            if(index>=palette.length)return;
            const bind=palette[index]?.inverse??[1,0,0,1,0,0];
            influences.push([index,bind[0]*bx+bind[2]*by+bind[4],bind[1]*bx+bind[3]*by+bind[5],weight]);
            total+=weight;
          }
          // Lookup in paint space. Skin binding itself uses raw path space.
          if(!isMesh&&!identity(path.fields)) {
            const f=path.fields,r=f.rotation??0,c=Math.cos(r),s=Math.sin(r);
            [x,y]=[c*(f.scaleX??1)*x-s*(f.scaleY??1)*y+(f.x??0),
              s*(f.scaleX??1)*x+c*(f.scaleY??1)*y+(f.y??0)];
          }
          const key=x+','+y;
          if (total!==255||(!isMesh&&points.has(key))) return;
          if(isMesh)meshVertices.push(influences);
          points.set(key,influences);
          return true;
        }
        for(const v of owned(path).filter(e=>e.sourceName.endsWith('Vertex'))) {
          const cubic=['CubicDetachedVertex','CubicAsymmetricVertex','CubicMirroredVertex'].includes(v.sourceName);
          if ((!cubic && (isMesh ? !['MeshVertex','ContourMeshVertex'].includes(v.sourceName) : v.sourceName!=='StraightVertex')) || (v.liveFields && !(isMesh && v.vertexPositionKeys)) || v.fields.radius) return;
          const weights=owned(v).filter(e=>e.sourceName.endsWith('Weight'));
          if(weights.length!==1 || weights[0].sourceName!==(cubic?'CubicWeight':'Weight') || weights[0].liveFields) return;
          const {x,y,in:incoming,out:outgoing}=isMesh?{x:v.fields.x??0,y:v.fields.y??0}:vertexHandles(v);
          const w=weights[0].fields;
          if(!mapPoint(x,y,w.indices,w.values)) return;
          if(cubic && (!incoming || !outgoing || !mapPoint(...incoming,w.inIndices,w.inValues) ||
              !mapPoint(...outgoing,w.outIndices,w.outValues))) return;
        }
        if(isMesh) {
          // Vertex tracks are in pre-skin space. Map their displacement through
          // the linear part of the bind transforms for each weighted influence.
          const deltas=shape.imageMesh.positionNodes && palette.map(p=>{
            const [a,b,c,d]=p?.inverse??[1,0,0,1];
            return [a*basis[0]+c*basis[1],b*basis[0]+d*basis[1],
              a*basis[2]+c*basis[3],b*basis[2]+d*basis[3]];
          });
          return {bones:palette.slice(1).map(p=>p.id),vertices:meshVertices,...deltas&&{deltas}};
        }
        return {bones:palette.slice(1).map(p=>p.id),points};
      }
      const result=program();
      if(isMesh){
        if(result)shape.imageMesh.skin=result;
        else {
          images.delete(shape.objectId);
          delete shape.imageMesh;
          warnings.push({objectId:skin.sourceObjectId,message:'Unsupported textured mesh skin binding'});
        }
      } else {
        if(!contours.has(shape))contours.set(shape,[]);
        contours.get(shape).push({skin,result});
      }
    }
    // Commit all contours atomically. Never leave half a stroke skinned
    // when a sibling path or one of its tendons could not be resolved.
    for(const [shape,parts] of contours) {
      const values=shape && components.get(shape.objectId)?.[0]?.values;
      const bones=[], vertices=[], lookup=new Map();
      let valid=values?.length>0 && values.length<=131072 &&
        parts.length===owned(shape).filter(e=>e.sourceName==='PointsPath').length;
      for (const {result} of parts) {
        if(!valid||!result){valid=false;break;}
        const indices=[0,...result.bones.map(id=>{
          const i=bones.indexOf(id);
          return i<0?bones.push(id):i+1;
        })];
        if(bones.length>255){valid=false;break;}
        for(const [key,row] of result.points) {
          if(lookup.has(key)){valid=false;break;}
          lookup.set(key,row.map(([i,x,y,w])=>[indices[i],x,y,w]));
        }
      }
      if(valid) for(let i=0;i<values.length;i+=2) {
        const row=lookup.get(values[i]+','+values[i+1]);
        if(!row){valid=false;break;}
        vertices.push(row);
      }
      if(valid) programs.set(shape.objectId,{bones,vertices,...(!identity(shape.fields)&&{localSpace:true})});
      else for(const {skin} of parts) warnings.push({objectId:skin.sourceObjectId,
        message:'Skin requires unambiguous weighted contours with valid tendons in one artboard bone hierarchy.'});
    }
  }
  return programs;
}
