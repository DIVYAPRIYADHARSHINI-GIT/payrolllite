// Draws one payslip as an A4 PDF: company header, employee details, attendance, the earnings
// and deductions tables, net pay and the amount in words.
import type { PayslipDto, PayslipLineDto } from '../../api.ts';
import { formatDate, formatDateTime, zoneLabel } from '../../lib/dates.ts';
import { ACCENT, ACCENT_LINE, ACCENT_SOFT, HEAD, INK, MUTED, type Pdf, renderPdf, RULE, SOFT, TEXT, WARN_INK, WARN_SOFT } from './kit.ts';

/** 30 -> "30", 1.5 -> "1.5" */
export const dayText = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(1));

type Row = { label: string; note: string | null; cells: string[] };
type Column = { label: string; width: number };
type Side = { title: string; x: number; width: number; columns: Column[]; rows: Row[]; totalLabel: string; totals: string[] };

const PAD = 6;
const LABEL = { size: 9, color: TEXT } as const;
const NOTE = { size: 7, color: MUTED } as const;

function header(pdf: Pdf, p: PayslipDto): void {
  const top = pdf.y;
  const rightWidth = 180;
  const leftWidth = pdf.width - rightWidth - 16;

  let leftBottom = top + pdf.paragraph(p.company.companyName, pdf.left, top, leftWidth, { font: 'bold', size: 15, color: INK });
  if (p.company.address.trim()) leftBottom += 3 + pdf.paragraph(p.company.address, pdf.left, leftBottom + 3, leftWidth, { size: 8.5, color: MUTED, lineGap: 1 });

  const x = pdf.right - rightWidth;
  pdf.line('PAYSLIP', x, top + 2, rightWidth, { font: 'bold', size: 9, color: ACCENT, align: 'right' });
  pdf.line(p.periodLabel, x, top + 15, rightWidth, { font: 'bold', size: 13, color: INK, align: 'right' });
  let rightBottom = top + 15 + pdf.lineHeight({ font: 'bold', size: 13 });
  if (!p.isFinal) {
    // A payslip of a run that is not released yet may still change.
    const text = 'PREVIEW - NOT FINAL';
    const style = { font: 'bold', size: 7.5, color: WARN_INK } as const;
    const width = pdf.textWidth(text, style) + 14;
    pdf.fillRect(pdf.right - width, rightBottom + 3, width, 15, WARN_SOFT, 3);
    pdf.line(text, pdf.right - width, rightBottom + 6.5, width, { ...style, align: 'center' });
    rightBottom += 20;
  }

  pdf.y = Math.max(leftBottom, rightBottom) + 10;
  pdf.hr(pdf.y, ACCENT, pdf.left, pdf.width, 1.2);
  pdf.y += 12;
}

function details(pdf: Pdf, p: PayslipDto): void {
  const ending = (value: string | null) => (value ? `Ending ${value}` : '-');
  const fields: [string, string, boolean][] = [
    ['Employee', p.employeeName, true],
    ['Employee code', p.employeeCode, false],
    ['Designation', p.designation, false],
    ['Department', p.departmentName, false],
    ['Date of joining', formatDate(p.joiningDate), false],
    ['Pay period', p.periodLabel, false],
    ['Bank', p.bankName ?? '-', false],
    ['Bank account', ending(p.bankAccountLast4), false],
    ['PAN', ending(p.panLast4), false],
    ['UAN', ending(p.uanLast4), false],
  ];
  const rowHeight = 15;
  const rows = Math.ceil(fields.length / 2);
  const height = rows * rowHeight + 12;
  const columnWidth = pdf.width / 2;
  const labelWidth = 84;

  pdf.fillRect(pdf.left, pdf.y, pdf.width, height, SOFT, 4);
  pdf.strokeRect(pdf.left, pdf.y, pdf.width, height, RULE, 4);
  fields.forEach(([label, value, strong], index) => {
    const x = pdf.left + (index % 2) * columnWidth + 10;
    const y = pdf.y + 7 + Math.floor(index / 2) * rowHeight;
    pdf.line(label, x, y + 0.6, labelWidth, { size: 8, color: MUTED });
    pdf.line(value, x + labelWidth + 4, y, columnWidth - labelWidth - 24, { size: 9, color: INK, font: strong ? 'bold' : 'regular' });
  });
  pdf.y += height + 10;
}

function attendance(pdf: Pdf, p: PayslipDto): void {
  const cells: [string, string][] = [
    ['Days in month', String(p.daysInMonth)],
    ['Paid days', dayText(p.payableDays)],
    ['Paid leave', dayText(p.paidLeaveDays)],
    ['Unpaid leave', dayText(p.unpaidLeaveDays)],
    ['Absent', dayText(p.absentDays)],
    ['Loss of pay days', dayText(p.lopDays)],
  ];
  if (p.notEmployedDays > 0) cells.push(['Not employed', String(p.notEmployedDays)]);

  const height = 36;
  const cellWidth = pdf.width / cells.length;
  pdf.strokeRect(pdf.left, pdf.y, pdf.width, height, RULE, 4);
  cells.forEach(([label, value], index) => {
    const x = pdf.left + index * cellWidth;
    if (index > 0) pdf.vr(x, pdf.y + 6, height - 12);
    pdf.line(label, x + 4, pdf.y + 7, cellWidth - 8, { size: 7.5, color: MUTED, align: 'center' });
    pdf.line(value, x + 4, pdf.y + 18, cellWidth - 8, { font: 'bold', size: 10.5, color: INK, align: 'center' });
  });
  pdf.y += height + 12;
}

const labelWidth = (side: Side): number => side.width - 2 * PAD - side.columns.reduce((sum, column) => sum + column.width, 0);

function rowHeight(pdf: Pdf, side: Side, row: Row): number {
  const width = labelWidth(side);
  const label = Math.max(pdf.measure(row.label, width, LABEL), pdf.lineHeight(LABEL));
  const note = row.note ? pdf.measure(row.note, width, NOTE) + 1 : 0;
  return label + note + 7;
}

function numberCells(pdf: Pdf, side: Side, cells: string[], y: number, style: { size: number; color: string; font?: 'regular' | 'bold' }): void {
  let x = side.x + side.width - PAD;
  for (let index = side.columns.length - 1; index >= 0; index--) {
    const column = side.columns[index];
    if (!column) continue;
    x -= column.width;
    pdf.line(cells[index] ?? '', x, y, column.width, { ...style, align: 'right' });
  }
}

function tableHeads(pdf: Pdf, sides: Side[]): void {
  const height = 19;
  for (const side of sides) {
    pdf.fillRect(side.x, pdf.y, side.width, height, HEAD, 3);
    pdf.line(side.title, side.x + PAD, pdf.y + 5, labelWidth(side), { font: 'bold', size: 8.5, color: INK });
    numberCells(
      pdf,
      side,
      side.columns.map((column) => column.label),
      pdf.y + 5.6,
      { size: 7.5, color: MUTED, font: 'bold' },
    );
  }
  pdf.y += height;
}

/** Draws one or two tables side by side, row by row, so a long payslip can continue on the next page. */
function tables(pdf: Pdf, sides: Side[]): void {
  pdf.ensure(19 + 30);
  tableHeads(pdf, sides);
  pdf.onNewPage = () => tableHeads(pdf, sides);

  const count = Math.max(...sides.map((side) => side.rows.length));
  for (let index = 0; index < count; index++) {
    const height = Math.max(...sides.map((side) => (side.rows[index] ? rowHeight(pdf, side, side.rows[index] as Row) : 0)));
    pdf.ensure(height + 1);
    for (const side of sides) {
      const row = side.rows[index];
      if (!row) continue;
      const width = labelWidth(side);
      const labelHeight = pdf.paragraph(row.label, side.x + PAD, pdf.y + 4, width, LABEL);
      if (row.note) pdf.paragraph(row.note, side.x + PAD, pdf.y + 4 + labelHeight + 1, width, NOTE);
      numberCells(pdf, side, row.cells, pdf.y + 4, { size: 9, color: INK });
      pdf.hr(pdf.y + height, RULE, side.x, side.width, 0.5);
    }
    pdf.y += height;
  }

  const totalHeight = 21;
  pdf.ensure(totalHeight + 1);
  pdf.onNewPage = null;
  for (const side of sides) {
    pdf.fillRect(side.x, pdf.y, side.width, totalHeight, SOFT);
    pdf.hr(pdf.y, INK, side.x, side.width, 0.8);
    pdf.line(side.totalLabel, side.x + PAD, pdf.y + 6, labelWidth(side), { font: 'bold', size: 9, color: INK });
    numberCells(pdf, side, side.totals, pdf.y + 6, { size: 9, color: INK, font: 'bold' });
  }
  pdf.y += totalHeight + 12;
}

function netPay(pdf: Pdf, p: PayslipDto): void {
  const inner = pdf.width - 28;
  const formula = [`Gross earnings ${pdf.amount(p.grossPaise)}`, `- Deductions ${pdf.amount(p.deductionPaise)}`, ...(p.reimbursementPaise > 0 ? [`+ Reimbursements ${pdf.amount(p.reimbursementPaise)}`] : [])].join('  ');
  const words = `Amount in words: ${p.netInWords}`;
  const wordsStyle = { size: 9, color: TEXT, lineGap: 1 } as const;
  const wordsHeight = pdf.measure(words, inner, wordsStyle);
  const height = 12 + 30 + 10 + wordsHeight + 12;

  pdf.ensure(height + 4);
  const y = pdf.y;
  pdf.fillRect(pdf.left, y, pdf.width, height, ACCENT_SOFT, 5);
  pdf.strokeRect(pdf.left, y, pdf.width, height, ACCENT_LINE, 5, 0.8);
  pdf.line('NET PAY', pdf.left + 14, y + 13, 200, { font: 'bold', size: 9, color: ACCENT });
  pdf.line(formula, pdf.left + 14, y + 27, inner - 190, { size: 8, color: MUTED });
  pdf.line(pdf.money(p.netPaise), pdf.right - 14 - 180, y + 13, 180, { font: 'bold', size: 19, color: INK, align: 'right' });
  pdf.hr(y + 46, ACCENT_LINE, pdf.left + 14, inner, 0.6);
  pdf.paragraph(words, pdf.left + 14, y + 52, inner, wordsStyle);
  pdf.y = y + height + 12;
}

function notes(pdf: Pdf, p: PayslipDto): void {
  const lines: string[] = [];
  if (p.lopDays > 0) {
    lines.push(`Loss of pay: ${dayText(p.lopDays)} ${p.lopDays === 1 ? 'day' : 'days'} of unpaid leave or absence reduced the earnings of this month by ${pdf.money(p.lopAmountPaise)}.`);
  }
  if (p.notEmployedDays > 0) {
    lines.push(`Paid for ${p.daysInMonth - p.notEmployedDays} of ${p.daysInMonth} days: the other days fall before the date of joining or after the last working day.`);
  }
  if (p.company.payslipNote.trim()) lines.push(p.company.payslipNote.trim());
  const style = { size: 8, color: MUTED, lineGap: 1 } as const;
  for (const line of lines) {
    const height = pdf.measure(line, pdf.width, style);
    pdf.ensure(height + 4);
    pdf.paragraph(line, pdf.left, pdf.y, pdf.width, style);
    pdf.y += height + 4;
  }
}

function footers(pdf: Pdf, generatedAt: Date, timeZone: string): void {
  const stamp = `Generated ${formatDateTime(generatedAt, timeZone)} ${zoneLabel(timeZone, generatedAt)}`;
  const pages = pdf.pageCount;
  for (let page = 0; page < pages; page++) {
    pdf.toPage(page);
    const y = pdf.footerY(34);
    pdf.hr(y - 7, RULE);
    pdf.line('This is a computer-generated payslip and does not need a signature.', pdf.left, y, pdf.width * 0.6, { size: 7.5, color: MUTED });
    pdf.line(`${stamp}  \u00B7  Page ${page + 1} of ${pages}`, pdf.left + pdf.width * 0.6, y, pdf.width * 0.4, { size: 7.5, color: MUTED, align: 'right' });
  }
}

export function renderPayslipPdf(p: PayslipDto, generatedAt: Date, timeZone: string): Promise<Buffer> {
  return renderPdf({ title: `Payslip ${p.periodLabel} - ${p.employeeCode} ${p.employeeName}`, author: p.company.companyName, createdAt: generatedAt }, (pdf) => {
    header(pdf, p);
    details(pdf, p);
    attendance(pdf, p);

    const unit = pdf.rupee.trim();
    const dash = '-';
    const gap = 15;
    const sideWidth = (pdf.width - gap) / 2;
    const of = (kind: PayslipLineDto['kind']) => p.lines.filter((line) => line.kind === kind);
    const full = (line: PayslipLineDto) => (line.fullPaise === null ? dash : pdf.amount(line.fullPaise));

    tables(pdf, [
      {
        title: 'Earnings',
        x: pdf.left,
        width: sideWidth,
        columns: [
          { label: `Full month (${unit})`, width: 66 },
          { label: `This month (${unit})`, width: 70 },
        ],
        rows: of('earning').map((line) => ({ label: line.label, note: line.rule, cells: [full(line), pdf.amount(line.amountPaise)] })),
        totalLabel: 'Gross earnings',
        totals: ['', pdf.amount(p.grossPaise)],
      },
      {
        title: 'Deductions',
        x: pdf.left + sideWidth + gap,
        width: sideWidth,
        columns: [{ label: `Amount (${unit})`, width: 76 }],
        rows: of('deduction').map((line) => ({ label: line.label, note: line.rule, cells: [pdf.amount(line.amountPaise)] })),
        totalLabel: 'Total deductions',
        totals: [pdf.amount(p.deductionPaise)],
      },
    ]);

    const reimbursements = of('reimbursement');
    if (reimbursements.length > 0) {
      tables(pdf, [
        {
          title: 'Reimbursements (paid with the salary; not part of gross earnings)',
          x: pdf.left,
          width: pdf.width,
          columns: [{ label: `Amount (${unit})`, width: 90 }],
          rows: reimbursements.map((line) => ({ label: line.label, note: line.rule, cells: [pdf.amount(line.amountPaise)] })),
          totalLabel: 'Total reimbursements',
          totals: [pdf.amount(p.reimbursementPaise)],
        },
      ]);
    }

    netPay(pdf, p);
    notes(pdf, p);
    footers(pdf, generatedAt, timeZone);
  });
}
