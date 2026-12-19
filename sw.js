// The build replaces this value with a hash of the deployed app files.
// Live proofreading uses the current editor and styles in the shell cache.
// Include contextual phrase corrections in the cached app shell.
// Include sentence tone controls in the cached app shell.
const VERSION = '8048531542039d19-responsive-v7';
const SHELL = `writebetter-shell-${VERSION}`;
const RUNTIME = 'writebetter-runtime-v1';
const scope = self.registration.scope;
const files = ['index.html', 'bootstrap.js', 'file-mode.js', 'styles.css', 'controls.css', 'responsive.css', 'app.js', 'tone.js', 'browser-ai.js', 'ai-worker.js', 'offline.js', 'manifest.webmanifest', 'icon.svg', 'favicon.png', 'favicon.ico', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
const vendorFiles = ['vendor/transformers.min.js', 'vendor/ort-wasm-simd-threaded.jsep.mjs', 'vendor/ort-wasm-simd-threaded.jsep.wasm',
  'vendor/harper/index.js', 'vendor/harper/BinaryModule-DTTQwokQ.js', 'vendor/harper/binary.js', 'vendor/harper/harper_wasm_bg.wasm'];
const vendorURLs = new Set(vendorFiles.map(file => new URL(file, scope).href));
const shellURLs = new Set(files.map(file => new URL(file, scope).href));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await cache.addAll([...shellURLs]);
    await self.skipWaiting();
    const runtime = await caches.open(RUNTIME);
    await Promise.all([...vendorURLs].map(async url => {
      try { if (!await runtime.match(url)) await runtime.add(url); } catch { /* Retry on a later visit. */ }
    }));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('writebetter-shell-') && key !== SHELL) await caches.delete(key);
    }
    const runtime=await caches.open(RUNTIME);
    const oldModel=new URL('models/Xenova/flan-t5-small/',scope).href;
    for(const request of await runtime.keys()){
      if(request.url.startsWith(oldModel))await runtime.delete(request);
    }
    await self.clients.claim();
  })());
});

async function cachedRuntime(request) {
  const cache = await caches.open(RUNTIME);
  const saved = await cache.match(request, { ignoreVary: true });
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) {
    try { await cache.put(request, response.clone()); } catch { /* Storage may be full. */ }
  }
  return response;
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate' && url.origin === self.location.origin && url.href.startsWith(scope)) {
    event.respondWith(caches.open(SHELL).then(cache => cache.match(new URL('index.html', scope).href)).then(saved => saved || fetch(request)));
    return;
  }
  if (shellURLs.has(url.href)) {
    event.respondWith(caches.open(SHELL).then(cache => cache.match(request)).then(saved => saved || fetch(request)));
    return;
  }
  if (vendorURLs.has(url.href)) { event.respondWith(cachedRuntime(request)); return; }
  // Only the bundled public model files are cached here. Editor text never leaves the device.
  if (url.origin === self.location.origin && url.href.startsWith(new URL('models/', scope).href)) {
    event.respondWith(cachedRuntime(request)); return;
  }
  // Cache only public, versioned library assets. Never cache editor contents or API calls.
  const library = (url.hostname === 'cdn.jsdelivr.net' && /transformers|onnxruntime/.test(url.pathname)) ||
    (url.hostname === 'unpkg.com' && url.pathname.includes('harper.js@2.4.0/'));
  if (library) event.respondWith(cachedRuntime(request));
});
