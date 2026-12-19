// Models are cached on the device. The runtime is served with the site.
let pipelinePromise;

async function getCorrector() {
  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      const { pipeline, env } = await import('./vendor/transformers.min.js');
      env.allowLocalModels = true;
      env.allowRemoteModels = false;
      env.localModelPath = new URL('./models/', import.meta.url).href;
      env.useBrowserCache = false;
      if (env.backends.onnx.wasm) {
        env.backends.onnx.wasm.numThreads = 1;
        env.backends.onnx.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href;
      }
      return pipeline('text2text-generation', 'rabden/t5-tiny-gec-hone', {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: event => {
          if (event.status === 'progress') self.postMessage({ type: 'progress', progress: event.progress, file: event.file });
        },
      });
    })().catch(error => { pipelinePromise = undefined; throw error; });
  }
  return pipelinePromise;
}

self.onmessage = async ({ data }) => {
  if (!['prepare','correct'].includes(data.type)) return;
  try {
    const corrector=await getCorrector();
    if(data.type==='prepare'){
      self.postMessage({type:'result',id:data.id,text:'ready'});
      return;
    }
    const input=data.text;
    const output = await corrector(input, { max_new_tokens: 160, do_sample: false, use_cache: false });
    self.postMessage({ type: 'result', id: data.id, text: output[0]?.generated_text || '' });
  } catch (error) {
    self.postMessage({ type: 'error', id: data.id, message: String(error?.message || error) });
  }
};
