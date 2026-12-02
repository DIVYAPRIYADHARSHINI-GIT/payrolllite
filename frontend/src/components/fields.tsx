// Form fields with a payroll meaning: rupee amounts, percentages and "last four digits only".
import { Eye, EyeOff } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { cx } from './ui.tsx';

type Shell = { label: string; error?: string | null; hint?: ReactNode; optional?: boolean; className?: string; disabled?: boolean };

function Frame({ id, label, error, hint, optional, className, children }: Shell & { id: string; children: ReactNode }) {
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="field-label">
        {label}
        {optional ? <span className="font-normal text-subtle"> (optional)</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const describedBy = (id: string, error: unknown, hint: unknown): string | undefined => [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined;

/** A password that can be shown while typing, for an admin who has to pass it on to somebody. */
export function PasswordField({ value, onChange, autoComplete = 'new-password', ...shell }: Shell & { value: string; onChange: (value: string) => void; autoComplete?: string }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <Frame id={id} {...shell}>
      <div className="relative">
        <input
          id={id}
          className="input pr-11"
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          spellCheck={false}
          value={value}
          disabled={shell.disabled}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={shell.error ? true : undefined}
          aria-describedby={describedBy(id, shell.error, shell.hint)}
        />
        <button
          type="button"
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-subtle hover:text-ink"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
        >
          {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
    </Frame>
  );
}

/** An amount in rupees. The text is kept as typed; use parseRupees() to read it. */
export function MoneyField({ value, onChange, placeholder = '0', ...shell }: Shell & { value: string; onChange: (value: string) => void; placeholder?: string }) {
  const id = useId();
  return (
    <Frame id={id} {...shell}>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-subtle" aria-hidden>
          ₹
        </span>
        <input
          id={id}
          className="input tnum pl-7"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          disabled={shell.disabled}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={shell.error ? true : undefined}
          aria-describedby={describedBy(id, shell.error, shell.hint)}
        />
      </div>
    </Frame>
  );
}

/**
 * The last four characters of a bank account, PAN or UAN.
 * A longer value (a pasted full number) is refused instead of being cut, so a full number never
 * enters the form and the wrong four digits are never saved by accident.
 */
export function Last4Field({ value, onChange, kind = 'digits', ...shell }: Shell & { value: string; onChange: (value: string) => void; kind?: 'digits' | 'alphanumeric' }) {
  const id = useId();
  const [refused, setRefused] = useState<string | null>(null);
  const what = kind === 'digits' ? 'digits' : 'characters';
  const allowed = kind === 'digits' ? /^\d{0,4}$/ : /^[A-Za-z0-9]{0,4}$/;
  const error = refused ?? shell.error;

  return (
    <Frame id={id} {...shell} error={error} hint={shell.hint ?? `Only the last 4 ${what}. The full number is never stored.`}>
      <input
        id={id}
        className="input tnum"
        inputMode={kind === 'digits' ? 'numeric' : 'text'}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={kind === 'digits' ? '0000' : 'A1B2'}
        disabled={shell.disabled}
        onChange={(event) => {
          const next = event.target.value.trim();
          if (allowed.test(next)) {
            setRefused(null);
            onChange(kind === 'digits' ? next : next.toUpperCase());
          } else if (next.length > 4) {
            setRefused(`That is longer than 4 ${what}. Type only the last 4; full numbers are never stored.`);
          } else {
            setRefused(kind === 'digits' ? 'Use digits only.' : 'Use letters and digits only.');
          }
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, true)}
      />
    </Frame>
  );
}