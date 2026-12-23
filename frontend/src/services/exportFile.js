const MIME = { pdf: 'application/pdf', csv: 'text/csv;charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const TIMEOUT_MS = 60000;

const build = (format, model) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/export.worker.js', import.meta.url), { type: 'module' });
    const finish = (fn, value) => {
      clearTimeout(timer);
      worker.terminate();
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error('Eksporti zgjati shumë. Provoni një periudhë më të shkurtër.')), TIMEOUT_MS);
    worker.onmessage = ({ data }) => (data.error ? finish(reject, new Error(data.error)) : finish(resolve, data.bytes));
    worker.onerror = () => finish(reject, new Error('Dështoi gjenerimi i skedarit. Kontrolloni internetin dhe provoni sërish.'));
    worker.postMessage({ format, model });
  });

/** Ndërton skedarin në një Web Worker (faqja nuk ngrin) dhe e shkarkon. */
export const exportFile = async (format, model, name) => {
  const url = URL.createObjectURL(new Blob([await build(format, model)], { type: MIME[format] }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/[^\p{L}\p{N}-]+/gu, '_')}.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
};
