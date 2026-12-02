import { EngineError, EngineErrorCode } from '@haiyue/engine';
import { ErrorDomain, ErrorRecovery } from '@haiyue/engine/core';

export interface AtlasRegion {
  name: string;
  page: string;
  x: number;
  y: number;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  offsetX: number;
  offsetY: number;
  rotate: number;
}

export interface ResolveAtlasPageImageOptions {
  atlasUrl: string;
  imageUrl: string;
  imageUrls: Record<string, string>;
}

/** Reads one numeric property left to right. An empty field means zero; an absent or invalid field retains its default. */
class AtlasFields {
  line = '';
  offset = 0;

  next(fallback: number): number {
    if (this.offset > this.line.length) return fallback;
    const start = this.offset;
    const comma = this.line.indexOf(',', start);
    const end = comma < 0 ? this.line.length : comma;
    this.offset = end + 1;

    // Atlas exporters usually emit short decimal pixel coordinates. Read those
    // directly and keep Number's full syntax for all other property values.
    let cursor = start;
    if (this.line.charCodeAt(cursor) === 32) cursor++;
    if (end > cursor && end - cursor <= 9) {
      let integer = 0;
      while (cursor < end) {
        const digit = this.line.charCodeAt(cursor++) - 48;
        if (digit < 0 || digit > 9) break;
        integer = integer * 10 + digit;
        if (cursor === end) return integer;
      }
    }
    const value = Number(this.line.slice(start, end));
    return Number.isFinite(value) ? value : fallback;
  }
}

export function parseAtlas(text: string): Map<string, AtlasRegion> {
  const regions = new Map<string, AtlasRegion>();
  const lines = text.split('\n');
  const fields = new AtlasFields();
  let page = '';
  for (let i = 0; i < lines.length; i++) {
    const sourceLine = lines[i];
    if (sourceLine === undefined) continue;
    const line = sourceLine.trim();
    if (!line) continue;
    if (!line.includes(':')) {
      const next = lines[i + 1]?.trim() ?? '';
      if (next.startsWith('size:') || next.startsWith('format:') || next.startsWith('filter:') || next.startsWith('repeat:')) {
        page = line;
        continue;
      }
      const name = line;
      const region: AtlasRegion = {
        name,
        page,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        originalWidth: 0,
        originalHeight: 0,
        offsetX: 0,
        offsetY: 0,
        rotate: 0,
      };
      while (i + 1 < lines.length) {
        const propertyLine = lines[i + 1];
        if (propertyLine === undefined) break;
        const separator = propertyLine.indexOf(':');
        if (separator < 0) break;
        i++;
        const key = propertyLine.slice(0, separator).trim();
        fields.line = propertyLine;
        fields.offset = separator + 1;
        switch (key) {
          case 'xy':
          case 'bounds':
            region.x = fields.next(region.x);
            region.y = fields.next(region.y);
            if (key === 'bounds') {
              region.width = fields.next(region.width);
              region.height = fields.next(region.height);
            }
            break;
          case 'size':
            region.width = fields.next(region.width);
            region.height = fields.next(region.height);
            break;
          case 'orig':
            region.originalWidth = fields.next(region.originalWidth);
            region.originalHeight = fields.next(region.originalHeight);
            break;
          case 'offset':
          case 'offsets':
            region.offsetX = fields.next(region.offsetX);
            region.offsetY = fields.next(region.offsetY);
            if (key === 'offsets') {
              region.originalWidth = fields.next(region.originalWidth);
              region.originalHeight = fields.next(region.originalHeight);
            }
            break;
          case 'rotate': {
            const raw = propertyLine.slice(separator + 1).trim();
            region.rotate = raw === 'true' ? 90 : raw === 'false' ? 0 : Number(raw) || 0;
            break;
          }
        }
      }
      if (!region.originalWidth && !region.originalHeight) {
        region.originalWidth = region.width;
        region.originalHeight = region.height;
      }
      regions.set(name, region);
    }
  }
  return regions;
}

export function resolveAtlasPageImageUrl(
  options: ResolveAtlasPageImageOptions,
  atlas: Map<string, AtlasRegion>,
  page: string,
): string {
  const mapped = options.imageUrls[page] ?? options.imageUrls[page.split('/').pop() ?? page];
  if (mapped) return mapped;
  if (options.imageUrl && (!page || atlasPageCount(atlas) <= 1)) return options.imageUrl;
  if (!page) {
    if (options.imageUrl) return options.imageUrl;
    throw new EngineError(EngineErrorCode.AssetInvalidData, 'Spine imageUrl is required when atlas has no page.', {
      domain: ErrorDomain.Component,
      recovery: ErrorRecovery.ReleaseResource,
      context: { atlasUrl: options.atlasUrl, resourceType: 'skeleton/spine-atlas' },
      path: 'spine.atlas.pages',
    });
  }
  return new URL(page, options.atlasUrl || window.location.href).href;
}

export function atlasPageCount(atlas: Map<string, AtlasRegion>): number {
  return new Set(Array.from(atlas.values()).map(region => region.page).filter(Boolean)).size;
}
