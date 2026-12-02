import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { CompanyTab } from '../components/settings/CompanyTab.tsx';
import { ComponentsTab } from '../components/settings/ComponentsTab.tsx';
import { DepartmentsTab } from '../components/settings/DepartmentsTab.tsx';
import { LoginsTab } from '../components/settings/LoginsTab.tsx';
import { Alert, Button, Card, ConfirmDialog, PageHeader, Tabs } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useAction, useTitle } from '../lib/hooks.ts';
import { useSession, useUser } from '../lib/session.tsx';
import type { DemoResetResponse } from '../types.ts';

type TabId = 'company' | 'departments' | 'components' | 'logins' | 'demo';

function DemoTab() {
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<DemoResetResponse | null>(null);
  const reset = useAction(async () => {
    const result = await api.post<DemoResetResponse>('/demo/reset');
    setDone(result);
    setConfirming(false);
  });

  return (
    <Card title="Demo data" description="This site runs in demo mode with a fictional company.">
      <div className="max-w-2xl space-y-4 text-sm text-muted">
        <p>
          Resetting removes everything and loads the demo company again: about 25 fictional employees, three released payroll months and one month waiting for Finance. Use it after trying things out, so the next visitor starts from the same
          place.
        </p>
        {done ? (
          <Alert
            tone="success"
            title="The demo data was reset"
            action={
              <Button size="sm" onClick={() => window.location.assign('/dashboard')}>
                Open the dashboard
              </Button>
            }
          >
            Loaded {done.employees} employees, {done.runs} payroll runs and {done.payslips} payslips.
          </Alert>
        ) : (
          <Button
            icon={RotateCcw}
            onClick={() => {
              reset.clear();
              setConfirming(true);
            }}
          >
            Reset demo data
          </Button>
        )}
      </div>
      {confirming ? (
        <ConfirmDialog title="Reset the demo data?" confirmLabel="Reset demo data" danger busy={reset.busy} error={reset.error} onConfirm={() => void reset.run()} onClose={() => setConfirming(false)}>
          <p>Every employee, salary revision, payroll run, request and audit entry is removed, and the demo company is loaded again.</p>
          <p>Logins that were added by hand are removed too. If you are signed in with one of them, you will be signed out.</p>
          <p className="font-medium text-ink">This cannot be undone.</p>
        </ConfirmDialog>
      ) : null}
    </Card>
  );
}

export default function SettingsPage() {
  useTitle('Settings');
  const user = useUser();
  const { config } = useSession();
  const [params, setParams] = useSearchParams();
  const hr = user.role === 'hr_admin';

  const tabs: { id: TabId; label: string }[] = [
    { id: 'company', label: 'Company' },
    { id: 'departments', label: 'Departments' },
    { id: 'components', label: 'Salary components' },
  ];
  if (hr) tabs.push({ id: 'logins', label: 'Logins' });
  if (hr && config.demoMode) tabs.push({ id: 'demo', label: 'Demo data' });
  const tab: TabId = tabs.find((item) => item.id === params.get('tab'))?.id ?? 'company';

  return (
    <>
      <PageHeader title="Settings" description="Company details, departments, salary components and logins." />
      <div className="space-y-5">
        {hr ? null : <Alert tone="info">You can see these settings, but only an HR Admin can change them.</Alert>}
        <Tabs label="Settings sections" tabs={tabs} value={tab} onChange={(next) => setParams(next === 'company' ? {} : { tab: next }, { replace: true })} />
        {tab === 'company' ? <CompanyTab canEdit={hr} /> : null}
        {tab === 'departments' ? <DepartmentsTab canEdit={hr} /> : null}
        {tab === 'components' ? <ComponentsTab canEdit={hr} /> : null}
        {tab === 'logins' ? <LoginsTab /> : null}
        {tab === 'demo' ? <DemoTab /> : null}
      </div>
    </>
  );
}