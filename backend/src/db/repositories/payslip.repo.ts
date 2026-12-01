// SQL for payslips and their lines.
import type { LineKind, RunStatus, Statutory } from '../../api.ts';
import { db } from '../pool.ts';

export type PayslipRow = {
  id: number;
  run_id: number;
  employee_id: number;
  structure_id: number;
  employee_code: string;
  employee_name: string;
  department_id: number | null;
  department_name: string;
  designation: string;
  joining_date: string;
  bank_name: string | null;
  bank_account_last4: string | null;
  pan_last4: string | null;
  uan_last4: string | null;
  days_in_month: number;
  paid_leave_days: number;
  unpaid_leave_days: number;
  absent_days: number;
  not_employed_days: number;
  lop_days: number;
  payable_days: number;
  gross_paise: number;
  reimbursement_paise: number;
  deduction_paise: number;
  net_paise: number;
  lop_amount_paise: number;
  created_at: string;
  /** From the run: first day of the month, its status and when it was released. */
  period: string;
  run_status: RunStatus;
  released_at: string | null;
};

export type PayslipLineRow = {
  payslip_id: number;
  kind: LineKind;
  source: 'structure' | 'adjustment';
  component_id: number | null;
  code: string;
  label: string;
  rule: string | null;
  statutory: Statutory | null;
  full_paise: number | null;
  amount_paise: number;
  display_order: number;
};

/** One calculated payslip, ready to be saved. */
export type PayslipInsert = Omit<PayslipRow, 'id' | 'run_id' | 'created_at' | 'period' | 'run_status' | 'released_at'> & {
  lines: Omit<PayslipLineRow, 'payslip_id'>[];
};

/** Statutory and main-component amounts of a payslip, summed from its lines. */
export type PayslipBreakdown = {
  payslip_id: number;
  basic_paise: number;
  hra_paise: number;
  special_paise: number;
  pf_paise: number;
  pt_paise: number;
  tds_paise: number;
};

const COLUMNS = `
  p.id, p.run_id, p.employee_id, p.structure_id, p.employee_code, p.employee_name, p.department_id, p.department_name,
  p.designation, p.joining_date, p.bank_name, p.bank_account_last4, p.pan_last4, p.uan_last4, p.days_in_month,
  p.paid_leave_days, p.unpaid_leave_days, p.absent_days, p.not_employed_days, p.lop_days, p.payable_days,
  p.gross_paise, p.reimbursement_paise, p.deduction_paise, p.net_paise, p.lop_amount_paise, p.created_at,
  r.period, r.status as run_status, r.released_at`;

const SELECT = `select ${COLUMNS} from payslips p join payroll_runs r on r.id = p.run_id`;

/**
 * Per-payslip sums of the statutory deductions and the three main earnings.
 * A lateral join, so the payslip's own columns are never multiplied by its number of lines.
 */
export const BREAKDOWN_JOIN = `
  left join lateral (
    select coalesce(sum(l.amount_paise) filter (where l.kind = 'earning' and l.code = 'BASIC'), 0) as basic_paise,
           coalesce(sum(l.amount_paise) filter (where l.kind = 'earning' and l.code = 'HRA'), 0) as hra_paise,
           coalesce(sum(l.amount_paise) filter (where l.kind = 'earning' and l.code = 'SPECIAL'), 0) as special_paise,
           coalesce(sum(l.amount_paise) filter (where l.statutory = 'pf'), 0) as pf_paise,
           coalesce(sum(l.amount_paise) filter (where l.statutory = 'pt'), 0) as pt_paise,
           coalesce(sum(l.amount_paise) filter (where l.statutory = 'tds'), 0) as tds_paise
      from payslip_lines l
     where l.payslip_id = p.id
  ) s on true`;

export const payslipRepo = {
  findById(id: number): Promise<PayslipRow | undefined> {
    return db.one<PayslipRow>(`${SELECT} where p.id = $1`, [id]);
  },

  listForRun(runId: number): Promise<PayslipRow[]> {
    return db.many<PayslipRow>(`${SELECT} where p.run_id = $1 order by p.employee_code`, [runId]);
  },

  /** Payslips of one employee, newest month first. `statuses` limits which runs are included. */
  listForEmployee(employeeId: number, statuses: RunStatus[]): Promise<PayslipRow[]> {
    return db.many<PayslipRow>(`${SELECT} where p.employee_id = $1 and r.status = any($2::text[]) order by r.period desc`, [employeeId, statuses]);
  },

  /** The payslip of an employee for a month, 'YYYY-MM-01'. */
  findForEmployeeAndPeriod(employeeId: number, periodStart: string): Promise<PayslipRow | undefined> {
    return db.one<PayslipRow>(`${SELECT} where p.employee_id = $1 and r.period = $2`, [employeeId, periodStart]);
  },

  linesFor(payslipIds: number[]): Promise<PayslipLineRow[]> {
    if (payslipIds.length === 0) return Promise.resolve([]);
    return db.many<PayslipLineRow>(
      `select payslip_id, kind, source, component_id, code, label, rule, statutory, full_paise, amount_paise, display_order
         from payslip_lines
        where payslip_id = any($1::bigint[])
        order by payslip_id, display_order`,
      [payslipIds],
    );
  },

  breakdownFor(payslipIds: number[]): Promise<PayslipBreakdown[]> {
    if (payslipIds.length === 0) return Promise.resolve([]);
    return db.many<PayslipBreakdown>(
      `select p.id as payslip_id, s.basic_paise, s.hra_paise, s.special_paise, s.pf_paise, s.pt_paise, s.tds_paise
         from payslips p ${BREAKDOWN_JOIN}
        where p.id = any($1::bigint[])`,
      [payslipIds],
    );
  },

  /** Net pay per employee in the run of a month, for "change against last month". */
  netByEmployee(periodStart: string): Promise<{ employee_id: number; net_paise: number }[]> {
    return db.many<{ employee_id: number; net_paise: number }>(
      `select p.employee_id, p.net_paise
         from payslips p
         join payroll_runs r on r.id = p.run_id
        where r.period = $1 and r.status <> 'draft'`,
      [periodStart],
    );
  },

  /**
   * Replaces every payslip of a run with a new set, in two statements whatever the number of
   * employees. Must be called inside tx(...): if anything fails, the previous payslips stay.
   */
  async replaceForRun(runId: number, payslips: PayslipInsert[], now: Date): Promise<void> {
    await db.run('delete from payslips where run_id = $1', [runId]);
    if (payslips.length === 0) return;

    const headers = payslips.map(({ lines: _lines, ...header }) => header);
    const inserted = await db.many<{ id: number; employee_id: number }>(
      `insert into payslips (run_id, employee_id, structure_id, employee_code, employee_name, department_id, department_name,
                             designation, joining_date, bank_name, bank_account_last4, pan_last4, uan_last4, days_in_month,
                             paid_leave_days, unpaid_leave_days, absent_days, not_employed_days, lop_days, payable_days,
                             gross_paise, reimbursement_paise, deduction_paise, net_paise, lop_amount_paise, created_at)
       select $1::bigint, x.employee_id, x.structure_id, x.employee_code, x.employee_name, x.department_id, x.department_name,
              x.designation, x.joining_date, x.bank_name, x.bank_account_last4, x.pan_last4, x.uan_last4, x.days_in_month,
              x.paid_leave_days, x.unpaid_leave_days, x.absent_days, x.not_employed_days, x.lop_days, x.payable_days,
              x.gross_paise, x.reimbursement_paise, x.deduction_paise, x.net_paise, x.lop_amount_paise, $3::timestamptz
         from jsonb_to_recordset($2::jsonb)
           as x(employee_id bigint, structure_id bigint, employee_code text, employee_name text, department_id bigint,
                department_name text, designation text, joining_date date, bank_name text, bank_account_last4 text,
                pan_last4 text, uan_last4 text, days_in_month smallint, paid_leave_days numeric, unpaid_leave_days numeric,
                absent_days numeric, not_employed_days smallint, lop_days numeric, payable_days numeric,
                gross_paise bigint, reimbursement_paise bigint, deduction_paise bigint, net_paise bigint,
                lop_amount_paise bigint)
       returning id, employee_id`,
      [runId, JSON.stringify(headers), now],
    );

    const idByEmployee = new Map(inserted.map((row) => [row.employee_id, row.id]));
    const lines = payslips.flatMap((payslip) => {
      const payslipId = idByEmployee.get(payslip.employee_id);
      if (!payslipId) throw new Error(`The payslip of employee ${payslip.employee_code} was not saved`);
      return payslip.lines.map((line) => ({ ...line, payslip_id: payslipId }));
    });
    if (lines.length === 0) return;
    await db.run(
      `insert into payslip_lines (payslip_id, kind, source, component_id, code, label, rule, statutory, full_paise, amount_paise, display_order)
       select x.payslip_id, x.kind, x.source, x.component_id, x.code, x.label, x.rule, x.statutory, x.full_paise, x.amount_paise, x.display_order
         from jsonb_to_recordset($1::jsonb)
           as x(payslip_id bigint, kind text, source text, component_id bigint, code text, label text, rule text,
                statutory text, full_paise bigint, amount_paise bigint, display_order integer)`,
      [JSON.stringify(lines)],
    );
  },

  /** Removes every payslip of a run (used when a preview is cleared). */
  async clearForRun(runId: number): Promise<void> {
    await db.run('delete from payslips where run_id = $1', [runId]);
  },

  async count(): Promise<number> {
    const row = await db.one<{ n: number }>('select count(*) as n from payslips');
    return row?.n ?? 0;
  },
};
