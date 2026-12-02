import { Building2, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.ts';
import { useAction, useLoad } from '../../lib/hooks.ts';
import { toast } from '../../lib/toast.ts';
import type { DepartmentDto } from '../../types.ts';
import { Badge, Button, EmptyState, FormError, Loadable, Modal, TableFrame, TextField } from '../ui.tsx';

function DepartmentDialog({ department, onClose, onSaved }: { department: DepartmentDto | null; onClose: () => void; onSaved: () => void }) {
  const [code, setCode] = useState(department?.code ?? '');
  const [name, setName] = useState(department?.name ?? '');
  const [isActive, setIsActive] = useState(department?.isActive ?? true);

  const save = useAction(async () => {
    if (department) await api.patch(`/departments/${department.id}`, { code, name, isActive });
    else await api.post('/departments', { code, name });
    toast.success(department ? `Saved ${name}.` : `Added the department ${name}.`);
    onSaved();
  });
  const fields = save.error?.fields ?? {};

  return (
    <Modal
      title={department ? `Edit ${department.name}` : 'Add department'}
      size="sm"
      onClose={onClose}
      busy={save.busy}
      onSubmit={() => void save.run()}
      footer={
        <>
          <Button onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={save.busy}>
            {department ? 'Save changes' : 'Add department'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError error={save.error} shown={['code', 'name', 'isActive']} />
        <TextField label="Name" value={name} onChange={(event) => setName(event.target.value)} error={fields.name} maxLength={60} required autoFocus />
        <TextField
          label="Code"
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          error={fields.code}
          maxLength={8}
          spellCheck={false}
          autoCapitalize="characters"
          hint="2 to 8 capital letters or digits, starting with a letter. For example ENG."
          required
        />
        {department ? (
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" className="checkbox mt-0.5" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} />
            <span>
              <span className="font-semibold">In use</span>
              <span className="block text-[13px] text-muted">A department that is switched off cannot be chosen for employees. It cannot be switched off while it has active employees.</span>
            </span>
          </label>
        ) : null}
      </div>
    </Modal>
  );
}

export function DepartmentsTab({ canEdit }: { canEdit: boolean }) {
  const state = useLoad((signal) => api.get<{ departments: DepartmentDto[] }>('/departments', undefined, signal), []);
  const [editing, setEditing] = useState<DepartmentDto | 'new' | null>(null);

  return (
    <>
      <Loadable state={state} rows={5}>
        {(data) => (
          <div className="card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
              <div>
                <h2 className="text-sm font-semibold">Departments</h2>
                <p className="text-[13px] text-muted">Used on employee records, payslips and the department cost report.</p>
              </div>
              {canEdit ? (
                <Button size="sm" variant="primary" icon={Plus} onClick={() => setEditing('new')}>
                  Add department
                </Button>
              ) : null}
            </div>
            {data.departments.length === 0 ? (
              <EmptyState icon={Building2} title="No departments yet">
                Add a department before adding employees.
              </EmptyState>
            ) : (
              <TableFrame label="Departments">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th scope="col">Department</th>
                      <th scope="col">Code</th>
                      <th scope="col" className="num">
                        Active employees
                      </th>
                      <th scope="col" className="num">
                        All employees
                      </th>
                      <th scope="col">Status</th>
                      {canEdit ? (
                        <th scope="col">
                          <span className="sr-only">Actions</span>
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {data.departments.map((department) => (
                      <tr key={department.id}>
                        <td className="font-medium whitespace-nowrap">{department.name}</td>
                        <td className="tnum">{department.code}</td>
                        <td className="num">{department.activeCount}</td>
                        <td className="num">{department.employeeCount}</td>
                        <td>{department.isActive ? <Badge tone="success">In use</Badge> : <Badge>Switched off</Badge>}</td>
                        {canEdit ? (
                          <td className="text-right">
                            <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(department)} aria-label={`Edit ${department.name}`}>
                              Edit
                            </Button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableFrame>
            )}
          </div>
        )}
      </Loadable>

      {editing ? (
        <DepartmentDialog
          department={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            state.reload();
          }}
        />
      ) : null}
    </>
  );
}