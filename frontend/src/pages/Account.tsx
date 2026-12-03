import { LogOut, Moon, Sun } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Card, Detail, FormError, PageHeader, TextField } from '../components/ui.tsx';
import { api, setSession } from '../lib/api.ts';
import { ROLE_LABEL } from '../lib/format.ts';
import { useAction, useTheme, useTitle } from '../lib/hooks.ts';
import { useSession, useUser } from '../lib/session.tsx';
import { toast } from '../lib/toast.ts';
import type { TokenResponse } from '../types.ts';

export default function Account() {
  useTitle('Account');
  const user = useUser();
  const { config, signOut } = useSession();
  const [theme, setTheme] = useTheme();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [mismatch, setMismatch] = useState<string | null>(null);
  const shared = config.demoMode && user.isDemo;

  const change = useAction(async () => {
    const result = await api.post<TokenResponse>('/auth/change-password', { currentPassword: current, newPassword: next });
    // The change ended every earlier session; this page carries on with the new one.
    setSession({ token: result.token, expiresAt: result.expiresAt });
    setCurrent('');
    setNext('');
    setAgain('');
    toast.success('Your password was changed. Other devices have been signed out.');
  });

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (next !== again) {
      setMismatch('The two new passwords are not the same.');
      return;
    }
    setMismatch(null);
    void change.run();
  }

  const fields = change.error?.fields ?? {};

  return (
    <>
      <PageHeader title="Account" description="Your login, password and display settings." />

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          <Card title="Your login">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">
              <Detail label="Name">{user.fullName}</Detail>
              <Detail label="Role">{ROLE_LABEL[user.role]}</Detail>
              <Detail label="Email">{user.email}</Detail>
              <Detail label="Employee code">{user.employeeCode ?? 'Not linked to an employee record'}</Detail>
            </dl>
            <div className="mt-4 border-t border-line pt-4">
              <Button icon={LogOut} onClick={() => signOut()}>
                Sign out
              </Button>
            </div>
          </Card>

          <Card title="Display" description="The choice is remembered in this browser.">
            <fieldset>
              <legend className="sr-only">Colour theme</legend>
              <div className="grid grid-cols-2 gap-3">
                {(['light', 'dark'] as const).map((option) => {
                  const Icon = option === 'light' ? Sun : Moon;
                  return (
                    <label key={option} className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm font-semibold has-[:focus-visible]:outline-2 ${theme === option ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-muted hover:bg-hover'}`}>
                      <input type="radio" name="theme" value={option} checked={theme === option} onChange={() => setTheme(option)} className="sr-only" />
                      <Icon className="size-4" aria-hidden />
                      {option === 'light' ? 'Light' : 'Dark'}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </Card>
        </div>

        <Card title="Change password" description="At least 8 characters, with a letter and a number.">
          {shared ? (
            <Alert tone="info">This is a shared demo login. It has no password: it is opened from the sign-in page with one click. An HR Admin can add your own login under Settings, Logins.</Alert>
          ) : (
            <form className="space-y-4" onSubmit={submit} noValidate>
              <FormError error={change.error} shown={['currentPassword', 'newPassword']} />
              {/* Lets a password manager attach the new password to the right account. */}
              <input type="text" name="username" autoComplete="username" value={user.email} readOnly hidden />
              <TextField label="Current password" type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} error={fields.currentPassword} required />
              <TextField label="New password" type="password" autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} error={fields.newPassword} required />
              <TextField label="New password, again" type="password" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} error={mismatch} required />
              <Button type="submit" variant="primary" busy={change.busy}>
                Change password
              </Button>
            </form>
          )}
        </Card>
      </div>
    </>
  );
}