// Routes, and who may open them. The server checks every request again; hiding a screen here
// only keeps people away from pages that would answer "no access".
import { Component, Suspense, useSyncExternalStore, type ReactNode } from 'react';
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { AppShell, Brand, ServerNotice } from './components/AppShell.tsx';
import { Alert, Button, EmptyState, LoadingBlock, Spinner, Toasts } from './components/ui.tsx';
import { type ApiError, serverStatus } from './lib/api.ts';
import { ROLE_LABEL } from './lib/format.ts';
import { useTitle } from './lib/hooks.ts';
import { SessionProvider, useSession, useUser } from './lib/session.tsx';
import Login from './pages/Login.tsx';
import { homePath, PAGES, prepareFirstScreen } from './routes.tsx';
import type { Role } from './types.ts';

/**
 * Catches an error thrown while a screen is drawn, so one broken screen never leaves a blank page.
 * The usual cause is a screen file that no longer exists because a newer version was published
 * while this tab was open; reloading fetches the new version.
 */
class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidUpdate(previous: { resetKey?: string }): void {
    // Going to another screen clears the error.
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const outdated = /dynamically imported module|module script failed|Failed to fetch/i.test(error.message);
    return (
      <div className="card m-4">
        <EmptyState
          heading
          title={outdated ? 'A newer version of PayrollLite is available' : 'This page could not be shown'}
          action={
            <Button variant="primary" onClick={() => window.location.reload()}>
              Reload the page
            </Button>
          }
        >
          {outdated ? 'Reload the page to get it. Nothing you saved is lost.' : 'Something went wrong while showing this page. Reload to try again. Nothing you saved is lost.'}
        </EmptyState>
      </div>
    );
  }
}

/** Shown before the first answer from the server: while it wakes up, or when it cannot be reached. */
function BootScreen({ error, retry }: { error: ApiError | null; retry: () => void }) {
  const slow = useSyncExternalStore(serverStatus.subscribe, serverStatus.isSlow);
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 px-6 text-center">
      <Brand />
      {error ? (
        <div className="w-full max-w-md space-y-4">
          <Alert tone="danger" title="PayrollLite could not start">
            {error.message}
          </Alert>
          <Button variant="primary" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : (
        <div className="max-w-md space-y-2" role="status">
          <p className="flex items-center justify-center gap-2 text-sm font-medium">
            <Spinner className="text-accent" />
            {slow ? 'Waking up the server…' : 'Loading…'}
          </p>
          {slow ? <p className="text-[13px] text-muted">It sleeps when nobody has used it for a while, so the first visit can take a few minutes. This page carries on by itself.</p> : null}
        </div>
      )}
    </div>
  );
}

function SignedIn() {
  const { user, signedOut } = useSession();
  const location = useLocation();
  if (!user) {
    // After "Sign out" the next person starts at their own home page, not where the last one was.
    return <Navigate to="/login" replace state={signedOut ? null : { from: `${location.pathname}${location.search}` }} />;
  }
  return (
    <AppShell>
      <ErrorBoundary resetKey={location.pathname}>
        <Suspense fallback={<LoadingBlock />}>
          <Outlet />
        </Suspense>
      </ErrorBoundary>
    </AppShell>
  );
}

function NoAccess({ roles }: { roles: readonly Role[] }) {
  const user = useUser();
  useTitle('No access');
  const needed = roles.map((role) => ROLE_LABEL[role]).join(' or ');
  return (
    <div className="card">
      <EmptyState
        heading
        title="You do not have access to this page"
        action={
          <Link to="/" className="btn btn-primary">
            Go to my home page
          </Link>
        }
      >
        This page needs the {needed} role. You are signed in as {ROLE_LABEL[user.role]}.
      </EmptyState>
    </div>
  );
}

function Only({ roles, children }: { roles: readonly Role[]; children: ReactNode }) {
  const user = useUser();
  return roles.includes(user.role) ? children : <NoAccess roles={roles} />;
}

function Home() {
  const user = useUser();
  return <Navigate to={homePath(user.role)} replace />;
}

function NotFound() {
  useTitle('Page not found');
  return (
    <div className="card">
      <EmptyState
        heading
        title="This page does not exist"
        action={
          <Link to="/" className="btn btn-primary">
            Go to my home page
          </Link>
        }
      >
        The address may be mistyped, or the page may have moved.
      </EmptyState>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SessionProvider prepare={prepareFirstScreen} fallback={(state) => <BootScreen {...state} />}>
        {/* Inside the provider: before the first answer the start-up screen says the same thing itself. */}
        <ServerNotice />
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<SignedIn />}>
              <Route index element={<Home />} />
              {PAGES.map(({ path, page: Screen, roles }) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    roles ? (
                      <Only roles={roles}>
                        <Screen />
                      </Only>
                    ) : (
                      <Screen />
                    )
                  }
                />
              ))}
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </SessionProvider>
      <Toasts />
    </ErrorBoundary>
  );
}