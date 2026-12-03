// SQL for login accounts. No rules here: only reading and writing rows.
import type { Role } from '../../api.ts';
import { db, setClause } from '../pool.ts';

export type UserRow = {
  id: number;
  email: string;
  full_name: string;
  password_hash: string;
  role: Role;
  employee_id: number | null;
  is_active: boolean;
  is_demo: boolean;
  token_version: number;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  employee_code: string | null;
  employee_name: string | null;
};

const SELECT = `
  select u.id, u.email, u.full_name, u.password_hash, u.role, u.employee_id, u.is_active, u.is_demo,
         u.token_version, u.last_login_at, u.created_at, u.updated_at,
         e.employee_code, e.full_name as employee_name
    from users u
    left join employees e on e.id = u.employee_id`;

export const userRepo = {
  findById(id: number): Promise<UserRow | undefined> {
    return db.one<UserRow>(`${SELECT} where u.id = $1`, [id]);
  },

  findByEmail(email: string): Promise<UserRow | undefined> {
    return db.one<UserRow>(`${SELECT} where lower(u.email) = lower($1)`, [email]);
  },

  findByEmployeeId(employeeId: number): Promise<UserRow | undefined> {
    return db.one<UserRow>(`${SELECT} where u.employee_id = $1`, [employeeId]);
  },

  list(): Promise<UserRow[]> {
    return db.many<UserRow>(`${SELECT} order by case u.role when 'hr_admin' then 1 when 'finance' then 2 else 3 end, u.full_name, u.id`);
  },

  async insert(input: { email: string; fullName: string; passwordHash: string; role: Role; employeeId: number | null; isDemo: boolean; now: Date }): Promise<number> {
    const row = await db.one<{ id: number }>(
      `insert into users (email, full_name, password_hash, role, employee_id, is_demo, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $7)
       returning id`,
      [input.email, input.fullName, input.passwordHash, input.role, input.employeeId, input.isDemo, input.now],
    );
    if (!row) throw new Error('The user was not saved');
    return row.id;
  },

  async update(id: number, values: { full_name?: string; role?: Role; employee_id?: number | null; is_active?: boolean }, now: Date): Promise<void> {
    const set = setClause({ ...values, updated_at: now }, 2);
    await db.run(`update users set ${set.sql} where id = $1`, [id, ...set.params]);
  },

  /** Saves a new password hash and ends every token issued before. */
  async setPassword(id: number, passwordHash: string, now: Date): Promise<void> {
    await db.run('update users set password_hash = $2, token_version = token_version + 1, updated_at = $3 where id = $1', [id, passwordHash, now]);
  },

  async touchLogin(id: number, now: Date): Promise<void> {
    await db.run('update users set last_login_at = $2 where id = $1', [id, now]);
  },

  /** How many active HR Admin accounts exist, optionally not counting one of them. */
  async countActiveAdmins(exceptId: number | null = null): Promise<number> {
    const row = await db.one<{ n: number }>(`select count(*) as n from users where role = 'hr_admin' and is_active and ($1::bigint is null or id <> $1)`, [exceptId]);
    return row?.n ?? 0;
  },

  /** Active HR Admin accounts that somebody can sign in to. Demo accounts count only when `includeDemo` is true. */
  async countUsableAdmins(includeDemo: boolean): Promise<number> {
    const row = await db.one<{ n: number }>(`select count(*) as n from users where role = 'hr_admin' and is_active and ($1::boolean or not is_demo)`, [includeDemo]);
    return row?.n ?? 0;
  },

  async count(): Promise<number> {
    const row = await db.one<{ n: number }>('select count(*) as n from users');
    return row?.n ?? 0;
  },
};
