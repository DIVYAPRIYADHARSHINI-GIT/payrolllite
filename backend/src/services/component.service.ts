// The catalogue of salary components (Basic, HRA, PF, ...). Each employee's structure picks from it.
import type { SalaryComponentDto } from '../api.ts';
import { tx } from '../db/pool.ts';
import { componentRepo, type ComponentRow, type ComponentValues } from '../db/repositories/component.repo.ts';
import { badRequest, conflict, notFound } from '../http/errors.ts';
import type { ComponentCreateBody, ComponentUpdateBody } from '../schemas.ts';
import type { Svc } from '../types.ts';
import { diff, record } from './audit.service.ts';
import { componentDto } from './mappers.ts';
import { BASIC_CODE, MAX_DEDUCTION_PERCENT_BP } from './payroll/calculator.ts';

/**
 * The built-in components, created when the catalogue is empty. Reports read Basic, HRA and
 * Special by these codes, and PF, professional tax and TDS by their statutory tag.
 */
export const STANDARD_COMPONENTS: ComponentValues[] = [
  { code: BASIC_CODE, name: 'Basic salary', kind: 'earning', calc_type: 'fixed', percent_of: null, default_percent_bp: null, default_amount_paise: null, default_cap_paise: null, prorate: true, statutory: null, display_order: 10 },
  { code: 'HRA', name: 'House rent allowance', kind: 'earning', calc_type: 'percent', percent_of: 'basic', default_percent_bp: 4000, default_amount_paise: null, default_cap_paise: null, prorate: false, statutory: null, display_order: 20 },
  { code: 'SPECIAL', name: 'Special allowance', kind: 'earning', calc_type: 'fixed', percent_of: null, default_percent_bp: null, default_amount_paise: null, default_cap_paise: null, prorate: true, statutory: null, display_order: 30 },
  { code: 'CONV', name: 'Conveyance allowance', kind: 'earning', calc_type: 'fixed', percent_of: null, default_percent_bp: null, default_amount_paise: 160_000, default_cap_paise: null, prorate: true, statutory: null, display_order: 40 },
  { code: 'MEDICAL', name: 'Medical allowance', kind: 'earning', calc_type: 'fixed', percent_of: null, default_percent_bp: null, default_amount_paise: 125_000, default_cap_paise: null, prorate: true, statutory: null, display_order: 50 },
  { code: 'OTHER_EARN', name: 'Other earnings', kind: 'earning', calc_type: 'fixed', percent_of: null, default_percent_bp: null, default_amount_paise: null, default_cap_paise: null, prorate: false, statutory: null, display_order: 60 },
  { code: 'PF', name: 'Provident fund (employee share)', kind: 'deduction', calc_type: 'percent', percent_of: 'basic', default_percent_bp: 1200, default_amount_paise: null, default_cap_paise: 180_000, prorate: false, statutory: 'pf', display_order: 10 },
  { code: 'PT', name: 'Professional tax', kind: 'deduction', calc_type: 'fixed', percent_of: null, default_percent_bp: null, default_amount_paise: 20_000, default_cap_paise: null, prorate: false, statutory: 'pt', display_order: 20 },
  { code: 'TDS', name: 'Income tax (TDS)', kind: 'deduction', calc_type: 'fixed', percent_of: null, default_percent_bp: null, default_amount_paise: null, default_cap_paise: null, prorate: false, statutory: 'tds', display_order: 30 },
  { code: 'OTHER_DED', name: 'Other deductions', kind: 'deduction', calc_type: 'fixed', percent_of: null, default_percent_bp: null, default_amount_paise: null, default_cap_paise: null, prorate: false, statutory: null, display_order: 40 },
];

/** Creates the built-in components that are missing. Returns how many were added. */
export async function ensureStandardComponents(now: Date): Promise<number> {
  return tx(async () => {
    const existing = new Set((await componentRepo.list()).map((component) => component.code));
    let added = 0;
    for (const component of STANDARD_COMPONENTS) {
      if (existing.has(component.code)) continue;
      await componentRepo.insert(component, true, now);
      added += 1;
    }
    return added;
  });
}

export async function listComponents(): Promise<SalaryComponentDto[]> {
  return (await componentRepo.list()).map(componentDto);
}

async function requireComponent(id: number): Promise<ComponentRow> {
  const component = await componentRepo.findById(id);
  if (!component) throw notFound('This salary component does not exist.');
  return component;
}

/** Checks a component's default rule and removes the parts that do not belong to its rule type. */
function checked(values: ComponentValues): ComponentValues {
  const fields: Record<string, string> = {};
  if (values.kind === 'earning' && values.statutory) fields.statutory = 'Only a deduction can be marked as PF, professional tax or TDS.';
  if (values.code === BASIC_CODE && (values.kind !== 'earning' || values.calc_type !== 'fixed')) {
    fields.calcType = 'Basic must be an earning with a fixed amount: the percentage components are calculated from it.';
  }

  let result: ComponentValues;
  if (values.calc_type === 'fixed') {
    result = { ...values, percent_of: null, default_percent_bp: null, default_cap_paise: null };
  } else {
    if (!values.percent_of) fields.percentOf = 'Choose what the percentage is taken of: Basic or gross earnings.';
    else if (values.kind === 'earning' && values.percent_of === 'gross') fields.percentOf = 'An earning can only be a percentage of Basic.';
    if (values.kind === 'deduction' && values.default_percent_bp != null && values.default_percent_bp > MAX_DEDUCTION_PERCENT_BP) {
      fields.defaultPercentBp = 'A deduction can be at most 100%.';
    }
    // "Reduced for unpaid days" belongs to fixed amounts; a percentage follows Basic by itself.
    result = { ...values, default_amount_paise: null, prorate: false };
  }

  const first = Object.values(fields)[0];
  if (first) throw badRequest(first, fields);
  return result;
}

export async function createComponent(svc: Svc, input: ComponentCreateBody): Promise<SalaryComponentDto> {
  const values = checked({
    code: input.code,
    name: input.name,
    kind: input.kind,
    calc_type: input.calcType,
    percent_of: input.percentOf ?? null,
    default_percent_bp: input.defaultPercentBp ?? null,
    default_amount_paise: input.defaultAmountPaise ?? null,
    default_cap_paise: input.defaultCapPaise ?? null,
    prorate: input.prorate,
    statutory: input.statutory ?? null,
    display_order: input.displayOrder ?? 100,
  });
  return tx(async () => {
    const id = await componentRepo.insert(values, false, svc.now);
    await record(svc, { action: 'create', entityType: 'salary_component', entityId: id, entityLabel: values.name, summary: `Added the salary component ${values.name} (${values.code})` });
    return componentDto(await requireComponent(id));
  });
}

export async function updateComponent(svc: Svc, id: number, patch: ComponentUpdateBody): Promise<SalaryComponentDto> {
  return tx(async () => {
    const before = await requireComponent(id);
    if (before.code === BASIC_CODE && patch.isActive === false) {
      throw conflict('Basic cannot be switched off: every salary structure needs it.', 'component_required');
    }
    const pick = <T>(value: T | undefined, current: T): T => (value === undefined ? current : value);
    const values = checked({
      code: before.code,
      name: patch.name ?? before.name,
      kind: before.kind,
      calc_type: patch.calcType ?? before.calc_type,
      percent_of: pick(patch.percentOf, before.percent_of),
      default_percent_bp: pick(patch.defaultPercentBp, before.default_percent_bp),
      default_amount_paise: pick(patch.defaultAmountPaise, before.default_amount_paise),
      default_cap_paise: pick(patch.defaultCapPaise, before.default_cap_paise),
      prorate: patch.prorate ?? before.prorate,
      statutory: before.statutory,
      display_order: patch.displayOrder ?? before.display_order,
    });
    await componentRepo.update(
      id,
      {
        name: values.name,
        calc_type: values.calc_type,
        percent_of: values.percent_of,
        default_percent_bp: values.default_percent_bp,
        default_amount_paise: values.default_amount_paise,
        default_cap_paise: values.default_cap_paise,
        prorate: values.prorate,
        display_order: values.display_order,
        is_active: patch.isActive,
      },
      svc.now,
    );
    const after = await requireComponent(id);
    const changes = diff(before, after, {
      name: 'Name',
      calc_type: 'Rule type',
      percent_of: 'Percentage base',
      default_percent_bp: 'Default percentage (basis points)',
      default_amount_paise: 'Default amount (paise)',
      default_cap_paise: 'Default upper limit (paise)',
      prorate: 'Reduced for unpaid days',
      display_order: 'Display order',
      is_active: 'In use',
    });
    if (Object.keys(changes).length > 0) {
      await record(svc, { action: 'update', entityType: 'salary_component', entityId: id, entityLabel: after.name, summary: `Updated the salary component ${after.name} (${after.code})`, changes });
    }
    return componentDto(after);
  });
}
