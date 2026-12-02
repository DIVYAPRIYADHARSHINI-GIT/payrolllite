// The catalogue of salary components (Basic, HRA, PF, ...) that salary structures are built from.
import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api.ts';
import { inr, parsePercent, parseRupees, percentText, rupeeText } from '../../lib/format.ts';
import { useAction, useLoad } from '../../lib/hooks.ts';
import { toast } from '../../lib/toast.ts';
import type { CalcType, ComponentKind, PercentOf, SalaryComponentDto, Statutory } from '../../types.ts';
import { MoneyField } from '../fields.tsx';
import { Badge, Button, FormError, Loadable, Modal, SelectField, TableFrame, TextField } from '../ui.tsx';

const STATUTORY_LABEL: Record<Statutory, string> = { pf: 'Provident fund', pt: 'Professional tax', tds: 'Income tax (TDS)' };

function ruleText(component: SalaryComponentDto): string {
  if (component.calcType === 'fixed') return component.defaultAmountPaise !== null ? `Fixed amount, usually ${inr(component.defaultAmountPaise)}` : 'Fixed amount, set per employee';
  const base = component.percentOf === 'gross' ? 'gross earnings' : 'Basic';
  const percent = component.defaultPercentBp !== null ? `${percentText(component.defaultPercentBp)} of ${base}` : `Percentage of ${base}`;
  return component.defaultCapPaise !== null ? `${percent}, up to ${inr(component.defaultCapPaise)}` : percent;
}

type Problems = Partial<Record<'percent' | 'amount' | 'cap' | 'displayOrder', string>>;

function ComponentDialog({ component, onClose, onSaved }: { component: SalaryComponentDto | null; onClose: () => void; onSaved: () => void }) {
  const [code, setCode] = useState(component?.code ?? '');
  const [name, setName] = useState(component?.name ?? '');
  const [kind, setKind] = useState<ComponentKind>(component?.kind ?? 'earning');
  const [statutory, setStatutory] = useState<'' | Statutory>(component?.statutory ?? '');
  const [calcType, setCalcType] = useState<CalcType>(component?.calcType ?? 'fixed');
  const [percentOf, setPercentOf] = useState<PercentOf>(component?.percentOf ?? 'basic');
  const [percent, setPercent] = useState(component?.defaultPercentBp ? String(component.defaultPercentBp / 100) : '');
  const [amount, setAmount] = useState(rupeeText(component?.defaultAmountPaise));
  const [cap, setCap] = useState(rupeeText(component?.defaultCapPaise));
  const [prorate, setProrate] = useState(component?.prorate ?? true);
  const [displayOrder, setDisplayOrder] = useState(String(component?.displayOrder ?? 100));
  const [isActive, setIsActive] = useState(component?.isActive ?? true);
  const [problems, setProblems] = useState<Problems>({});
  const isBasic = component?.code === 'BASIC';

  const save = useAction(async (body: Record<string, unknown>) => {
    if (component) await api.patch(`/salary-components/${component.id}`, { ...body, isActive });
    else await api.post('/salary-components', { ...body, code, kind, statutory: kind === 'deduction' && statutory ? statutory : null });
    toast.success(component ? `Saved ${name}.` : `Added the salary component ${name}.`);
    onSaved();
  });

  function submit(): void {
    const found: Problems = {};
    const percentBp = percent.trim() === '' ? null : parsePercent(percent);
    const amountPaise = amount.trim() === '' ? null : parseRupees(amount);
    const capPaise = cap.trim() === '' ? null : parseRupees(cap);
    const order = Number(displayOrder);
    if (calcType === 'percent' && percent.trim() !== '' && percentBp === null) found.percent = 'Enter a percentage, for example 40 or 12.5.';
    if (calcType === 'fixed' && amount.trim() !== '' && amountPaise === null) found.amount = 'Enter an amount in rupees, for example 1600 or 1250.50.';
    if (calcType === 'percent' && cap.trim() !== '' && capPaise === null) found.cap = 'Enter an amount in rupees, or leave it empty for no limit.';
    if (!Number.isInteger(order) || order < 1 || order > 999) found.displayOrder = 'Enter a whole number from 1 to 999.';
    setProblems(found);
    if (Object.keys(found).length > 0) return;

    const percentRule = calcType === 'percent';
    void save.run({
      name,
      calcType,
      percentOf: percentRule ? (kind === 'earning' ? 'basic' : percentOf) : null,
      defaultPercentBp: percentRule ? percentBp : null,
      defaultAmountPaise: percentRule ? null : amountPaise,
      defaultCapPaise: percentRule ? capPaise : null,
      prorate: percentRule ? false : prorate,
      displayOrder: order,
    });
  }

  const fields = save.error?.fields ?? {};

  return (
    <Modal
      title={component ? `Edit ${component.name}` : 'Add salary component'}
      description={component ? `Code ${component.code}. The code and kind of a component cannot be changed.` : 'A component becomes available in the salary structure editor.'}
      size="lg"
      onClose={onClose}
      busy={save.busy}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={save.busy}>
            {component ? 'Save changes' : 'Add component'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError error={save.error} shown={['code', 'name', 'kind', 'statutory', 'calcType', 'percentOf', 'defaultPercentBp', 'defaultAmountPaise', 'defaultCapPaise', 'prorate', 'displayOrder', 'isActive']} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Name" value={name} onChange={(event) => setName(event.target.value)} error={fields.name} maxLength={60} required autoFocus={!component} />
          {component ? null : (
            <TextField
              label="Code"
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              error={fields.code}
              maxLength={20}
              spellCheck={false}
              autoCapitalize="characters"
              hint="Capital letters, digits or underscores. For example SHIFT_ALLOW."
              required
            />
          )}
          {component ? null : (
            <SelectField label="Kind" value={kind} onChange={(event) => setKind(event.target.value as ComponentKind)} error={fields.kind}>
              <option value="earning">Earning</option>
              <option value="deduction">Deduction</option>
            </SelectField>
          )}
          {!component && kind === 'deduction' ? (
            <SelectField label="Statutory type" value={statutory} onChange={(event) => setStatutory(event.target.value as '' | Statutory)} error={fields.statutory} hint="Decides which column of the statutory report it is counted in." optional>
              <option value="">None</option>
              <option value="pf">Provident fund</option>
              <option value="pt">Professional tax</option>
              <option value="tds">Income tax (TDS)</option>
            </SelectField>
          ) : null}
          <SelectField label="Rule" value={calcType} onChange={(event) => setCalcType(event.target.value as CalcType)} error={fields.calcType} disabled={isBasic} hint={isBasic ? 'Basic is always a fixed amount: the percentages are calculated from it.' : undefined}>
            <option value="fixed">Fixed amount</option>
            <option value="percent">Percentage</option>
          </SelectField>
          {calcType === 'fixed' ? (
            <MoneyField label="Usual amount a month" value={amount} onChange={setAmount} error={problems.amount ?? fields.defaultAmountPaise} hint="Offered when the component is added to a structure." placeholder="" optional />
          ) : (
            <>
              <TextField label="Usual percentage (%)" inputMode="decimal" value={percent} onChange={(event) => setPercent(event.target.value)} error={problems.percent ?? fields.defaultPercentBp} autoComplete="off" optional />
              <SelectField label="Percentage of" value={kind === 'earning' ? 'basic' : percentOf} onChange={(event) => setPercentOf(event.target.value as PercentOf)} error={fields.percentOf} disabled={kind === 'earning'} hint={kind === 'earning' ? 'An earning can only be a percentage of Basic.' : undefined}>
                <option value="basic">Basic earned</option>
                <option value="gross">Gross earnings</option>
              </SelectField>
              <MoneyField label="Usual upper limit" value={cap} onChange={setCap} error={problems.cap ?? fields.defaultCapPaise} hint="Leave empty for no limit." placeholder="" optional />
            </>
          )}
          <TextField
            label="Position on the payslip"
            inputMode="numeric"
            value={displayOrder}
            onChange={(event) => setDisplayOrder(event.target.value)}
            error={problems.displayOrder ?? fields.displayOrder}
            hint="Lower numbers are listed first."
            autoComplete="off"
          />
        </div>
        {calcType === 'fixed' ? (
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" className="checkbox mt-0.5" checked={prorate} disabled={isBasic} onChange={(event) => setProrate(event.target.checked)} />
            <span>
              <span className="font-semibold">Reduce for unpaid days</span>
              <span className="block text-[13px] text-muted">{isBasic ? 'Basic is always reduced for loss-of-pay days.' : 'When ticked, loss-of-pay days reduce this amount in proportion. Otherwise it is paid in full.'}</span>
            </span>
          </label>
        ) : null}
        {component ? (
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" className="checkbox mt-0.5" checked={isActive} disabled={isBasic} onChange={(event) => setIsActive(event.target.checked)} />
            <span>
              <span className="font-semibold">In use</span>
              <span className="block text-[13px] text-muted">{isBasic ? 'Basic cannot be switched off: every salary structure needs it.' : 'A component that is switched off cannot be added to new salary revisions. Existing structures keep it.'}</span>
            </span>
          </label>
        ) : null}
      </div>
    </Modal>
  );
}

export function ComponentsTab({ canEdit }: { canEdit: boolean }) {
  const state = useLoad((signal) => api.get<{ components: SalaryComponentDto[] }>('/salary-components', undefined, signal), []);
  const [editing, setEditing] = useState<SalaryComponentDto | 'new' | null>(null);

  return (
    <>
      <Loadable state={state} rows={8}>
        {(data) => (
          <div className="card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold">Salary components</h2>
                <p className="text-[13px] text-muted">The earnings and deductions a salary structure can contain. Each employee's structure sets its own amount or percentage.</p>
              </div>
              {canEdit ? (
                <Button size="sm" variant="primary" icon={Plus} onClick={() => setEditing('new')}>
                  Add component
                </Button>
              ) : null}
            </div>
            <TableFrame label="Salary components">
              <table className="tbl">
                <thead>
                  <tr>
                    <th scope="col">Component</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Usual rule</th>
                    <th scope="col">Unpaid days</th>
                    <th scope="col">Status</th>
                    {canEdit ? (
                      <th scope="col">
                        <span className="sr-only">Actions</span>
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {data.components.map((component) => (
                    <tr key={component.id}>
                      <td className="whitespace-nowrap">
                        <span className="font-medium">{component.name}</span>
                        <span className="tnum block text-xs text-subtle">
                          {component.code}
                          {component.isSystem ? ' · built in' : ''}
                        </span>
                      </td>
                      <td>
                        <Badge tone={component.kind === 'earning' ? 'success' : 'warning'}>{component.kind === 'earning' ? 'Earning' : 'Deduction'}</Badge>
                        {component.statutory ? <span className="mt-0.5 block text-xs text-subtle">{STATUTORY_LABEL[component.statutory]}</span> : null}
                      </td>
                      <td className="whitespace-nowrap text-muted">{ruleText(component)}</td>
                      <td className="text-muted">{component.calcType === 'percent' ? 'Follows its base' : component.prorate ? 'Reduced' : 'Paid in full'}</td>
                      <td>{component.isActive ? <Badge tone="success">In use</Badge> : <Badge>Switched off</Badge>}</td>
                      {canEdit ? (
                        <td className="text-right">
                          <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(component)} aria-label={`Edit ${component.name}`}>
                            Edit
                          </Button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableFrame>
          </div>
        )}
      </Loadable>

      {editing ? (
        <ComponentDialog
          component={editing === 'new' ? null : editing}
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