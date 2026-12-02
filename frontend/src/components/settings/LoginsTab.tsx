// Who can sign in, and with which role.
import { KeyRound, Pencil, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.ts';
import { fmtDateTime, ROLE_LABEL } from '../../lib/format.ts';
import { useAction, useLoad } from '../../lib/hooks.ts';
import { useSession, useUser } from '../../lib/session.tsx';
import { toast } from '../../lib/toast.ts';
import type { Role, UserAdminDto, UserListResponse } from '../../types.ts';
import { PasswordField } from '../fields.tsx';
import { Alert, Badge, Button, FormError, Loadable, Modal, SelectField, TableFrame, TextField } from '../ui.tsx';

type Option = { id: number; employeeCode: string; fullName: string };
type Data = { users: UserAdminDto[]; employees: Option[] };

const ROLE_HINT: Record<Role, string> = {
  hr_admin: 'Manages employees, salaries and payroll runs, and releases payslips.',
  finance: 'Reviews and approves payroll runs, and sees reports and the audit log.',
  employee: 'Sees only their own payslips and can raise correction requests.',
};
const PASSWORD_HINT = 'At least 8 characters, with a letter and a number. Pass it on to the person privately.';

function LoginDialog({ user, data, self, onClose, onSaved }: { user: UserAdminDto | null; data: Data; self: boolean; onClose: () => void; onSaved: () => void }) {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'employee');
  const [employeeId, setEmployeeId] = useState(user?.employeeId ? String(user.employeeId) : '');
  const [isActive, setIsActive] = useState(user?.isActive ?? true);
  const [password, setPassword] = useState('');

  // An employee record can have one login. Records that already have one are left out.
  const taken = new Set(data.users.filter((item) => item.employeeId !== null && item.id !== user?.id).map((item) => item.employeeId));
  const choices = data.employees.filter((employee) => !taken.has(employee.id));

  const save = useAction(async () => {
    const link = employeeId ? Number(employeeId) : null;
    if (user) await api.patch(`/users/${user.id}`, { fullName, role, employeeId: link, isActive });
    else await api.post('/users', { email, fullName, role, employeeId: link, password });
    toast.success(user ? `Saved the login of ${fullName}.` : `Added a login for ${fullName} with the role ${ROLE_LABEL[role]}.`);
    onSaved();
  });
  const fields = save.error?.fields ?? {};

  return (
    <Modal
      title={user ? `Edit the login of ${user.fullName}` : 'Add login'}
      description={user ? user.email : undefined}
      onClose={onClose}
      busy={save.busy}
      onSubmit={() => void save.run()}
      footer={
        <>
          <Button onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={save.busy}>
            {user ? 'Save changes' : 'Add login'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError error={save.error} shown={['email', 'fullName', 'role', 'employeeId', 'isActive', 'password']} />
        {user ? null : <TextField label="Email" type="email" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} error={fields.email} autoComplete="off" hint="Used to sign in. It cannot be changed later." required autoFocus />}
        <TextField label="Full name" value={fullName} onChange={(event) => setFullName(event.target.value)} error={fields.fullName} maxLength={80} autoComplete="off" required />
        <SelectField label="Role" value={role} onChange={(event) => setRole(event.target.value as Role)} error={fields.role} disabled={self} hint={self ? 'You cannot change your own role. Ask another HR Admin.' : ROLE_HINT[role]}>
          <option value="employee">Employee</option>
          <option value="finance">Finance</option>
          <option value="hr_admin">HR Admin</option>
        </SelectField>
        <SelectField
          label="Employee record"
          value={employeeId}
          onChange={(event) => setEmployeeId(event.target.value)}
          error={fields.employeeId}
          optional={role !== 'employee'}
          hint={role === 'employee' ? 'An Employee login shows the payslips of this record.' : 'Link their own record so they can also see their own payslips.'}
        >
          <option value="">{role === 'employee' ? 'Choose an employee' : 'Not linked'}</option>
          {choices.map((employee) => (
            <option key={employee.id} value={employee.id}>
              {employee.employeeCode} {employee.fullName}
            </option>
          ))}
        </SelectField>
        {user ? (
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" className="checkbox mt-0.5" checked={isActive} disabled={self} onChange={(event) => setIsActive(event.target.checked)} />
            <span>
              <span className="font-semibold">Can sign in</span>
              <span className="block text-[13px] text-muted">{self ? 'You cannot deactivate your own login.' : 'Untick to stop this person from signing in. Logins are never deleted, so the audit log stays complete.'}</span>
            </span>
          </label>
        ) : (
          <PasswordField label="First password" value={password} onChange={setPassword} error={fields.password} hint={PASSWORD_HINT} />
        )}
      </div>
    </Modal>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: UserAdminDto; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const reset = useAction(async () => {
    await api.post(`/users/${user.id}/reset-password`, { newPassword: password });
    toast.success(`Set a new password for ${user.fullName}. Their other sessions were signed out.`);
    onClose();
  });

  return (
    <Modal
      title={`Set a new password for ${user.fullName}`}
      description={user.email}
      size="sm"
      onClose={onClose}
      busy={reset.busy}
      onSubmit={() => void reset.run()}
      footer={
        <>
          <Button onClick={onClose} disabled={reset.busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={reset.busy}>
            Set password
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError error={reset.error} shown={['newPassword']} />
        <PasswordField label="New password" value={password} onChange={setPassword} error={reset.error?.fields.newPassword} hint={PASSWORD_HINT} />
      </div>
    </Modal>
  );
}

export function LoginsTab() {
  const me = useUser();
  const { config } = useSession();
  const state = useLoad(async (signal) => {
    const [users, employees] = await Promise.all([api.get<UserListResponse>('/users', undefined, signal), api.get<{ employees: Option[] }>('/employees/options', undefined, signal)]);
    return { users: users.users, employees: employees.employees } satisfies Data;
  }, []);
  const [editing, setEditing] = useState<UserAdminDto | 'new' | null>(null);
  const [resetting, setResetting] = useState<UserAdminDto | null>(null);

  return (
    <>
      <Loadable state={state} rows={6}>
        {(data) => (
          <div className="card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold">Logins</h2>
                <p className="text-[13px] text-muted">Everyone who can sign in to PayrollLite, with their role.</p>
              </div>
              <Button size="sm" variant="primary" icon={UserPlus} onClick={() => setEditing('new')}>
                Add login
              </Button>
            </div>
            {config.demoMode ? (
              <div className="border-b border-line p-4 sm:px-5">
                <Alert tone="info">The demo logins are shared, so they cannot be changed. Add your own login to try editing, deactivating or a password reset.</Alert>
              </div>
            ) : null}
            <TableFrame label="Logins">
              <table className="tbl">
                <thead>
                  <tr>
                    <th scope="col">Person</th>
                    <th scope="col">Role</th>
                    <th scope="col">Employee record</th>
                    <th scope="col">Status</th>
                    <th scope="col">Last sign-in</th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.users.map((user) => {
                    const locked = config.demoMode && user.isDemo;
                    return (
                      <tr key={user.id}>
                        <td className="whitespace-nowrap">
                          <span className="font-medium">{user.fullName}</span>
                          {user.id === me.id ? <span className="text-subtle"> (you)</span> : null}
                          <span className="block text-xs text-subtle">{user.email}</span>
                        </td>
                        <td className="whitespace-nowrap">
                          {ROLE_LABEL[user.role]}
                          {user.isDemo ? <Badge className="ml-2">Demo</Badge> : null}
                        </td>
                        <td className="whitespace-nowrap">{user.employeeCode ? `${user.employeeCode} ${user.employeeName ?? ''}` : <span className="text-subtle">Not linked</span>}</td>
                        <td>{user.isActive ? <Badge tone="success">Can sign in</Badge> : <Badge tone="danger">Deactivated</Badge>}</td>
                        <td className="tnum whitespace-nowrap text-muted">{user.lastLoginAt ? fmtDateTime(user.lastLoginAt) : 'Never'}</td>
                        <td className="whitespace-nowrap text-right">
                          {locked ? (
                            <span className="text-xs text-subtle">Shared demo login</span>
                          ) : (
                            <>
                              <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(user)} aria-label={`Edit the login of ${user.fullName}`}>
                                Edit
                              </Button>
                              {user.id === me.id ? null : (
                                <Button size="sm" variant="ghost" icon={KeyRound} onClick={() => setResetting(user)} aria-label={`Set a new password for ${user.fullName}`}>
                                  Password
                                </Button>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableFrame>
          </div>
        )}
      </Loadable>

      {editing && state.data ? (
        <LoginDialog
          user={editing === 'new' ? null : editing}
          data={state.data}
          self={editing !== 'new' && editing.id === me.id}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            state.reload();
          }}
        />
      ) : null}
      {resetting ? <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} /> : null}
    </>
  );
}