import { FileSpreadsheet, History, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { DownloadButton } from '../components/DownloadButton.tsx';
import { Badge, Button, EmptyState, Loadable, PageHeader, Pagination, TableFrame } from '../components/ui.tsx';
import { api, type Query } from '../lib/api.ts';
import { AUDIT_ACTION_LABEL, entityLabel, fmtDateTime, zoneName } from '../lib/format.ts';
import { useDebounced, useLoad, useTitle } from '../lib/hooks.ts';
import type { AuditAction, AuditEntryDto, AuditListResponse } from '../types.ts';

const ACTIONS = Object.keys(AUDIT_ACTION_LABEL) as AuditAction[];
const TONE: Partial<Record<AuditAction, 'success' | 'warning' | 'danger' | 'info' | 'accent'>> = {
  create: 'success',
  delete: 'danger',
  approve: 'accent',
  release: 'success',
  lock: 'warning',
  unlock: 'warning',
  send_back: 'warning',
  reopen: 'warning',
  reset: 'danger',
  import: 'info',
  calculate: 'info',
};

function text(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  return JSON.stringify(value);
}

function Entry({ entry }: { entry: AuditEntryDto }) {
  const changes = entry.changes ? Object.entries(entry.changes) : [];
  return (
    <tr>
      <td className="tnum whitespace-nowrap align-top">{fmtDateTime(entry.occurredAt)}</td>
      <td className="align-top">
        <span className="font-medium whitespace-nowrap">{entry.userName}</span>
        <span className="block text-xs text-subtle">{entry.userRole}</span>
      </td>
      <td className="align-top">
        <Badge tone={TONE[entry.action] ?? 'neutral'}>{AUDIT_ACTION_LABEL[entry.action]}</Badge>
      </td>
      <td className="align-top">
        <span className="whitespace-nowrap">{entityLabel(entry.entityType)}</span>
        {entry.entityLabel ? <span className="block text-xs text-subtle">{entry.entityLabel}</span> : null}
      </td>
      <td className="min-w-72 align-top">
        <p className="break-words">{entry.summary}</p>
        {entry.reason ? (
          <p className="mt-1 break-words text-muted">
            <span className="font-semibold text-ink">Reason: </span>
            {entry.reason}
          </p>
        ) : null}
        {changes.length > 0 ? (
          <details className="mt-1">
            <summary className="link cursor-pointer text-xs">
              {changes.length === 1 ? 'Show 1 change' : `Show ${changes.length} changes`}
              <span className="sr-only"> of this entry</span>
            </summary>
            <dl className="mt-1.5 space-y-1.5 rounded-md bg-sunken px-2.5 py-2 text-xs">
              {changes.map(([field, change]) => (
                <div key={field}>
                  <dt className="font-semibold">{field}</dt>
                  <dd className="break-words text-muted">
                    {text(change.from)} <span aria-hidden>→</span>
                    <span className="sr-only"> changed to </span> <span className="text-ink">{text(change.to)}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        ) : null}
      </td>
    </tr>
  );
}

export default function AuditLog() {
  useTitle('Audit log');
  const [params, setParams] = useSearchParams();
  const action = params.get('action') ?? '';
  const entityType = params.get('type') ?? '';
  const userId = params.get('user') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const search = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);

  function update(changes: Record<string, string | null>): void {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(name);
      else next.set(name, value);
    }
    setParams(next, { replace: true });
  }

  const [typed, setTyped] = useState(search);
  const settled = useDebounced(typed.trim(), 300);
  useEffect(() => setTyped(search), [search]);
  useEffect(() => {
    if (settled !== search) update({ q: settled, page: null });
    // Runs when the typed text settles; `search` and `update` are read, not watched.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  const filters: Query = { action, entityType, userId, from, to, search };
  const state = useLoad((signal) => api.get<AuditListResponse>('/audit-log', { ...filters, page, pageSize: 25 }, signal), [action, entityType, userId, from, to, search, page]);
  const filtered = Object.values(filters).some((value) => value !== '');

  return (
    <>
      <PageHeader
        title="Audit log"
        description={`Every create, update, approval and release, with who did it and when. Entries cannot be changed or deleted. Times are in ${zoneName()}.`}
        actions={
          <DownloadButton path="/audit-log/export" query={filters} icon={FileSpreadsheet}>
            Download CSV
          </DownloadButton>
        }
      />

      <div className="card">
        <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-2 sm:px-5 xl:grid-cols-12">
          <div className="relative sm:col-span-2 xl:col-span-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
            <input className="input pl-9" type="search" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Search the summary, reason or record" aria-label="Search the audit log" maxLength={80} />
          </div>
          <select className="input xl:col-span-2" value={action} onChange={(event) => update({ action: event.target.value, page: null })} aria-label="Action">
            <option value="">Every action</option>
            {ACTIONS.map((item) => (
              <option key={item} value={item}>
                {AUDIT_ACTION_LABEL[item]}
              </option>
            ))}
          </select>
          <select className="input xl:col-span-2" value={entityType} onChange={(event) => update({ type: event.target.value, page: null })} aria-label="Record type">
            <option value="">Every record type</option>
            {(state.data?.entityTypes ?? []).map((item) => (
              <option key={item} value={item}>
                {entityLabel(item)}
              </option>
            ))}
          </select>
          <select className="input xl:col-span-2" value={userId} onChange={(event) => update({ user: event.target.value, page: null })} aria-label="Person">
            <option value="">Everyone</option>
            {(state.data?.users ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-2 xl:col-span-3">
            <input className="input" type="date" value={from} max={to || undefined} onChange={(event) => update({ from: event.target.value, page: null })} aria-label="From date" title="From date" />
            <input className="input" type="date" value={to} min={from || undefined} onChange={(event) => update({ to: event.target.value, page: null })} aria-label="To date" title="To date" />
          </div>
        </div>

        <Loadable state={state} rows={10}>
          {(data) =>
            data.entries.length === 0 ? (
              <EmptyState
                icon={History}
                title={filtered ? 'No entry matches these filters' : 'Nothing has been recorded yet'}
                action={
                  filtered ? (
                    <Button
                      onClick={() => {
                        setTyped('');
                        setParams({}, { replace: true });
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <TableFrame label="Audit log entries">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th scope="col">When</th>
                        <th scope="col">Who</th>
                        <th scope="col">Action</th>
                        <th scope="col">Record</th>
                        <th scope="col">What happened</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.entries.map((entry) => (
                        <Entry key={entry.id} entry={entry} />
                      ))}
                    </tbody>
                  </table>
                </TableFrame>
                <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={(next) => update({ page: next === 1 ? null : String(next) })} />
              </>
            )
          }
        </Loadable>
      </div>
    </>
  );
}