// SQL for the catalogue of salary components.
import type { CalcType, ComponentKind, PercentOf, Statutory } from '../../api.ts';
import { db, setClause } from '../pool.ts';

export type ComponentRow = {
  id: number;
  code: string;
  name: string;
  kind: ComponentKind;
  calc_type: CalcType;
  percent_of: PercentOf | null;
  default_percent_bp: number | null;
  default_amount_paise: number | null;
  default_cap_paise: number | null;
  prorate: boolean;
  statutory: Statutory | null;
  display_order: number;
  is_system: boolean;
  is_active: boolean;
};

export type ComponentValues = Omit<ComponentRow, 'id' | 'is_system' | 'is_active'>;

const SELECT = `
  select id, code, name, kind, calc_type, percent_of, default_percent_bp, default_amount_paise, default_cap_paise,
         prorate, statutory, display_order, is_system, is_active
    from salary_components`;

export const componentRepo = {
  list(): Promise<ComponentRow[]> {
    return db.many<ComponentRow>(`${SELECT} order by case kind when 'earning' then 1 else 2 end, display_order, code`);
  },

  findById(id: number): Promise<ComponentRow | undefined> {
    return db.one<ComponentRow>(`${SELECT} where id = $1`, [id]);
  },

  findByIds(ids: number[]): Promise<ComponentRow[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return db.many<ComponentRow>(`${SELECT} where id = any($1::bigint[])`, [ids]);
  },

  findByCode(code: string): Promise<ComponentRow | undefined> {
    return db.one<ComponentRow>(`${SELECT} where code = $1`, [code]);
  },

  async insert(values: ComponentValues, isSystem: boolean, now: Date): Promise<number> {
    const row = await db.one<{ id: number }>(
      `insert into salary_components (code, name, kind, calc_type, percent_of, default_percent_bp, default_amount_paise,
                                      default_cap_paise, prorate, statutory, display_order, is_system, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13)
       returning id`,
      [
        values.code,
        values.name,
        values.kind,
        values.calc_type,
        values.percent_of,
        values.default_percent_bp,
        values.default_amount_paise,
        values.default_cap_paise,
        values.prorate,
        values.statutory,
        values.display_order,
        isSystem,
        now,
      ],
    );
    if (!row) throw new Error('The salary component was not saved');
    return row.id;
  },

  async update(id: number, values: Partial<ComponentValues> & { is_active?: boolean }, now: Date): Promise<void> {
    const set = setClause({ ...values, updated_at: now }, 2);
    await db.run(`update salary_components set ${set.sql} where id = $1`, [id, ...set.params]);
  },

  /** How many salary structures use a component. */
  async usageCount(id: number): Promise<number> {
    const row = await db.one<{ n: number }>('select count(*) as n from salary_structure_lines where component_id = $1', [id]);
    return row?.n ?? 0;
  },
};
