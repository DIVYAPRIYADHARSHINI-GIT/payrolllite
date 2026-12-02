import { useState } from 'react';
import { api } from '../lib/api.ts';
import { useAction, useLoad } from '../lib/hooks.ts';
import { toast } from '../lib/toast.ts';
import type { DepartmentDto, EmployeeDto, EmployeeStatus, Gender } from '../types.ts';
import { Last4Field } from './fields.tsx';
import { Alert, Button, FormError, Modal, SelectField, TextField } from './ui.tsx';

type Form = {
  fullName: string;
  workEmail: string;
  phone: string;
  dateOfBirth: string;
  gender: '' | Gender;
  location: string;
  departmentId: string;
  designation: string;
  joiningDate: string;
  exitDate: string;
  status: EmployeeStatus;
  bankName: string;
  bankIfsc: string;
  bankAccountLast4: string;
  panLast4: string;
  uanLast4: string;
};

const SHOWN: readonly (keyof Form)[] = [
  'fullName',
  'workEmail',
  'phone',
  'dateOfBirth',
  'gender',
  'location',
  'departmentId',
  'designation',
  'joiningDate',
  'exitDate',
  'status',
  'bankName',
  'bankIfsc',
  'bankAccountLast4',
  'panLast4',
  'uanLast4',
];

function initial(employee: EmployeeDto | null): Form {
  return {
    fullName: employee?.fullName ?? '',
    workEmail: employee?.workEmail ?? '',
    phone: employee?.phone ?? '',
    dateOfBirth: employee?.dateOfBirth ?? '',
    gender: employee?.gender ?? '',
    location: employee?.location ?? '',
    departmentId: employee ? String(employee.departmentId) : '',
    designation: employee?.designation ?? '',
    joiningDate: employee?.joiningDate ?? '',
    exitDate: employee?.exitDate ?? '',
    status: employee?.status ?? 'active',
    bankName: employee?.bankName ?? '',
    bankIfsc: employee?.bankIfsc ?? '',
    bankAccountLast4: employee?.bankAccountLast4 ?? '',
    panLast4: employee?.panLast4 ?? '',
    uanLast4: employee?.uanLast4 ?? '',
  };
}

/** Add an employee, or edit one. Optional fields can be left empty. */
export function EmployeeFormDialog({ employee, onClose, onSaved }: { employee: EmployeeDto | null; onClose: () => void; onSaved: (employee: EmployeeDto) => void }) {
  const [form, setForm] = useState<Form>(() => initial(employee));
  const departments = useLoad((signal) => api.get<{ departments: DepartmentDto[] }>('/departments', undefined, signal), []);
  const set = <K extends keyof Form>(key: K, value: Form[K]): void => setForm((current) => ({ ...current, [key]: value }));

  const save = useAction(async () => {
    // An empty required field is left out, so the server answers "… is required" instead of a format message.
    const body = {
      fullName: form.fullName,
      workEmail: form.workEmail,
      phone: form.phone,
      dateOfBirth: form.dateOfBirth,
      gender: form.gender || null,
      location: form.location,
      departmentId: form.departmentId ? Number(form.departmentId) : undefined,
      designation: form.designation,
      joiningDate: form.joiningDate || undefined,
      exitDate: form.exitDate,
      status: form.status,
      bankName: form.bankName,
      bankIfsc: form.bankIfsc,
      bankAccountLast4: form.bankAccountLast4,
      panLast4: form.panLast4,
      uanLast4: form.uanLast4,
    };
    const result = employee ? await api.patch<{ employee: EmployeeDto }>(`/employees/${employee.id}`, body) : await api.post<{ employee: EmployeeDto }>('/employees', body);
    toast.success(employee ? `Saved the details of ${result.employee.fullName}.` : `Added ${result.employee.fullName} as ${result.employee.employeeCode}.`);
    onSaved(result.employee);
  });

  const problem = save.error?.fields ?? {};
  // The department an employee is in stays selectable even when it has been switched off since.
  const options = (departments.data?.departments ?? []).filter((department) => department.isActive || department.id === employee?.departmentId);

  return (
    <Modal
      title={employee ? `Edit ${employee.fullName}` : 'Add employee'}
      description={employee ? employee.employeeCode : 'The employee code is assigned automatically.'}
      size="lg"
      onClose={onClose}
      busy={save.busy}
      onSubmit={() => void save.run()}
      footer={
        <>
          <Button onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={save.busy}>
            {employee ? 'Save changes' : 'Add employee'}
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        <FormError error={save.error} shown={SHOWN} />
        {departments.error ? <Alert tone="danger">The departments could not be loaded: {departments.error.message}</Alert> : null}

        <fieldset>
          <legend className="mb-3 text-sm font-semibold">Personal details</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Full name" value={form.fullName} onChange={(event) => set('fullName', event.target.value)} error={problem.fullName} autoComplete="off" maxLength={80} required autoFocus={!employee} />
            <TextField label="Work email" type="email" inputMode="email" value={form.workEmail} onChange={(event) => set('workEmail', event.target.value)} error={problem.workEmail} autoComplete="off" required />
            <TextField label="Phone" type="tel" inputMode="tel" value={form.phone} onChange={(event) => set('phone', event.target.value)} error={problem.phone} autoComplete="off" optional />
            <TextField label="Date of birth" type="date" value={form.dateOfBirth} onChange={(event) => set('dateOfBirth', event.target.value)} error={problem.dateOfBirth} optional />
            <SelectField label="Gender" value={form.gender} onChange={(event) => set('gender', event.target.value as Form['gender'])} error={problem.gender} optional>
              <option value="">Not stated</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
              <option value="other">Other</option>
            </SelectField>
            <TextField label="Location" value={form.location} onChange={(event) => set('location', event.target.value)} error={problem.location} maxLength={60} optional />
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-3 text-sm font-semibold">Job</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Department" value={form.departmentId} onChange={(event) => set('departmentId', event.target.value)} error={problem.departmentId} disabled={departments.loading} required>
              <option value="">{departments.loading ? 'Loading…' : 'Choose a department'}</option>
              {options.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name}
                  {department.isActive ? '' : ' (switched off)'}
                </option>
              ))}
            </SelectField>
            <TextField label="Designation" value={form.designation} onChange={(event) => set('designation', event.target.value)} error={problem.designation} maxLength={80} required />
            <TextField label="Joining date" type="date" value={form.joiningDate} onChange={(event) => set('joiningDate', event.target.value)} error={problem.joiningDate} required />
            <SelectField
              label="Status"
              value={form.status}
              onChange={(event) => set('status', event.target.value as EmployeeStatus)}
              error={problem.status}
              hint={form.status === 'inactive' ? 'An inactive employee is not paid in payroll runs.' : form.status === 'exited' ? 'An exited employee is paid up to the exit date.' : undefined}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="exited">Exited</option>
            </SelectField>
            <TextField
              label="Exit date"
              type="date"
              value={form.exitDate}
              onChange={(event) => set('exitDate', event.target.value)}
              error={problem.exitDate}
              optional={form.status !== 'exited'}
              hint="The last working day. Needed when the status is Exited."
            />
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-1 text-sm font-semibold">Bank and identity</legend>
          <p className="mb-3 text-[13px] text-muted">For privacy, only the last 4 characters of each number can be entered and stored.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Bank name" value={form.bankName} onChange={(event) => set('bankName', event.target.value)} error={problem.bankName} maxLength={60} optional />
            <TextField
              label="IFSC code"
              value={form.bankIfsc}
              onChange={(event) => set('bankIfsc', event.target.value.toUpperCase())}
              error={problem.bankIfsc}
              maxLength={11}
              autoCapitalize="characters"
              spellCheck={false}
              hint="11 characters, for example HDFC0001234."
              optional
            />
            <Last4Field label="Account number, last 4 digits" value={form.bankAccountLast4} onChange={(value) => set('bankAccountLast4', value)} error={problem.bankAccountLast4} optional />
            <Last4Field label="PAN, last 4 characters" kind="alphanumeric" value={form.panLast4} onChange={(value) => set('panLast4', value)} error={problem.panLast4} optional />
            <Last4Field label="UAN, last 4 digits" value={form.uanLast4} onChange={(value) => set('uanLast4', value)} error={problem.uanLast4} optional />
          </div>
        </fieldset>
      </div>
    </Modal>
  );
}