// Who may call what. Every signed-in route names one of these lists, or the list of a payroll
// run action from RUN_RULES, so the permission of a route is visible where the route is declared.
export const HR = ['hr_admin'] as const;
export const FINANCE = ['finance'] as const;
/** HR Admin and Finance: the people who run and approve payroll. */
export const STAFF = ['hr_admin', 'finance'] as const;
/** Every signed-in person. The services limit employees to their own data. */
export const EVERYONE = ['hr_admin', 'finance', 'employee'] as const;
