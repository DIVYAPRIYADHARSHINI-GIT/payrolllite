// SQL for the audit log. Entries are only ever inserted; the database refuses updates and deletes.
import type { AuditAction } from '../../api.ts';
import { db, likePattern } from '../pool.ts';
import { conditions } from '../sql.ts';

export type AuditChanges = Record<string, { from: unknown; to: unknown }>;

export type AuditRow = {
  id: number;
  occurred_at: string;
  user_id: number | null;
  user_name: string;
  user_role: string;
  action: AuditAction;
  entity_type: string;
  entity_id: number | null;
  entity_label: string;
  summary: string;
  reason: string | null;
  changes: AuditChanges | null;
};

export type AuditInsert = Omit<AuditRow, 'id' | 'occurred_at'> & { occurred_at: Date };

export type AuditFilters = {
  action?: AuditAction;
  entityType?: string;
  entityId?: number;
  userId?: number;
  /** First and last day to include, as dates in `timeZone`. */
  from?: string;
  to?: string;
  search?: string;
  timeZone: string;
  limit: number;
  offset: number;
};

const SELECT = 'select id, occurred_at, user_id, user_name, user_role, action, entity_type, entity_id, entity_label, summary, reason, changes from audit_log';

export const auditRepo = {
  async insert(entry: AuditInsert): Promise<void> {
    await db.run(
      `insert into audit_log (occurred_at, user_id, user_name, user_role, action, entity_type, entity_id, entity_label, summary, reason, changes)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)`,
      [
        entry.occurred_at,
        entry.user_id,
        entry.user_name,
        entry.user_role,
        entry.action,
        entry.entity_type,
        entry.entity_id,
        entry.entity_label,
        entry.summary,
        entry.reason,
        entry.changes ? JSON.stringify(entry.changes) : null,
      ],
    );
  },

  async list(filters: AuditFilters): Promise<{ rows: AuditRow[]; total: number }> {
    const c = conditions();
    if (filters.action) c.add('action = ?', filters.action);
    if (filters.entityType) c.add('entity_type = ?', filters.entityType);
    if (filters.entityId) c.add('entity_id = ?', filters.entityId);
    if (filters.userId) c.add('user_id = ?', filters.userId);
    // A date means the whole day in the company's time zone.
    if (filters.from) c.add('occurred_at >= (?::date)::timestamp at time zone ?', filters.from, filters.timeZone);
    if (filters.to) c.add("occurred_at < (?::date + 1)::timestamp at time zone ?", filters.to, filters.timeZone);
    if (filters.search) {
      const pattern = likePattern(filters.search);
      c.add('summary ilike ? or entity_label ilike ? or user_name ilike ? or reason ilike ?', pattern, pattern, pattern, pattern);
    }
    const count = await db.one<{ n: number }>(`select count(*) as n from audit_log ${c.where}`, c.params);
    const limit = c.param(filters.limit);
    const offset = c.param(filters.offset);
    const rows = await db.many<AuditRow>(`${SELECT} ${c.where} order by occurred_at desc, id desc limit ${limit} offset ${offset}`, c.params);
    return { rows, total: count?.n ?? 0 };
  },

  recent(limit: number): Promise<AuditRow[]> {
    return db.many<AuditRow>(`${SELECT} order by occurred_at desc, id desc limit $1`, [limit]);
  },

  async entityTypes(): Promise<string[]> {
    const rows = await db.many<{ entity_type: string }>('select distinct entity_type from audit_log order by entity_type');
    return rows.map((row) => row.entity_type);
  },

  users(): Promise<{ id: number; name: string }[]> {
    return db.many<{ id: number; name: string }>(
      `select user_id as id, max(user_name) as name
         from audit_log
        where user_id is not null
        group by user_id
        order by max(user_name)`,
    );
  },
};
