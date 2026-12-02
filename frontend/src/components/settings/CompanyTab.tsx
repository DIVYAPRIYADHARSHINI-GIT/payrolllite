import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api.ts';
import { fmtDateTime } from '../../lib/format.ts';
import { useAction, useLoad } from '../../lib/hooks.ts';
import { toast } from '../../lib/toast.ts';
import type { CompanyDto, RoundingMode } from '../../types.ts';
import { Button, Card, FormError, Loadable, SelectField, TextAreaField, TextField } from '../ui.tsx';

function CompanyForm({ company, canEdit, onSaved }: { company: CompanyDto; canEdit: boolean; onSaved: (company: CompanyDto) => void }) {
  const [companyName, setCompanyName] = useState(company.companyName);
  const [address, setAddress] = useState(company.address);
  const [payslipNote, setPayslipNote] = useState(company.payslipNote);
  const [rounding, setRounding] = useState<RoundingMode>(company.rounding);

  const save = useAction(async () => {
    const result = await api.put<{ company: CompanyDto }>('/company', { companyName, address, payslipNote, rounding });
    toast.success('Company settings saved.');
    onSaved(result.company);
  });
  const fields = save.error?.fields ?? {};
  const changed = companyName !== company.companyName || address !== company.address || payslipNote !== company.payslipNote || rounding !== company.rounding;

  return (
    <Card title="Company" description="Printed at the top of every payslip and report.">
      <form
        className="max-w-2xl space-y-4"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save.run();
        }}
      >
        <FormError error={save.error} shown={['companyName', 'address', 'payslipNote', 'rounding']} />
        <TextField label="Company name" value={companyName} onChange={(event) => setCompanyName(event.target.value)} error={fields.companyName} maxLength={80} disabled={!canEdit} required />
        <TextAreaField label="Address" value={address} onChange={(event) => setAddress(event.target.value)} error={fields.address} maxLength={300} rows={3} disabled={!canEdit} optional />
        <TextAreaField
          label="Note at the foot of a payslip"
          value={payslipNote}
          onChange={(event) => setPayslipNote(event.target.value)}
          error={fields.payslipNote}
          maxLength={300}
          rows={2}
          disabled={!canEdit}
          hint="For example: This is a computer-generated payslip and needs no signature."
          optional
        />
        <SelectField
          label="Rounding of calculated amounts"
          value={rounding}
          onChange={(event) => setRounding(event.target.value as RoundingMode)}
          error={fields.rounding}
          disabled={!canEdit}
          hint="Applies to payroll calculated from now on. A preview that was calculated before the change has to be calculated again before it can be locked."
        >
          <option value="rupee">To the nearest rupee</option>
          <option value="paise">To the nearest paisa</option>
        </SelectField>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="primary" busy={save.busy} disabled={!changed}>
              Save changes
            </Button>
            {company.updatedAt ? <p className="text-xs text-subtle">Last saved {fmtDateTime(company.updatedAt)}</p> : null}
          </div>
        ) : null}
      </form>
    </Card>
  );
}

export function CompanyTab({ canEdit }: { canEdit: boolean }) {
  const state = useLoad((signal) => api.get<{ company: CompanyDto }>('/company', undefined, signal), []);
  return (
    <Loadable state={state} rows={5}>
      {(data) => <CompanyForm key={data.company.updatedAt ?? 'unsaved'} company={data.company} canEdit={canEdit} onSaved={(company) => state.setData({ company })} />}
    </Loadable>
  );
}