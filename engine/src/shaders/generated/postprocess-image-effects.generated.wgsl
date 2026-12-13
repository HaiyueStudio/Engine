// haiyue:builtin-postprocess image-effects

struct VertexOutput {
  @builtin(position) pos : vec4<f32>,
  @location(0) uv : vec2<f32>,
}

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex : u32) -> VertexOutput {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0),
  );
  var uvs = array<vec2<f32>, 3>(
    vec2<f32>(0.0,  1.0),
    vec2<f32>(2.0,  1.0),
    vec2<f32>(0.0, -1.0),
  );
  var output : VertexOutput;
  output.pos = vec4<f32>(positions[vertexIndex], 0.0, 1.0);
  output.uv = uvs[vertexIndex];
  return output;
}

struct ImageEffectParameters {
  settings: vec4<f32>, // mode, strength, threshold, composition time
  scale: vec4<f32>, // displacement: scale XY, second scale; bloom: saturation, response
  flow: vec4<f32>, // first and second normal scroll velocities
}
@group(0) @binding(0) var sourceColor: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var<uniform> effect: ImageEffectParameters;
@group(0) @binding(3) var originalColor: texture_2d<f32>;
@group(0) @binding(4) var normalMap: texture_2d<f32>;
@group(0) @binding(5) var effectMask: texture_2d<f32>;
@group(0) @binding(6) var repeatSampler: sampler;

@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let source = textureSampleLevel(sourceColor, linearSampler, uv, 0.0);
  let mode = u32(effect.settings.x);
  if (mode == 0u) { return source; }
  if (mode == 1u) {
    var color = source.rgb;
    if (effect.scale.y > 0.5) {
      let texel = vec2<f32>(1.0) / vec2<f32>(textureDimensions(sourceColor));
      color = (textureSampleLevel(sourceColor, linearSampler, uv - texel, 0.0).rgb
        + textureSampleLevel(sourceColor, linearSampler, uv + texel, 0.0).rgb
        + textureSampleLevel(sourceColor, linearSampler, uv + vec2<f32>(-texel.x, texel.y), 0.0).rgb
        + textureSampleLevel(sourceColor, linearSampler, uv + vec2<f32>(texel.x, -texel.y), 0.0).rgb) * 0.25;
    }
    let peak = max(color.r, max(color.g, color.b));
    let energy = max(0.0, peak - effect.settings.z);
    let weight = select(energy / max(peak, 0.00001), energy, effect.scale.y > 0.5);
    let extracted = color * weight;
    let gray = dot(extracted, vec3<f32>(0.2989, 0.5870, 0.1140));
    return vec4<f32>(max(vec3<f32>(0.0), extracted + (extracted - vec3<f32>(gray)) * effect.scale.x), source.a);
  }
  let original = textureSampleLevel(originalColor, linearSampler, uv, 0.0);
  if (mode == 2u) { return vec4<f32>(original.rgb + source.rgb * effect.settings.y, original.a); }
  if (mode == 3u) { return vec4<f32>(max(vec3<f32>(0.0), original.rgb + (original.rgb - source.rgb) * effect.settings.y), original.a); }
  let firstUv = (uv + effect.flow.xy * effect.settings.w) * effect.scale.xy;
  let secondUv = (uv * effect.scale.z + effect.flow.zw * effect.settings.w) * effect.scale.xy;
  let first = textureSampleLevel(normalMap, repeatSampler, firstUv, 0.0).xyz * 2.0 - 1.0;
  let second = textureSampleLevel(normalMap, repeatSampler, secondUv, 0.0).xyz * 2.0 - 1.0;
  let combined = vec3<f32>(first.xy + second.xy, first.z);
  let normal = combined / max(length(combined), 0.00001);
  let mask = textureSampleLevel(effectMask, linearSampler, uv, 0.0).r;
  return textureSampleLevel(sourceColor, linearSampler, uv + normal.xy * effect.settings.y * mask, 0.0);
}

