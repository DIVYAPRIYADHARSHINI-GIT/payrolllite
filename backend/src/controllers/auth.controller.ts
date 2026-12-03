// HTTP handlers for signing in and the signed-in account. No rules here: they live in the services.
import { now } from '../clock.ts';
import type { AuthHandler, PublicHandler } from '../http/registry.ts';
import type { ChangePasswordBody, DemoLoginBody, LoginBody } from '../schemas.ts';
import * as auth from '../services/auth.service.ts';

export const login: PublicHandler<unknown, unknown, LoginBody> = async ({ body }, res) => {
  res.json(await auth.login(body.email, body.password, now()));
};

export const demoLogin: PublicHandler<unknown, unknown, DemoLoginBody> = async ({ body }, res) => {
  res.json(await auth.demoLogin(body.role, now()));
};

export const me: AuthHandler = async ({ actor }, res) => {
  res.json(await auth.me(actor));
};

export const refresh: AuthHandler = async ({ svc }, res) => {
  res.json(await auth.refreshToken(svc));
};

export const changePassword: AuthHandler<unknown, unknown, ChangePasswordBody> = async ({ body, svc }, res) => {
  res.json(await auth.changePassword(svc, body.currentPassword, body.newPassword));
};
