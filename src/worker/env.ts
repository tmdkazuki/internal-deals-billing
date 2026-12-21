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
  /** ローカルの動作確認用に送信先 API を差し替える（本番では設定しない） */
  RESEND_API_URL?: string;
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
