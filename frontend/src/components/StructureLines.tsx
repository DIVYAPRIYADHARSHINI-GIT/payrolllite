import { inr } from '../lib/format.ts';
import type { MonthlyFigures, StructureLineDto } from '../types.ts';
import { TableFrame } from './ui.tsx';

/** The components of a salary structure with their rules and full-month amounts. */
export function StructureLines({ lines, monthly }: { lines: StructureLineDto[]; monthly: MonthlyFigures }) {
  const earnings = lines.filter((line) => line.kind === 'earning');
  const deductions = lines.filter((line) => line.kind === 'deduction');
  const section = (title: string, rows: StructureLineDto[], total: number, totalLabel: string) => (
    <>
      <tr>
        <th scope="colgroup" colSpan={3} className="!bg-transparent !pt-3 !text-ink">
          {title}
        </th>
      </tr>
      {rows.length === 0 ? (
        <tr>
          <td colSpan={3} className="text-subtle">
            None
          </td>
        </tr>
      ) : (
        rows.map((line) => (
          <tr key={line.componentId}>
            <td className="font-medium">{line.name}</td>
            <td className="text-muted">{line.rule}</td>
            <td className="num">{inr(line.monthlyPaise)}</td>
          </tr>
        ))
      )}
      <tr>
        <td colSpan={2} className="font-semibold">
          {totalLabel}
        </td>
        <td className="num font-semibold">{inr(total)}</td>
      </tr>
    </>
  );

  return (
    <TableFrame label="Salary structure">
      <table className="tbl tbl-compact">
        <thead>
          <tr>
            <th scope="col">Component</th>
            <th scope="col">Rule</th>
            <th scope="col" className="num">
              Full month
            </th>
          </tr>
        </thead>
        <tbody>
          {section('Earnings', earnings, monthly.grossPaise, 'Gross pay')}
          {section('Deductions', deductions, monthly.deductionPaise, 'Total deductions')}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>Net pay for a full month</td>
            <td className="num">{inr(monthly.netPaise)}</td>
          </tr>
        </tfoot>
      </table>
    </TableFrame>
  );
}