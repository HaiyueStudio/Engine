import { loadReferenceFile, waitForReferenceImages } from './p0/load-file.mjs';

// One session owns one authored artboard, model and script state. The host
// supplies its Rive runtime, surface, input stream and frame clock.
export async function openLiveSession(runtime, canvas, bytes, selection) {
  let file,
    board,
    machine,
    vm,
    renderer,
    disposed = false;
  const retained = new Map();
  const images = new Map();
  const imageRequests = new Map();
  const loader = new runtime.CustomFileAssetLoader({
    loadContents(asset) {
      if (asset.isImage) {
        // A name shared by two file assets cannot identify a replacement target.
        images.set(asset.name, images.has(asset.name) ? null : asset);
      }
      return false;
    },
  });
  function dispose() {
    if (disposed) return;
    disposed = true;
    images.clear();
    imageRequests.clear();
    for (const handle of retained.keys()) handle.dispose();
    machine?.delete();
    vm?.unref();
    renderer?.delete();
    board?.delete();
    file?.unref();
    loader.delete();
  }
  try {
    file = await loadReferenceFile(runtime, bytes, loader);
    board = selection.artboard === undefined ? file?.artboardByIndex(0) : file?.artboardByName(selection.artboard);
    if (!board) throw Error('Artboard unavailable: ' + selection.artboard);
    const def = selection.stateMachine === undefined
      ? board.stateMachineByIndex(0) : board.stateMachineByName(selection.stateMachine);
    if (!def) throw Error('State machine unavailable: ' + selection.stateMachine);
    machine = new runtime.StateMachineInstance(def, board);
    if (file.viewModelCount()) vm = file.defaultArtboardViewModel(board)?.defaultInstance();
    if (vm) machine.bindViewModelInstance(vm);
    machine.advanceAndApply(0);
    renderer = runtime.makeRenderer(canvas, true);
    if (!renderer) throw Error('A WebGL2 renderer is required');
    const methods = new Map([
      ['pointer-down', 'pointerDown'],
      ['pointer-move', 'pointerMove'],
      ['pointer-up', 'pointerUp'],
      ['pointer-exit', 'pointerExit'],
    ]);
    const live = () => {
      if (disposed) throw Error('Script session closed');
    };
    const property = (model, kind, path) => {
      live();
      if (
        !['string', 'number', 'boolean', 'enum', 'color'].includes(kind) ||
        !Array.isArray(path) ||
        !path.length ||
        path.some((key) => typeof key !== 'string' || !key || key.includes('/'))
      )
        throw TypeError('Expected a scalar kind and an array of property names');
      const field = model?.[kind](path.join('/'));
      if (!field) throw Error('Missing ' + kind + ' binding: ' + path.join('/'));
      return field;
    };
    function list(instance, path) {
      live();
      if (
        !Array.isArray(path) ||
        !path.length ||
        path.some((k) => typeof k !== 'string' || !k || k.includes('/'))
      )
        throw TypeError('Expected list path segments');
      const field = () => {
        live();
        const value = instance()?.list(path.join('/'));
        if (!value) throw Error('Missing list: ' + path.join('/'));
        return value;
      };
      function at(i, inserting = false) {
        const value = field();
        if (!Number.isSafeInteger(i) || i < 0 || i >= value.size + (inserting ? 1 : 0))
          throw RangeError('List index out of range');
        return value;
      }
      function insert(value, i, handle) {
        const item = retained.get(handle);
        if (!item || !value.addInstanceAt(item, i)) throw Error('Cannot insert this item in this list');
      }
      return Object.freeze({
        get size() {
          return field().size;
        },
        item(i) {
          return retain(at(i).instanceAt(i));
        },
        insert(i, handle) {
          insert(at(i, true), i, handle);
        },
        remove(i) {
          at(i).removeInstanceAt(i);
        },
        replace(i, handle) {
          const value = at(i);
          insert(value, i, handle);
          value.removeInstanceAt(i + 1);
        },
        move(from, to) {
          const value = at(from);
          at(to);
          const step = Math.sign(to - from);
          for (let i = from; i !== to; i += step) value.swap(i, i + step);
        },
      });
    }
    function values(instance) {
      return {
        list(path) { return list(instance, path); },
        read(kind, path) {
          const field = property(instance(), kind, path);
          if (kind === 'enum') return field.valueIndex;
          if (kind === 'color') {
            const argb = field.value;
            return [(argb >>> 16) & 255, (argb >>> 8) & 255, argb & 255, argb >>> 24].map((v) => v / 255);
          }
          return field.value;
        },
        write(kind, path, value) {
          const field = property(instance(), kind, path);
          if (kind === 'enum') {
            if (!Number.isInteger(value) || value < 0 || value >= field.values.length)
              throw RangeError('Unknown enum ordinal');
            field.valueIndex = value;
          } else if (kind === 'color') {
            if (
              !Array.isArray(value) ||
              value.length !== 4 ||
              !Array.from(value).every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
            )
              throw TypeError('Expected normalized RGBA');
            const [r, g, b, a] = value.map((v) => Math.round(v * 255));
            field.argb(a, r, g, b);
          } else {
            if (typeof value !== kind || (kind === 'number' && !Number.isFinite(value)))
              throw TypeError('Invalid ' + kind + ' value');
            field.value = value;
          }
        },
      };
    }
    function retain(instance) {
      if (!instance) throw Error('Missing view model instance');
      const handle = Object.freeze({
        ...values(() => {
          if (!retained.has(handle)) throw Error('List item released');
          return instance;
        }),
        model: instance.getViewModelName(),
        name: instance.name,
        dispose() {
          if (retained.delete(handle)) instance.unref();
        },
      });
      retained.set(handle, instance);
      return handle;
    }
    function locate(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw TypeError('Invalid pointer coordinates');
      const bounds = board.bounds,
        w = bounds.maxX - bounds.minX,
        h = bounds.maxY - bounds.minY;
      const scale = Math.min(canvas.width / w, canvas.height / h);
      if (!Number.isFinite(scale) || scale <= 0) throw RangeError('Empty pointer viewport');
      return {
        x: (x - (canvas.width - w * scale) / 2) / scale + bounds.minX,
        y: (y - (canvas.height - h * scale) / 2) / scale + bounds.minY,
        scale,
      };
    }
    return {
      dispose,
      ...values(() => vm),
      async replaceImage(name, bytes, expectedSha256) {
        live();
        if (!images.has(name)) return 'missing';
        const asset = images.get(name);
        if (!asset) throw Error('Ambiguous image name: ' + name);
        if (!(bytes instanceof Uint8Array) || !/^[0-9a-f]{64}$/u.test(expectedSha256))
          throw TypeError('Expected encoded image bytes and a lowercase SHA-256 digest');
        const request = Symbol(name);
        imageRequests.set(name, request);
        try {
          const encoded = Uint8Array.from(bytes);
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoded));
          if (Array.from(digest, b => b.toString(16).padStart(2,'0')).join('') !== expectedSha256)
            return 'integrity-failure';
          // Decode before installation so an invalid payload leaves the current image playable.
          const bitmap = await createImageBitmap(new Blob([encoded]));
          bitmap.close();
          live();
          if (imageRequests.get(name) !== request) return 'superseded';
          const previousImages = new Set(runtime.images?.values() ?? []);
          const image = await new Promise(resolve => runtime.decodeImage(encoded, resolve));
          if (!image) throw Error('Image decode failed: ' + name);
          try {
            await waitForReferenceImages(runtime, previousImages);
            live();
            if (imageRequests.get(name) !== request) return 'superseded';
            asset.setRenderImage(image);
            return 'applied';
          } finally { image.unref(); }
        } finally {
          if (imageRequests.get(name) === request) imageRequests.delete(name);
        }
      },
      newItem(model, preset) {
        live();
        const definition = file.viewModelByName(model);
        return retain(preset === undefined ? definition?.instance() : definition?.instanceByName(preset));
      },
      scroll(x, y, dx, dy, seconds, precise = false, phase = 1, id = 0) {
        live();
        if (
          ![dx, dy, seconds].every(Number.isFinite) ||
          seconds < 0 ||
          !Number.isInteger(phase) ||
          phase < 0 ||
          phase > 4 ||
          !Number.isSafeInteger(id) ||
          id < 0
        )
          throw TypeError('Invalid wheel sample');
        const p = locate(x, y);
        return machine.pointerScroll(p.x, p.y, -dx / p.scale, -dy / p.scale, phase, precise, seconds, id);
      },
      cancelPointer(id) {
        live();
        if (!Number.isSafeInteger(id) || id < 0) throw RangeError('Invalid pointer id');
        // The public API has no cancel call. Exit, then release away from every target.
        const bounds = board.bounds;
        const x = bounds.minX - Math.max(1, bounds.maxX - bounds.minX);
        const y = bounds.minY - Math.max(1, bounds.maxY - bounds.minY);
        machine.pointerExit(x, y, id);
        machine.pointerUp(x, y, id);
      },
      pointer(kind, x, y, id) {
        live();
        if (
          !methods.has(kind) ||
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          !Number.isSafeInteger(id) ||
          id < 0
        )
          throw Error('Invalid live pointer');
        const p = locate(x, y);
        machine[methods.get(kind)](p.x, p.y, id);
      },
      advance(seconds) {
        live();
        if (!Number.isFinite(seconds) || seconds < 0) throw Error('Invalid frame delta');
        machine.advanceAndApply(seconds);
        renderer.clear();
        renderer.save();
        try {
          renderer.align(
            runtime.Fit.contain,
            runtime.Alignment.center,
            { minX: 0, minY: 0, maxX: canvas.width, maxY: canvas.height },
            board.bounds,
          );
          board.draw(renderer);
        } finally {
          renderer.restore();
        }
        renderer.flush();
        runtime.resolveAnimationFrame();
      },
    };
  } catch (e) {
    dispose();
    throw e;
  }
}

/** Attach the browser frame clock and DOM input to a single canvas session. */
export function runLiveCanvas(canvas,session,signal,onError=console.error) {
  const events=new AbortController();
  const pressed=new Set();
  let raf,closed=false;
  function close() {
    if (closed) return;
    closed=true;
    events.abort();
    cancelAnimationFrame(raf);
    for (const id of pressed) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    pressed.clear();
    session.dispose();
  }
  if (signal.aborted) {
    close();
    signal.throwIfAborted();
  }
  signal.addEventListener('abort',close,{once:true,signal:events.signal});
  for (const [event, kind] of Object.entries({
    pointerdown: 'pointer-down',
    pointermove: 'pointer-move',
    pointerup: 'pointer-up',
    pointerleave: 'pointer-exit',
    pointercancel: 'pointer-exit',
    lostpointercapture: 'pointer-exit',
  })) {
    canvas.addEventListener(event, (e) => {
      if (closed) return;
      if (event === 'pointerleave' && pressed.has(e.pointerId)) return;
      if (event === 'lostpointercapture' && !pressed.has(e.pointerId)) return;
      if (event === 'pointerdown') {
        canvas.setPointerCapture(e.pointerId);
        pressed.add(e.pointerId);
      }
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = ((e.clientX - rect.left) * canvas.width) / rect.width,
        y = ((e.clientY - rect.top) * canvas.height) / rect.height;
      if ((event === 'pointercancel' || event === 'lostpointercapture') && pressed.has(e.pointerId)) {
        // The low-level runtime exposes exit and up. Release outside the
        // board so cancellation cannot click a control under the last point.
        session.cancelPointer(e.pointerId);
        pressed.delete(e.pointerId);
        return;
      }
      session.pointer(kind, x, y, e.pointerId);
      if (event !== 'pointerdown' && event !== 'pointermove' && event !== 'pointerleave')
        pressed.delete(e.pointerId);
    },{signal:events.signal});
  }
  canvas.addEventListener('wheel', event => {
    if (closed) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
    const scaleX = canvas.width / rect.width, scaleY = canvas.height / rect.height;
    const consumed = session.scroll((event.clientX-rect.left)*scaleX,(event.clientY-rect.top)*scaleY,
      event.deltaX*unit*scaleX,event.deltaY*unit*scaleY,event.timeStamp/1000,event.deltaMode===0);
    if (consumed) event.preventDefault();
  }, {passive:false,signal:events.signal});
  addEventListener('blur', () => {
    if (closed) return;
    for (const id of pressed) {
      session.cancelPointer(id);
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    }
    pressed.clear();
  },{signal:events.signal});
  let last;
  function frame(now) {
    if (closed) return;
    try {
      const w = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio)),
        h = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      session.advance(last === undefined ? 0 : Math.min((now - last) / 1000, 0.1));
      last = now;
      raf = requestAnimationFrame(frame);
    } catch (error) {
      close();
      onError(error);
    }
  }
  raf=requestAnimationFrame(frame);
  return close;
}
