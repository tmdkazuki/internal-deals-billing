import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import auth, { requireAuth } from "./auth";
import { runDaily } from "./alerts";
import { HttpError, type AppEnv, type Env } from "./env";
import core from "./routes/core";
import ops from "./routes/ops";
import incentives from "./routes/incentives";

const app = new Hono<AppEnv>();

app.use("*", secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"], imgSrc: ["'self'", "data:"], styleSrc: ["'self'", "'unsafe-inline'"],
    scriptSrc: ["'self'"], connectSrc: ["'self'"], frameAncestors: ["'none'"], formAction: ["'self'"],
  },
}));

// 変更系リクエストは同一オリジンからのみ（CSRF 対策。Cookie も SameSite=Strict）
app.use("/api/*", async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    if (origin && origin !== new URL(c.req.url).origin) throw new HttpError(403, "不正なリクエスト元です");
  }
  await next();
});

app.route("/api/auth", auth);
app.use("/api/*", requireAuth());
app.get("/api/me", (c) => c.json(c.get("user")));
app.route("/api", core);
app.route("/api", ops);
app.route("/api/incentives", incentives);

app.all("/api/*", (c) => c.json({ error: "見つかりません" }, 404));

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status as any);
  console.error(err);
  return c.json({ error: "サーバーエラーが発生しました" }, 500);
});

// 画面（SPA）は Workers Assets から配信
app.get("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runDaily(env).then((r) => console.log("[cron]", JSON.stringify(r))));
  },
} satisfies ExportedHandler<Env>;
