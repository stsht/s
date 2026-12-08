/**
 * Lazy-loaded local receipt OCR helper.
 *
 * Dynamically imports the locally bundled browser build of tesseract.js and its
 * Web Worker asset only when OCR is actually invoked, keeping initial page
 * bundles at zero overhead and avoiding unpinned third-party script execution.
 */
export async function recognizeReceiptText(imageSource, langs = 'eng+ind') {
  if (!imageSource) return '';
  const [{ default: Tesseract }, { default: workerAssetUrl }] = await Promise.all([
    import('tesseract.js/dist/tesseract.esm.min.js'),
    import('tesseract.js/dist/worker.min.js?url'),
  ]);
  const workerPath = typeof window !== 'undefined' && window.location?.origin
    ? new URL(workerAssetUrl, window.location.origin).href
    : workerAssetUrl;
  const worker = await Tesseract.createWorker(langs, 1, {
    workerPath,
    workerBlobURL: false,
  });
  try {
    const result = await worker.recognize(imageSource);
    return result?.data?.text || '';
  } finally {
    await worker.terminate().catch(() => {});
  }
}
