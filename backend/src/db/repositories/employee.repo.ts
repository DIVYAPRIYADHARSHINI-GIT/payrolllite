// SQL for the employee master.
import type { EmployeeStatus, Gender } from '../../api.ts';
import { db, likePattern, setClause } from '../pool.ts';
import { conditions } from '../sql.ts';

export type EmployeeRow = {
  id: number;
  employee_code: string;
  full_name: string;
  work_email: string;
  phone: string | null;
  date_of_birth: string | null;
  gender: Gender | null;
  location: string | null;
  department_id: number;
  department_name: string;
  designation: string;
  joining_date: string;
  exit_date: string | null;
  status: EmployeeStatus;
  bank_name: string | null;
  bank_ifsc: string | null;
  bank_account_last4: string | null;
  pan_last4: string | null;
  uan_last4: string | null;
  has_login: boolean;
  created_at: string;
  updated_at: string;
};

/** The columns a person can edit. Only the last four characters of account and identity numbers exist here. */
export type EmployeeValues = {
  full_name: string;
  work_email: string;
  phone: string | null;
  date_of_birth: string | null;
  gender: Gender | null;
  location: string | null;
  department_id: number;
  designation: string;
  joining_date: string;
  exit_date: string | null;
  status: EmployeeStatus;
  bank_name: string | null;
  bank_ifsc: string | null;
  bank_account_last4: string | null;
  pan_last4: string | null;
  uan_last4: string | null;
};

export type EmployeeFilters = {
  search?: string;
  departmentId?: number;
  status?: EmployeeStatus;
  sort: 'code' | 'name' | 'joiningDate' | 'department';
  order: 'asc' | 'desc';
  limit: number;
  offset: number;
};

const SELECT = `
  select e.id, e.employee_code, e.full_name, e.work_email, e.phone, e.date_of_birth, e.gender, e.location,
         e.department_id, d.name as department_name, e.designation, e.joining_date, e.exit_date, e.status,
         e.bank_name, e.bank_ifsc, e.bank_account_last4, e.pan_last4, e.uan_last4,
         exists (select 1 from users u where u.employee_id = e.id) as has_login,
         e.created_at, e.updated_at
    from employees e
    join departments d on d.id = e.department_id`;

// Sort columns are chosen from this fixed list, never taken from the request text.
const SORT_COLUMNS: Record<EmployeeFilters['sort'], string> = {
  code: 'e.employee_code',
  name: 'lower(e.full_name)',
  joiningDate: 'e.joining_date',
  department: 'lower(d.name)',
};

function filter(filters: Pick<EmployeeFilters, 'search' | 'departmentId' | 'status'>) {
  const c = conditions();
  if (filters.search) {
    const pattern = likePattern(filters.search);
    c.add('e.full_name ilike ? or e.employee_code ilike ? or e.work_email ilike ? or e.designation ilike ?', pattern, pattern, pattern, pattern);
  }
  if (filters.departmentId) c.add('e.department_id = ?', filters.departmentId);
  if (filters.status) c.add('e.status = ?', filters.status);
  return c;
}

export const employeeRepo = {
  async list(filters: EmployeeFilters): Promise<{ rows: EmployeeRow[]; total: number }> {
    const c = filter(filters);
    const count = await db.one<{ n: number }>(`select count(*) as n from employees e ${c.where}`, c.params);
    const direction = filters.order === 'desc' ? 'desc' : 'asc';
    const limit = c.param(filters.limit);
    const offset = c.param(filters.offset);
    const rows = await db.many<EmployeeRow>(`${SELECT} ${c.where} order by ${SORT_COLUMNS[filters.sort]} ${direction}, e.id ${direction} limit ${limit} offset ${offset}`, c.params);
    return { rows, total: count?.n ?? 0 };
  },

  findById(id: number): Promise<EmployeeRow | undefined> {
    return db.one<EmployeeRow>(`${SELECT} where e.id = $1`, [id]);
  },

  findByIds(ids: number[]): Promise<EmployeeRow[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return db.many<EmployeeRow>(`${SELECT} where e.id = any($1::bigint[]) order by e.employee_code`, [ids]);
  },

  findByEmail(email: string): Promise<EmployeeRow | undefined> {
    return db.one<EmployeeRow>(`${SELECT} where lower(e.work_email) = lower($1)`, [email]);
  },

  /** Everyone employed on at least one day between two dates, whatever their status. */
  employedBetween(firstDay: string, lastDay: string): Promise<EmployeeRow[]> {
    return db.many<EmployeeRow>(`${SELECT} where e.joining_date <= $2 and (e.exit_date is null or e.exit_date >= $1) order by e.employee_code`, [firstDay, lastDay]);
  },

  /** A short list for pickers: every employee, code and name only. */
  options(): Promise<{ id: number; employee_code: string; full_name: string }[]> {
    return db.many<{ id: number; employee_code: string; full_name: string }>('select id, employee_code, full_name from employees order by employee_code');
  },

  /** Saves a new employee. The employee code (EMP0001, EMP0002, ...) is issued by the database. */
  async insert(values: EmployeeValues, now: Date): Promise<number> {
    const row = await db.one<{ id: number }>(
      `insert into employees (employee_code, full_name, work_email, phone, date_of_birth, gender, location, department_id,
                              designation, joining_date, exit_date, status, bank_name, bank_ifsc, bank_account_last4,
                              pan_last4, uan_last4, created_at, updated_at)
       values ('EMP' || lpad(nextval('employee_code_seq')::text, 4, '0'), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17)
       returning id`,
      [
        values.full_name,
        values.work_email,
        values.phone,
        values.date_of_birth,
        values.gender,
        values.location,
        values.department_id,
        values.designation,
        values.joining_date,
        values.exit_date,
        values.status,
        values.bank_name,
        values.bank_ifsc,
        values.bank_account_last4,
        values.pan_last4,
        values.uan_last4,
        now,
      ],
    );
    if (!row) throw new Error('The employee was not saved');
    return row.id;
  },

  async update(id: number, values: Partial<EmployeeValues>, now: Date): Promise<void> {
    const set = setClause({ ...values, updated_at: now }, 2);
    await db.run(`update employees set ${set.sql} where id = $1`, [id, ...set.params]);
  },

  async headcount(monthStart: string, monthEnd: string): Promise<{ active: number; inactive: number; exited: number; total: number; joined_in_month: number; exited_in_month: number }> {
    const row = await db.one<{ active: number; inactive: number; exited: number; total: number; joined_in_month: number; exited_in_month: number }>(
      `select count(*) filter (where status = 'active') as active,
              count(*) filter (where status = 'inactive') as inactive,
              count(*) filter (where status = 'exited') as exited,
              count(*) as total,
              count(*) filter (where joining_date between $1 and $2) as joined_in_month,
              count(*) filter (where exit_date between $1 and $2) as exited_in_month
         from employees`,
      [monthStart, monthEnd],
    );
    return row ?? { active: 0, inactive: 0, exited: 0, total: 0, joined_in_month: 0, exited_in_month: 0 };
  },

  async count(): Promise<number> {
    const row = await db.one<{ n: number }>('select count(*) as n from employees');
    return row?.n ?? 0;
  },
};
