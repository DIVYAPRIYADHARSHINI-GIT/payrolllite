// The audit trail: who did what, to what, and when.
//
// record() writes through the shared database helpers, so when it is called inside tx(...) the
// audit entry is part of the same transaction as the change it describes. Every service that
// changes data wraps the change and its audit entry in one tx(...): either both exist or neither does.
import type { AuditAction, AuditListResponse } from '../api.ts';
import { cfg } from '../context.ts';
import { auditRepo, type AuditChanges } from '../db/repositories/audit.repo.ts';
import { CSV_BOM, toCsv } from '../lib/csv.ts';
import { formatDateTime, todayIn, zoneLabel } from '../lib/dates.ts';
import { actorId, ROLE_LABEL, type Svc } from '../types.ts';
import { auditDto } from './mappers.ts';

export type AuditInput = {
  action: AuditAction;
  /** What kind of record changed, for example "employee" or "payroll_run". */
  entityType: string;
  entityId?: number | null;
  /** A human-readable name of the record, for example "EMP0007 Asha Rao". */
  entityLabel?: string;
  /** One sentence in plain language. */
  summary: string;
  reason?: string | null;
  changes?: AuditChanges | null;
};

export async function record(svc: Svc, input: AuditInput): Promise<void> {
  const changes = input.changes && Object.keys(input.changes).length > 0 ? input.changes : null;
  await auditRepo.insert({
    occurred_at: svc.now,
    user_id: actorId(svc.actor),
    user_name: svc.actor.name,
    user_role: svc.actor.id > 0 ? ROLE_LABEL[svc.actor.role] : 'System',
    action: input.action,
    entity_type: input.entityType,
    entity_id: input.entityId ?? null,
    entity_label: input.entityLabel ?? '',
    summary: input.summary,
    reason: input.reason ?? null,
    changes,
  });
}

/**
 * Compares two versions of a record and returns the fields that differ, as { label: { from, to } }.
 * Only the fields named in `labels` are compared, so nothing sensitive can slip into the log.
 */
export function diff<T extends Record<string, unknown>>(before: T, after: T, labels: Partial<Record<keyof T, string>>): AuditChanges {
  const changes: AuditChanges = {};
  for (const [key, label] of Object.entries(labels) as [keyof T, string][]) {
    const from = before[key] ?? null;
    const to = after[key] ?? null;
    if (from !== to) changes[label] = { from, to };
  }
  return changes;
}

export type AuditQuery = {
  action?: AuditAction;
  entityType?: string;
  entityId?: number;
  userId?: number;
  from?: string;
  to?: string;
  search?: string;
  page: number;
  pageSize: number;
};

export async function listAudit(query: AuditQuery): Promise<AuditListResponse> {
  const [{ rows, total }, entityTypes, users] = await Promise.all([
    auditRepo.list({
      action: query.action,
      entityType: query.entityType,
      entityId: query.entityId,
      userId: query.userId,
      from: query.from,
      to: query.to,
      search: query.search,
      timeZone: cfg().timeZone,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    }),
    auditRepo.entityTypes(),
    auditRepo.users(),
  ]);
  return { entries: rows.map(auditDto), total, page: query.page, pageSize: query.pageSize, entityTypes, users };
}

/** Every matching entry, newest first, for the CSV export (capped so a download stays small). */
export async function exportAudit(query: Omit<AuditQuery, 'page' | 'pageSize'>): Promise<{ entries: ReturnType<typeof auditDto>[]; total: number }> {
  const { rows, total } = await auditRepo.list({ ...query, timeZone: cfg().timeZone, limit: 5000, offset: 0 });
  return { entries: rows.map(auditDto), total };
}

const shown = (value: unknown): string => (value === null || value === undefined || value === '' ? '(empty)' : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value));

/** The audit log as a CSV file: one line per entry, newest first, with the same filters as the screen. */
export async function auditCsv(query: Omit<AuditQuery, 'page' | 'pageSize'>, now: Date): Promise<{ filename: string; csv: string }> {
  const timeZone = cfg().timeZone;
  const { entries } = await exportAudit(query);
  const header = [`When (${zoneLabel(timeZone, now)})`, 'When (UTC)', 'User', 'Role', 'Action', 'Record type', 'Record', 'Summary', 'Reason', 'Changes'];
  const rows = entries.map((entry) => [
    formatDateTime(new Date(entry.occurredAt), timeZone),
    entry.occurredAt,
    entry.userName,
    entry.userRole,
    entry.action,
    entry.entityType,
    entry.entityLabel,
    entry.summary,
    entry.reason ?? '',
    Object.entries(entry.changes ?? {})
      .map(([field, change]) => `${field}: ${shown(change.from)} -> ${shown(change.to)}`)
      .join('; '),
  ]);
  return { filename: `audit-log-${todayIn(timeZone, now)}.csv`, csv: CSV_BOM + toCsv([header, ...rows]) };
}
