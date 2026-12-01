// SQL for the single row of company settings.
import type { RoundingMode } from '../../api.ts';
import { db } from '../pool.ts';

export type CompanyRow = {
  company_name: string;
  address: string;
  payslip_note: string;
  rounding: RoundingMode;
  updated_at: string | null;
};

export const companyRepo = {
  get(): Promise<CompanyRow | undefined> {
    return db.one<CompanyRow>('select company_name, address, payslip_note, rounding, updated_at from company_settings where id = 1');
  },

  async save(values: { companyName: string; address: string; payslipNote: string; rounding: RoundingMode; updatedBy: number | null; now: Date }): Promise<void> {
    await db.run(
      `insert into company_settings (id, company_name, address, payslip_note, rounding, updated_at, updated_by)
       values (1, $1, $2, $3, $4, $5, $6)
       on conflict (id) do update
         set company_name = excluded.company_name, address = excluded.address, payslip_note = excluded.payslip_note,
             rounding = excluded.rounding, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [values.companyName, values.address, values.payslipNote, values.rounding, values.now, values.updatedBy],
    );
  },
};
