// The one place the application reads the time.
//
// Services never call `new Date()` themselves: they receive the moment through `Svc.now`.
// That lets the demo data be written with a realistic history, and lets the automated tests
// freeze time (FIXED_NOW, ignored in production) so month-dependent figures never change.

let fixed: Date | null = null;

export function setFixedNow(value: Date | null): void {
  fixed = value;
}

export function now(): Date {
  return fixed ? new Date(fixed.getTime()) : new Date();
}
