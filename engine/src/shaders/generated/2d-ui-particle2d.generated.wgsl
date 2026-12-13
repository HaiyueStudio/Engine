// haiyue:builtin-render particle2d
// source: shader-language/builtin-engine-2d-ui-family.json

struct CameraUniforms { viewProj : mat4x4<f32> }
struct ObjectUniforms {
  model : mat4x4<f32>,
  params : vec4<f32>, // x opacity, y radial coverage
}

@group(0) @binding(0) var<uniform> camera : CameraUniforms;
@group(1) @binding(0) var<uniform> object : ObjectUniforms;
@group(2) @binding(0) var particleTexture : texture_2d<f32>;
@group(2) @binding(1) var particleSampler : sampler;

struct VertexInput {
  @location(0) corner : vec2<f32>,
  @location(1) uv : vec2<f32>,
  @location(2) center : vec2<f32>,
  @location(3) size : f32,
  @location(4) rotation : f32,
  @location(5) color : vec4<f32>,
  @location(6) frame : vec4<f32>,
  @location(7) height : f32,
  @location(8) nextFrame : vec3<f32>,
}

struct VertexOutput {
  @builtin(position) position : vec4<f32>,
  @location(0) uv : vec2<f32>,
  @location(1) color : vec4<f32>,
  @location(2) localUv : vec2<f32>,
  @location(3) nextUvBlend : vec3<f32>,
}

@vertex
fn vs_main(input : VertexInput) -> VertexOutput {
  let c = cos(input.rotation);
  let s = sin(input.rotation);
  let local = input.corner * vec2<f32>(input.size, input.height);
  let rotated = vec2<f32>(local.x * c - local.y * s, local.x * s + local.y * c);
  var out : VertexOutput;
  out.position = camera.viewProj * object.model * vec4<f32>(input.center + rotated, 0.0, 1.0);
  let inset = vec2<f32>(0.5) / vec2<f32>(textureDimensions(particleTexture));
  let frameUv = inset + input.uv * max(vec2<f32>(0.0), input.frame.zw - inset * 2.0);
  out.uv = input.frame.xy + frameUv;
  out.nextUvBlend = vec3<f32>(input.nextFrame.xy + frameUv, input.nextFrame.z);
  out.localUv = input.uv;
  out.color = vec4<f32>(input.color.rgb, input.color.a * object.params.x);
  return out;
}

@fragment
fn fs_main(input : VertexOutput) -> @location(0) vec4<f32> {
  var sampled = textureSample(particleTexture, particleSampler, input.uv);
  if (input.nextUvBlend.z > 0.0) { sampled = mix(sampled, textureSampleLevel(particleTexture, particleSampler, input.nextUvBlend.xy, 0.0), input.nextUvBlend.z); }
  if (object.params.y > 0.5) {
    sampled.a *= 1.0 - smoothstep(0.42, 0.5, distance(input.localUv, vec2<f32>(0.5)));
  }
  return sampled * input.color;
}
