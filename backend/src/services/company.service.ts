// Company settings: the name and address printed on payslips, and how amounts are rounded.
import type { CompanyDto, CompanyInput } from '../api.ts';
import { companyRepo, type CompanyRow } from '../db/repositories/company.repo.ts';
import { tx } from '../db/pool.ts';
import { actorId, type Svc } from '../types.ts';
import { diff, record } from './audit.service.ts';
import { companyDto } from './mappers.ts';

const DEFAULTS: CompanyRow = { company_name: 'Your Company', address: '', payslip_note: '', rounding: 'rupee', updated_at: null };

/** The settings row, or sensible defaults before anything has been saved. */
export async function getCompanyRow(): Promise<CompanyRow> {
  return (await companyRepo.get()) ?? DEFAULTS;
}

export async function getCompany(): Promise<CompanyDto> {
  return companyDto(await getCompanyRow());
}

export async function updateCompany(svc: Svc, input: CompanyInput): Promise<CompanyDto> {
  return tx(async () => {
    const before = await getCompanyRow();
    await companyRepo.save({ companyName: input.companyName, address: input.address, payslipNote: input.payslipNote, rounding: input.rounding, updatedBy: actorId(svc.actor), now: svc.now });
    const after = await getCompanyRow();
    const changes = diff(before, after, { company_name: 'Company name', address: 'Address', payslip_note: 'Payslip note', rounding: 'Rounding' });
    if (Object.keys(changes).length > 0) {
      await record(svc, { action: 'update', entityType: 'company', entityId: 1, entityLabel: after.company_name, summary: 'Updated the company settings', changes });
    }
    return companyDto(after);
  });
}
