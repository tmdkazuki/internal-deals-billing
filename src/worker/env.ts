import type { Context } from "hono";
import type { Role } from "../shared/calc";

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  APP_NAME: string;
  APP_URL: string;
  MAIL_FROM: string;
  RESEND_API_KEY?: string;
  SLACK_WEBHOOK_URL?: string;
}

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  totp_enabled: number;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { user: SessionUser; sessionId: string; mfaPassed: boolean };
};

export type Ctx = Context<AppEnv>;

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
