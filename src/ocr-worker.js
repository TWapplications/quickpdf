// QuickPDF's text reader (OCR), run in a worker so the window stays smooth. Tesseract (above this) is
// handed its .wasm and the English data by the page: nothing is fetched. One message per page picture.
let api = null, M = null;
self.onmessage = async ({ data: m }) => {
  try {
    if (m.init) {
      M = await TesseractCore({ wasmBinary: m.wasm, locateFile: () => 'quickpdf-embedded:ocr.wasm' });
      M.FS.writeFile('/eng.traineddata', m.lang);
      api = new M.TessBaseAPI();
      if (api.Init(null, 'eng')) throw new Error('The text reader could not start');
      M.FS.unlink('/eng.traineddata');
      self.postMessage({ id: m.id });
      return;
    }
    M.FS.writeFile('/input', m.png);
    if (api.SetImageFile(1, 0)) throw new Error('The page picture could not be read');
    api.SetVariable('user_defined_dpi', String(m.dpi));
    api.Recognize(null);
    const tsv = api.GetTSVText();
    api.Clear();
    self.postMessage({ id: m.id, tsv });
  } catch (e) { self.postMessage({ id: m.id, error: String(e?.message || e) }); }
};
