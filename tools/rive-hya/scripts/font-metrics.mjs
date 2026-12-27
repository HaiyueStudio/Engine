import opentype from 'opentype.js';

// Same scale as the reference runtime. Keep glyph positions in font units
// until the actual fit scale and animated letter spacing are known.
const EM = 2048;

// Rive elevates quadratic glyphs in font space before applying any glyph
// transform. Preserve each float32 lerp to keep near-axis tangents stable.
export function glyphOutline(path) {
  const f = Math.fround;
  const control = (a,b) => f(a + f(f(b-a) * f(2/3)));
  let x, y;
  return path.map(({type,values}) => {
    let op;
    if (type === 'Q') {
      const [cx,cy,endX,endY] = values;
      if (x === undefined || y === undefined) throw Error('Missing glyph contour start');
      op = ['C',control(x,cx),control(y,cy),control(endX,cx),control(endY,cy),endX,endY];
    } else op = [type,...values];
    x = values.at(-2);
    y = values.at(-1);
    return op;
  });
}

export function styleAxes(children) {
  const axes = new Map();
  for (const {sourceName, fields} of children) {
    if (sourceName !== 'TextStyleAxis' || !Number.isFinite(fields.axisValue)) continue;
    const tag = fields.tag ?? 0x77676874;
    const name = String.fromCharCode(...[24,16,8,0].map(shift => tag >>> shift & 255));
    if (/^[ -~]{4}$/.test(name)) axes.set(name, fields.axisValue);
  }
  return Object.fromEntries(axes);
}

export function styleFeatures(children) {
  const features = new Map();
  for (const {sourceName, fields} of children) {
    if (sourceName !== 'TextStyleFeature') continue;
    const tag = String.fromCharCode(...[24,16,8,0].map(shift => fields.tag >>> shift & 255));
    if (/^[ -~]{4}$/.test(tag)) features.set(tag, fields.featureValue ?? 1);
  }
  return [...features];
}

function harfBuzzMetrics(hb, face) {
  const available = face.getAxisInfos(), instances = new Map(), buffer = new hb.Buffer();
  function forAxes(axes, features = []) {
    const settings = Object.entries(available).map(([tag, axis]) =>
      [tag, Math.max(axis.min, Math.min(axis.max, axes[tag] ?? axis.default))]);
    const key = JSON.stringify([settings, features]);
    if (instances.has(key)) return instances.get(key);
    const font = new hb.Font(face);
    font.setScale(EM, EM);
    font.setVariations(settings.map(([tag,value]) => new hb.Variation(tag,value)));
    const {ascender,descender} = font.hExtents();
    const cache = new Map();
    const substitutions = features.map(([tag,value]) => new hb.Feature(tag,value));
    function shape(text) {
      if (cache.has(text)) return cache.get(text);
      buffer.reset();
      buffer.addText(text);
      buffer.guessSegmentProperties();
      hb.shape(font, buffer, substitutions);
      const glyphs = buffer.getGlyphInfosAndPositions();
      const run = {glyphs, advance:glyphs.reduce((sum,g) => sum + g.xAdvance, 0)};
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      if (text.length <= 2048) cache.set(text,run);
      return run;
    }
    let numeric;
    const metrics = {
      forAxes,
      numericPlan() {
        if (numeric===undefined) numeric=buildNumericPlan(shape,font) ?? null;
        return numeric;
      },
      lineHeight: size => (ascender - descender) * size / EM,
      advance: (text,size,tracking=0) => {
        const run = shape(text);
        return run.advance * size / EM + Math.max(0,run.glyphs.length-1) * tracking;
      },
      plan(text) {
        if (!text || text.length > 2048 || /[\r\n]/.test(text)) return;
        const {glyphs} = shape(text);
        if (!glyphs.length || glyphs.length > 2048 || glyphs.some(g => !g.codepoint || g.yAdvance)) return;
        const paths = [], indices = new Map(), positions = [];
        let count = 0;
        for (const g of glyphs) {
          if (!indices.has(g.codepoint)) {
            const path = font.glyphToJson(g.codepoint);
            count += path.length;
            if (count > 8192) return;
            indices.set(g.codepoint,paths.length);
            paths.push(glyphOutline(path));
          }
          positions.push([indices.get(g.codepoint),g.xAdvance,g.xOffset,g.yOffset,g.cluster]);
        }
        if (!count) return;
        return {text,axes:Object.fromEntries(settings),ascender,descender,positions,paths};
      },
    };
    if (instances.size >= 32) instances.delete(instances.keys().next().value);
    instances.set(key,metrics);
    return metrics;
  }
  return forAxes({});
}

// This cache belongs to one conversion. Font bytes never outlive that conversion.
export function createFontMetrics(resources, warnings, hb) {
  const cache = new Map();
  return (index) => {
    const source = resources.get(index);
    if (!source) return undefined;
    if (!cache.has(index)) {
      const bytes = source.bytes;
      try {
        if (hb) {
          const face = new hb.Face(new hb.Blob(bytes));
          if (!face.referenceTable('head') || !face.referenceTable('cmap')) throw new Error('No SFNT font metrics');
          cache.set(index, harfBuzzMetrics(hb, face));
          return cache.get(index);
        }
        const font = opentype.parse(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        );
        cache.set(index, {
          lineHeight: (size) => (size * (font.ascender - font.descender)) / font.unitsPerEm,
          advance: (text, size) =>
            font.getAdvanceWidth(text, size, { kerning: true, features: { liga: true, rlig: true } }),
        });
      } catch (error) {
        cache.set(index, undefined);
        warnings.push({
          objectId: source.neutralResourceObjectId,
          message:
            'Intrinsic text layout uses estimated metrics because the embedded font could not be measured: ' +
            error.message,
        });
      }
    }
    return cache.get(index);
  };
}

// A pair table is safe only if shaping never substitutes or offsets either
// glyph. Other fonts continue through the ordinary dynamic text path.
function buildNumericPlan(shape,font) {
  const alphabet='0123456789-,.';
  const singles=[], paths=[], positions=[], pairs=[];
  let commands=0;
  for (const char of alphabet) {
    // Contextual minus signs can use a different outline before a digit.
    const {glyphs}=shape(char==='-' ? '-0' : char), g=glyphs[0];
    if (glyphs.length!==(char==='-' ? 2 : 1) || !g.codepoint || g.xOffset || g.yOffset || g.yAdvance) return;
    const path=glyphOutline(font.glyphToJson(g.codepoint));
    if (!path.length || (commands+=path.length)>8192) return;
    positions.push([paths.length,g.xAdvance,0,0,paths.length]);
    paths.push(path);
    singles.push(g);
  }
  for (const [i,a] of singles.entries()) for (const [j,b] of singles.entries()) {
    // Only adjacent characters in a signed decimal can be requested.
    if (alphabet[j]==='-' || (i>=10 && j>=10)) { pairs.push(0); continue; }
    const {glyphs}=shape(alphabet[i]+alphabet[j]), [first,last]=glyphs;
    if (glyphs.length!==2 || first.cluster!==0 || last.cluster!==1 ||
        first.codepoint!==a.codepoint || last.codepoint!==b.codepoint || last.xAdvance!==b.xAdvance ||
        glyphs.some(g=>g.xOffset || g.yOffset || g.yAdvance)) return;
    pairs.push(first.xAdvance);
  }
  return {alphabet,paths,positions,pairs};
}
