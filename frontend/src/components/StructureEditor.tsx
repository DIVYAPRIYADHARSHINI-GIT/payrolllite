// Adds a salary revision for an employee: the components, their rules, and the month it starts.
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type ApiError, toApiError } from '../lib/api.ts';
import { addMonths, currentPeriod, inr, monthRange, parsePercent, parseRupees, periodLabel, rupeeText } from '../lib/format.ts';
import { useAction, useLoad } from '../lib/hooks.ts';
import { toast } from '../lib/toast.ts';
import type { CalcType, EmployeeDto, PercentOf, SalaryComponentDto, SalaryStructureDto, StructureLineInput, StructurePreviewResponse } from '../types.ts';
import { Alert, Badge, Button, FormError, Modal, SelectField, Spinner, TextField } from './ui.tsx';

type Line = { componentId: number; calcType: CalcType; amount: string; percent: string; percentOf: PercentOf; cap: string };

const STARTER_CODES = ['BASIC', 'HRA', 'PF', 'PT'];

function fromComponent(component: SalaryComponentDto): Line {
  return {
    componentId: component.id,
    calcType: component.calcType,
    amount: rupeeText(component.defaultAmountPaise),
    percent: component.defaultPercentBp ? String(component.defaultPercentBp / 100) : '',
    percentOf: component.kind === 'earning' ? 'basic' : (component.percentOf ?? 'basic'),
    cap: rupeeText(component.defaultCapPaise),
  };
}

/** A line as the API wants it, or the reason it is not complete yet. */
function toInput(line: Line): StructureLineInput | string {
  if (line.calcType === 'fixed') {
    const amount = parseRupees(line.amount);
    if (amount === null) return line.amount.trim() === '' ? 'Enter the monthly amount.' : 'Enter an amount in rupees, for example 25000 or 1250.50.';
    return { componentId: line.componentId, calcType: 'fixed', amountPaise: amount };
  }
  const percent = parsePercent(line.percent);
  if (percent === null || percent === 0) return line.percent.trim() === '' ? 'Enter the percentage.' : 'Enter a percentage above 0, for example 40 or 12.5.';
  if (line.cap.trim() === '') return { componentId: line.componentId, calcType: 'percent', percentBp: percent, percentOf: line.percentOf };
  const cap = parseRupees(line.cap);
  if (cap === null) return 'The upper limit must be an amount in rupees, or empty for no limit.';
  return { componentId: line.componentId, calcType: 'percent', percentBp: percent, percentOf: line.percentOf, capPaise: cap };
}

type Props = { employee: EmployeeDto; latest: SalaryStructureDto | null; onClose: () => void; onSaved: () => void };

export function StructureEditorDialog({ employee, latest, onClose, onSaved }: Props) {
  const components = useLoad((signal) => api.get<{ components: SalaryComponentDto[] }>('/salary-components', undefined, signal), []);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);

  // A revision starts after the latest one; the server also checks it against locked payroll months.
  const now = currentPeriod();
  const earliest = latest ? addMonths(latest.effectiveFrom, 1) : addMonths(now, -24);
  const months = useMemo(() => monthRange(earliest, addMonths(earliest > now ? earliest : now, 12)), [earliest, now]);
  const [effectiveFrom, setEffectiveFrom] = useState(earliest > now ? earliest : now);

  const catalogue = components.data?.components ?? null;
  const byId = useMemo(() => new Map((catalogue ?? []).map((component) => [component.id, component])), [catalogue]);

  // Start from the latest revision, or from a small standard set for a first structure.
  useEffect(() => {
    if (lines !== null || catalogue === null) return;
    if (latest) {
      setLines(
        latest.lines.map((line) => ({
          componentId: line.componentId,
          calcType: line.calcType,
          amount: rupeeText(line.amountPaise),
          percent: line.percentBp ? String(line.percentBp / 100) : '',
          percentOf: line.percentOf ?? 'basic',
          cap: rupeeText(line.capPaise),
        })),
      );
    } else {
      setLines(catalogue.filter((component) => component.isActive && STARTER_CODES.includes(component.code)).map(fromComponent));
    }
  }, [lines, catalogue, latest]);

  const inputs = useMemo(() => (lines ?? []).map(toInput), [lines]);
  const complete = lines !== null && lines.length > 0 && inputs.every((input) => typeof input !== 'string');
  const payload = complete ? JSON.stringify(inputs) : null;

  // What the structure pays in a full month, worked out by the server a moment after typing stops.
  const [preview, setPreview] = useState<StructurePreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<ApiError | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const turn = useRef(0);
  useEffect(() => {
    turn.current += 1;
    const mine = turn.current;
    if (payload === null) {
      setPreview(null);
      setPreviewError(null);
      setPreviewing(false);
      return;
    }
    setPreviewing(true);
    const timer = window.setTimeout(() => {
      api.post<StructurePreviewResponse>('/salary-structures/preview', { lines: JSON.parse(payload) as StructureLineInput[] }, { repeatable: true }).then(
        (result) => {
          if (turn.current !== mine) return;
          setPreview(result);
          setPreviewError(null);
          setPreviewing(false);
        },
        (error: unknown) => {
          if (turn.current !== mine) return;
          setPreview(null);
          setPreviewError(toApiError(error));
          setPreviewing(false);
        },
      );
    }, 400);
    return () => window.clearTimeout(timer);
  }, [payload]);

  const save = useAction(async () => {
    const result = await api.post<{ structure: SalaryStructureDto }>(`/employees/${employee.id}/salary-structure`, { effectiveFrom, reason, lines: inputs });
    toast.success(`Salary revision ${result.structure.revisionNo} added for ${employee.fullName}, effective ${periodLabel(result.structure.effectiveFrom)}.`);
    onSaved();
  });

  function submit(): void {
    setTouched(true);
    if (!complete) return;
    void save.run();
  }

  const update = (index: number, patch: Partial<Line>): void => setLines((current) => (current ?? []).map((line, at) => (at === index ? { ...line, ...patch } : line)));
  const remove = (index: number): void => setLines((current) => (current ?? []).filter((_, at) => at !== index));
  const used = new Set((lines ?? []).map((line) => line.componentId));
  const available = (catalogue ?? []).filter((component) => component.isActive && !used.has(component.id));

  // Problems are shown beside the line they belong to: first what is missing, then what the server refused.
  const serverFields = { ...(previewError?.fields ?? {}), ...(save.error?.fields ?? {}) };
  const lineProblem = (index: number): string | null => {
    const input = inputs[index];
    if (typeof input === 'string') return touched || input.startsWith('Enter an amount') || input.startsWith('Enter a percentage above') || input.startsWith('The upper') ? input : null;
    return serverFields[`lines.${index}`] ?? null;
  };
  const amountOf = (componentId: number): number | null => preview?.lines.find((line) => line.componentId === componentId)?.monthlyPaise ?? null;
  const general = serverFields.lines ?? (previewError && Object.keys(previewError.fields).length === 0 ? previewError.message : null);

  return (
    <Modal
      title={latest ? 'Add salary revision' : 'Add salary structure'}
      description={`${employee.employeeCode} ${employee.fullName}. Earlier revisions are kept as history and are never changed.`}
      size="xl"
      onClose={onClose}
      busy={save.busy}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={save.busy} disabled={lines === null}>
            Save revision
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <FormError error={save.error} shown={['effectiveFrom', 'reason', 'lines', ...(lines ?? []).map((_, index) => `lines.${index}`)]} />
        {components.error ? <Alert tone="danger">The salary components could not be loaded: {components.error.message}</Alert> : null}

        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <SelectField label="Effective from" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} error={save.error?.fields.effectiveFrom} hint="Applies from the payroll of this month onwards.">
            {months.map((month) => (
              <option key={month} value={month}>
                {periodLabel(month)}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            error={save.error?.fields.reason}
            placeholder={latest ? 'For example: Annual appraisal' : 'For example: Joining salary'}
            hint="Shown in the revision history and the audit log."
            maxLength={200}
            required
          />
        </div>

        <div>
          <h3 className="mb-2 text-sm font-semibold">Components</h3>
          {lines === null ? (
            <p className="flex items-center gap-2 text-[13px] text-muted" role="status">
              <Spinner /> Loading the salary components…
            </p>
          ) : (
            <ul className="space-y-2.5">
              {lines.map((line, index) => {
                const component = byId.get(line.componentId);
                const name = component?.name ?? 'Component';
                const isBasic = component?.code === 'BASIC';
                const isEarning = component?.kind !== 'deduction';
                const problem = lineProblem(index);
                const amount = amountOf(line.componentId);
                return (
                  <li key={line.componentId} className="rounded-lg border border-line p-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">
                        {name}
                        <Badge tone={isEarning ? 'success' : 'warning'}>{isEarning ? 'Earning' : 'Deduction'}</Badge>
                      </p>
                      <div className="flex items-center gap-2">
                        <p className="tnum text-[13px] text-muted">{amount === null ? 'Full month: —' : `Full month: ${inr(amount)}`}</p>
                        {isBasic ? null : (
                          <button type="button" className="icon-btn" onClick={() => remove(index)} aria-label={`Remove ${name}`} title={`Remove ${name}`}>
                            <Trash2 className="size-4" aria-hidden />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="block min-w-0">
                        <span className="field-label">Rule</span>
                        <select className="input" value={line.calcType} disabled={isBasic} onChange={(event) => update(index, { calcType: event.target.value as CalcType })} aria-label={`${name}: rule`}>
                          <option value="fixed">Fixed amount</option>
                          <option value="percent">Percentage</option>
                        </select>
                      </label>
                      {line.calcType === 'fixed' ? (
                        <label className="block min-w-0">
                          <span className="field-label">Amount a month (₹)</span>
                          <input className="input tnum" inputMode="decimal" autoComplete="off" value={line.amount} onChange={(event) => update(index, { amount: event.target.value })} aria-label={`${name}: amount a month in rupees`} aria-invalid={problem ? true : undefined} />
                        </label>
                      ) : (
                        <>
                          <label className="block min-w-0">
                            <span className="field-label">Percentage (%)</span>
                            <input className="input tnum" inputMode="decimal" autoComplete="off" value={line.percent} onChange={(event) => update(index, { percent: event.target.value })} aria-label={`${name}: percentage`} aria-invalid={problem ? true : undefined} />
                          </label>
                          <label className="block min-w-0">
                            <span className="field-label">Of</span>
                            <select className="input" value={line.percentOf} disabled={isEarning} onChange={(event) => update(index, { percentOf: event.target.value as PercentOf })} aria-label={`${name}: percentage of`}>
                              <option value="basic">Basic earned</option>
                              {isEarning ? null : <option value="gross">Gross earnings</option>}
                            </select>
                          </label>
                          <label className="block min-w-0">
                            <span className="field-label">
                              Upper limit (₹) <span className="font-normal text-subtle">(optional)</span>
                            </span>
                            <input className="input tnum" inputMode="decimal" autoComplete="off" value={line.cap} onChange={(event) => update(index, { cap: event.target.value })} aria-label={`${name}: upper limit in rupees`} />
                          </label>
                        </>
                      )}
                    </div>
                    {line.calcType === 'fixed' && component ? <p className="field-hint">{component.prorate ? 'Reduced for unpaid days.' : 'Paid in full even when there are unpaid days.'}</p> : null}
                    {problem ? (
                      <p className="field-error" role="alert">
                        {problem}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          {available.length > 0 && lines !== null ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label htmlFor="add-component" className="flex items-center gap-1.5 text-[13px] font-semibold">
                <Plus className="size-4" aria-hidden />
                Add a component
              </label>
              <select
                id="add-component"
                className="input w-auto max-w-full"
                value=""
                onChange={(event) => {
                  const component = byId.get(Number(event.target.value));
                  if (component) setLines((current) => [...(current ?? []), fromComponent(component)]);
                }}
              >
                <option value="">Choose…</option>
                {available.map((component) => (
                  <option key={component.id} value={component.id}>
                    {component.name} ({component.kind})
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        {general ? <Alert tone="danger">{general}</Alert> : null}

        <div className="rounded-lg bg-sunken px-4 py-3" aria-live="polite">
          <p className="flex items-center gap-2 text-[13px] font-semibold">
            Full month, with no unpaid days
            {previewing ? <Spinner className="text-subtle" /> : null}
          </p>
          {preview ? (
            <dl className="tnum mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-[13px] text-muted">Gross pay</dt>
                <dd className="font-semibold">{inr(preview.monthly.grossPaise)}</dd>
              </div>
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-[13px] text-muted">Deductions</dt>
                <dd className="font-semibold">{inr(preview.monthly.deductionPaise)}</dd>
              </div>
              <div className="flex justify-between gap-3 sm:block">
                <dt className="text-[13px] text-muted">Net pay</dt>
                <dd className="font-semibold">{inr(preview.monthly.netPaise)}</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-1 text-[13px] text-muted">{previewing ? 'Calculating…' : 'Fill in every amount and percentage to see the monthly figures.'}</p>
          )}
        </div>
      </div>
    </Modal>
  );
}