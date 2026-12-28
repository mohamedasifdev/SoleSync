/**
 * The production build in a real Chrome, on a throwaway database. The app is
 * reached through a small relay that can be cut, so "no internet" and "the
 * server is down" are the same for the page and for its service worker.
 * Run `npm run build` first. Emails and pictures services are switched off.
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encode } from "next-auth/jwt";
import { chromium } from "playwright-core";
import { openShop } from "./shop.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const COOKIE = "authjs.session-token";
export const PIN = "482915";
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });

/** more: extra environment for the app, such as the address of the simulated AI service. open: another way to fill the database. */
export async function openApp(name, more = {}, open = openShop) {
  const s = await open(name);
  const [inner, outer] = [await freePort(), await freePort()];
  const base = `http://localhost:${outer}`;
  const env = { ...process.env, NODE_ENV: "production", AUTH_TRUST_HOST: "true", AUTH_URL: base, APP_URL: base };
  for (const k of ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_USER", "SMTP_PASS", "EMAIL_FROM", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET", "AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET", "ANTHROPIC_API_KEY", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_TOKEN", "AI_ALLOW_PAID", "AI_FREE_DAILY_NEURONS", "ANTHROPIC_AUTH_TOKEN", "AI_API_KEY", "AI_PROVIDER", "AI_MODEL", "AI_BASE_URL", "AI_MONTHLY_BUDGET_USD", "AI_DAILY_LIMIT"]) env[k] = "";
  Object.assign(env, more);
  const app = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "start", "-p", String(inner), "-H", "127.0.0.1"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  const log = [];
  for (const o of [app.stdout, app.stderr]) o.on("data", (d) => log.push(String(d)));
  for (let i = 0; ; i++) {
    if (await fetch(`http://127.0.0.1:${inner}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 120 || app.exitCode !== null) {
      app.kill();
      await s.close();
      throw new Error(`The app did not start. Run "npm run build" first.\n${log.join("")}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  let up = true;
  const sockets = new Set();
  const relay = net.createServer((c) => {
    c.on("error", () => {});
    if (!up) return c.destroy();
    const to = net.connect(inner, "127.0.0.1");
    to.on("error", () => c.destroy());
    sockets.add(c);
    c.on("close", () => { sockets.delete(c); to.destroy(); });
    to.on("close", () => c.destroy());
    c.pipe(to).pipe(c);
  });
  await new Promise((done) => relay.listen(outer, "localhost", done));

  const dirs = [];
  const contexts = new Set();
  /** A browser with its own profile on disk, so closing and opening it again is a real restart. */
  const device = async (who, { viewport = { width: 1280, height: 850 }, args = [], ...more } = {}) => {
    const dir = await mkdtemp(path.join(tmpdir(), "solesync-browser-"));
    dirs.push(dir);
    const d = { ctx: null, page: null, errors: [], offline: false };
    d.start = async (url) => {
      d.ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", headless: true, viewport, locale: "en-IN", timezoneId: "Asia/Kolkata", args, ...more });
      contexts.add(d.ctx);
      d.ctx.setDefaultTimeout(12_000);
      if (d.offline) await d.ctx.setOffline(true);
      d.page = d.ctx.pages()[0] ?? (await d.ctx.newPage());
      const watch = (p) => p.on("pageerror", (e) => d.errors.push(String(e)));
      watch(d.page);
      d.ctx.on("page", watch);
      if (url) await d.go(url);
    };
    d.go = (url) => d.page.goto(base + url, { waitUntil: "domcontentloaded" });
    d.stop = async () => { contexts.delete(d.ctx); await d.ctx.close(); };
    /** What the operating system reports, for this device only. */
    d.setOffline = async (on) => { d.offline = on; await d.ctx.setOffline(on); };
    d.login = async (person = who) => {
      const user = await s.User.findById(s.people[person]._id).lean();
      const now = Math.floor(Date.now() / 1000);
      const token = { uid: String(user._id), sub: String(user._id), name: user.name, email: user.email, picture: null, sv: user.sessionVersion, onboarded: true, sessionExpiresAt: now + 86400, checkedAt: now };
      await d.ctx.addCookies([{ name: COOKIE, value: await encode({ token, secret: process.env.AUTH_SECRET, salt: COOKIE, maxAge: 86400 }), url: base, httpOnly: true, sameSite: "Lax", expires: now + 86400 }]);
    };
    await d.start();
    await d.login();
    return d;
  };

  return {
    s, base, device, log,
    net: (on) => { up = on; if (!on) for (const c of sockets) c.destroy(); },
    close: async () => {
      for (const c of contexts) await c.close().catch(() => {});
      relay.close();
      app.kill();
      await new Promise((r) => (app.exitCode !== null ? r() : app.once("exit", r)));
      for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
      await s.close();
    },
  };
}

// --- What a cashier does -----------------------------------------------------------------------------

export async function prepareCounter(d, slug, name = "Front desk") {
  await d.go(`/w/${slug}/offline`);
  await d.page.getByRole("button", { name: "Prepare this device" }).first().click();
  const box = d.page.getByRole("dialog");
  await box.getByLabel("Name of this counter").fill(name);
  await box.getByLabel("Choose a PIN, 6 to 8 digits").fill(PIN);
  await box.getByLabel("PIN again").fill(PIN);
  await box.getByRole("button", { name: "Prepare this device" }).click();
  await box.getByRole("button", { name: "Done" }).click({ timeout: 60_000 });
  // The worker must be in charge of the page before the connection can go.
  await d.page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
}
export async function unlock(page, pin = PIN) {
  await page.getByLabel("PIN of this device").fill(pin);
  await page.getByRole("button", { name: "Open the counter" }).click();
}
/** Taps the size `n` times, takes cash and gives the bill's reference or number. */
export async function sell(page, label, n = 1) {
  const size = page.getByRole("button", { name: new RegExp(`^Add ${label}\\.`) });
  for (let i = 0; i < n; i++) await size.click();
  await page.getByRole("button", { name: /^Take payment/ }).click();
  const box = page.getByRole("dialog");
  await box.getByRole("button", { name: "Complete sale" }).click();
  const text = await box.getByText(/^(Reference|Bill) \S+,/).innerText();
  await box.getByRole("button", { name: "New bill" }).click();
  return text.split(/[ ,]+/)[1];
}
export async function until(check, what, ms = 30_000) {
  for (const end = Date.now() + ms; ; ) {
    const got = await check();
    if (got) return got;
    if (Date.now() > end) throw new Error(`Waited too long: ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
