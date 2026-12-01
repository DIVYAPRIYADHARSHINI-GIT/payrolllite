// Correction requests: raised by a person about their own record or payslip, handled by HR.
import type { CorrectionRequestDto, CorrectionRequestsResponse, RequestStatus } from '../api.ts';
import { today } from '../context.ts';
import { tx } from '../db/pool.ts';
import type { AuditChanges } from '../db/repositories/audit.repo.ts';
import { payslipRepo } from '../db/repositories/payslip.repo.ts';
import { requestRepo, type RequestRow } from '../db/repositories/request.repo.ts';
import { badRequest, conflict, HttpError, notFound } from '../http/errors.ts';
import { emptyToNull } from '../http/validate.ts';
import { periodLabel, periodOf, periodStart } from '../lib/dates.ts';
import type { RequestCreateBody, RequestUpdateBody } from '../schemas.ts';
import { actorId, type Actor, type Svc } from '../types.ts';
import { record } from './audit.service.ts';
import { requestDto } from './mappers.ts';

/** One person can raise at most this many requests in 24 hours. */
export const REQUESTS_PER_DAY = 10;

const STATUS_TEXT: Record<RequestStatus, string> = { open: 'open', in_review: 'in review', resolved: 'resolved', rejected: 'rejected' };

const owner = (row: RequestRow): string => `${row.employee_code} ${row.employee_name}`;

async function requireRequest(id: number): Promise<RequestRow> {
  const row = await requestRepo.findById(id);
  if (!row) throw notFound('This request does not exist.');
  return row;
}

/** The signed-in person's own requests. Empty when the login has no employee record. */
export async function myRequests(actor: Actor): Promise<CorrectionRequestsResponse> {
  if (actor.employeeId === null) return { requests: [], openCount: 0 };
  const rows = await requestRepo.list({ employeeId: actor.employeeId });
  return { requests: rows.map(requestDto), openCount: await requestRepo.openCount(actor.employeeId) };
}

/** Every request, for HR. `openCount` always counts all requests that still need attention. */
export async function listRequests(status?: RequestStatus): Promise<CorrectionRequestsResponse> {
  const rows = await requestRepo.list({ status });
  return { requests: rows.map(requestDto), openCount: await requestRepo.openCount() };
}

export async function createRequest(svc: Svc, input: RequestCreateBody): Promise<CorrectionRequestDto> {
  const employeeId = svc.actor.employeeId;
  if (employeeId === null) {
    throw new HttpError(409, 'no_employee_record', 'Your login is not linked to an employee record, so there is nothing to raise a request about. Ask HR to link it.');
  }
  const period = input.period ?? null;
  if (period !== null && period > periodOf(today(svc.now))) {
    const message = `${periodLabel(period)} has not started yet. Choose the month the request is about, or leave it empty.`;
    throw badRequest(message, { period: message });
  }

  return tx(async () => {
    const since = new Date(svc.now.getTime() - 24 * 3_600_000);
    if ((await requestRepo.countSince(employeeId, since)) >= REQUESTS_PER_DAY) {
      throw new HttpError(429, 'too_many_requests', `You have raised ${REQUESTS_PER_DAY} requests in the last 24 hours. Please wait for HR to answer them before raising more.`);
    }
    // The request is linked to the payslip of that month once it is released.
    let payslipId: number | null = null;
    if (period !== null) {
      const payslip = await payslipRepo.findForEmployeeAndPeriod(employeeId, periodStart(period));
      if (payslip && payslip.run_status === 'released') payslipId = payslip.id;
    }
    const id = await requestRepo.insert({
      employeeId,
      payslipId,
      periodStart: period === null ? null : periodStart(period),
      category: input.category,
      subject: input.subject,
      details: input.details,
      createdBy: svc.actor.id,
      now: svc.now,
    });
    const row = await requireRequest(id);
    await record(svc, { action: 'create', entityType: 'correction_request', entityId: id, entityLabel: owner(row), summary: `Raised a correction request: ${row.subject}` });
    return requestDto(row);
  });
}

/** HR moves a request along: in review, resolved or rejected. Closing a request needs a response. */
export async function updateRequest(svc: Svc, id: number, input: RequestUpdateBody): Promise<CorrectionRequestDto> {
  return tx(async () => {
    const before = await requireRequest(id);
    if (before.status === 'resolved' || before.status === 'rejected') {
      throw conflict(`This request is already ${STATUS_TEXT[before.status]} and cannot be changed. The employee can raise a new request if something is still wrong.`, 'request_closed');
    }
    const response = input.response === undefined ? before.response : emptyToNull(input.response);
    if ((input.status === 'resolved' || input.status === 'rejected') && (response === null || response.length < 3)) {
      const message = 'Write a short response for the employee before closing the request.';
      throw badRequest(message, { response: message });
    }
    if (input.status === before.status && response === before.response) return requestDto(before);

    await requestRepo.setStatus(id, { status: input.status, response, handledBy: actorId(svc.actor), now: svc.now });
    const after = await requireRequest(id);
    const changes: AuditChanges = {};
    if (before.status !== after.status) changes.Status = { from: STATUS_TEXT[before.status], to: STATUS_TEXT[after.status] };
    if (before.response !== after.response) changes.Response = { from: before.response, to: after.response };
    await record(svc, {
      action: 'update',
      entityType: 'correction_request',
      entityId: id,
      entityLabel: owner(after),
      summary: `Marked the request "${after.subject}" of ${owner(after)} as ${STATUS_TEXT[after.status]}`,
      changes,
    });
    return requestDto(after);
  });
}
