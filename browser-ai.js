// A single worker keeps model loading and inference off the editor thread.
export function createBrowserCorrector(onProgress) {
  let worker;
  let nextId = 0;
  let idleTimer;
  const pending = new Map();

  function stop(reason = 'AI review stopped.') {
    clearTimeout(idleTimer);
    worker?.terminate();
    worker = undefined;
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error(reason));
    }
    pending.clear();
  }

  function ensureWorker() {
    if (worker) return;
    worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') { onProgress(data); return; }
      const request = pending.get(data.id);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(data.id);
      if (data.type === 'result') request.resolve(data.text);
      else request.reject(new Error(data.message || 'The model could not complete the review.'));
      if (!pending.size) idleTimer = setTimeout(() => stop(), 30000);
    };
    worker.onerror = () => stop('The browser could not start the AI worker.');
  }

  function requestModel(type,text,tone,model) {
    clearTimeout(idleTimer);
    ensureWorker();
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => stop('Model preparation timed out. Check your connection and try again.'), type==='prepare'?900000:180000);
      pending.set(id, { resolve, reject, timer });
      worker.postMessage({ type, id, text, tone, model });
    });
  }
  return { correct: text => requestModel('correct',text), prepare: model => requestModel('prepare',undefined,undefined,model), stop };
}
