// Small helpers for answers that are not plain JSON.
import type { Response } from 'express';

const TYPES = { pdf: 'application/pdf', csv: 'text/csv; charset=utf-8' } as const;

/** Sends a file for download. The name is reduced to plain characters, so it is safe in a header. */
export function sendDownload(res: Response, file: { filename: string; type: keyof typeof TYPES; body: string | Buffer }): void {
  const name = file.filename.replace(/[^A-Za-z0-9._-]/g, '_');
  res.setHeader('Content-Type', TYPES[file.type]);
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(typeof file.body === 'string' ? Buffer.from(file.body, 'utf8') : file.body);
}

/** Answers "done, nothing to send back" (204). */
export function noContent(res: Response): void {
  res.status(204).end();
}
