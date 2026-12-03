import { Eye, EyeOff, FileText, ShieldCheck, Wallet } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router';
import { Brand, ThemeToggle } from '../components/AppShell.tsx';
import { Alert, Button, TextField } from '../components/ui.tsx';
import { useAction, useTitle } from '../lib/hooks.ts';
import { useSession } from '../lib/session.tsx';
import { mayOpen, preloadPath, warmUpHome } from '../routes.tsx';
import type { DemoLogin, Role } from '../types.ts';

const POINTS = [
  { icon: Wallet, title: 'Monthly payroll in five clear steps', text: 'Draft, preview, lock, Finance approval and release, with loss of pay and one-time adjustments calculated for you.' },
  { icon: FileText, title: 'Payslips and reports', text: 'PDF payslips, salary register, department cost, PF and professional tax summaries, with CSV and PDF export.' },
  { icon: ShieldCheck, title: 'Careful with private data', text: 'Role-based access, a full audit trail, and only the last 4 digits of any account number are ever stored.' },
];

export default function Login() {
  useTitle('Sign in');
  const { user, config, notice, signIn, signInDemo, clearNotice } = useSession();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [chosen, setChosen] = useState<Role | null>(null);
  const passwordId = useId();

  // While somebody reads this page, the first screen they will see is fetched in the background.
  const from = (location.state as { from?: string } | null)?.from;
  useEffect(() => {
    if (from) void preloadPath(from.split('?')[0] ?? '');
    const timer = window.setTimeout(warmUpHome, 600);
    return () => window.clearTimeout(timer);
  }, [from]);

  const login = useAction(async (address: string, secret: string) => {
    clearNotice();
    await signIn(address, secret);
  });
  // A demo account has no password: the server signs the visitor in as the account of the chosen role.
  const demoSignIn = useAction(async (role: Role) => {
    clearNotice();
    await signInDemo(role);
  });

  if (user) {
    // Back to the page that sent the person here, unless their role may not open it
    // (somebody else was signed in before): then to their own home page.
    const back = from && !from.startsWith('/login') && mayOpen(from.split('?')[0] ?? '', user.role) ? from : '/';
    return <Navigate to={back} replace />;
  }

  function submit(event: FormEvent): void {
    event.preventDefault();
    demoSignIn.clear();
    void login.run(email, password);
  }

  function enterDemo(demo: DemoLogin): void {
    login.clear();
    setChosen(demo.role);
    void demoSignIn.run(demo.role);
  }

  const fields = login.error?.fields ?? {};
  const fieldProblem = fields.email || fields.password;
  const failure = demoSignIn.error ?? (login.error && !fieldProblem ? login.error : null);

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="hidden flex-col justify-between bg-[#312e81] p-10 text-white lg:flex xl:p-14">
        <Brand className="[&>span]:text-white" />
        <div className="max-w-md">
          <h2 className="text-3xl leading-tight font-semibold tracking-tight">Payroll and payslips for the whole office, in one place.</h2>
          <ul className="mt-8 space-y-6">
            {POINTS.map((point) => (
              <li key={point.title} className="flex gap-3.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/10">
                  <point.icon className="size-4.5" aria-hidden />
                </span>
                <div>
                  <p className="font-semibold">{point.title}</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-indigo-100">{point.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-indigo-200">{config.companyName}</p>
      </aside>

      <main className="flex flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center justify-between">
          <Brand className="lg:invisible" />
          <ThemeToggle />
        </div>

        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-8">
          <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
          <p className="mt-1 text-sm text-muted">Use your work email. What you see depends on your role.</p>

          {notice ? (
            <Alert tone="info" className="mt-5">
              {notice}
            </Alert>
          ) : null}
          {failure ? (
            <Alert tone="danger" className="mt-5">
              {failure.message}
            </Alert>
          ) : null}

          <form className="mt-6 space-y-4" onSubmit={submit} noValidate>
            <TextField label="Email" type="email" autoComplete="username" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} error={fields.email} required />
            <div>
              <label htmlFor={passwordId} className="field-label">
                Password
              </label>
              <div className="relative">
                <input
                  id={passwordId}
                  className="input pr-11"
                  type={visible ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  aria-invalid={fields.password ? true : undefined}
                  aria-describedby={fields.password ? `${passwordId}-error` : undefined}
                  required
                />
                <button
                  type="button"
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-subtle hover:text-ink"
                  onClick={() => setVisible((value) => !value)}
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  aria-pressed={visible}
                >
                  {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
                </button>
              </div>
              {fields.password ? (
                <p id={`${passwordId}-error`} className="field-error">
                  {fields.password}
                </p>
              ) : null}
            </div>
            <Button type="submit" variant="primary" className="w-full" busy={login.busy} disabled={demoSignIn.busy}>
              Sign in
            </Button>
          </form>

          {config.demoMode && config.demoLogins.length > 0 ? (
            <section className="mt-8 rounded-xl border border-line bg-surface p-4" aria-labelledby="demo-title">
              <h2 id="demo-title" className="text-sm font-semibold">
                Demo logins
              </h2>
              <p className="mt-0.5 text-[13px] text-muted">One for each role, with no password to type. The company and the people are fictional.</p>
              <ul className="mt-3 space-y-2">
                {config.demoLogins.map((demo) => (
                  <li key={demo.role} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg bg-sunken px-3 py-2.5">
                    <div className="min-w-0 text-[13px]">
                      <p className="font-semibold">
                        {demo.label} <span className="font-normal text-muted">· {demo.name}</span>
                      </p>
                      <p className="break-all text-muted">{demo.email}</p>
                    </div>
                    <Button size="sm" onClick={() => enterDemo(demo)} busy={demoSignIn.busy && chosen === demo.role} disabled={login.busy || demoSignIn.busy}>
                      Sign in as {demo.label}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </main>
    </div>
  );
}