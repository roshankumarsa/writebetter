// Module scripts are blocked on file: URLs in common browsers.
(() => {
  const script = document.createElement('script');
  if (location.protocol === 'file:') {
    script.src = 'file-mode.js';
  } else {
    script.type = 'module';
    script.src = 'app.js';
  }
  script.onerror = () => {
    const status = document.querySelector('#model-status-text');
    if (status) status.textContent = 'WriteBetter could not load its scripts. Open the complete project folder and start the local launcher.';
  };
  document.head.append(script);
})();
