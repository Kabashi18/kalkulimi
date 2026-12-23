// ==============================================================================
// EKSPORTI I RAPORTEVE: një model i vetëm -> CSV, XLSX dhe PDF
// ==============================================================================
// model = { title, subtitle: [tekst], sections: [{ name, columns: [{ label, type: 'text'|'money'|'number'|'percent' }], rows: [[...]] }] }
// Funksione të pastra; thirren nga workers/export.worker.js që faqja të mos ngrijë.
import { zipSync, strToU8 } from 'fflate';

const isNumeric = (type) => type !== 'text';
const decimal = (value, type) => Number(value || 0).toFixed(type === 'number' ? 0 : 2);

// Excel e trajton si formulë një qelizë që nis me = + - @; një titull i tillë nuk guxon të ekzekutohet
const safeText = (value) => {
  const s = String(value ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};
const csvCell = (s) => (/[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV me ";" dhe presje dhjetore, siç e hap Excel-i me cilësimet shqip; BOM ruan ë dhe ç. */
export const toCsv = (model) => {
  const lines = [[model.title], ...model.subtitle.map((s) => [s]), []].map((r) => r.map((c) => csvCell(safeText(c))).join(';'));
  for (const s of model.sections) {
    lines.push(csvCell(safeText(s.name)), s.columns.map((c) => csvCell(c.label)).join(';'));
    for (const row of s.rows) lines.push(row.map((v, i) => csvCell(isNumeric(s.columns[i].type) ? (v === null ? '' : decimal(v, s.columns[i].type).replace('.', ',')) : safeText(v))).join(';'));
    lines.push('');
  }
  return strToU8(`\ufeff${lines.join('\r\n')}`);
};

const xml = (s) =>
  String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const column = (i) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
// Stilet: 0 normal, 1 kokë, 2 euro, 3 numër i plotë, 4 përqindje, 5 titull
const STYLE = { money: 2, number: 3, percent: 4 };

const sheetXml = (rows, widths) => {
  const body = rows
    .map((cells, r) => {
      const inner = cells
        .map((c, i) => {
          if (c === null || c === undefined || c.v === null || c.v === undefined) return '';
          const ref = `${column(i)}${r + 1}`;
          return typeof c.v === 'number' ? `<c r="${ref}" s="${c.s || 0}"><v>${c.v}</v></c>` : `<c r="${ref}" s="${c.s || 0}" t="inlineStr"><is><t xml:space="preserve">${xml(c.v)}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${inner}</row>`;
    })
    .join('');
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  return `${HEAD}<worksheet xmlns="${SHEET_NS}"><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`;
};

/** Skedar i vërtetë .xlsx: një fletë për seksion, shumat si numra. */
export const toXlsx = (model) => {
  const names = new Set();
  const sheetName = (name) => {
    const base = name.replace(/[[\]:*?/\\']/g, ' ').slice(0, 28).trim() || 'Fleta';
    let unique = base;
    for (let n = 2; names.has(unique.toLowerCase()); n++) unique = `${base} ${n}`;
    names.add(unique.toLowerCase());
    return unique;
  };
  const sheets = model.sections.map((s) => {
    const rows = [
      [{ v: model.title, s: 5 }],
      ...model.subtitle.map((t) => [{ v: t }]),
      [],
      s.columns.map((c) => ({ v: c.label, s: 1 })),
      ...s.rows.map((row) => row.map((v, i) => (isNumeric(s.columns[i].type) ? { v: v === null ? null : s.columns[i].type === 'percent' ? Number(v) / 100 : Number(v), s: STYLE[s.columns[i].type] } : { v: String(v ?? '') })))
    ];
    return { name: sheetName(s.name), xml: sheetXml(rows, s.columns.map((c, i) => (i === 0 ? 32 : isNumeric(c.type) ? 16 : 20))) };
  });
  const files = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${SHEET_NS}" xmlns:r="${REL_NS}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${HEAD}<styleSheet xmlns="${SHEET_NS}"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0E7490"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="1" applyNumberFormat="1"/><xf numFmtId="10" applyNumberFormat="1"/><xf fontId="2" applyFont="1"/></cellXfs></styleSheet>`
  };
  sheets.forEach((s, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = s.xml));
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level: 6 });
};

// Fontet standarde të PDF-së mbulojnë ë, ç dhe € (Windows-1252). Shkronjat jashtë saj humbin vetëm shenjën (č -> c).
const CP1252_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
export const pdfText = (value) =>
  [...String(value ?? '')]
    .map((ch) => {
      if (ch.charCodeAt(0) <= 0xff || CP1252_EXTRA.includes(ch)) return ch;
      if (ch === '−') return '-';
      if (ch === '→') return '-';
      const plain = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      return plain.length === 1 && plain.charCodeAt(0) <= 0xff ? plain : { đ: 'd', Đ: 'D', ł: 'l', Ł: 'L', ı: 'i' }[ch] || '?';
    })
    .join('');

const pdfCell = (value, type) => {
  if (!isNumeric(type)) return pdfText(value);
  if (value === null) return '';
  const [whole, cents] = decimal(value, type).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return type === 'number' ? grouped : `${grouped},${cents}${type === 'percent' ? ' %' : ' €'}`;
};

export const toPdf = async (model) => {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ compress: true });
  const PETROL = [14, 116, 144];
  const heading = (text, y, size) => {
    doc.setFont('helvetica', 'bold').setFontSize(size).setTextColor(...PETROL);
    doc.text(pdfText(text), 14, y);
  };
  heading(model.title, 20, 18);
  doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(71, 85, 105);
  model.subtitle.forEach((s, i) => doc.text(pdfText(s), 14, 27 + i * 5.5));
  let y = 27 + model.subtitle.length * 5.5 + 5;

  for (const s of model.sections) {
    if (y > 255) {
      doc.addPage();
      y = 20;
    }
    heading(s.name, y, 12);
    autoTable(doc, {
      startY: y + 3,
      margin: { left: 14, right: 14, bottom: 18 },
      head: [s.columns.map((c) => pdfText(c.label))],
      body: s.rows.length ? s.rows.map((row) => row.map((v, i) => pdfCell(v, s.columns[i].type))) : [[{ content: 'Asnjë e dhënë', colSpan: s.columns.length }]],
      theme: 'striped',
      headStyles: { fillColor: PETROL, textColor: 255, fontStyle: 'bold' },
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.4, overflow: 'linebreak' },
      columnStyles: Object.fromEntries(s.columns.map((c, i) => [i, { halign: isNumeric(c.type) ? 'right' : 'left' }])),
      didParseCell: (d) => {
        if (d.section === 'head' && isNumeric(s.columns[d.column.index]?.type)) d.cell.styles.halign = 'right';
      }
    });
    y = doc.lastAutoTable.finalY + 11;
  }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i).setFont('helvetica', 'normal').setFontSize(8).setTextColor(148, 163, 184);
    doc.text('Kalkulimi · Shpenzimet e banesës', 14, 289);
    doc.text(`Faqja ${i} nga ${pages}`, 196, 289, { align: 'right' });
  }
  return new Uint8Array(doc.output('arraybuffer'));
};
