// Attendance and leave of one payroll run: typed in by hand, or imported from a CSV file.
import { Save, Search, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type ApiError } from '../../lib/api.ts';
import { fmtDate, fmtDays } from '../../lib/format.ts';
import { useAction, useLoad } from '../../lib/hooks.ts';
import { toast } from '../../lib/toast.ts';
import type { AttendanceEntryInput, AttendanceImportResponse, AttendanceImportRow, AttendanceResponse, AttendanceRowDto, RunDto } from '../../types.ts';
import { DownloadButton } from '../DownloadButton.tsx';
import { Alert, Badge, Button, Card, Loadable, TableFrame } from '../ui.tsx';

type Edit = { paid: string; unpaid: string; absent: string; note: string };

const fromRow = (row: AttendanceRowDto): Edit => ({ paid: String(row.paidLeaveDays), unpaid: String(row.unpaidLeaveDays), absent: String(row.absentDays), note: row.note ?? '' });

/** Days typed into a field: a whole or half number from 0 to 31, or null. Empty means 0. */
function parseDays(text: string): number | null {
  const clean = text.trim();
  if (clean === '') return 0;
  if (!/^\d{1,2}(\.[05])?$/.test(clean)) return null;
  const value = Number(clean);
  return value <= 31 ? value : null;
}

const MAX_CSV = 200_000;

type Props = { run: RunDto; stamp: number; canEdit: boolean; onChanged: () => void; onDirty: (dirty: boolean) => void };

export function AttendanceTab({ run, stamp, canEdit, onChanged, onDirty }: Props) {
  const base = `/payroll-runs/${run.id}`;
  const state = useLoad((signal) => api.get<AttendanceResponse>(`${base}/attendance`, undefined, signal), [run.id, stamp]);
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [problems, setProblems] = useState<Record<number, string>>({});
  const [filter, setFilter] = useState('');

  const entries = state.data?.entries ?? null;
  // What was typed is kept when the list is refreshed (for example after an adjustment was added
  // on another tab). It is cleared when it is saved or discarded, or when the run stops being editable.
  useEffect(() => {
    if (canEdit) return;
    setEdits({});
    setProblems({});
  }, [canEdit]);

  const changed = useMemo(() => {
    if (!entries) return [];
    return entries.filter((row) => {
      const edit = edits[row.employeeId];
      if (!edit) return false;
      return parseDays(edit.paid) !== row.paidLeaveDays || parseDays(edit.unpaid) !== row.unpaidLeaveDays || parseDays(edit.absent) !== row.absentDays || edit.note.trim() !== (row.note ?? '');
    });
  }, [entries, edits]);
  const dirty = changed.length > 0;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  // Closing or reloading the page with unsaved attendance asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = useAction(async () => {
    const found: Record<number, string> = {};
    const body: AttendanceEntryInput[] = [];
    for (const row of changed) {
      const edit = edits[row.employeeId] ?? fromRow(row);
      const paid = parseDays(edit.paid);
      const unpaid = parseDays(edit.unpaid);
      const absent = parseDays(edit.absent);
      if (paid === null || unpaid === null || absent === null) {
        found[row.employeeId] = 'Days must be whole or half numbers from 0 to 31, for example 1 or 2.5.';
        continue;
      }
      if (paid + unpaid + absent > row.employedDays) {
        found[row.employeeId] = `Leave and absent days add up to ${fmtDays(paid + unpaid + absent)}, but ${row.employeeName} was employed for ${row.employedDays} days in this month.`;
        continue;
      }
      body.push({ employeeId: row.employeeId, paidLeaveDays: paid, unpaidLeaveDays: unpaid, absentDays: absent, note: edit.note.trim() });
    }
    setProblems(found);
    if (Object.keys(found).length > 0) throw new Error('Some rows need correcting. Nothing was saved.');

    let saved: AttendanceResponse;
    try {
      saved = await api.put<AttendanceResponse>(`${base}/attendance`, { entries: body });
    } catch (error) {
      // The server names a row as "entries.<position>"; show its message beside that employee.
      const fields = (error as ApiError).fields ?? {};
      const mapped: Record<number, string> = {};
      body.forEach((entry, index) => {
        const message = fields[`entries.${index}`];
        if (message) mapped[entry.employeeId] = message;
      });
      setProblems(mapped);
      throw error;
    }
    // Show what the server saved straight away, so the rows never flick back to the old values.
    state.setData(saved);
    setEdits({});
    setProblems({});
    toast.success(`Saved the attendance of ${body.length === 1 ? '1 employee' : `${body.length} employees`}.`);
    onChanged();
  });

  function set(row: AttendanceRowDto, patch: Partial<Edit>): void {
    setEdits((current) => ({ ...current, [row.employeeId]: { ...(current[row.employeeId] ?? fromRow(row)), ...patch } }));
  }

  const needle = filter.trim().toLowerCase();

  return (
    <div className="space-y-6">
      {canEdit && run.status === 'preview' ? <Alert tone="info">Changing attendance clears the current preview. The run goes back to Draft until you calculate it again.</Alert> : null}
      {!canEdit ? <Alert tone="info">{run.status === 'draft' || run.status === 'preview' ? 'Only HR can change attendance.' : 'This run is locked, so attendance can no longer be changed.'}</Alert> : null}

      <Loadable state={state} rows={8}>
        {(data) => {
          const rows = data.entries.filter((row) => needle === '' || row.employeeName.toLowerCase().includes(needle) || row.employeeCode.toLowerCase().includes(needle));
          return (
            <div className="card">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4 sm:px-5">
                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
                  <input className="input pl-9" type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Find an employee" aria-label="Find an employee in this list" />
                </div>
                <p className="text-[13px] text-muted">An employee with no entry has full attendance. Paid leave does not reduce pay.</p>
              </div>

              {save.error && Object.keys(problems).length === 0 ? (
                <div className="border-b border-line p-4 sm:px-5">
                  <Alert tone="danger">{save.error.message}</Alert>
                </div>
              ) : null}

              <TableFrame label="Attendance">
                <table className="tbl tbl-compact">
                  <thead>
                    <tr>
                      <th scope="col">Employee</th>
                      <th scope="col" className="num">
                        Employed days
                      </th>
                      <th scope="col">Paid leave</th>
                      <th scope="col">Unpaid leave</th>
                      <th scope="col">Absent</th>
                      <th scope="col" className="num">
                        Loss of pay
                      </th>
                      <th scope="col">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-muted">
                          {data.entries.length === 0 ? 'Nobody was employed in this month.' : 'No employee matches this search.'}
                        </td>
                      </tr>
                    ) : null}
                    {rows.map((row) => {
                      const edit = edits[row.employeeId] ?? fromRow(row);
                      const unpaid = parseDays(edit.unpaid);
                      const absent = parseDays(edit.absent);
                      const lop = unpaid === null || absent === null ? null : unpaid + absent;
                      const problem = problems[row.employeeId];
                      const isChanged = changed.some((item) => item.employeeId === row.employeeId);
                      const field = (key: 'paid' | 'unpaid' | 'absent', label: string) =>
                        canEdit ? (
                          <input
                            className="input input-sm tnum w-20"
                            inputMode="decimal"
                            autoComplete="off"
                            value={edit[key]}
                            onChange={(event) => set(row, { [key]: event.target.value })}
                            aria-label={`${label} days of ${row.employeeName}`}
                            aria-invalid={parseDays(edit[key]) === null || problem ? true : undefined}
                          />
                        ) : (
                          <span className="tnum">{edit[key]}</span>
                        );
                      return (
                        <tr key={row.employeeId} className={isChanged ? '[&>td]:bg-accent-soft/60' : undefined}>
                          <td>
                            <span className="font-medium whitespace-nowrap">{row.employeeName}</span>
                            <span className="block text-xs whitespace-nowrap text-subtle">
                              <span className="tnum">{row.employeeCode}</span> · {row.departmentName}
                            </span>
                            <span className="mt-1 flex flex-wrap gap-1 empty:hidden">
                              {row.status === 'inactive' ? <Badge tone="warning">Inactive, not paid</Badge> : null}
                              {!row.hasStructure ? <Badge tone="warning">No salary structure</Badge> : null}
                              {row.employedDays < run.daysInMonth ? <Badge tone="info">{row.exitDate && row.exitDate.slice(0, 7) === run.period ? `Left on ${fmtDate(row.exitDate)}` : `Joined on ${fmtDate(row.joiningDate)}`}</Badge> : null}
                              {row.source === 'csv' ? <Badge>From CSV</Badge> : null}
                            </span>
                            {problem ? (
                              <span className="field-error block" role="alert">
                                {problem}
                              </span>
                            ) : null}
                          </td>
                          <td className="num">
                            {row.employedDays} / {run.daysInMonth}
                          </td>
                          <td>{field('paid', 'Paid leave')}</td>
                          <td>{field('unpaid', 'Unpaid leave')}</td>
                          <td>{field('absent', 'Absent')}</td>
                          <td className="num">{lop === null ? '—' : lop > 0 ? <span className="font-semibold text-warning">{fmtDays(lop)}</span> : '0'}</td>
                          <td>
                            {canEdit ? (
                              <input className="input input-sm min-w-40" value={edit.note} maxLength={200} onChange={(event) => set(row, { note: event.target.value })} aria-label={`Note for ${row.employeeName}`} />
                            ) : (
                              <span className="text-muted">{edit.note || '—'}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableFrame>

              {canEdit ? (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4 sm:px-5">
                  <p className="text-[13px] text-muted" aria-live="polite">
                    {dirty ? `${changed.length === 1 ? '1 employee has' : `${changed.length} employees have`} unsaved changes.` : 'No unsaved changes.'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      disabled={!dirty || save.busy}
                      onClick={() => {
                        setEdits({});
                        setProblems({});
                        save.clear();
                      }}
                    >
                      Discard changes
                    </Button>
                    <Button variant="primary" icon={Save} busy={save.busy} disabled={!dirty} onClick={() => void save.run()}>
                      Save attendance
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        }}
      </Loadable>

      {canEdit ? <CsvImport base={base} blocked={dirty} onImported={onChanged} /> : null}
    </div>
  );
}

function ImportRows({ rows }: { rows: AttendanceImportRow[] }) {
  const days = (value: number | null): string => (value === null ? '—' : fmtDays(value));
  return (
    <TableFrame label="Rows of the CSV file" className="rounded-lg border border-line">
      <table className="tbl tbl-compact">
        <thead>
          <tr>
            <th scope="col" className="num">
              Line
            </th>
            <th scope="col">Employee</th>
            <th scope="col" className="num">
              Paid leave
            </th>
            <th scope="col" className="num">
              Unpaid leave
            </th>
            <th scope="col" className="num">
              Absent
            </th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.line}>
              <td className="num">{row.line}</td>
              <td>
                <span className="tnum font-medium">{row.employeeCode || '(no code)'}</span>
                {row.employeeName ? <span className="text-muted"> {row.employeeName}</span> : null}
              </td>
              <td className="num">{days(row.paidLeaveDays)}</td>
              <td className="num">{days(row.unpaidLeaveDays)}</td>
              <td className="num">{days(row.absentDays)}</td>
              <td>
                {row.errors.length === 0 ? (
                  <Badge tone="success">Ready</Badge>
                ) : (
                  <ul className="space-y-0.5 text-danger">
                    {row.errors.map((message, index) => (
                      <li key={index}>{message}</li>
                    ))}
                  </ul>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableFrame>
  );
}

function CsvImport({ base, blocked, onImported }: { base: string; blocked: boolean; onImported: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [checked, setChecked] = useState<AttendanceImportResponse | null>(null);

  const run = useAction(async (dryRun: boolean) => {
    if (!file) return;
    try {
      const result = await api.post<AttendanceImportResponse>(`${base}/attendance/import`, { csv: file.text, dryRun }, { repeatable: dryRun });
      if (dryRun) {
        setChecked(result);
        return;
      }
      toast.success(`Imported attendance from ${file.name}: ${result.validRows === 1 ? '1 row' : `${result.validRows} rows`}.`);
      reset();
      onImported();
    } catch (error) {
      const failure = error as ApiError;
      // The import found problems after a clean check (the data changed in between): show them.
      const rows = (failure.details as { rows?: AttendanceImportRow[] } | undefined)?.rows;
      if (failure.code === 'import_has_errors' && rows) {
        setChecked({ dryRun: true, applied: false, totalRows: rows.length, validRows: 0, errorRows: rows.length, rows, run: null });
      }
      throw error;
    }
  });

  function reset(): void {
    setFile(null);
    setChecked(null);
    setFileProblem(null);
    run.clear();
    if (input.current) input.current.value = '';
  }

  async function choose(chosen: File | undefined): Promise<void> {
    setChecked(null);
    setFileProblem(null);
    run.clear();
    setFile(null);
    if (!chosen) return;
    let text = '';
    try {
      text = await chosen.text();
    } catch {
      setFileProblem(`${chosen.name} could not be read. Choose the file again.`);
      return;
    }
    if (text.trim() === '') setFileProblem(`${chosen.name} is empty.`);
    else if (text.length > MAX_CSV) setFileProblem(`${chosen.name} is too large. A CSV file can be at most 200 KB (about 2,000 rows).`);
    else if (text.includes('\u0000')) setFileProblem(`${chosen.name} is not a CSV file. In a spreadsheet, choose "Save as" and the CSV format.`);
    else setFile({ name: chosen.name, text });
  }

  const clean = checked !== null && checked.errorRows === 0 && checked.validRows > 0;

  return (
    <Card title="Import from a CSV file" description="For many employees at once. The file is checked first; nothing is saved until every row is correct.">
      <div className="space-y-4">
        <ol className="list-decimal space-y-1 pl-5 text-[13px] text-muted">
          <li>Download the template. It lists everyone employed in this month with the attendance saved so far.</li>
          <li>Fill in the days in a spreadsheet and save it as CSV. Columns: employee_code, paid_leave_days, unpaid_leave_days, absent_days, note.</li>
          <li>Choose the file and check it. Each row with a problem says what is wrong.</li>
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <DownloadButton path={`${base}/attendance/template`}>Download template</DownloadButton>
          <input ref={input} type="file" accept=".csv,text/csv,text/plain" className="sr-only" id="attendance-csv" onChange={(event) => {
              const chosen = event.target.files?.[0];
              // Cleared at once: a browser reports nothing when the same file is chosen twice in a row,
              // which is exactly what happens after a file was corrected and saved under the same name.
              event.target.value = '';
              void choose(chosen);
            }}
          />
          <label htmlFor="attendance-csv" className="btn btn-secondary focus-within:outline-2 has-[:focus-visible]:outline-2">
            <Upload className="size-4" aria-hidden />
            {file ? 'Choose another file' : 'Choose CSV file'}
          </label>
          {file ? <span className="text-[13px] break-all text-muted">{file.name}</span> : null}
        </div>

        {fileProblem ? <Alert tone="danger">{fileProblem}</Alert> : null}
        {blocked && file ? <Alert tone="warning">Save or discard the attendance changes above before importing a file.</Alert> : null}
        {run.error && !(run.error.code === 'import_has_errors' && checked) ? <Alert tone="danger">{run.error.message}</Alert> : null}

        {file && !checked ? (
          <Button variant="primary" busy={run.busy} disabled={blocked} onClick={() => void run.run(true)}>
            Check file
          </Button>
        ) : null}

        {checked ? (
          <div className="space-y-3" aria-live="polite">
            <Alert tone={clean ? 'success' : 'danger'} title={clean ? 'The file is ready to import' : 'The file has problems, so nothing was imported'}>
              {checked.totalRows === 1 ? '1 row' : `${checked.totalRows} rows`} checked: {checked.validRows} ready, {checked.errorRows} with a problem.
              {clean ? '' : ' Correct the file, then choose it again.'}
            </Alert>
            <ImportRows rows={checked.rows} />
            <div className="flex flex-wrap gap-2">
              {clean ? (
                <Button variant="primary" busy={run.busy} disabled={blocked} onClick={() => void run.run(false)}>
                  Import {checked.validRows === 1 ? '1 row' : `${checked.validRows} rows`}
                </Button>
              ) : null}
              <Button onClick={reset} disabled={run.busy}>
                {clean ? 'Cancel' : 'Clear'}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Card>
  );
}