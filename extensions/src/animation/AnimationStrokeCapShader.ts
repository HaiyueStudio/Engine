// Each butt end is a 180-degree bevel between the incoming and reversed tangent.
// Retain both halves: their interpolated clipping ramps meet at the stroke centre.
export const capVertex = `#version 300 es
precision highp float;
layout(location=0) in vec2 start;
layout(location=1) in vec2 end;
layout(location=2) in vec2 startTangent;
layout(location=3) in vec2 endTangent;
uniform int roundSteps;
uniform mat2 linear;
uniform vec2 translate, atlas;
uniform float radius;
out vec2 coverage;
float angle(vec2 t) {
  vec2 n=normalize(t);
  float a=acos(clamp(n.x,-1.,1.));
  return n.y>=0.?a:-a;
}
float pixelWidth(vec2 n) {
  vec2 v=linear*n;
  return (abs(v.x)+abs(v.y))/dot(v,v);
}
void main(){
  const int body[6]=int[6](0,1,2,2,1,3);
  const int fan[9]=int[9](0,1,2,0,2,3,4,3,5);
  int index=gl_VertexID;
  if(all(equal(start,end))){gl_Position=vec4(2.,2.,0.,1.);coverage=vec2(0.);return;}
  vec2 delta=end-start;
  vec2 t0=startTangent, t1=endTangent;
  if(all(equal(t0,vec2(0.)))) t0=delta;
  if(all(equal(t1,vec2(0.)))) t1=delta;
  if(roundSteps>0){
    // The two cap tangents are evaluated independently. On the GPU,
    // angle(-t) and angle(t)+pi can rasterize to different subpixels.
    int id=index;
    // Split the body along its centre. A single full-width edge
    // produces a T-junction against the two cap radii after raster snapping.
    bool bodyPoint=id<12;
    int spoke=(id-12)/3;
    bool atEnd=bodyPoint ? body[id%6]>=2 : spoke>=roundSteps;
    vec2 dir=atEnd?t1:-t0;
    float theta;
    float side;
    if(bodyPoint){
      theta=angle(atEnd?t1:t0);
      side=float(body[id%6]%2)+(id<6?-1.:0.);
    }else{
      int stepIndex=spoke%roundSteps+(id%3==0?0:1);
      theta=stepIndex==roundSteps ? angle(-dir) : angle(dir)+3.14159265359*float(stepIndex)/float(roundSteps);
      side=id%3==1?0.:1.;
    }
    theta=mod(theta,6.28318530718);
    vec2 n=vec2(sin(theta),-cos(theta));
    float aa=pixelWidth(n)*.5, r=max(aa,radius);
    float x=side*(r+aa);
    coverage=((vec2(x,-x)+r)/(2.*aa)+.5)*min(1.,radius/aa);
    vec2 pos=linear*((atEnd?end:start)+x*n)+translate;
    gl_Position=vec4(pos/atlas*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
    return;
  }
  bool bodyVertex=index<6;
  bool last=bodyVertex?body[index%6]>=2:index>=15;
  int k=bodyVertex?0:fan[(index-6)%9];
  vec2 tangent=last?t1:-t0;
  vec2 opposite=last?-delta:t0;
  bool second=k>=3;
  float from=angle(second?opposite:tangent);
  float to=angle(second?tangent:opposite);
  if(bodyVertex)from=angle(last?t1:t0);
  vec2 normal=vec2(sin(from),-cos(from));
  float aa=pixelWidth(normal)*.5, r=max(aa,radius);
  float side=bodyVertex?(body[index%6]%2==0?-1.:1.):1.;
  vec2 offset=normal*(r+aa);
  bool center=!bodyVertex&&(k==0||k==4);
  if(center)side=0.;
  coverage=vec2(side,-side)*(r+aa)/(2.*aa)+r/(2.*aa)+.5;
  if(!bodyVertex){
    float turn=abs(to-from);
    if(turn>3.14159265359)turn=6.28318530718-turn;
    float mid=from+(second?-.5:.5)*turn;
    vec2 bisector=vec2(sin(mid),-cos(mid));
    if(dot(bisector,last?delta:-delta)<0.){
      mid=from-(second?-.5:.5)*turn;
      bisector=vec2(sin(mid),-cos(mid));
    }
    float px=pixelWidth(bisector), clipRadius=r*cos(turn*.5)+px*.5+px*.5;
    if(k==2||k==3){
      vec2 clip=bisector*clipRadius;
      offset=vec2(dot(offset,offset),dot(clip,clip))*inverse(mat2(offset,clip));
    }
    coverage.x=(clipRadius-dot(abs(side)*offset,bisector))/px;
  }
  coverage*=min(1.,radius/aa);
  coverage.y=max(coverage.y,.0001);
  vec2 pos=linear*((last?end:start)+side*offset)+translate;
  gl_Position=vec4(pos/atlas*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
}`;
export const capFragment = `#version 300 es
precision highp float;
in vec2 coverage;
uniform vec4 color;
out vec4 paint;
void main(){
  float a=clamp(min(coverage.x,coverage.y),0.,1.)*color.a;
  paint=vec4(color.rgb*a,a);
}`;
