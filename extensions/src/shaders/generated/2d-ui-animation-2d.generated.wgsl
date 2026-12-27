// haiyue:builtin-render animation-2d
// source: shader-language/builtin-components-2d-ui-family.json

struct CameraUniforms {
  viewProj: mat4x4<f32>,
}

struct ObjectUniforms {
  model: mat4x4<f32>,
  color: vec4f,
  multiplyColor: vec4f,
  screenColor: vec4f,
  params: vec4f, // x: composite count, y: 1 for mask, 0 for color, negative atlas height for dither
  uvRect: vec4f,
  compositeParams: array<vec4f, 8>, // mode, operation, feather x/y
  compositeExpansion0: vec4f,
  compositeExpansion1: vec4f,
  gradientParams: vec4f, // kind, stop count, opacity, coverage (0 none, 1 alpha, 2 split)
  gradientGeometry: vec4f, // start.xy, end.xy
  gradientColors: array<vec4f, 8>,
  gradientOffsets0: vec4f,
  gradientOffsets1: vec4f,
  effectKinds0: vec4f,
  effectKinds1: vec4f,
  effectData: array<EffectData, 8>,
}

struct EffectData {
  data0: vec4f,
  data1: vec4f,
  data2: vec4f,
  data3: vec4f,
  data4: vec4f,
  data5: vec4f,
}

@group(0) @binding(0) var<uniform> camera: CameraUniforms;
@group(1) @binding(0) var<uniform> object: ObjectUniforms;
@group(2) @binding(0) var baseTexture: texture_2d<f32>;
@group(2) @binding(1) var baseSampler: sampler;
@group(3) @binding(0) var compositeTexture0: texture_2d<f32>;
@group(3) @binding(1) var compositeTexture1: texture_2d<f32>;
@group(3) @binding(2) var compositeTexture2: texture_2d<f32>;
@group(3) @binding(3) var compositeTexture3: texture_2d<f32>;
@group(3) @binding(4) var compositeTexture4: texture_2d<f32>;
@group(3) @binding(5) var compositeTexture5: texture_2d<f32>;
@group(3) @binding(6) var compositeTexture6: texture_2d<f32>;
@group(3) @binding(7) var compositeTexture7: texture_2d<f32>;
@group(3) @binding(8) var compositeSampler: sampler;

struct VertexInput {
  @location(0) position: vec2f,
  @location(1) uv: vec2f,
}

struct VertexOutput {
  @builtin(position) clipPos: vec4f,
  @location(0) uv: vec2f,
  @location(1) localPosition: vec2f,
}

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.clipPos = camera.viewProj * object.model * vec4f(input.position, 0.0, 1.0);
  out.uv = object.uvRect.xy + input.uv * object.uvRect.zw;
  out.localPosition = input.position;
  if (object.params.w > 0.5) {
    let rect = object.effectData[0].data0;
    let halfViewport = object.effectData[0].data1.xy * 0.5;
    let projection = camera.viewProj * object.model;
    let x = projection[0].xy * rect.z * halfViewport;
    let y = projection[1].xy * rect.w * halfViewport;
    let determinant = abs(x.x * y.y - x.y * y.x);
    if (determinant > 0.000001) {
      let footprint = vec2f(abs(y.x) + abs(y.y), abs(x.x) + abs(x.y)) / determinant;
      let corner = (input.position - rect.xy) / rect.zw - vec2f(0.5);
      // Hairlines cover one pixel.
      let stroke = object.effectData[0].data1.z;
      let pad = select(vec2f(0), max(footprint - stroke/rect.zw,vec2f(0)), stroke > 0.0);
      let offset = corner * (footprint + pad);
      out.localPosition += offset * rect.zw;
      out.clipPos = projection * vec4f(out.localPosition, 0.0, 1.0);
      out.uv += offset * object.uvRect.zw * vec2f(1.0, -1.0);
    }
  }
  return out;
}

struct EffectVertexOutput {
  @builtin(position) clipPos: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) effectIndex: u32,
}

@vertex
fn vs_effect(@builtin(vertex_index) vertexIndex: u32, @builtin(instance_index) effectIndex: u32) -> EffectVertexOutput {
  let uv = vec2f(f32((vertexIndex << 1u) & 2u), f32(vertexIndex & 2u));
  var out: EffectVertexOutput;
  out.clipPos = vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
  out.uv = uv;
  out.effectIndex = effectIndex;
  return out;
}

fn decode_coverage(value: vec4f, mode: f32) -> f32 {
  var coverage = select(value.a, dot(value.rgb, vec3f(0.2126, 0.7152, 0.0722)), mode > 1.5);
  if ((mode > 0.5 && mode < 1.5) || mode > 2.5) { coverage = 1.0 - coverage; }
  return saturate(coverage);
}

fn filtered_coverage(
  source: texture_2d<f32>,
  uv: vec2f,
  parameters: vec4f,
  expansion: f32,
) -> f32 {
  let dimensions = vec2f(textureDimensions(source));
  let radius = max(vec2f(abs(expansion)), parameters.zw);
  let stepUv = radius / max(dimensions, vec2f(1.0));
  let center = decode_coverage(textureSample(source, compositeSampler, uv), parameters.x);
  if (max(radius.x, radius.y) < 0.001) { return center; }
  var expanded = center;
  var total = center * 2.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) { continue; }
      let p = uv + vec2f(f32(x), f32(y)) * stepUv;
      let a = decode_coverage(textureSample(source, compositeSampler, p), parameters.x);
      if (expansion > 0.001) { expanded = max(expanded, a); }
      if (expansion < -0.001) { expanded = min(expanded, a); }
      total += a;
    }
  }
  if (max(parameters.z, parameters.w) < 0.001) { return expanded; }
  return mix(expanded, total / 10.0, saturate(max(parameters.z, parameters.w)));
}

fn layer(current: f32, source: texture_2d<f32>, uv: vec2f, i: u32) -> f32 {
  let params = object.compositeParams[i];
  let expansion = select(object.compositeExpansion0, object.compositeExpansion1, i >= 4u);
  let next = filtered_coverage(source, uv, params, expansion[i % 4u]);
  let operation = params.y;
  if (operation < 0.5) { return current + next * (1.0 - current); }
  if (operation < 1.5) { return max(0.0, current - next); }
  if (operation < 2.5) {
    // Intersect paths, multiply independent masks.
    return select(current * next, min(current, next), object.params.w < -0.5);
  }
  return abs(current - next);
}

fn gradient_offset(index: i32) -> f32 {
  if (index < 4) { return object.gradientOffsets0[index]; }
  return object.gradientOffsets1[index - 4];
}

fn uses_atlas_ramp() -> bool {
  return (object.params.w < -0.5 || object.params.y < 0.0) && object.gradientParams.y == 2.0 &&
    object.gradientOffsets0.x == 0.0 && object.gradientOffsets0.y == 1.0;
}

fn gradient_color(position: vec2f) -> vec4f {
  let start = object.gradientGeometry.xy;
  let delta = object.gradientGeometry.zw - start;
  var progress = dot(position - start, delta) / max(dot(delta, delta), 1e-6);
  if (object.gradientParams.x > 1.5) { progress = length(position - start) / max(length(delta), 1e-6); }
  progress = saturate(progress);
  var previousOffset = gradient_offset(0);
  var previousColor = object.gradientColors[0];
  for (var index = 1; index < 8; index++) {
    if (f32(index) >= object.gradientParams.y) { break; }
    let nextOffset = gradient_offset(index);
    let nextColor = object.gradientColors[index];
    if (progress <= nextOffset) {
      var local = saturate((progress - previousOffset) / max(nextOffset - previousOffset, 1e-6));
      if (uses_atlas_ramp()) { local = round(local * 256.0) / 256.0; }
      previousColor = mix(previousColor, nextColor, local);
      break;
    }
    previousOffset = nextOffset;
    previousColor = nextColor;
  }
  return vec4f(previousColor.rgb * previousColor.a, previousColor.a) * object.gradientParams.z;
}

fn effect_kind(index: u32) -> f32 {
  if (index < 4u) { return object.effectKinds0[index]; }
  return object.effectKinds1[index - 4u];
}

fn unpremultiply(value: vec4f) -> vec4f {
  if (value.a <= 1e-6) { return vec4f(0.0); }
  return vec4f(value.rgb / value.a, value.a);
}

fn apply_color_effect(value: vec4f, index: u32) -> vec4f {
  let kind = effect_kind(index);
  let data = object.effectData[index];
  var color = unpremultiply(value);
  if (kind < 1.5) {
    let luminance = dot(color.rgb, vec3f(0.2126, 0.7152, 0.0722));
    let tinted = mix(data.data0.xyz, vec3f(data.data0.w, data.data1.x, data.data1.y), luminance);
    color = vec4<f32>(mix(color.rgb, tinted, saturate(data.data1.z)), color.a);
  } else if (kind < 2.5) {
    color = vec4f(data.data0.rgb, color.a);
    color.a = color.a * data.data0.a * saturate(data.data1.x);
  } else if (kind < 3.5) {
    color.a = color.a * saturate(data.data0.x);
  } else if (kind < 4.5) {
    let source = color;
    color = vec4f(
      dot(source, data.data0) + data.data1.x,
      dot(source, vec4f(data.data1.yzw, data.data2.x)) + data.data2.y,
      dot(source, vec4f(data.data2.zw, data.data3.xy)) + data.data3.z,
      dot(source, vec4f(data.data3.w, data.data4.xyz)) + data.data4.w
    );
    color = saturate(color);
  }
  return vec4f(color.rgb * color.a, color.a);
}

fn base_at(uv: vec2f) -> vec4f {
  return textureSampleLevel(baseTexture, baseSampler, uv, 0.0);
}

fn sample_blurred(uv: vec2f, radius: vec2f) -> vec4f {
  let dimensions = vec2f(textureDimensions(baseTexture));
  let stepUv = radius / dimensions;
  if (max(radius.x, radius.y) < 0.01) { return base_at(uv); }
  var sum = vec4f(0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let p = uv + vec2f(f32(x), f32(y)) * stepUv;
      let weight = f32((2 - abs(x)) * (2 - abs(y)));
      sum += base_at(p) * weight;
    }
  }
  return sum / 16.0;
}

fn pixel_delta(value: vec2f, size: vec2f, world: bool) -> vec2f {
  var m = camera.viewProj;
  if (!world) { m = m * object.model; }
  return (m * vec4f(value, 0.0, 0.0)).xy * size * vec2f(0.5, -0.5);
}

fn pixel_radius(r: vec2f, size: vec2f, world: bool) -> vec2f {
  return vec2f(length(pixel_delta(vec2f(r.x, 0.0), size, world)),
               length(pixel_delta(vec2f(0.0, r.y), size, world)));
}

fn sample_inner_feather(uv: vec2f, viewSize: vec2f, parameters: vec4f) -> vec4f {
  let dimensions = vec2f(textureDimensions(baseTexture));
  let radius = pixel_radius(parameters.xy, viewSize, false);
  let offsetUv = pixel_delta(parameters.zw, viewSize, false) / dimensions;
  let foreground = base_at(uv);
  // Keep paint at its original UV and blur only coverage.
  let featherCoverage = sample_blurred(uv - offsetUv, radius).a;
  return foreground * featherCoverage;
}

// Unit Gaussian integral.
fn gaussian_cdf(value: vec2f) -> vec2f {
  let x = abs(value);
  let t = 1.0 / (1.0 + 0.2316419 * x);
  let tail = 0.39894228 * exp(-0.5*x*x) * t *
    (0.31938153 + t*(-0.35656378 + t*(1.78147794 + t*(-1.82125598 + 1.33027443*t))));
  return select(tail, 1.0-tail, value >= vec2f(0.0));
}

// Four rotations give each axis 32 Gaussian midpoint quantiles.
fn inner_mask_alpha(uv: vec2f, radius: vec2f, dimensions: vec2f) -> f32 {
  if (max(radius.x, radius.y) < 0.01) { return base_at(uv).a; }
  let sigma = radius / (3.0 * dimensions);
  let taps = array<vec2f, 8>(
    vec2f(0.11777,0.27769), vec2f(2.15387,0.83051),
    vec2f(0.53341,0.44510), vec2f(1.07752,1.41780),
    vec2f(0.03918,0.72451), vec2f(0.19710,1.67594),
    vec2f(1.22986,0.36013), vec2f(0.62610,0.94678),
  );
  var alpha = 0.0;
  for (var i = 0; i < 8; i++) {
    let a = taps[i] * sigma;
    let b = vec2f(-taps[i].y, taps[i].x) * sigma;
    alpha += base_at(uv + a).a;
    alpha += base_at(uv - a).a;
    alpha += base_at(uv + b).a;
    alpha += base_at(uv - b).a;
  }
  return alpha / 32.0;
}

fn sample_vector_feather(uv: vec2f, viewportUv: vec2f, viewSize: vec2f, data: EffectData) -> vec4f {
  let dimensions = vec2f(textureDimensions(baseTexture));
  let worldSpace = data.data1.y > 0.5;
  // Three sigma = 1.5 times the Rive strength.
  let radius = pixel_radius(data.data0.xy, viewSize, worldSpace) * 1.5;
  let offsetUv = pixel_delta(data.data0.zw, viewSize, worldSpace) / dimensions;
  let foreground = base_at(uv);
  let analyticRect = data.data1.w > 0.5 && !worldSpace;
  let innerMask = data.data1.z > 0.5 && data.data1.x > 0.5 && !analyticRect;
  if (analyticRect || innerMask) {
    let model = camera.viewProj * object.model;
    let dx = model[0].xy;
    let dy = model[1].xy;
    let det = dx.x * dy.y - dx.y * dy.x;
    if (abs(det) > 1e-12 && abs(model[0].w) + abs(model[1].w) < 1e-8) {
      let relative = (viewportUv * vec2f(2.0,-2.0) + vec2f(-1.0,1.0)) * model[3].w - model[3].xy;
      let local = vec2f(relative.x*dy.y-relative.y*dy.x, dx.x*relative.y-dx.y*relative.x) / det;
      var coverage = 0.0;
      if (innerMask) {
        if (foreground.a <= 0.0) { return vec4f(0.0); }
        coverage = foreground.a * (1.0-inner_mask_alpha(uv-offsetUv, radius, dimensions));
      } else {
        let sigma = max(data.data0.xy * 0.5, vec2f(0.00001));
        let edge = local - data.data0.zw - data.data2.xy;
        let axes = gaussian_cdf(edge/sigma) - gaussian_cdf((edge-data.data2.zw)/sigma);
        coverage = axes.x * axes.y;
        if (data.data1.x > 0.5) { return foreground * (1.0-coverage); }
      }
      var paint = vec4f(1.0);
      if (object.gradientParams.x > 0.5) { paint = gradient_color(local); }
      let rgb = paint.rgb * object.multiplyColor.rgb;
      let tinted = rgb + (paint.a-rgb)*object.screenColor.rgb;
      return vec4f(tinted*object.color.rgb,paint.a)*object.color.a*coverage;
    }
  }
  let feathered = sample_blurred(uv - offsetUv, radius);
  if (data.data1.x > 0.5) {
    if (data.data1.z > 0.5) { return foreground * (1.0-feathered.a); }
    return foreground * feathered.a;
  }
  return feathered;
}

@fragment
fn fs_effect(input: EffectVertexOutput) -> @location(0) vec4f {
  let kind = effect_kind(input.effectIndex);
  let data = object.effectData[input.effectIndex];
  let dimensions = vec2f(textureDimensions(baseTexture));
  let uv = input.clipPos.xy / dimensions;
  // Project in the viewport, sample in attachment coordinates.
  let viewSize = 1.0 / max(fwidth(input.uv), vec2f(1e-9));
  if (kind < 4.5) { return apply_color_effect(base_at(uv), input.effectIndex); }
  if (kind < 5.5) { return sample_blurred(uv, max(data.data0.xy, vec2f(0.0))); }
  if (kind > 7.5) {
    return sample_vector_feather(uv, input.uv, viewSize, data);
  }
  if (kind > 6.5) {
    return sample_inner_feather(uv, viewSize, vec4f(max(data.data0.xy, vec2f(0.0)), data.data0.zw));
  }
  let shadowUv = uv - data.data1.yz / dimensions;
  let shadowCoverage = sample_blurred(shadowUv, vec2f(max(data.data1.w, 0.0))).a;
  let shadowAlpha = saturate(shadowCoverage * data.data1.x * data.data0.a);
  let shadow = vec4f(data.data0.rgb * shadowAlpha, shadowAlpha);
  let foreground = base_at(uv);
  return foreground + shadow * (1.0 - foreground.a);
}

@fragment
fn fs_present(input: EffectVertexOutput) -> @location(0) vec4f {
  return textureLoad(baseTexture, vec2<i32>(input.clipPos.xy), 0);
}

// Slot seven carries the backdrop for ordered UNORM blending.
override readPaintBackdrop: bool = false;
override paintBlendMode: u32 = 0u;

fn paint_lum(c: vec3f) -> f32 { return dot(c, vec3f(0.3, 0.59, 0.11)); }
fn paint_min(c: vec3f) -> f32 { return min(min(c.r, c.g), c.b); }
fn paint_max(c: vec3f) -> f32 { return max(max(c.r, c.g), c.b); }
fn paint_sat(c: vec3f, reference: vec3f) -> vec3f {
  let s = paint_max(reference) - paint_min(reference);
  return (c - paint_min(c)) * (s / max(paint_max(c) - paint_min(c), 0.000001));
}
fn paint_set_lum(c: vec3f, reference: vec3f) -> vec3f {
  let l = paint_lum(reference);
  var rgb = c + (l - paint_lum(c));
  let low = paint_min(rgb);
  let high = paint_max(rgb);
  if (low < 0.0) { rgb = l + (rgb - l) * (l / (l - low)); }
  if (high > 1.0) { rgb = l + (rgb - l) * ((1.0 - l) / (high - l)); }
  return rgb;
}
fn paint_mix(b: vec3f, s: vec3f) -> vec3f {
  let twice = 2.0 * b * s;
  let screen = 1.0 - 2.0 * (1.0 - b) * (1.0 - s);
  switch paintBlendMode {
    case 15u: { return select(twice, screen, b > vec3f(0.5)); }
    case 16u: { return min(b, s); }
    case 17u: { return max(b, s); }
    case 18u: { return select(saturate(b / max(1.0 - s, vec3f(0.000001))), vec3f(0.0), b == vec3f(0.0)); }
    case 19u: { return select(1.0 - saturate((1.0 - b) / max(s, vec3f(0.000001))), vec3f(1.0), b == vec3f(1.0)); }
    case 20u: { return select(twice, screen, s > vec3f(0.5)); }
    case 21u: {
      let d = select(((16.0 * b - 12.0) * b + 4.0) * b, sqrt(b), b > vec3f(0.25));
      return b + (2.0 * s - 1.0) * select(b * (1.0 - b), d - b, s > vec3f(0.5));
    }
    case 22u: { return abs(b - s); }
    case 23u: { return b + s - twice; }
    case 25u: { return paint_set_lum(paint_sat(s, b), b); }
    case 26u: { return paint_set_lum(paint_sat(b, s), b); }
    case 27u: { return paint_set_lum(s, b); }
    case 28u: { return paint_set_lum(b, s); }
    default: { return s; }
  }
}
fn animation_color(input: VertexOutput, premultipliedTexture: bool) -> vec4f {
  var source = textureSample(baseTexture, baseSampler, input.uv);
  // White fallback masks have G == B. Decode before opacity.
  if (object.gradientParams.w > 1.5) {
    source = vec4f(source.r + (source.g - source.b) / 255.0);
  }
  let pathCoverage = source.a;
  var sourcePremultiplied = premultipliedTexture || object.gradientParams.w > 1.5;
  if (object.gradientParams.x > 0.5) {
    source = gradient_color(input.localPosition) * select(1.0, source.a, object.gradientParams.w > 0.5);
    sourcePremultiplied = true;
  }
  if (!sourcePremultiplied) { source = vec4f(source.rgb * source.a, source.a); }
  // Cubism tint excludes setup masks and pose alpha.
  if (object.params.y < 0.5) {
    source = vec4f(source.rgb * object.multiplyColor.rgb, source.a);
    source = vec4f(source.rgb + object.screenColor.rgb * source.a - source.rgb * object.screenColor.rgb, source.a);
  }
  var coverage = 1.0;
  let footprint = max(fwidth(input.localPosition), vec2f(0.000001));
  if (object.params.w > 0.5) {
    let rect = object.effectData[0].data0;
    let p = input.localPosition - rect.xy;
    let span = saturate(p / footprint + 0.5) - saturate((p - rect.zw) / footprint + 0.5);
    coverage = select(span.x * span.y, min(span.x, span.y), object.params.w > 1.5);
    // Mode 5 closes both bottom corners, mode 4 just the first.
    if (object.params.w > 3.5 && select(all(p < rect.zw * 0.5), (p.y < rect.w * 0.5), object.params.w > 4.5)) {
      coverage = saturate(span.x + span.y - 1.0);
    }
    let stroke = object.effectData[0].data1.z;
    if (stroke > 0.0) {
      let dist = (min(p,rect.zw-p) - stroke*0.5) / footprint;
      let width = stroke / footprint;
      let fill = saturate(dist+0.5);
      let edge = saturate((max(width,vec2f(1))+1.0)*0.5-abs(dist)) * saturate(width);
      let outline = select(edge.y,edge.x,dist.x < dist.y);
      coverage = mix(outline,1.0,fill.x*fill.y);
    }
  }
  if (object.params.x > 0.5) {
    let rectCoverage = coverage;
    let uv = input.clipPos.xy / vec2f(textureDimensions(compositeTexture0));
    coverage = select(0.0, 1.0, object.compositeParams[0].y > 0.5 && object.compositeParams[0].y < 2.5);
    coverage = layer(coverage, compositeTexture0, uv, 0u);
    if (object.params.x > 1.5) { coverage = layer(coverage, compositeTexture1, uv, 1u); }
    if (object.params.x > 2.5) { coverage = layer(coverage, compositeTexture2, uv, 2u); }
    if (object.params.x > 3.5) { coverage = layer(coverage, compositeTexture3, uv, 3u); }
    if (object.params.x > 4.5) { coverage = layer(coverage, compositeTexture4, uv, 4u); }
    if (object.params.x > 5.5) { coverage = layer(coverage, compositeTexture5, uv, 5u); }
    if (object.params.x > 6.5) { coverage = layer(coverage, compositeTexture6, uv, 6u); }
    if (object.params.x > 7.5) { coverage = layer(coverage, compositeTexture7, uv, 7u); }
    // Shared artboard edge.
    coverage = select(coverage * rectCoverage, min(coverage, rectCoverage), object.params.w > 2.5);
  }
  // Intersect coincident path edges once.
  if (object.params.w < -0.5) {
    coverage = min(pathCoverage, coverage) / max(pathCoverage, 0.000001);
  }
  // Shadow occlusion ignores paint opacity.
  let flags = object.effectData[0].data1;
  if (object.params.z > 0.5 && effect_kind(0u) > 7.5 && flags.x > 0.5 && flags.z > 0.5 &&
      (flags.w < 0.5 || flags.y > 0.5)) { return vec4f(coverage); }
  let alpha = source.a * object.color.a * coverage;
  var result = vec4f(source.rgb * object.color.rgb * object.color.a * coverage, alpha);
  if (readPaintBackdrop) {
    let dst = textureLoad(compositeTexture7, vec2i(input.clipPos.xy), 0);
    if (paintBlendMode != 0u && alpha > 0.0 && dst.a > 0.0) {
      // Blend straight colors in the overlap.
      let mixed = paint_mix(saturate(dst.rgb / dst.a), saturate(result.rgb / alpha));
      result = vec4f(result.rgb * (1.0 - dst.a) + mixed * (alpha * dst.a), alpha);
    }
    result += dst * (1.0 - alpha);
  }
  if ((object.params.y < 0.0 || uses_atlas_ramp()) && object.params.y < 0.5 && alpha > 0.0) {
    // Dither in bottom-up atlas space.
    let atlasHeight = select(ceil(f32(textureDimensions(compositeTexture0).y) / 256.0) * 256.0,
                             -object.params.y, object.params.y < 0.0);
    let coord = vec2f(input.clipPos.x, atlasHeight - input.clipPos.y);
    let noise = fract(52.9829189 * fract(dot(coord, vec2f(0.06711056, 0.00583715))));
    return vec4f(saturate(result.rgb + (noise - 0.5) / 256.0), result.a);
  }
  return result;
}

@fragment
fn fs_main(input: VertexOutput) -> @location(0) vec4f {
  return animation_color(input, false);
}

@fragment
fn fs_main_premultiplied_texture(input: VertexOutput) -> @location(0) vec4f {
  return animation_color(input, true);
}
