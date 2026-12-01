// The route registry.
//
// Every route of the API is declared through this registry, in one shape:
//   * who may call it       - `roles` is required for every signed-in route, so a route cannot be
//                             added without a permission decision
//   * what input it accepts - zod schemas for the path, the address filters and the body; the
//                             controller only ever sees validated, typed input
//   * what it answers       - the success status and kind
//
// The same declarations are used to mount the Express routes and to produce the OpenAPI document,
// so the documentation cannot drift away from what the server enforces.
import type { Request, RequestHandler, Response, Router } from 'express';
import type { z } from 'zod';
import type { Role } from '../api.ts';
import { now } from '../clock.ts';
import { authenticate, authorize } from '../middleware/auth.ts';
import type { Actor, Svc } from '../types.ts';
import { unauthorized } from './errors.ts';
import { validationError } from './validate.ts';

export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
export type ResponseKind = 'json' | 'pdf' | 'csv' | 'html' | 'none';

type Schema = z.ZodType;
type Out<S> = S extends Schema ? z.output<S> : undefined;

/** Validated input of a public route. */
export type Ctx<P = unknown, Q = unknown, B = unknown> = { params: P; query: Q; body: B; req: Request };
/** Validated input of a signed-in route, with the person making the request. */
export type AuthCtx<P = unknown, Q = unknown, B = unknown> = Ctx<P, Q, B> & { actor: Actor; svc: Svc };

export type PublicHandler<P = unknown, Q = unknown, B = unknown> = (ctx: Ctx<P, Q, B>, res: Response) => Promise<void>;
export type AuthHandler<P = unknown, Q = unknown, B = unknown> = (ctx: AuthCtx<P, Q, B>, res: Response) => Promise<void>;

export type Success = { status: number; kind: ResponseKind; description: string };

/** Everything the documentation needs to know about a route. */
export type RouteSpec = {
  method: Method;
  /** Express path below /api, for example "/employees/:id". */
  path: string;
  tag: string;
  summary: string;
  description?: string;
  roles: readonly Role[] | 'public';
  params?: Schema;
  query?: Schema;
  body?: Schema;
  success: Success;
  /** Other statuses this route can answer with, beyond the ones every route shares. */
  errors: Record<number, string>;
};

type BaseDef = {
  method: Method;
  path: string;
  tag: string;
  summary: string;
  description?: string;
  success?: Partial<Success>;
  errors?: Record<number, string>;
  /** Rate limits. On signed-in routes they run after authentication, so they can count per person. */
  limits?: RequestHandler[];
};

type SecureDef<ZP, ZQ, ZB> = BaseDef & {
  /** The roles that may call this route. Required: there is no default. */
  roles: readonly [Role, ...Role[]];
  params?: ZP;
  query?: ZQ;
  body?: ZB;
  handler: AuthHandler<Out<ZP>, Out<ZQ>, Out<ZB>>;
};

type PublicDef<ZP, ZQ, ZB> = BaseDef & {
  params?: ZP;
  query?: ZQ;
  body?: ZB;
  handler: PublicHandler<Out<ZP>, Out<ZQ>, Out<ZB>>;
};

type Mount = (router: Router) => void;

/** Registers handlers for one method and path. A plain switch keeps Express's own typings in charge. */
function register(router: Router, method: Method, path: string, handlers: RequestHandler[]): void {
  switch (method) {
    case 'get':
      router.get(path, ...handlers);
      break;
    case 'post':
      router.post(path, ...handlers);
      break;
    case 'put':
      router.put(path, ...handlers);
      break;
    case 'patch':
      router.patch(path, ...handlers);
      break;
    case 'delete':
      router.delete(path, ...handlers);
      break;
  }
}

function parsePart(schema: Schema | undefined, value: unknown, part: 'params' | 'query' | 'body'): unknown {
  if (!schema) return undefined;
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(result.error, part);
  return result.data;
}

function readInput(spec: RouteSpec, req: Request): { params: unknown; query: unknown; body: unknown } {
  return {
    params: parsePart(spec.params, req.params, 'params'),
    query: parsePart(spec.query, req.query, 'query'),
    // A request without a body is checked as an empty object, so each missing field is named.
    body: parsePart(spec.body, req.body ?? {}, 'body'),
  };
}

function toSpec(def: BaseDef & { params?: Schema; query?: Schema; body?: Schema }, roles: RouteSpec['roles']): RouteSpec {
  if (!def.path.startsWith('/')) throw new Error(`Route path must start with "/": ${def.path}`);
  return {
    method: def.method,
    path: def.path,
    tag: def.tag,
    summary: def.summary,
    description: def.description,
    roles,
    params: def.params,
    query: def.query,
    body: def.body,
    success: { status: def.success?.status ?? 200, kind: def.success?.kind ?? 'json', description: def.success?.description ?? 'Success.' },
    errors: def.errors ?? {},
  };
}

export class Registry {
  readonly routes: RouteSpec[] = [];
  private readonly mounts: Mount[] = [];

  private add(spec: RouteSpec, mount: Mount): void {
    if (this.routes.some((r) => r.method === spec.method && r.path === spec.path)) {
      throw new Error(`Route declared twice: ${spec.method.toUpperCase()} ${spec.path}`);
    }
    this.routes.push(spec);
    this.mounts.push(mount);
  }

  /** A route for signed-in people. Authentication and the role check always run before the handler. */
  secure<ZP extends Schema | undefined = undefined, ZQ extends Schema | undefined = undefined, ZB extends Schema | undefined = undefined>(def: SecureDef<ZP, ZQ, ZB>): void {
    const spec = toSpec(def, def.roles);
    const handler = def.handler as AuthHandler;
    this.add(spec, (router) => {
      const run: RequestHandler = async (req: Request, res: Response) => {
        const actor = req.actor;
        if (!actor) throw unauthorized();
        const input = readInput(spec, req);
        res.status(spec.success.status);
        await handler({ ...input, req, actor, svc: { actor, now: now() } }, res);
      };
      // Order matters: identify the person, check the role, apply limits, and only then read the input.
      register(router, spec.method, spec.path, [authenticate, authorize(def.roles), ...(def.limits ?? []), run]);
    });
  }

  /** A route anyone may call without signing in (sign-in itself, health, public configuration). */
  public<ZP extends Schema | undefined = undefined, ZQ extends Schema | undefined = undefined, ZB extends Schema | undefined = undefined>(def: PublicDef<ZP, ZQ, ZB>): void {
    const spec = toSpec(def, 'public');
    const handler = def.handler as PublicHandler;
    this.add(spec, (router) => {
      const run: RequestHandler = async (req: Request, res: Response) => {
        const input = readInput(spec, req);
        res.status(spec.success.status);
        await handler({ ...input, req }, res);
      };
      register(router, spec.method, spec.path, [...(def.limits ?? []), run]);
    });
  }

  /** Registers every declared route on an Express router. */
  mount(router: Router): void {
    for (const mount of this.mounts) mount(router);
  }
}
