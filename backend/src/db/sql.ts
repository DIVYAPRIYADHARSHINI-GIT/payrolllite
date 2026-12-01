// A tiny helper for WHERE clauses with optional filters. Values always travel as query
// parameters; nothing from a request is ever pasted into SQL text.

export type Conditions = {
  /** Adds a condition. Each "?" in the template takes the next value. */
  add(template: string, ...values: unknown[]): void;
  /** Adds a value and returns its placeholder, for use outside the WHERE clause (limit, offset). */
  param(value: unknown): string;
  /** "where a and b", or an empty string when no condition was added. */
  readonly where: string;
  readonly params: unknown[];
};

export function conditions(initial: unknown[] = []): Conditions {
  const parts: string[] = [];
  const params: unknown[] = [...initial];
  return {
    add(template, ...values) {
      let sql = template;
      for (const value of values) {
        if (!sql.includes('?')) throw new Error('More values than placeholders in a condition');
        params.push(value);
        const placeholder = `$${params.length}`;
        // A function, so "$" in the placeholder is never read as a replacement pattern.
        sql = sql.replace('?', () => placeholder);
      }
      if (sql.includes('?')) throw new Error('More placeholders than values in a condition');
      parts.push(`(${sql})`);
    },
    param(value) {
      params.push(value);
      return `$${params.length}`;
    },
    get where() {
      return parts.length ? `where ${parts.join(' and ')}` : '';
    },
    params,
  };
}
