// One-page A3 improvement report of a demo plant task (D-82, DMO-100) with pdfmake, reusing the
// fonts and light print palette of the monthly report. Text comes from the analysis log of the
// task (src/data/demo/tasks.ts reportSections), so the PDF matches the on-screen report.
import { readToken, readTokenNumber } from '../theme/tokens';
import { loadPdfMake, withLightTheme } from './pdf';

export interface TaskReport {
  title: string;
  frame: string;
  meta: [string, string][];
  sections: { title: string; text: string; done: boolean }[];
  basis: string;
}

export const buildTaskPdf = async (r: TaskReport): Promise<Blob> => {
  const pdfMake = await loadPdfMake();
  const doc = withLightTheme(() => {
    const ink = readToken('color-text-primary');
    const muted = readToken('color-text-secondary');
    const line = readToken('color-border');
    const pt = (token: string, times = 1) => readTokenNumber(token) * 0.75 * times;
    const body = pt('font-size-body');
    const small = pt('font-size-caption');
    const margin = pt('space-xl', 1.5);
    const cells = [...r.sections, { title: '근거와 한계', text: r.basis, done: true }];
    const rows: unknown[][] = [];
    for (let i = 0; i < cells.length; i += 4) {
      const row = cells.slice(i, i + 4).map((c) => ({
        stack: [{ text: c.title, bold: true, margin: [0, 0, 0, pt('space-xs')] }, { text: c.text, color: c.done ? ink : muted, fontSize: small, lineHeight: 1.35 }],
        margin: [pt('space-sm'), pt('space-sm'), pt('space-sm'), pt('space-sm')]
      }));
      while (row.length < 4) row.push({ stack: [{ text: '', color: muted, fontSize: small, lineHeight: 1 }], margin: [0, 0, 0, 0] });
      rows.push(row);
    }
    return {
      pageSize: 'A3',
      pageOrientation: 'landscape',
      pageMargins: [margin, margin * 1.4, margin, margin],
      defaultStyle: { font: 'PlexKR', fontSize: body, color: ink },
      info: { title: r.title },
      header: () => ({ text: '시연용 · 가상 데이터 · 소재 시연공장(가상) 카렌다 1라인', color: muted, fontSize: small, margin: [margin, margin * 0.5, margin, 0] }),
      content: [
        {
          columns: [
            { stack: [{ text: r.frame, color: muted, fontSize: small }, { text: r.title, fontSize: body * 2, bold: true }] },
            { width: 'auto', table: { body: r.meta.map(([k, v]) => [{ text: k, color: muted, fontSize: small }, { text: v, fontSize: small }]) }, layout: 'noBorders' }
          ],
          margin: [0, 0, 0, pt('space-md')]
        },
        {
          table: { widths: ['*', '*', '*', '*'], body: rows },
          layout: { hLineColor: (): string => line, vLineColor: (): string => line, hLineWidth: (): number => pt('border-w'), vLineWidth: (): number => pt('border-w') }
        }
      ]
    };
  });
  return pdfMake.createPdf(doc).getBlob();
};

export type DocBlock = { h: string } | { p: string } | { table: string[][]; widths?: (number | string)[] };

/** Plain A4 document (headings, paragraphs, tables), e.g. the feature definition DMO-110. */
export const buildDocPdf = async (title: string, subtitle: string, blocks: DocBlock[]): Promise<Blob> => {
  const pdfMake = await loadPdfMake();
  const doc = withLightTheme(() => {
    const ink = readToken('color-text-primary');
    const muted = readToken('color-text-secondary');
    const line = readToken('color-border');
    const subtle = readToken('color-bg-subtle');
    const pt = (token: string, times = 1) => readTokenNumber(token) * 0.75 * times;
    const body = pt('font-size-body');
    const small = pt('font-size-caption');
    const margin = pt('space-xl', 1.5);
    return {
      pageSize: 'A4',
      pageMargins: [margin, margin * 1.4, margin, margin],
      defaultStyle: { font: 'PlexKR', fontSize: small, color: ink, lineHeight: 1.3 },
      info: { title },
      header: () => ({ text: '시연용 · 가상 데이터', color: muted, fontSize: small, margin: [margin, margin * 0.5, margin, 0] }),
      content: [
        { text: title, fontSize: body * 2, bold: true },
        { text: subtitle, color: muted, margin: [0, pt('space-xs'), 0, pt('space-md')] },
        ...blocks.map((b) =>
          'h' in b
            ? { text: b.h, bold: true, fontSize: body * 1.2, margin: [0, pt('space-md'), 0, pt('space-xs')] }
            : 'p' in b
              ? { text: b.p, margin: [0, 0, 0, pt('space-xs')] }
              : {
                  table: { headerRows: 1, widths: b.widths ?? b.table[0].map(() => '*'), body: b.table.map((r, i) => r.map((c) => ({ text: c, bold: i === 0, fillColor: i === 0 ? subtle : undefined }))) },
                  layout: { hLineColor: (): string => line, vLineColor: (): string => line, hLineWidth: (): number => pt('border-w'), vLineWidth: (): number => pt('border-w') }
                }
        )
      ]
    };
  });
  return pdfMake.createPdf(doc).getBlob();
};
