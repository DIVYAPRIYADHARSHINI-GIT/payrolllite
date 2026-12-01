// SQL for salary structures (one row per revision) and their lines.
import type { CalcType, ComponentKind, PercentOf, RunStatus, Statutory } from '../../api.ts';
import { db } from '../pool.ts';

export type StructureRow = {
  id: number;
  employee_id: number;
  effective_from: string;
  revision_no: number;
  reason: string;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
};

export type StructureLineRow = {
  structure_id: number;
  component_id: number;
  calc_type: CalcType;
  amount_paise: number | null;
  percent_bp: number | null;
  percent_of: PercentOf | null;
  cap_paise: number | null;
  code: string;
  name: string;
  kind: ComponentKind;
  prorate: boolean;
  statutory: Statutory | null;
  display_order: number;
};

export type StructureLineValues = {
  component_id: number;
  calc_type: CalcType;
  amount_paise: number | null;
  percent_bp: number | null;
  percent_of: PercentOf | null;
  cap_paise: number | null;
};

const SELECT = `
  select s.id, s.employee_id, s.effective_from, s.revision_no, s.reason, s.created_by, u.full_name as created_by_name, s.created_at
    from salary_structures s
    left join users u on u.id = s.created_by`;

const SELECT_LINES = `
  select l.structure_id, l.component_id, l.calc_type, l.amount_paise, l.percent_bp, l.percent_of, l.cap_paise,
         c.code, c.name, c.kind, c.prorate, c.statutory, c.display_order
    from salary_structure_lines l
    join salary_components c on c.id = l.component_id`;

export const structureRepo = {
  /** Every revision of one employee, newest first. */
  listForEmployee(employeeId: number): Promise<StructureRow[]> {
    return db.many<StructureRow>(`${SELECT} where s.employee_id = $1 order by s.effective_from desc`, [employeeId]);
  },

  findById(id: number): Promise<StructureRow | undefined> {
    return db.one<StructureRow>(`${SELECT} where s.id = $1`, [id]);
  },

  /** The latest revision of an employee, by effective month. */
  latestForEmployee(employeeId: number): Promise<StructureRow | undefined> {
    return db.one<StructureRow>(`${SELECT} where s.employee_id = $1 order by s.effective_from desc limit 1`, [employeeId]);
  },

  /** For each employee, the revision in force on a date: the newest one that starts on or before it. */
  effectiveOn(employeeIds: number[], date: string): Promise<StructureRow[]> {
    if (employeeIds.length === 0) return Promise.resolve([]);
    return db.many<StructureRow>(
      `select distinct on (s.employee_id)
              s.id, s.employee_id, s.effective_from, s.revision_no, s.reason, s.created_by, u.full_name as created_by_name, s.created_at
         from salary_structures s
         left join users u on u.id = s.created_by
        where s.employee_id = any($1::bigint[]) and s.effective_from <= $2
        order by s.employee_id, s.effective_from desc`,
      [employeeIds, date],
    );
  },

  linesFor(structureIds: number[]): Promise<StructureLineRow[]> {
    if (structureIds.length === 0) return Promise.resolve([]);
    return db.many<StructureLineRow>(`${SELECT_LINES} where l.structure_id = any($1::bigint[]) order by l.structure_id, c.display_order, c.code`, [structureIds]);
  },

  async insert(input: { employeeId: number; effectiveFrom: string; revisionNo: number; reason: string; createdBy: number | null; now: Date; lines: StructureLineValues[] }): Promise<number> {
    const row = await db.one<{ id: number }>(
      `insert into salary_structures (employee_id, effective_from, revision_no, reason, created_by, created_at)
       values ($1, $2, $3, $4, $5, $6)
       returning id`,
      [input.employeeId, input.effectiveFrom, input.revisionNo, input.reason, input.createdBy, input.now],
    );
    if (!row) throw new Error('The salary structure was not saved');
    await db.run(
      `insert into salary_structure_lines (structure_id, component_id, calc_type, amount_paise, percent_bp, percent_of, cap_paise)
       select $1::bigint, x.component_id, x.calc_type, x.amount_paise, x.percent_bp, x.percent_of, x.cap_paise
         from jsonb_to_recordset($2::jsonb)
           as x(component_id bigint, calc_type text, amount_paise bigint, percent_bp integer, percent_of text, cap_paise bigint)`,
      [row.id, JSON.stringify(input.lines)],
    );
    return row.id;
  },

  /** Deletes a revision; its lines go with it. */
  async remove(id: number): Promise<void> {
    await db.run('delete from salary_structures where id = $1', [id]);
  },

  /** Payroll runs that have a payslip calculated from a revision, oldest first. */
  runsUsing(structureId: number): Promise<{ period: string; status: RunStatus }[]> {
    return db.many<{ period: string; status: RunStatus }>(
      `select r.period, r.status
         from payslips p
         join payroll_runs r on r.id = p.run_id
        where p.structure_id = $1
        order by r.period`,
      [structureId],
    );
  },

  /** The latest month for which an employee has a payslip that can no longer change. */
  async latestFrozenPeriod(employeeId: number): Promise<string | null> {
    const row = await db.one<{ period: string | null }>(
      `select max(r.period) as period
         from payslips p
         join payroll_runs r on r.id = p.run_id
        where p.employee_id = $1 and r.status in ('locked', 'approved', 'released')`,
      [employeeId],
    );
    return row?.period ?? null;
  },
};
