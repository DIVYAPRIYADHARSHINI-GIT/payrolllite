import { ArrowDown, ArrowUp, ArrowUpDown, Search, UserPlus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { EmployeeFormDialog } from '../components/EmployeeForm.tsx';
import { Button, EmployeeStatusBadge, EmptyState, Loadable, PageHeader, Pagination, TableFrame } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtDate, inr } from '../lib/format.ts';
import { useDebounced, useLoad, useTitle } from '../lib/hooks.ts';
import { useUser } from '../lib/session.tsx';
import type { DepartmentDto, EmployeeListResponse } from '../types.ts';

type SortKey = 'code' | 'name' | 'joiningDate' | 'department';
const SORTS: readonly SortKey[] = ['code', 'name', 'joiningDate', 'department'];
const PAGE_SIZE = 25;

export default function Employees() {
  useTitle('Employees');
  const user = useUser();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);

  // The filters live in the address, so Back and a shared link show the same list.
  const search = params.get('q') ?? '';
  const departmentId = params.get('department') ?? '';
  const status = params.get('status') ?? '';
  const sort: SortKey = SORTS.find((key) => key === params.get('sort')) ?? 'code';
  const order = params.get('order') === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, Number(params.get('page')) || 1);

  function update(changes: Record<string, string | null>): void {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  }

  const [text, setText] = useState(search);
  const settled = useDebounced(text.trim(), 300);
  useEffect(() => setText(search), [search]);
  useEffect(() => {
    if (settled !== search) update({ q: settled, page: null });
    // Runs when the typed text settles; `search` and `update` are read, not watched.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  const departments = useLoad((signal) => api.get<{ departments: DepartmentDto[] }>('/departments', undefined, signal), []);
  const list = useLoad(
    (signal) => api.get<EmployeeListResponse>('/employees', { search, departmentId, status, sort, order, page, pageSize: PAGE_SIZE }, signal),
    [search, departmentId, status, sort, order, page],
  );

  const filtered = search !== '' || departmentId !== '' || status !== '';

  function header(key: SortKey, label: string) {
    const active = sort === key;
    const Icon = !active ? ArrowUpDown : order === 'asc' ? ArrowUp : ArrowDown;
    return (
      <th scope="col" aria-sort={active ? (order === 'asc' ? 'ascending' : 'descending') : undefined}>
        <button type="button" className="-mx-1 flex items-center gap-1 rounded px-1 font-semibold hover:text-ink" onClick={() => update({ sort: key, order: active && order === 'asc' ? 'desc' : 'asc', page: null })}>
          {label}
          <Icon className={active ? 'size-3.5 text-accent' : 'size-3.5 text-subtle'} aria-hidden />
        </button>
      </th>
    );
  }

  return (
    <>
      <PageHeader
        title="Employees"
        description="Everyone on the payroll, with their department, status and current monthly gross pay."
        actions={
          user.role === 'hr_admin' ? (
            <Button variant="primary" icon={UserPlus} onClick={() => setAdding(true)}>
              Add employee
            </Button>
          ) : null
        }
      />

      <div className="card">
        <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] sm:px-5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
            <input className="input pl-9" type="search" value={text} onChange={(event) => setText(event.target.value)} placeholder="Search by name, code, email or designation" aria-label="Search employees" maxLength={80} />
          </div>
          <select className="input" value={departmentId} onChange={(event) => update({ department: event.target.value, page: null })} aria-label="Department">
            <option value="">All departments</option>
            {(departments.data?.departments ?? []).map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </select>
          <select className="input" value={status} onChange={(event) => update({ status: event.target.value, page: null })} aria-label="Status">
            <option value="">Every status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="exited">Exited</option>
          </select>
        </div>

        <Loadable state={list} rows={8}>
          {(data) =>
            data.employees.length === 0 ? (
              <EmptyState
                icon={Users}
                title={filtered ? 'No employee matches these filters' : 'No employees yet'}
                action={
                  filtered ? (
                    <Button
                      onClick={() => {
                        setText('');
                        update({ q: null, department: null, status: null, page: null });
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : undefined
                }
              >
                {filtered ? 'Try a different search, department or status.' : 'Add the first employee to get started.'}
              </EmptyState>
            ) : (
              <>
                <TableFrame label="Employees">
                  <table className="tbl">
                    <thead>
                      <tr>
                        {header('code', 'Code')}
                        {header('name', 'Employee')}
                        {header('department', 'Department')}
                        <th scope="col">Designation</th>
                        {header('joiningDate', 'Joined')}
                        <th scope="col">Status</th>
                        <th scope="col" className="num">
                          Monthly gross
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.employees.map((employee) => (
                        <tr key={employee.id}>
                          <td className="tnum whitespace-nowrap">{employee.employeeCode}</td>
                          <td className="whitespace-nowrap">
                            <Link to={`/employees/${employee.id}`} className="link">
                              {employee.fullName}
                            </Link>
                            <span className="block text-xs text-subtle">{employee.workEmail}</span>
                          </td>
                          <td className="whitespace-nowrap">{employee.departmentName}</td>
                          <td className="whitespace-nowrap">{employee.designation}</td>
                          <td className="tnum whitespace-nowrap">{fmtDate(employee.joiningDate)}</td>
                          <td>
                            <EmployeeStatusBadge status={employee.status} />
                          </td>
                          <td className="num">{employee.monthlyGrossPaise === null ? <span className="text-subtle">No structure</span> : inr(employee.monthlyGrossPaise)}</td>
                        </tr>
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

      {adding ? (
        <EmployeeFormDialog
          employee={null}
          onClose={() => setAdding(false)}
          onSaved={(employee) => {
            setAdding(false);
            navigate(`/employees/${employee.id}`);
          }}
        />
      ) : null}
    </>
  );
}