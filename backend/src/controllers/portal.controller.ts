// HTTP handlers for the employee portal (a person's own data) and for correction requests.
import type { AuthHandler } from '../http/registry.ts';
import type { IdParams, MySummaryQuery, RequestCreateBody, RequestListQuery, RequestUpdateBody } from '../schemas.ts';
import * as payslips from '../services/payslip.service.ts';
import * as portal from '../services/portal.service.ts';
import * as requests from '../services/request.service.ts';

export const myProfile: AuthHandler = async ({ actor, svc }, res) => {
  res.json(await portal.myProfile(actor, svc.now));
};

export const myPayslips: AuthHandler = async ({ actor }, res) => {
  res.json(await payslips.myPayslips(actor));
};

export const mySummary: AuthHandler<unknown, MySummaryQuery> = async ({ actor, query, svc }, res) => {
  res.json(await portal.mySummary(actor, query.financialYear, svc.now));
};

export const myRequests: AuthHandler = async ({ actor }, res) => {
  res.json(await requests.myRequests(actor));
};

export const createRequest: AuthHandler<unknown, unknown, RequestCreateBody> = async ({ body, svc }, res) => {
  res.json({ request: await requests.createRequest(svc, body) });
};

// ---- handled by HR -------------------------------------------------------------------------

export const listRequests: AuthHandler<unknown, RequestListQuery> = async ({ query }, res) => {
  res.json(await requests.listRequests(query.status));
};

export const updateRequest: AuthHandler<IdParams, unknown, RequestUpdateBody> = async ({ params, body, svc }, res) => {
  res.json({ request: await requests.updateRequest(svc, params.id, body) });
};
