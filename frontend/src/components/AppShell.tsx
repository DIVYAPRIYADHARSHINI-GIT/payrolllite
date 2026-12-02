// The frame around every signed-in screen: navigation, account, theme switch.
import { Banknote, BookOpen, ChartColumn, FileText, History, Inbox, LayoutDashboard, LogOut, Menu, MessageSquareWarning, Moon, Settings, Sun, UserRound, Users, Wallet, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { API_URL, serverStatus } from '../lib/api.ts';
import { ROLE_LABEL } from '../lib/format.ts';
import { useTheme } from '../lib/hooks.ts';
import { HR, STAFF, useSession, useUser } from '../lib/session.tsx';
import type { Role } from '../types.ts';
import { cx, Spinner } from './ui.tsx';

const EVERYONE: readonly Role[] = ['hr_admin', 'finance', 'employee'];

type NavItem = { to: string; label: string; icon: LucideIcon; roles: readonly Role[]; end?: boolean };

const NAV: { title: string; items: NavItem[] }[] = [
  {
    title: 'Payroll',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: STAFF },
      { to: '/payroll', label: 'Payroll runs', icon: Banknote, roles: STAFF },
      { to: '/employees', label: 'Employees', icon: Users, roles: STAFF },
      { to: '/reports', label: 'Reports', icon: ChartColumn, roles: STAFF },
    ],
  },
  {
    title: 'Administration',
    items: [
      { to: '/requests', label: 'Correction requests', icon: MessageSquareWarning, roles: HR },
      { to: '/audit', label: 'Audit log', icon: History, roles: STAFF },
      { to: '/settings', label: 'Settings', icon: Settings, roles: STAFF },
    ],
  },
  {
    title: 'My pay',
    items: [
      { to: '/my', label: 'Overview', icon: Wallet, roles: EVERYONE, end: true },
      { to: '/my/payslips', label: 'My payslips', icon: FileText, roles: EVERYONE },
      { to: '/my/requests', label: 'My requests', icon: Inbox, roles: EVERYONE },
    ],
  },
];

export function Brand({ className }: { className?: string }) {
  return (
    <span className={cx('flex items-center gap-2.5', className)}>
      <svg viewBox="0 0 32 32" className="size-8 shrink-0" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#4338ca" />
        <path d="M10 8.5h7.2a5.3 5.3 0 0 1 0 10.6H13.4V23.5H10z" fill="#fff" />
        <path d="M13.4 11.6v4.4h3.6a2.2 2.2 0 0 0 0-4.4z" fill="#4338ca" />
        <rect x="19.5" y="20.5" width="4" height="3" rx="1" fill="#a5b4fc" />
      </svg>
      <span className="text-base font-semibold tracking-tight">PayrollLite</span>
    </span>
  );
}

export function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button type="button" className={cx('icon-btn', className)} onClick={() => setTheme(next)} aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`}>
      {theme === 'dark' ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
    </button>
  );
}

/** Appears while a request is taking long, which is what a sleeping free-plan server looks like. */
export function ServerNotice() {
  const slow = useSyncExternalStore(serverStatus.subscribe, serverStatus.isSlow);
  if (!slow) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-3" role="status">
      <p className="pointer-events-auto flex max-w-xl items-start gap-2.5 rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[13px] shadow-pop">
        <Spinner className="mt-0.5 text-accent" />
        <span>
          <strong className="font-semibold">Waking up the server…</strong> It sleeps when nobody has used it for a while, so the first request can take up to a minute. This page carries on by itself.
        </span>
      </p>
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')).toUpperCase() || '?';
}

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const user = useUser();
  const { config, signOut } = useSession();
  const groups = NAV.map((group) => ({ ...group, items: group.items.filter((item) => item.roles.includes(user.role)) })).filter((group) => group.items.length > 0);

  return (
    <>
      <nav aria-label="Main" className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {groups.map((group) => (
          <div key={group.title}>
            <p className="px-2.5 pb-1.5 text-xs font-semibold text-subtle">{group.title}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cx('flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium', isActive ? 'bg-accent-soft text-accent-ink' : 'text-muted hover:bg-hover hover:text-ink')
                    }
                  >
                    <item.icon className="size-4 shrink-0" aria-hidden />
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div>
          <p className="px-2.5 pb-1.5 text-xs font-semibold text-subtle">Help</p>
          <a href={`${API_URL}/docs`} target="_blank" rel="noreferrer" className="flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-hover hover:text-ink">
            <BookOpen className="size-4 shrink-0" aria-hidden />
            API documentation
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </nav>

      <div className="border-t border-line p-3">
        {config.demoMode ? <p className="mb-2 rounded-md bg-sunken px-2.5 py-1.5 text-xs text-muted">Demo data: the company and the people are fictional.</p> : null}
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-ink" aria-hidden>
            {initials(user.fullName)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold" title={user.fullName}>
              {user.fullName}
            </p>
            <p className="truncate text-xs text-subtle">{ROLE_LABEL[user.role]}</p>
          </div>
        </div>
        <div className="mt-2.5 flex items-center gap-1">
          <Link to="/account" onClick={onNavigate} className="btn btn-ghost btn-sm flex-1 justify-start">
            <UserRound className="size-4" aria-hidden />
            Account
          </Link>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => signOut()}>
            <LogOut className="size-4" aria-hidden />
            Sign out
          </button>
        </div>
      </div>
    </>
  );
}

function Drawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="drawer"
      aria-label="Menu"
      onClose={onClose}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
        <Brand />
        <button type="button" className="icon-btn -mr-2" onClick={onClose} aria-label="Close menu">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {open ? <Navigation onNavigate={onClose} /> : null}
    </dialog>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();

  // A new screen starts at its top, and the phone menu closes behind it.
  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);

  return (
    <div className="min-h-dvh lg:pl-62">
      <a href="#main" className="btn btn-primary sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50">
        Skip to content
      </a>

      <aside className="no-print fixed inset-y-0 left-0 z-20 hidden w-62 flex-col border-r border-line bg-surface lg:flex">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line pr-2 pl-4">
          <Link to="/" className="rounded-lg" aria-label="PayrollLite home">
            <Brand />
          </Link>
          <ThemeToggle />
        </div>
        <Navigation />
      </aside>

      <header className="no-print sticky top-0 z-20 flex h-14 items-center gap-1 border-b border-line bg-surface px-2 lg:hidden">
        <button type="button" className="icon-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu" aria-expanded={menuOpen}>
          <Menu className="size-5" aria-hidden />
        </button>
        <Link to="/" className="rounded-lg" aria-label="PayrollLite home">
          <Brand />
        </Link>
        <ThemeToggle className="ml-auto" />
      </header>
      <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} />

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[84rem] px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-8">
        {children}
      </main>
    </div>
  );
}