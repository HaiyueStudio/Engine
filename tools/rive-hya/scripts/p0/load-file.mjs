// The pinned WebGL2 loader registers browser images before returning the WASM file.
// Its onload installs the native texture. decode() can resolve before that callback.
export async function loadReferenceFile(runtime, bytes, loader) {
  const previousImages = new Set(runtime.images?.values() ?? []);
  const file = await runtime.load(bytes, loader, false);
  try {
    await waitForReferenceImages(runtime, previousImages);
    return file;
  } catch (error) {
    file?.unref();
    throw error;
  }
}

export async function waitForReferenceImages(runtime, previousImages) {
  const images = [...(runtime.images?.values() ?? [])].filter((image) => !previousImages.has(image));
  await Promise.all(
      images.map((image) => {
        if (image.complete) {
          if (!image.naturalWidth) throw Error('Reference image did not decode');
          return;
        }
        return new Promise((resolve, reject) => {
          const cleanup = () => {
            image.removeEventListener('load', loaded);
            image.removeEventListener('error', failed);
          };
          const loaded = () => {
            cleanup();
            resolve();
          };
          const failed = () => {
            cleanup();
            reject(Error('Reference image did not decode'));
          };
          image.addEventListener('load', loaded);
          image.addEventListener('error', failed);
        });
      }),
    );
}
