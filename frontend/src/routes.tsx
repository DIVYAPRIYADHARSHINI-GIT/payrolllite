// The screens of the app, each in its own file that is downloaded when it is first needed.
import { lazy, useState, type ComponentType } from 'react';
import { matchPath } from 'react-router';
import { HR, STAFF } from './lib/session.tsx';
import type { Role, UserDto } from './types.ts';

export type Page = ComponentType & { preload: () => Promise<void> };

/**
 * A screen that is loaded on demand. Once `preload()` has finished the screen renders at once,
 * without the loading placeholder (which React keeps on screen for at least 300 ms once shown).
 */
function page(load: () => Promise<{ default: ComponentType }>): Page {
  let Ready: ComponentType | null = null;
  let pending: Promise<void> | null = null;
  const Lazy = lazy(load);
  function Screen() {
    // Decided once per visit to the screen. Switching while it is open would rebuild the screen
    // and lose what somebody has typed.
    const [Pinned] = useState(() => Ready);
    return Pinned ? <Pinned /> : <Lazy />;
  }
  function preload(): Promise<void> {
    pending ??= load().then(
      (module) => {
        Ready = module.default;
      },
      (error: unknown) => {
        pending = null; // a failed download can be tried again
        throw error;
      },
    );
    return pending;
  }
  return Object.assign(Screen, { preload });
}

/** Every screen behind the sign-in. `roles` limits who may open it; without it, everyone may. */
export const PAGES: readonly { path: string; page: Page; roles?: readonly Role[] }[] = [
  { path: '/dashboard', page: page(() => import('./pages/Dashboard.tsx')), roles: STAFF },
  { path: '/employees', page: page(() => import('./pages/Employees.tsx')), roles: STAFF },
  { path: '/employees/:id', page: page(() => import('./pages/EmployeeDetail.tsx')), roles: STAFF },
  { path: '/payroll', page: page(() => import('./pages/Runs.tsx')), roles: STAFF },
  { path: '/payroll/:id', page: page(() => import('./pages/RunDetail.tsx')), roles: STAFF },
  { path: '/reports', page: page(() => import('./pages/Reports.tsx')), roles: STAFF },
  { path: '/audit', page: page(() => import('./pages/AuditLog.tsx')), roles: STAFF },
  { path: '/settings', page: page(() => import('./pages/Settings.tsx')), roles: STAFF },
  { path: '/requests', page: page(() => import('./pages/Requests.tsx')), roles: HR },
  { path: '/payslips/:id', page: page(() => import('./pages/Payslip.tsx')) },
  { path: '/my', page: page(() => import('./pages/MyPay.tsx')) },
  { path: '/my/payslips', page: page(() => import('./pages/MyPayslips.tsx')) },
  { path: '/my/requests', page: page(() => import('./pages/MyRequests.tsx')) },
  { path: '/account', page: page(() => import('./pages/Account.tsx')) },
];

export const homePath = (role: Role): string => (role === 'employee' ? '/my' : '/dashboard');

/** False when the address is a screen that this role is not allowed to open. */
export function mayOpen(pathname: string, role: Role): boolean {
  const found = PAGES.find((item) => matchPath({ path: item.path, end: true }, pathname));
  return !found?.roles || found.roles.includes(role);
}

/** Starts downloading the screen for an address. Never fails: a screen that cannot be fetched is fetched again when it is opened. */
export function preloadPath(pathname: string): Promise<void> {
  const found = PAGES.find((item) => matchPath({ path: item.path, end: true }, pathname));
  return found ? found.page.preload().catch(() => undefined) : Promise.resolve();
}

// The screen in the address bar starts downloading straight away, while the server is asked who is signed in.
const first = preloadPath(window.location.pathname);

/** Resolves when the first screen this person will see is ready to show. */
export function prepareFirstScreen(user: UserDto | null): Promise<void> {
  if (!user) return Promise.resolve();
  const pathname = window.location.pathname;
  return pathname === '/' || pathname === '/login' ? preloadPath(homePath(user.role)) : first;
}

/** Fetches both home screens in the background while somebody is typing their password. */
export function warmUpHome(): void {
  void preloadPath('/dashboard');
  void preloadPath('/my');
}