import { toCsv, toXlsx, toPdf } from '../utils/exporters';

self.onmessage = async ({ data: { format, model } }) => {
  try {
    const bytes = await { csv: toCsv, xlsx: toXlsx, pdf: toPdf }[format](model);
    self.postMessage({ bytes }, [bytes.buffer]);
  } catch (err) {
    self.postMessage({ error: err?.message || 'Eksporti dështoi.' });
  }
};
