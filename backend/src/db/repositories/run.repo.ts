// SQL for payroll runs and what belongs to a run: workflow events, attendance and adjustments.
import type { AdjustmentType, RunAction, RunStatus, RunWarning } from '../../api.ts';
import { db, setClause } from '../pool.ts';

export type RunRow = {
  id: number;
  /** First day of the payroll month, 'YYYY-MM-01'. */
  period: string;
  status: RunStatus;
  revision: number;
  version: number;
  days_in_month: number;
  employee_count: number;
  gross_paise: number;
  reimbursement_paise: number;
  deduction_paise: number;
  net_paise: number;
  notes: string | null;
  warnings: RunWarning[];
  fingerprint: string | null;
  created_by: number | null;
  created_at: string;
  calculated_by: number | null;
  calculated_at: string | null;
  locked_by: number | null;
  locked_at: string | null;
  approved_by: number | null;
  approved_at: string | null;
  released_by: number | null;
  released_at: string | null;
  updated_at: string;
  created_by_name: string | null;
  calculated_by_name: string | null;
  locked_by_name: string | null;
  approved_by_name: string | null;
  released_by_name: string | null;
};

/** Columns of a run that the services change. `warnings` is passed as JSON text. */
export type RunPatch = {
  status?: RunStatus;
  revision?: number;
  employee_count?: number;
  gross_paise?: number;
  reimbursement_paise?: number;
  deduction_paise?: number;
  net_paise?: number;
  notes?: string | null;
  warnings?: string;
  fingerprint?: string | null;
  calculated_by?: number | null;
  calculated_at?: Date | null;
  locked_by?: number | null;
  locked_at?: Date | null;
  approved_by?: number | null;
  approved_at?: Date | null;
  released_by?: number | null;
  released_at?: Date | null;
};

export type RunEventRow = {
  id: number;
  run_id: number;
  action: RunAction;
  from_status: RunStatus | null;
  to_status: RunStatus;
  reason: string | null;
  user_id: number | null;
  user_name: string;
  created_at: string;
};

export type AttendanceRow = {
  run_id: number;
  employee_id: number;
  paid_leave_days: number;
  unpaid_leave_days: number;
  absent_days: number;
  note: string | null;
  source: 'manual' | 'csv';
  updated_at: string;
};

export type AttendanceValues = {
  employee_id: number;
  paid_leave_days: number;
  unpaid_leave_days: number;
  absent_days: number;
  note: string | null;
};

export type AdjustmentRow = {
  id: number;
  run_id: number;
  employee_id: number;
  employee_code: string;
  employee_name: string;
  type: AdjustmentType;
  amount_paise: number;
  note: string;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
};

const SELECT = `
  select r.id, r.period, r.status, r.revision, r.version, r.days_in_month, r.employee_count,
         r.gross_paise, r.reimbursement_paise, r.deduction_paise, r.net_paise, r.notes, r.warnings, r.fingerprint,
         r.created_by, r.created_at, r.calculated_by, r.calculated_at, r.locked_by, r.locked_at,
         r.approved_by, r.approved_at, r.released_by, r.released_at, r.updated_at,
         uc.full_name as created_by_name, ua.full_name as calculated_by_name, ul.full_name as locked_by_name,
         up.full_name as approved_by_name, ur.full_name as released_by_name
    from payroll_runs r
    left join users uc on uc.id = r.created_by
    left join users ua on ua.id = r.calculated_by
    left join users ul on ul.id = r.locked_by
    left join users up on up.id = r.approved_by
    left join users ur on ur.id = r.released_by`;

const SELECT_ADJUSTMENT = `
  select a.id, a.run_id, a.employee_id, e.employee_code, e.full_name as employee_name, a.type, a.amount_paise, a.note,
         a.created_by, u.full_name as created_by_name, a.created_at, a.updated_at
    from payroll_adjustments a
    join employees e on e.id = a.employee_id
    left join users u on u.id = a.created_by`;

export const runRepo = {
  // ---- runs --------------------------------------------------------------------------------

  list(): Promise<RunRow[]> {
    return db.many<RunRow>(`${SELECT} order by r.period desc`);
  },

  findById(id: number): Promise<RunRow | undefined> {
    return db.one<RunRow>(`${SELECT} where r.id = $1`, [id]);
  },

  /** `periodStart` is the first day of the month, 'YYYY-MM-01'. */
  findByPeriod(periodStart: string): Promise<RunRow | undefined> {
    return db.one<RunRow>(`${SELECT} where r.period = $1`, [periodStart]);
  },

  /**
   * Reads a run and holds a row lock on it until the surrounding transaction ends, so two people
   * cannot change the same run at the same moment. Must be called inside tx(...).
   */
  async findByIdForUpdate(id: number): Promise<RunRow | undefined> {
    const locked = await db.one('select id from payroll_runs where id = $1 for update', [id]);
    if (!locked) return undefined;
    return db.one<RunRow>(`${SELECT} where r.id = $1`, [id]);
  },

  async insert(input: { periodStart: string; daysInMonth: number; notes: string | null; createdBy: number | null; now: Date }): Promise<number> {
    const row = await db.one<{ id: number }>(
      `insert into payroll_runs (period, days_in_month, notes, created_by, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $5)
       returning id`,
      [input.periodStart, input.daysInMonth, input.notes, input.createdBy, input.now],
    );
    if (!row) throw new Error('The payroll run was not saved');
    return row.id;
  },

  /** Changes a run and raises its version number. */
  async update(id: number, patch: RunPatch, now: Date): Promise<void> {
    const set = setClause({ ...patch, updated_at: now }, 2);
    await db.run(`update payroll_runs set ${set.sql}, version = version + 1 where id = $1`, [id, ...set.params]);
  },

  async remove(id: number): Promise<void> {
    await db.run('delete from payroll_runs where id = $1', [id]);
  },

  /** Runs that have been calculated at least once, newest first. */
  calculated(limit: number): Promise<RunRow[]> {
    return db.many<RunRow>(`${SELECT} where r.status <> 'draft' order by r.period desc limit $1`, [limit]);
  },

  byStatus(statuses: RunStatus[]): Promise<RunRow[]> {
    return db.many<RunRow>(`${SELECT} where r.status = any($1::text[]) order by r.period desc`, [statuses]);
  },

  /** Runs that have a payslip calculated from a salary revision, oldest first. */
  usingStructure(structureId: number): Promise<RunRow[]> {
    return db.many<RunRow>(`${SELECT} where r.id in (select p.run_id from payslips p where p.structure_id = $1) order by r.period`, [structureId]);
  },

  async count(): Promise<number> {
    const row = await db.one<{ n: number }>('select count(*) as n from payroll_runs');
    return row?.n ?? 0;
  },

  // ---- workflow history --------------------------------------------------------------------

  async addEvent(event: { runId: number; action: RunAction; from: RunStatus | null; to: RunStatus; reason: string | null; userId: number | null; userName: string; now: Date }): Promise<void> {
    await db.run(
      `insert into payroll_run_events (run_id, action, from_status, to_status, reason, user_id, user_name, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [event.runId, event.action, event.from, event.to, event.reason, event.userId, event.userName, event.now],
    );
  },

  events(runId: number): Promise<RunEventRow[]> {
    return db.many<RunEventRow>(
      `select id, run_id, action, from_status, to_status, reason, user_id, user_name, created_at
         from payroll_run_events
        where run_id = $1
        order by created_at, id`,
      [runId],
    );
  },

  // ---- attendance --------------------------------------------------------------------------

  attendance(runId: number): Promise<AttendanceRow[]> {
    return db.many<AttendanceRow>(
      `select run_id, employee_id, paid_leave_days, unpaid_leave_days, absent_days, note, source, updated_at
         from payroll_attendance
        where run_id = $1`,
      [runId],
    );
  },

  /** Saves attendance rows, replacing what was stored for the same employees. */
  async upsertAttendance(runId: number, rows: AttendanceValues[], source: 'manual' | 'csv', updatedBy: number | null, now: Date): Promise<void> {
    if (rows.length === 0) return;
    await db.run(
      `insert into payroll_attendance (run_id, employee_id, paid_leave_days, unpaid_leave_days, absent_days, note, source, updated_by, updated_at)
       select $1::bigint, x.employee_id, x.paid_leave_days, x.unpaid_leave_days, x.absent_days, x.note, $3::text, $4::bigint, $5::timestamptz
         from jsonb_to_recordset($2::jsonb)
           as x(employee_id bigint, paid_leave_days numeric, unpaid_leave_days numeric, absent_days numeric, note text)
       on conflict (run_id, employee_id) do update
         set paid_leave_days = excluded.paid_leave_days,
             unpaid_leave_days = excluded.unpaid_leave_days,
             absent_days = excluded.absent_days,
             note = excluded.note,
             source = excluded.source,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`,
      [runId, JSON.stringify(rows), source, updatedBy, now],
    );
  },

  /** Removes attendance rows; a missing row means full attendance. */
  async deleteAttendance(runId: number, employeeIds: number[]): Promise<void> {
    if (employeeIds.length === 0) return;
    await db.run('delete from payroll_attendance where run_id = $1 and employee_id = any($2::bigint[])', [runId, employeeIds]);
  },

  // ---- adjustments -------------------------------------------------------------------------

  adjustments(runId: number): Promise<AdjustmentRow[]> {
    return db.many<AdjustmentRow>(`${SELECT_ADJUSTMENT} where a.run_id = $1 order by e.employee_code, a.id`, [runId]);
  },

  findAdjustment(id: number): Promise<AdjustmentRow | undefined> {
    return db.one<AdjustmentRow>(`${SELECT_ADJUSTMENT} where a.id = $1`, [id]);
  },

  async insertAdjustment(input: { runId: number; employeeId: number; type: AdjustmentType; amountPaise: number; note: string; createdBy: number | null; now: Date }): Promise<number> {
    const row = await db.one<{ id: number }>(
      `insert into payroll_adjustments (run_id, employee_id, type, amount_paise, note, created_by, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $7)
       returning id`,
      [input.runId, input.employeeId, input.type, input.amountPaise, input.note, input.createdBy, input.now],
    );
    if (!row) throw new Error('The adjustment was not saved');
    return row.id;
  },

  async updateAdjustment(id: number, values: { employee_id: number; type: AdjustmentType; amount_paise: number; note: string }, now: Date): Promise<void> {
    await db.run('update payroll_adjustments set employee_id = $2, type = $3, amount_paise = $4, note = $5, updated_at = $6 where id = $1', [
      id,
      values.employee_id,
      values.type,
      values.amount_paise,
      values.note,
      now,
    ]);
  },

  async deleteAdjustment(id: number): Promise<void> {
    await db.run('delete from payroll_adjustments where id = $1', [id]);
  },
};
