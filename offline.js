// Registration is available on HTTPS and localhost. The first visit must be online.
export const offlineReady = (async () => {
  if (location.protocol === 'file:') return false;
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return false;
  try {
    await navigator.serviceWorker.register(new URL('./sw.js', import.meta.url));
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Registration timed out')), 180000)),
    ]);
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => {
        const finish = () => { clearTimeout(timer); navigator.serviceWorker.removeEventListener('controllerchange', finish); resolve(); };
        const timer = setTimeout(finish, 4000);
        navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true });
      });
    }
    return Boolean(navigator.serviceWorker.controller);
  } catch (error) {
    console.info('Offline setup unavailable:', error);
    return false;
  }
})();

const modelFiles = ['config.json', 'generation_config.json', 'special_tokens_map.json', 'tokenizer.json',
  'tokenizer_config.json', 'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'];
const modelURLs = modelFiles.map(file => new URL(`./models/rabden/t5-tiny-gec-hone/${file}`, import.meta.url).href);

// Download the public model files without starting an inference session on every visit.
export async function prepareModelFiles(onProgress = () => {}) {
  const cache = 'caches' in window ? await caches.open('writebetter-runtime-v1') : null;
  for (let i = 0; i < modelURLs.length; i++) {
    const url = modelURLs[i];
    if (!cache || !await cache.match(url)) {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Model download failed (${response.status})`);
      if (cache && !await cache.match(url)) await cache.put(url, response);
    }
    onProgress(i + 1, modelURLs.length);
  }
}

export async function hasCachedModel() {
  if (!('caches' in window)) return false;
  const cache = await caches.open('writebetter-runtime-v1');
  const runtime=['transformers.min.js','ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm',
    'harper/index.js','harper/BinaryModule-DTTQwokQ.js','harper/binary.js','harper/harper_wasm_bg.wasm'];
  const urls=[...modelURLs,...runtime.map(file=>`./vendor/${file}`)];
  const entries=await Promise.all(urls.map(file=>cache.match(new URL(file,import.meta.url).href)));
  return entries.every(Boolean);
}
