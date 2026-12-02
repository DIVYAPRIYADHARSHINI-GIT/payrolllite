// One-time amounts added to a payroll run: bonus, arrears, reimbursement, loan or advance recovery.
import { HandCoins, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.ts';
import { ADJUSTMENT_KIND, ADJUSTMENT_LABEL, inr, parseRupees, rupeeText } from '../../lib/format.ts';
import { useAction, useLoad } from '../../lib/hooks.ts';
import { toast } from '../../lib/toast.ts';
import type { AdjustmentDto, AdjustmentsResponse, AdjustmentType, AttendanceResponse, RunDto } from '../../types.ts';
import { MoneyField } from '../fields.tsx';
import { Alert, Badge, Button, ConfirmDialog, EmptyState, FormError, Loadable, Modal, SelectField, TableFrame, TextField } from '../ui.tsx';

const KIND_TEXT = { earning: 'Added to gross pay', reimbursement: 'Paid on top of net pay', deduction: 'Deducted from pay' } as const;
const KIND_TONE = { earning: 'success', reimbursement: 'info', deduction: 'warning' } as const;

function AdjustmentDialog({ run, adjustment, onClose, onSaved }: { run: RunDto; adjustment: AdjustmentDto | null; onClose: () => void; onSaved: () => void }) {
  const base = `/payroll-runs/${run.id}`;
  // Everyone employed in this month: the people an adjustment can be for.
  const people = useLoad((signal) => api.get<AttendanceResponse>(`${base}/attendance`, undefined, signal), [run.id]);
  const [employeeId, setEmployeeId] = useState(adjustment ? String(adjustment.employeeId) : '');
  const [type, setType] = useState<AdjustmentType>(adjustment?.type ?? 'bonus');
  const [amount, setAmount] = useState(rupeeText(adjustment?.amountPaise));
  const [note, setNote] = useState(adjustment?.note ?? '');
  const [amountProblem, setAmountProblem] = useState<string | null>(null);

  const save = useAction(async (amountPaise: number) => {
    const body = { employeeId: employeeId ? Number(employeeId) : undefined, type, amountPaise, note };
    if (adjustment) await api.put(`${base}/adjustments/${adjustment.id}`, body);
    else await api.post(`${base}/adjustments`, body);
    toast.success(adjustment ? 'Adjustment saved.' : `Added ${ADJUSTMENT_LABEL[type].toLowerCase()} of ${inr(amountPaise)}.`);
    onSaved();
  });

  function submit(): void {
    const paise = parseRupees(amount);
    if (paise === null || paise <= 0) {
      setAmountProblem(amount.trim() === '' ? 'Enter the amount.' : 'Enter an amount above zero in rupees, for example 5000 or 1250.50.');
      return;
    }
    setAmountProblem(null);
    void save.run(paise);
  }

  const fields = save.error?.fields ?? {};
  const kind = ADJUSTMENT_KIND[type];

  return (
    <Modal
      title={adjustment ? 'Edit adjustment' : 'Add adjustment'}
      description={`${run.periodLabel} payroll`}
      onClose={onClose}
      busy={save.busy}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={save.busy}>
            {adjustment ? 'Save changes' : 'Add adjustment'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError error={save.error} shown={['employeeId', 'type', 'amountPaise', 'note']} />
        {people.error ? <Alert tone="danger">The employees could not be loaded: {people.error.message}</Alert> : null}
        <SelectField label="Employee" value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} error={fields.employeeId} disabled={people.loading} required>
          <option value="">{people.loading ? 'Loading…' : 'Choose an employee'}</option>
          {(people.data?.entries ?? []).map((person) => (
            <option key={person.employeeId} value={person.employeeId}>
              {person.employeeCode} {person.employeeName}
              {person.status === 'inactive' ? ' (inactive, not paid)' : !person.hasStructure ? ' (no salary structure)' : ''}
            </option>
          ))}
        </SelectField>
        <SelectField label="Type" value={type} onChange={(event) => setType(event.target.value as AdjustmentType)} error={fields.type} hint={`${KIND_TEXT[kind]}.`}>
          <optgroup label="Earnings">
            <option value="bonus">Bonus</option>
            <option value="arrears">Arrears</option>
            <option value="other_earning">Other earning</option>
          </optgroup>
          <optgroup label="Reimbursements">
            <option value="reimbursement">Reimbursement</option>
          </optgroup>
          <optgroup label="Deductions">
            <option value="loan_recovery">Loan recovery</option>
            <option value="advance_recovery">Advance recovery</option>
            <option value="other_deduction">Other deduction</option>
          </optgroup>
        </SelectField>
        <MoneyField label="Amount" value={amount} onChange={setAmount} error={amountProblem ?? fields.amountPaise} />
        <TextField label="Note" value={note} onChange={(event) => setNote(event.target.value)} error={fields.note} maxLength={200} hint="Printed on the payslip beside the amount." optional />
      </div>
    </Modal>
  );
}

export function AdjustmentsTab({ run, stamp, canEdit, onChanged }: { run: RunDto; stamp: number; canEdit: boolean; onChanged: () => void }) {
  const base = `/payroll-runs/${run.id}`;
  const state = useLoad((signal) => api.get<AdjustmentsResponse>(`${base}/adjustments`, undefined, signal), [run.id, stamp]);
  const [editing, setEditing] = useState<AdjustmentDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AdjustmentDto | null>(null);

  const remove = useAction(async (adjustment: AdjustmentDto) => {
    await api.del(`${base}/adjustments/${adjustment.id}`);
    toast.success('Adjustment removed.');
    setDeleting(null);
    onChanged();
  });

  return (
    <div className="space-y-4">
      {canEdit && run.status === 'preview' ? <Alert tone="info">Adding or changing an adjustment clears the current preview. The run goes back to Draft until you calculate it again.</Alert> : null}
      {!canEdit ? <Alert tone="info">{run.status === 'draft' || run.status === 'preview' ? 'Only HR can change adjustments.' : 'This run is locked, so adjustments can no longer be changed.'}</Alert> : null}

      <Loadable state={state} rows={5}>
        {(data) => (
          <div className="card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
              <p className="text-[13px] text-muted">One-time amounts for this month only. Recurring pay belongs in the salary structure.</p>
              {canEdit ? (
                <Button size="sm" variant="primary" icon={Plus} onClick={() => setEditing('new')}>
                  Add adjustment
                </Button>
              ) : null}
            </div>
            {data.adjustments.length === 0 ? (
              <EmptyState icon={HandCoins} title="No adjustments in this run">
                Bonuses, arrears, reimbursements and loan or advance recoveries for this month appear here.
              </EmptyState>
            ) : (
              <TableFrame label="Adjustments">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th scope="col">Employee</th>
                      <th scope="col">Type</th>
                      <th scope="col" className="num">
                        Amount
                      </th>
                      <th scope="col">Note</th>
                      <th scope="col">Added by</th>
                      {canEdit ? (
                        <th scope="col">
                          <span className="sr-only">Actions</span>
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {data.adjustments.map((adjustment) => {
                      const kind = ADJUSTMENT_KIND[adjustment.type];
                      return (
                        <tr key={adjustment.id}>
                          <td className="whitespace-nowrap">
                            <span className="font-medium">{adjustment.employeeName}</span>
                            <span className="tnum block text-xs text-subtle">{adjustment.employeeCode}</span>
                          </td>
                          <td>
                            <Badge tone={KIND_TONE[kind]}>{ADJUSTMENT_LABEL[adjustment.type]}</Badge>
                          </td>
                          <td className="num font-medium">
                            {kind === 'deduction' ? '−' : '+'}
                            {inr(adjustment.amountPaise)}
                          </td>
                          <td className="max-w-xs break-words text-muted">{adjustment.note || '—'}</td>
                          <td className="whitespace-nowrap text-muted">{adjustment.createdByName ?? '—'}</td>
                          {canEdit ? (
                            <td className="whitespace-nowrap text-right">
                              <button type="button" className="icon-btn" onClick={() => setEditing(adjustment)} aria-label={`Edit the ${ADJUSTMENT_LABEL[adjustment.type].toLowerCase()} of ${adjustment.employeeName}`} title="Edit">
                                <Pencil className="size-4" aria-hidden />
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                onClick={() => {
                                  remove.clear();
                                  setDeleting(adjustment);
                                }}
                                aria-label={`Remove the ${ADJUSTMENT_LABEL[adjustment.type].toLowerCase()} of ${adjustment.employeeName}`}
                                title="Remove"
                              >
                                <Trash2 className="size-4" aria-hidden />
                              </button>
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableFrame>
            )}
          </div>
        )}
      </Loadable>

      {editing ? (
        <AdjustmentDialog
          run={run}
          adjustment={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog title="Remove this adjustment?" confirmLabel="Remove" danger busy={remove.busy} error={remove.error} onConfirm={() => void remove.run(deleting)} onClose={() => setDeleting(null)}>
          <p>
            {ADJUSTMENT_LABEL[deleting.type]} of {inr(deleting.amountPaise)} for {deleting.employeeName}.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}