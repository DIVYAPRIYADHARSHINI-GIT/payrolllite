// The small building blocks every screen uses: buttons, form fields, dialogs, badges, tables.
import { ArrowLeft, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Link } from 'react-router';
import type { ApiError } from '../lib/api.ts';
import { EMPLOYEE_STATUS_LABEL, REQUEST_STATUS_LABEL, RUN_STATUS_LABEL } from '../lib/format.ts';
import type { Loaded } from '../lib/hooks.ts';
import { toastStore } from '../lib/toast.ts';
import type { EmployeeStatus, RequestStatus, RunStatus } from '../types.ts';

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

// ---- buttons -------------------------------------------------------------------------------

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={cx('size-4 shrink-0 animate-spin', className)} aria-hidden />;
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
  /** Shows a spinner and blocks a second click while the action runs. */
  busy?: boolean;
  icon?: LucideIcon;
};

export function Button({ variant = 'secondary', size = 'md', busy = false, icon: Icon, children, className, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} className={cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', className)} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <Spinner /> : Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
      {children}
    </button>
  );
}

// ---- form fields ---------------------------------------------------------------------------

type FieldShell = { label: string; error?: string | null; hint?: ReactNode; optional?: boolean; className?: string };

function useField(error: string | null | undefined, hint: ReactNode) {
  const id = useId();
  const describedBy = [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined;
  return { id, describedBy };
}

function FieldFrame({ id, label, error, hint, optional, className, children }: FieldShell & { id: string; children: ReactNode }) {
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

export function TextField({ label, error, hint, optional, className, ...rest }: FieldShell & Omit<InputHTMLAttributes<HTMLInputElement>, 'className'>) {
  const { id, describedBy } = useField(error, hint);
  return (
    <FieldFrame id={id} label={label} error={error} hint={hint} optional={optional} className={className}>
      <input id={id} className="input" aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...rest} />
    </FieldFrame>
  );
}

export function SelectField({ label, error, hint, optional, className, children, ...rest }: FieldShell & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className'>) {
  const { id, describedBy } = useField(error, hint);
  return (
    <FieldFrame id={id} label={label} error={error} hint={hint} optional={optional} className={className}>
      <select id={id} className="input" aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...rest}>
        {children}
      </select>
    </FieldFrame>
  );
}

export function TextAreaField({ label, error, hint, optional, className, ...rest }: FieldShell & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'>) {
  const { id, describedBy } = useField(error, hint);
  return (
    <FieldFrame id={id} label={label} error={error} hint={hint} optional={optional} className={className}>
      <textarea id={id} className="input" aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...rest} />
    </FieldFrame>
  );
}

/** The problems of a failed save that no field on the form shows, so nothing the server said is lost. */
export function FormError({ error, shown = [] }: { error: ApiError | null; shown?: readonly string[] }) {
  if (!error) return null;
  const others = Object.entries(error.fields).filter(([key]) => !shown.includes(key));
  const onlyFieldProblems = Object.keys(error.fields).length > 0 && others.length === 0;
  if (onlyFieldProblems) {
    return <Alert tone="danger">Please correct the highlighted fields and try again.</Alert>;
  }
  return (
    <Alert tone="danger">
      {others.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-4">
          {others.map(([key, message]) => (
            <li key={key}>{message}</li>
          ))}
        </ul>
      ) : (
        error.message
      )}
    </Alert>
  );
}

// ---- notices -------------------------------------------------------------------------------

type Tone = 'info' | 'success' | 'warning' | 'danger';
const ALERT_ICON: Record<Tone, LucideIcon> = { info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleAlert };
const ALERT_TONE: Record<Tone, string> = {
  info: 'border-info/25 bg-info-soft text-info-ink',
  success: 'border-success/25 bg-success-soft text-success-ink',
  warning: 'border-warning/30 bg-warning-soft text-warning-ink',
  danger: 'border-danger/30 bg-danger-soft text-danger-ink',
};

export function Alert({ tone = 'info', title, children, action, className }: { tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  const Icon = ALERT_ICON[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : undefined} className={cx('flex items-start gap-3 rounded-lg border px-3.5 py-3 text-[13px] leading-relaxed', ALERT_TONE[tone], className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 break-words">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function Toasts() {
  const items = useSyncExternalStore(toastStore.subscribe, toastStore.get);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 p-4 sm:items-end" role="status" aria-live="polite">
      {items.map((item) => {
        const Icon = item.kind === 'success' ? CircleCheck : item.kind === 'error' ? CircleAlert : Info;
        const tone = item.kind === 'success' ? 'text-success' : item.kind === 'error' ? 'text-danger' : 'text-info';
        return (
          <div key={item.id} className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg border border-line bg-surface px-3.5 py-3 text-[13px] shadow-pop">
            <Icon className={cx('mt-0.5 size-4 shrink-0', tone)} aria-hidden />
            <p className="min-w-0 flex-1 break-words text-ink">{item.message}</p>
            <button type="button" className="-m-1 rounded p-1 text-subtle hover:text-ink" onClick={() => toastStore.dismiss(item.id)} aria-label="Dismiss message">
              <X className="size-4" aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}

// ---- dialogs -------------------------------------------------------------------------------

type ModalProps = {
  title: string;
  description?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  onClose: () => void;
  /** While true the dialog cannot be closed (an action is running). */
  busy?: boolean;
  /** When given, the body and footer form one <form>, so Enter submits. */
  onSubmit?: () => void;
  footer?: ReactNode;
  children: ReactNode;
};

/** A modal dialog built on the browser's <dialog>: focus stays inside, Escape closes, the page behind is inert. */
export function Modal({ title, description, size = 'md', onClose, busy = false, onSubmit, footer, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const body = (
    <>
      <div className="relative min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      {footer ? <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-sunken px-5 py-3">{footer}</footer> : null}
    </>
  );

  return (
    <dialog
      ref={ref}
      className="modal"
      data-size={size}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onMouseDown={(event) => {
        // A press on the dimmed area around the dialog (the dialog element itself) closes it.
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-3.5">
        <div className="min-w-0">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          {description ? <p className="mt-0.5 text-[13px] text-muted">{description}</p> : null}
        </div>
        <button type="button" className="icon-btn -mr-2 -mt-1 shrink-0" onClick={onClose} disabled={busy} aria-label="Close">
          <X className="size-4" aria-hidden />
        </button>
      </header>
      {onSubmit ? (
        <form
          className="flex min-h-0 flex-1 flex-col"
          noValidate
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (!busy) onSubmit();
          }}
        >
          {body}
        </form>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      )}
    </dialog>
  );
}

type ConfirmProps = {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  error?: ApiError | null;
  onConfirm: () => void;
  onClose: () => void;
};

export function ConfirmDialog({ title, children, confirmLabel, danger = false, busy = false, error, onConfirm, onClose }: ConfirmProps) {
  return (
    <Modal
      title={title}
      size="sm"
      onClose={onClose}
      busy={busy}
      onSubmit={onConfirm}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-muted">{children}</div>
      {error ? (
        <Alert tone="danger" className="mt-4">
          {error.message}
        </Alert>
      ) : null}
    </Modal>
  );
}

type ReasonProps = Omit<ConfirmProps, 'onConfirm'> & { reasonLabel?: string; placeholder?: string; onConfirm: (reason: string) => void };

/** A confirmation that needs a written reason (unlocking, sending back or reopening a payroll run). */
export function ReasonDialog({ title, children, confirmLabel, danger = false, busy = false, error, reasonLabel = 'Reason', placeholder, onConfirm, onClose }: ReasonProps) {
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  function submit(): void {
    const text = reason.trim();
    if (text.length < 5) {
      setProblem('Please give a reason of at least 5 characters.');
      return;
    }
    setProblem(null);
    onConfirm(text);
  }

  return (
    <Modal
      title={title}
      size="md"
      onClose={onClose}
      busy={busy}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-muted">{children}</div>
      <TextAreaField
        className="mt-4"
        label={reasonLabel}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        error={problem ?? error?.fields.reason}
        hint="The reason is saved in the run history and the audit log."
        placeholder={placeholder}
        maxLength={500}
        rows={3}
        required
        autoFocus
      />
      {error && !error.fields.reason ? (
        <Alert tone="danger" className="mt-4">
          {error.message}
        </Alert>
      ) : null}
    </Modal>
  );
}

// ---- badges --------------------------------------------------------------------------------

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

export function Badge({ tone = 'neutral', children, className }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  return <span className={cx('badge', `badge-${tone}`, className)}>{children}</span>;
}

const RUN_TONE: Record<RunStatus, BadgeTone> = { draft: 'neutral', preview: 'info', locked: 'warning', approved: 'accent', released: 'success' };
export const RunStatusBadge = ({ status }: { status: RunStatus }) => <Badge tone={RUN_TONE[status]}>{RUN_STATUS_LABEL[status]}</Badge>;

const EMPLOYEE_TONE: Record<EmployeeStatus, BadgeTone> = { active: 'success', inactive: 'warning', exited: 'neutral' };
export const EmployeeStatusBadge = ({ status }: { status: EmployeeStatus }) => <Badge tone={EMPLOYEE_TONE[status]}>{EMPLOYEE_STATUS_LABEL[status]}</Badge>;

const REQUEST_TONE: Record<RequestStatus, BadgeTone> = { open: 'warning', in_review: 'info', resolved: 'success', rejected: 'danger' };
export const RequestStatusBadge = ({ status }: { status: RequestStatus }) => <Badge tone={REQUEST_TONE[status]}>{REQUEST_STATUS_LABEL[status]}</Badge>;

// ---- page structure ------------------------------------------------------------------------

type PageHeaderProps = { title: string; description?: ReactNode; actions?: ReactNode; badge?: ReactNode; back?: { to: string; label: string } };

export function PageHeader({ title, description, actions, badge, back }: PageHeaderProps) {
  return (
    <div className="mb-6">
      {back ? (
        <Link to={back.to} className="mb-2 inline-flex items-center gap-1 rounded text-[13px] font-medium text-muted hover:text-ink">
          <ArrowLeft className="size-3.5" aria-hidden />
          {back.label}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
            {badge}
          </div>
          {description ? <p className="mt-1 max-w-3xl text-sm text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}

type CardProps = { title?: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean };

export function Card({ title, description, actions, children, className, padded = true }: CardProps) {
  return (
    <section className={cx('card', className)}>
      {title ? (
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{title}</h2>
            {description ? <p className="text-[13px] text-muted">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={padded ? 'p-4 sm:p-5' : undefined}>{children}</div>
    </section>
  );
}

/** One headline figure. The value wraps instead of being cut off on a narrow screen. */
export function Stat({ label, value, detail, icon: Icon }: { label: string; value: ReactNode; detail?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="card min-w-0 p-4 sm:p-5">
      {/* Room for a two-line label, so the figures of neighbouring cards line up. */}
      <div className="flex items-start justify-between gap-3 sm:min-h-10">
        <p className="text-[13px] font-medium text-muted">{label}</p>
        {Icon ? (
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-ink">
            <Icon className="size-4" aria-hidden />
          </span>
        ) : null}
      </div>
      <p className="tnum mt-2 break-words text-2xl font-semibold tracking-tight">{value}</p>
      {detail ? <div className="mt-1 text-[13px] text-muted">{detail}</div> : null}
    </div>
  );
}

/** `heading` makes the title the heading of the page, for screens that show nothing else. */
export function EmptyState({ icon: Icon, title, children, action, heading = false }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode; heading?: boolean }) {
  const Title = heading ? 'h1' : 'p';
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {Icon ? (
        <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-sunken text-subtle">
          <Icon className="size-5" aria-hidden />
        </span>
      ) : null}
      <Title className={heading ? 'text-base font-semibold' : 'text-sm font-semibold'}>{title}</Title>
      {children ? <div className="mt-1 max-w-md text-[13px] text-muted">{children}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  return (
    <div className="card">
      <EmptyState icon={CircleAlert} title={error.status === 404 ? 'Not found' : error.status === 403 ? 'No access' : 'This could not be loaded'} action={onRetry && error.status !== 404 && error.status !== 403 ? <Button onClick={onRetry}>Try again</Button> : undefined}>
        <p>{error.message}</p>
        {error.requestId && error.status >= 500 ? <p className="mt-1 text-subtle">Request id {error.requestId}</p> : null}
      </EmptyState>
    </div>
  );
}

export function LoadingBlock({ rows = 5, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div className="card space-y-3 p-5" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="skeleton h-5" style={{ width: `${92 - ((index * 13) % 40)}%` }} />
      ))}
    </div>
  );
}

/**
 * Shows a loading block, an error with a retry button, or the loaded data.
 * `header` is shown while there is no data, for screens whose own heading needs the data.
 */
export function Loadable<T>({ state, children, rows, header }: { state: Loaded<T>; children: (data: T) => ReactNode; rows?: number; header?: ReactNode }) {
  if (state.data !== null) {
    return (
      // Dims while newer data is fetched, but only when that takes longer than a moment.
      <div aria-busy={state.refreshing || undefined} className={cx('transition-opacity duration-150', state.refreshing && 'opacity-60 delay-200')}>
        {state.error ? (
          <Alert
            tone="warning"
            className="mb-4"
            action={
              <Button size="sm" onClick={state.reload}>
                Try again
              </Button>
            }
          >
            The latest data could not be loaded: {state.error.message}
          </Alert>
        ) : null}
        {children(state.data)}
      </div>
    );
  }
  return (
    <>
      {header}
      {state.error ? <ErrorState error={state.error} onRetry={state.reload} /> : <LoadingBlock rows={rows} />}
    </>
  );
}

/**
 * Wide tables scroll sideways inside this frame, so the page itself never does.
 *
 * `relative` matters: text that is hidden for screen readers only (.sr-only) is absolutely
 * positioned. Without a positioned frame it is placed relative to the page instead, escapes the
 * frame's clipping, and makes the whole page scroll sideways on a phone.
 */
export function TableFrame({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className={cx('relative overflow-x-auto', className)}>
      {children}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  if (total === 0) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-[13px] text-muted sm:px-5">
      <p className="tnum">
        Showing {first} to {last} of {total}
      </p>
      <div className="flex items-center gap-2">
        <Button size="sm" icon={ChevronLeft} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <span className="tnum whitespace-nowrap">
          Page {page} of {pages}
        </span>
        <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </div>
    </nav>
  );
}

/** A row of section buttons; the open one is marked for screen readers with aria-current. */
export function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: readonly { id: T; label: string; count?: number | null }[]; value: T; onChange: (id: T) => void }) {
  return (
    <nav aria-label={label} className="relative flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((tab) => {
        const current = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            aria-current={current ? 'page' : undefined}
            onClick={() => onChange(tab.id)}
            className={cx(
              '-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold whitespace-nowrap',
              current ? 'border-accent text-accent' : 'border-transparent text-muted hover:border-line-strong hover:text-ink',
            )}
          >
            {tab.label}
            {tab.count !== undefined && tab.count !== null ? <span className={cx('badge', current ? 'badge-accent' : 'badge-neutral')}>{tab.count}</span> : null}
          </button>
        );
      })}
    </nav>
  );
}

/** A label and its value, for read-only detail lists. `wide` gives a long value the whole row. */
export function Detail({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cx('min-w-0', wide && 'sm:col-span-2')}>
      <dt className="text-xs font-medium text-subtle">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  );
}