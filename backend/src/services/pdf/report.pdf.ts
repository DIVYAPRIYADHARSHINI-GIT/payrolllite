// Draws a report as a landscape A4 table: title block, column headings repeated on every page,
// a totals row and the notes. The rows are exactly the rows shown on screen and written to the CSV.
import type { ReportColumn, ReportDto, ReportRow } from '../../api.ts';
import { formatDateTime, zoneLabel } from '../../lib/dates.ts';
import { ACCENT, HEAD, INK, MUTED, type Pdf, renderPdf, RULE, SOFT, TEXT } from './kit.ts';
import { dayText } from './payslip.pdf.ts';

const SIZES = [8, 7.5, 7, 6.5, 6, 5.5];
const REFERENCE_SIZE = 8;
const PAD_X = 3;
/** A text column is not made wider than this (at the reference size); longer text wraps. */
const MAX_TEXT_WIDTH = 150;
const MIN_TEXT_WIDTH = 36;

type Layout = { size: number; widths: number[] };

function cellText(pdf: Pdf, column: ReportColumn, value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'string') return value;
  switch (column.type) {
    case 'money':
      return pdf.amount(value);
    case 'days':
      return dayText(value);
    case 'percent':
      return `${value.toFixed(1)}%`;
    default:
      return String(value);
  }
}

const rowTexts = (pdf: Pdf, report: ReportDto, row: ReportRow): string[] => report.columns.map((column) => cellText(pdf, column, row[column.key]));

/** Picks the largest text size at which every column fits across the page, and the column widths. */
function layoutOf(pdf: Pdf, report: ReportDto, rows: string[][], totals: string[] | null): Layout {
  // The room each column needs at the reference size. Text width grows in step with the text size.
  const natural = report.columns.map((column, index) => {
    let widest = 0;
    for (const word of column.label.split(/\s+/)) widest = Math.max(widest, pdf.textWidth(word, { font: 'bold', size: REFERENCE_SIZE }));
    for (const row of rows) widest = Math.max(widest, pdf.textWidth(row[index] ?? '', { size: REFERENCE_SIZE }));
    if (totals) widest = Math.max(widest, pdf.textWidth(totals[index] ?? '', { font: 'bold', size: REFERENCE_SIZE }));
    return widest + 0.5;
  });
  const isText = report.columns.map((column) => column.type === 'text');

  for (const size of SIZES) {
    const scale = size / REFERENCE_SIZE;
    const widths = natural.map((width, index) => (isText[index] ? Math.min(width, MAX_TEXT_WIDTH) : width) * scale + 2 * PAD_X);
    const total = widths.reduce((sum, width) => sum + width, 0);
    if (total <= pdf.width) {
      // Spare room is shared out in proportion, so the table spans the page.
      return { size, widths: widths.map((width) => width + ((pdf.width - total) * width) / total) };
    }
  }

  // Still too wide at the smallest size: the text columns give way (their content wraps).
  const size = SIZES[SIZES.length - 1] ?? 5.5;
  const scale = size / REFERENCE_SIZE;
  const widths = natural.map((width) => width * scale + 2 * PAD_X);
  const fixed = widths.reduce((sum, width, index) => sum + (isText[index] ? 0 : width), 0);
  const flexible = widths.reduce((sum, width, index) => sum + (isText[index] ? width : 0), 0);
  const room = pdf.width - fixed;
  if (flexible > 0 && room >= MIN_TEXT_WIDTH * isText.filter(Boolean).length) {
    return { size, widths: widths.map((width, index) => (isText[index] ? Math.max(MIN_TEXT_WIDTH, (width * room) / flexible) : width)) };
  }
  // A very wide table: every column shrinks alike; a figure that is too wide is drawn smaller.
  const total = fixed + flexible;
  return { size, widths: widths.map((width) => (width * pdf.width) / total) };
}

function titleBlock(pdf: Pdf, report: ReportDto, companyName: string, generatedAt: Date, timeZone: string): void {
  const top = pdf.y;
  const leftWidth = pdf.width * 0.58;
  pdf.line(companyName, pdf.left, top, leftWidth, { font: 'bold', size: 9, color: MUTED });
  pdf.line(report.title, pdf.left, top + 13, leftWidth, { font: 'bold', size: 15, color: INK });
  pdf.line(report.subtitle, pdf.left, top + 34, leftWidth, { size: 10, color: TEXT });

  const x = pdf.left + pdf.width * 0.6;
  const width = pdf.width * 0.4;
  const meta = report.filters.map((filter) => `${filter.label}: ${filter.value}`);
  meta.push(`Generated ${formatDateTime(generatedAt, timeZone)} ${zoneLabel(timeZone, generatedAt)}`);
  if (report.columns.some((column) => column.type === 'money')) meta.push(`All amounts are in rupees (${pdf.rupee.trim()})`);
  let y = top;
  for (const line of meta) {
    pdf.line(line, x, y, width, { size: 8, color: MUTED, align: 'right' });
    y += 11;
  }

  pdf.y = Math.max(top + 50, y) + 6;
  pdf.hr(pdf.y, ACCENT, pdf.left, pdf.width, 1.2);
  pdf.y += 10;
}

function tableHead(pdf: Pdf, report: ReportDto, layout: Layout): void {
  const style = { font: 'bold', size: layout.size, color: INK } as const;
  const heights = report.columns.map((column, index) => pdf.measure(column.label, (layout.widths[index] ?? 0) - 2 * PAD_X, style));
  const height = Math.max(pdf.lineHeight(style), ...heights) + 8;
  pdf.fillRect(pdf.left, pdf.y, pdf.width, height, HEAD);
  let x = pdf.left;
  report.columns.forEach((column, index) => {
    const width = layout.widths[index] ?? 0;
    // Labels sit on the bottom edge, so one-line and two-line headings line up.
    pdf.paragraph(column.label, x + PAD_X, pdf.y + height - 4 - (heights[index] ?? 0), width - 2 * PAD_X, { ...style, align: column.type === 'text' ? 'left' : 'right' });
    x += width;
  });
  pdf.hr(pdf.y + height, INK, pdf.left, pdf.width, 0.8);
  pdf.y += height;
}

function rowHeight(pdf: Pdf, report: ReportDto, layout: Layout, cells: string[], font: 'regular' | 'bold'): number {
  const style = { font, size: layout.size } as const;
  let height = pdf.lineHeight(style);
  report.columns.forEach((column, index) => {
    if (column.type !== 'text') return;
    height = Math.max(height, pdf.measure(cells[index] ?? '', (layout.widths[index] ?? 0) - 2 * PAD_X, style));
  });
  return height + 6;
}

function drawRow(pdf: Pdf, report: ReportDto, layout: Layout, cells: string[], font: 'regular' | 'bold', color: string): void {
  let x = pdf.left;
  report.columns.forEach((column, index) => {
    const width = layout.widths[index] ?? 0;
    const text = cells[index] ?? '';
    if (column.type === 'text') pdf.paragraph(text, x + PAD_X, pdf.y + 3, width - 2 * PAD_X, { font, size: layout.size, color });
    else pdf.line(text, x + PAD_X, pdf.y + 3, width - 2 * PAD_X, { font, size: layout.size, color, align: 'right' });
    x += width;
  });
}

export function renderReportPdf(report: ReportDto, companyName: string, generatedAt: Date, timeZone: string): Promise<Buffer> {
  const options = { title: `${report.title} - ${report.subtitle}`, author: companyName, createdAt: generatedAt, layout: 'landscape', margins: { top: 34, bottom: 46, left: 30, right: 30 } } as const;
  return renderPdf(options, (pdf) => {
    const rows = report.rows.map((row) => rowTexts(pdf, report, row));
    const totals = report.totals ? rowTexts(pdf, report, report.totals) : null;
    const layout = layoutOf(pdf, report, rows, totals);

    titleBlock(pdf, report, companyName, generatedAt, timeZone);
    tableHead(pdf, report, layout);
    pdf.onNewPage = () => tableHead(pdf, report, layout);

    rows.forEach((cells, index) => {
      const height = rowHeight(pdf, report, layout, cells, 'regular');
      pdf.ensure(height);
      if (index % 2 === 1) pdf.fillRect(pdf.left, pdf.y, pdf.width, height, SOFT);
      drawRow(pdf, report, layout, cells, 'regular', TEXT);
      pdf.hr(pdf.y + height, RULE, pdf.left, pdf.width, 0.4);
      pdf.y += height;
    });

    if (rows.length === 0) {
      pdf.ensure(30);
      pdf.line('There is nothing to show for these filters.', pdf.left, pdf.y + 10, pdf.width, { size: 9, color: MUTED, align: 'center' });
      pdf.y += 30;
    }

    if (totals) {
      const height = rowHeight(pdf, report, layout, totals, 'bold') + 2;
      pdf.ensure(height);
      pdf.fillRect(pdf.left, pdf.y, pdf.width, height, HEAD);
      pdf.hr(pdf.y, INK, pdf.left, pdf.width, 0.8);
      pdf.y += 1;
      drawRow(pdf, report, layout, totals, 'bold', INK);
      pdf.y += height - 1;
    }
    pdf.onNewPage = null;

    pdf.y += 10;
    const noteStyle = { size: 8, color: MUTED, lineGap: 1 } as const;
    for (const note of report.notes) {
      const height = pdf.measure(note, pdf.width, noteStyle);
      pdf.ensure(height + 3);
      pdf.paragraph(note, pdf.left, pdf.y, pdf.width, noteStyle);
      pdf.y += height + 3;
    }

    const pages = pdf.pageCount;
    for (let page = 0; page < pages; page++) {
      pdf.toPage(page);
      const y = pdf.footerY(28);
      pdf.hr(y - 6, RULE);
      pdf.line(`${companyName}  \u00B7  ${report.title}  \u00B7  ${report.subtitle}`, pdf.left, y, pdf.width * 0.75, { size: 7.5, color: MUTED });
      pdf.line(`Page ${page + 1} of ${pages}`, pdf.left + pdf.width * 0.75, y, pdf.width * 0.25, { size: 7.5, color: MUTED, align: 'right' });
    }
  });
}
