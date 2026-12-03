// Builds the OpenAPI 3 document from the route registry.
//
// Nothing is described by hand: paths, roles, parameters and request bodies all come from the
// same declarations that mount and validate the routes, so the documentation cannot drift.
import { z } from 'zod';
import { APP_NAME, VERSION } from '../context.ts';
import { ROLE_LABEL } from '../types.ts';
import type { ResponseKind, RouteSpec } from './registry.ts';

type Json = Record<string, unknown>;

function jsonSchema(schema: z.ZodType): Json {
  try {
    const result = z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'input', unrepresentable: 'any' }) as unknown as Json;
    delete result.$schema;
    return result;
  } catch {
    return {};
  }
}

/** A path or query schema as a list of OpenAPI parameters. */
function parameters(schema: z.ZodType | undefined, where: 'path' | 'query'): Json[] {
  if (!schema) return [];
  const object = jsonSchema(schema);
  const properties = (object.properties ?? {}) as Record<string, Json>;
  const required = new Set(Array.isArray(object.required) ? (object.required as string[]) : []);
  return Object.entries(properties).map(([name, property]) => ({ name, in: where, required: where === 'path' || required.has(name), schema: property }));
}

const CONTENT: Record<ResponseKind, Json | undefined> = {
  json: { 'application/json': { schema: { type: 'object' } } },
  pdf: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
  csv: { 'text/csv': { schema: { type: 'string' } } },
  html: { 'text/html': { schema: { type: 'string' } } },
  none: undefined,
};

const ERROR = { $ref: '#/components/responses/Error' };

function operation(route: RouteSpec): Json {
  const secure = route.roles !== 'public';
  const roles = route.roles === 'public' ? 'Anyone, without signing in.' : `Roles: ${route.roles.map((role) => ROLE_LABEL[role]).join(', ')}.`;
  const responses: Record<string, Json> = {};
  const content = CONTENT[route.success.kind];
  responses[String(route.success.status)] = content ? { description: route.success.description, content } : { description: route.success.description };
  if (route.params || route.query || route.body) responses['400'] = { ...ERROR, description: 'The input is not valid. `error.fields` names each field and its problem.' };
  if (secure) {
    responses['401'] = { ...ERROR, description: 'Not signed in, or the session has ended.' };
    responses['403'] = { ...ERROR, description: 'The signed-in role may not do this.' };
  }
  if (route.params) responses['404'] = { ...ERROR, description: 'The record does not exist.' };
  responses['429'] = { ...ERROR, description: 'Too many requests. Try again later.' };
  for (const [status, description] of Object.entries(route.errors)) responses[status] = { ...ERROR, description };

  const result: Json = {
    tags: [route.tag],
    summary: route.summary,
    description: [route.description, roles].filter(Boolean).join('\n\n'),
    operationId: `${route.method}${route.path.replace(/[^A-Za-z0-9]+(.)?/g, (_match, next: string | undefined) => (next ? next.toUpperCase() : ''))}`,
    security: secure ? [{ bearerAuth: [] }] : [],
    // Who may call the route: 'public', or the list of roles. Read by the automated permission test.
    'x-roles': route.roles,
    responses,
  };
  const params = [...parameters(route.params, 'path'), ...parameters(route.query, 'query')];
  if (params.length > 0) result.parameters = params;
  if (route.body) result.requestBody = { required: true, content: { 'application/json': { schema: jsonSchema(route.body) } } };
  return result;
}

export function buildOpenApi(routes: readonly RouteSpec[]): Json {
  const paths: Record<string, Json> = {};
  const tags: string[] = [];
  for (const route of routes) {
    const path = `/api${route.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}')}`;
    (paths[path] ??= {})[route.method] = operation(route);
    if (!tags.includes(route.tag)) tags.push(route.tag);
  }
  return {
    openapi: '3.0.3',
    info: {
      title: `${APP_NAME} API`,
      version: VERSION,
      description: [
        'REST API of PayrollLite, an office payroll and payslip management system.',
        '',
        '**Signing in.** Call `POST /api/auth/login` (on a demo site: `POST /api/auth/demo-login` with a role, which needs no password), then send the token with every request as `Authorization: Bearer <token>`. Use the Authorize button on this page to try the routes.',
        '',
        '**Conventions.** Money is always a whole number of paise (1 rupee = 100 paise). Dates are `YYYY-MM-DD`, payroll months are `YYYY-MM`, and timestamps are ISO 8601 in UTC. Percentages are basis points (4000 = 40%).',
        '',
        '**Errors.** Every failed request answers with `{ "error": { "code", "message", "fields"?, "details"?, "requestId" } }`. The message is written for the person using the app.',
        '',
        '**Bank and identity numbers.** Only the last four characters can be sent or stored. A request that carries a full number is refused.',
      ].join('\n'),
    },
    servers: [{ url: '/', description: 'This server' }],
    tags: tags.map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'The token returned by POST /api/auth/login.' } },
      responses: { Error: { description: 'The request failed.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string', example: 'validation_failed' },
                message: { type: 'string', example: 'Joining date is required.' },
                fields: { type: 'object', additionalProperties: { type: 'string' }, description: 'One message per field, for form errors.' },
                details: { description: 'Extra data for some errors, for example the rows of a CSV import that failed.' },
                requestId: { type: 'string', example: '3f9c1a2b' },
              },
            },
          },
        },
      },
    },
  };
}
