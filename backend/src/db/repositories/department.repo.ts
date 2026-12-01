// SQL for departments.
import { db, setClause } from '../pool.ts';

export type DepartmentRow = {
  id: number;
  code: string;
  name: string;
  is_active: boolean;
  employee_count: number;
  active_count: number;
};

const SELECT = `
  select d.id, d.code, d.name, d.is_active,
         count(e.id) as employee_count,
         count(e.id) filter (where e.status = 'active') as active_count
    from departments d
    left join employees e on e.department_id = d.id`;

export const departmentRepo = {
  list(): Promise<DepartmentRow[]> {
    return db.many<DepartmentRow>(`${SELECT} group by d.id order by d.name`);
  },

  findById(id: number): Promise<DepartmentRow | undefined> {
    return db.one<DepartmentRow>(`${SELECT} where d.id = $1 group by d.id`, [id]);
  },

  async insert(input: { code: string; name: string; now: Date }): Promise<number> {
    const row = await db.one<{ id: number }>('insert into departments (code, name, created_at, updated_at) values ($1, $2, $3, $3) returning id', [input.code, input.name, input.now]);
    if (!row) throw new Error('The department was not saved');
    return row.id;
  },

  async update(id: number, values: { code?: string; name?: string; is_active?: boolean }, now: Date): Promise<void> {
    const set = setClause({ ...values, updated_at: now }, 2);
    await db.run(`update departments set ${set.sql} where id = $1`, [id, ...set.params]);
  },
};
