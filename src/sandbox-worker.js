
/* ---- QuickPDF: pdf.js's form-script sandbox, in a worker of its own ----
   Running here instead of on the page means a form script that never finishes (or eats memory) can't freeze
   QuickPDF: the page notices the worker has stopped answering and ends it. The sandbox sees a stand-in "window"
   with only what it needs; what the scripts change is passed back to the page as messages. */
const post = (m) => postMessage(m);
const win = {
  JSON, console, URL,
  setTimeout: (...a) => setTimeout(...a), clearTimeout: (id) => clearTimeout(id),
  setInterval: (...a) => setInterval(...a), clearInterval: (id) => clearInterval(id),
  CustomEvent: class { constructor(type, o) { this.type = type; this.detail = o && o.detail; } },
  dispatchEvent: (ev) => { post({ t: 'update', d: ev.detail }); return true; },
  alert: (m) => post({ t: 'alert', m: String(m) }),
  confirm: () => false,                 // a question can't wait for an answer here: "no"
  prompt: () => null,
};
globalThis.window = win;
let sb = null;
onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.t === 'create') {
      globalThis.__quickpdfQuickJSWasm = m.wasm;
      sb = await QuickJSSandbox();
      sb.create(m.data);
      post({ t: 'ready' });
    } else if (m.t === 'event') {
      sb?.dispatchEvent(m.ev);
      post({ t: 'done', n: m.n });
    }
  } catch (err) {
    post({ t: 'error', n: m.n, fatal: m.t === 'create' || err instanceof WebAssembly.RuntimeError, m: String((err && err.message) || err) });
  }
};
