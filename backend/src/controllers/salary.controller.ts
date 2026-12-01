// HTTP handlers for salary components and salary structures (with their revision history).
import type { AuthHandler } from '../http/registry.ts';
import { noContent } from '../http/respond.ts';
import type { ComponentCreateBody, ComponentUpdateBody, IdParams, StructureBody, StructureParams, StructurePreviewBody } from '../schemas.ts';
import * as components from '../services/component.service.ts';
import * as structures from '../services/structure.service.ts';

export const listComponents: AuthHandler = async (_ctx, res) => {
  res.json({ components: await components.listComponents() });
};

export const createComponent: AuthHandler<unknown, unknown, ComponentCreateBody> = async ({ body, svc }, res) => {
  res.json({ component: await components.createComponent(svc, body) });
};

export const updateComponent: AuthHandler<IdParams, unknown, ComponentUpdateBody> = async ({ params, body, svc }, res) => {
  res.json({ component: await components.updateComponent(svc, params.id, body) });
};

export const structureHistory: AuthHandler<IdParams> = async ({ params, svc }, res) => {
  res.json(await structures.getHistory(params.id, svc.now));
};

export const previewStructure: AuthHandler<unknown, unknown, StructurePreviewBody> = async ({ body }, res) => {
  res.json(await structures.previewStructure(body.lines));
};

export const createRevision: AuthHandler<IdParams, unknown, StructureBody> = async ({ params, body, svc }, res) => {
  res.json({ structure: await structures.createRevision(svc, params.id, body) });
};

export const deleteRevision: AuthHandler<StructureParams> = async ({ params, svc }, res) => {
  await structures.deleteRevision(svc, params.id, params.structureId);
  noContent(res);
};
