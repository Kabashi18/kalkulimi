import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { toCsv, toXlsx, toPdf, pdfText } from '../../src/utils/exporters.js';
import { buildReportModel, reportRows } from '../../src/services/reportModel.js';
import { periodRange, shiftPeriod, periodLabel } from '../../src/utils/periods.js';

const e = (id, extra) => ({ id, title: `Blerje ${id}`, category: 'Ushqim', expense_date: '2026-10-05', total_amount: 10, is_personal: false, paid_by: 'a', splits: [{ user_id: 'a', amount_owed: 5 }, { user_id: 'b', amount_owed: 5 }], ...extra });
const report = (total, extra) => ({ from: '2026-10-01', to: '2026-10-31', scope: 'household', total, count: 2, average_daily: 0.65, categories: [{ category: 'Ushqim', total, count: 2, previous: 3 }], members: [{ name: 'Arta', paid: total, share: 10, count: 2 }], previous: { total: 3 }, previous_year: { total: 0 }, settlement_list: [{ on_date: '2026-10-07', from_user: 'b', to_user: 'a', amount: 4.5 }], ...extra });
const nameOf = (id) => ({ a: 'Arta Çeliku', b: 'Blerë Gashi' })[id];
const build = (expenses, rep, extra) => buildReportModel({ report: rep, expenses, userId: 'b', nameOf, household: { name: 'Banesa Ë' }, period: 'Tetor 2026', filters: [], ...extra });

describe('eksporti', () => {
  const model = build([e(1, { title: '=HYPERLINK("http://x")' }), e(2, { total_amount: 1234.5 }), e(3, { is_personal: true, splits: [] })], report(1244.5));
  it('CSV: BOM, presje dhjetore, ë/ç dhe pa formula të ekzekutueshme', () => {
    const bytes = toCsv(model);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = strFromU8(bytes);
    expect(text).toContain('Arta Çeliku');
    expect(text).toContain('1234,50');
    expect(text).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(text).not.toContain('Blerje 3'); // personalja nuk hyn te raporti i banesës
  });
  it('XLSX: strukturë e vlefshme dhe shuma si numra', () => {
    const files = unzipSync(toXlsx(model));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']));
    const sheets = Object.keys(files).filter((f) => f.includes('worksheets/'));
    const last = strFromU8(files[`xl/worksheets/sheet${sheets.length}.xml`]);
    expect(last).toContain('<v>1234.5</v>');
    expect(last).toContain('t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(&quot;'); // tekst, jo formulë
  });
  it('PDF: krijohet me shumë faqe dhe ruan ë, ç, €', async () => {
    const many = build(Array.from({ length: 300 }, (_, i) => e(i)), report(3000));
    const pdf = strFromU8(await toPdf(many), true);
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect((pdf.match(/\/Type \/Page\b/g) || []).length).toBeGreaterThan(5);
    expect(pdfText('Çmimi për ujë – 5 € č 🏠')).toBe('Çmimi për ujë – 5 € c ?');
  });
  it('raporti personal merr pjesën time; mospërputhja me totalin ndalet', () => {
    const personal = report(12, { scope: 'personal' });
    const list = [e(1), e(2, { is_personal: true, paid_by: 'b', total_amount: 7, splits: [] }), e(3, { splits: [{ user_id: 'a', amount_owed: 10 }] })];
    expect(reportRows(list, { scope: 'personal', userId: 'b' }).map((r) => r.value)).toEqual([5, 7]);
    expect(build(list, personal).sections.at(-1).rows).toHaveLength(2);
    expect(() => build(list, report(999))).toThrow('ndryshuan');
  });
});

describe('periudhat', () => {
  it('java nis të hënën; muaji dhe viti kanë kufij të saktë', () => {
    expect(periodRange('week', new Date(2026, 10, 1))).toEqual({ from: '2026-10-26', to: '2026-11-01' });
    expect(periodRange('month', new Date(2028, 1, 10))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(periodRange('month', shiftPeriod('month', new Date(2026, 0, 31), 1))).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodLabel('year', periodRange('year', new Date(2026, 5, 1)))).toBe('2026');
  });
});
