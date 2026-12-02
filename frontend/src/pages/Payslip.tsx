import { Printer } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router';
import { DownloadButton } from '../components/DownloadButton.tsx';
import { PayslipView } from '../components/PayslipView.tsx';
import { Button, Loadable, PageHeader } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useLoad, useTitle } from '../lib/hooks.ts';
import { useUser } from '../lib/session.tsx';
import type { PayslipDto } from '../types.ts';

export default function Payslip() {
  const { id } = useParams();
  const user = useUser();
  const location = useLocation();
  const state = useLoad((signal) => api.get<{ payslip: PayslipDto }>(`/payslips/${id}`, undefined, signal), [id]);
  const payslip = state.data?.payslip ?? null;
  useTitle(payslip ? `Payslip ${payslip.periodLabel}, ${payslip.employeeName}` : 'Payslip');

  // Opened from "My payslips", or by an employee: go back there. Otherwise back to the payroll run.
  const fromMine = user.role === 'employee' || (location.state as { from?: string } | null)?.from === 'my';

  return (
    <Loadable state={state} rows={10} header={<PageHeader back={fromMine ? { to: '/my/payslips', label: 'My payslips' } : { to: '/payroll', label: 'Payroll runs' }} title="Payslip" />}>
      {(data) => {
        const own = data.payslip.employeeId === user.employeeId;
        return (
          <>
            <div className="no-print">
              <PageHeader
                back={fromMine ? { to: '/my/payslips', label: 'My payslips' } : { to: `/payroll/${data.payslip.runId}?tab=payslips`, label: `${data.payslip.periodLabel} payroll` }}
                title={`Payslip, ${data.payslip.periodLabel}`}
                description={`${data.payslip.employeeName} · ${data.payslip.employeeCode}`}
                actions={
                  <>
                    <Button icon={Printer} onClick={() => window.print()}>
                      Print
                    </Button>
                    <DownloadButton path={`/payslips/${data.payslip.id}/pdf`} variant="primary">
                      Download PDF
                    </DownloadButton>
                  </>
                }
              />
            </div>
            <PayslipView payslip={data.payslip} />
            {own && data.payslip.isFinal ? (
              <p className="no-print mt-4 text-[13px] text-muted">
                Is something on this payslip not right?{' '}
                <Link to={`/my/requests?new=1&period=${data.payslip.period}`} className="link">
                  Raise a correction request
                </Link>
              </p>
            ) : null}
          </>
        );
      }}
    </Loadable>
  );
}