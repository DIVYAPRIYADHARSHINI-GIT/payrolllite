// SQL for correction requests raised by employees.
import type { RequestCategory, RequestStatus } from '../../api.ts';
import { db } from '../pool.ts';
import { conditions } from '../sql.ts';

export type RequestRow = {
  id: number;
  employee_id: number;
  employee_code: string;
  employee_name: string;
  payslip_id: number | null;
  period: string | null;
  category: RequestCategory;
  subject: string;
  details: string;
  status: RequestStatus;
  response: string | null;
  handled_by: number | null;
  handled_by_name: string | null;
  handled_at: string | null;
  created_by: number;
  created_at: string;
  updated_at: string;
};

const SELECT = `
  select q.id, q.employee_id, e.employee_code, e.full_name as employee_name, q.payslip_id, q.period, q.category,
         q.subject, q.details, q.status, q.response, q.handled_by, u.full_name as handled_by_name, q.handled_at,
         q.created_by, q.created_at, q.updated_at
    from correction_requests q
    join employees e on e.id = q.employee_id
    left join users u on u.id = q.handled_by`;

export const requestRepo = {
  list(filters: { status?: RequestStatus; employeeId?: number }): Promise<RequestRow[]> {
    const c = conditions();
    if (filters.status) c.add('q.status = ?', filters.status);
    if (filters.employeeId) c.add('q.employee_id = ?', filters.employeeId);
    return db.many<RequestRow>(
      `${SELECT} ${c.where}
        order by case q.status when 'open' then 1 when 'in_review' then 2 else 3 end, q.created_at desc, q.id desc
        limit 500`,
      c.params,
    );
  },

  findById(id: number): Promise<RequestRow | undefined> {
    return db.one<RequestRow>(`${SELECT} where q.id = $1`, [id]);
  },

  async insert(input: {
    employeeId: number;
    payslipId: number | null;
    periodStart: string | null;
    category: RequestCategory;
    subject: string;
    details: string;
    createdBy: number;
    now: Date;
  }): Promise<number> {
    const row = await db.one<{ id: number }>(
      `insert into correction_requests (employee_id, payslip_id, period, category, subject, details, created_by, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $8)
       returning id`,
      [input.employeeId, input.payslipId, input.periodStart, input.category, input.subject, input.details, input.createdBy, input.now],
    );
    if (!row) throw new Error('The request was not saved');
    return row.id;
  },

  async setStatus(id: number, values: { status: RequestStatus; response: string | null; handledBy: number | null; now: Date }): Promise<void> {
    await db.run('update correction_requests set status = $2, response = $3, handled_by = $4, handled_at = $5, updated_at = $5 where id = $1', [
      id,
      values.status,
      values.response,
      values.handledBy,
      values.now,
    ]);
  },

  /** Requests that still need attention: open or in review. */
  async openCount(employeeId: number | null = null): Promise<number> {
    const row = await db.one<{ n: number }>(`select count(*) as n from correction_requests where status in ('open', 'in_review') and ($1::bigint is null or employee_id = $1)`, [employeeId]);
    return row?.n ?? 0;
  },

  /** How many requests an employee raised since a moment (used to limit floods). */
  async countSince(employeeId: number, since: Date): Promise<number> {
    const row = await db.one<{ n: number }>('select count(*) as n from correction_requests where employee_id = $1 and created_at >= $2', [employeeId, since]);
    return row?.n ?? 0;
  },
};
