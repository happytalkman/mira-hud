import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Who may talk to MIRA, and how much. Every turn is billed to the keys on this server.
 *
 *   MIRA_PASSWORD     visitors enter it once; a signed cookie remembers them for 30 days
 *   MIRA_PUBLIC=1     lets anyone in without a password
 *   MIRA_DAILY_TURNS  turns a day for all visitors together (300)
 *
 * A production server with neither of the first two refuses to talk, so it is never open by accident.
 * The counts live in this process: they restart with it, and each serverless instance keeps its own.
 * The spending limits of the Claude and ElevenLabs accounts are the only hard stop.
 */
const COOKIE = "mira_pass";
const DAYS = 30;
const MINUTE = 60_000;
const TURNS_A_MINUTE = 12;
const TRIES = 5, TRIES_ALL = 50, TRY_WINDOW = 10 * MINUTE;

export type Refusal = { error: "forbidden" | "locked" | "locked_setup" | "slow_down" | "daily_limit" | "wrong_password" | "too_many_tries"; status: number; wait?: number };
export const refuse = ({ error, status, wait }: Refusal) =>
  Response.json({ error }, { status, headers: { "Cache-Control": "no-store", ...(wait ? { "Retry-After": String(Math.ceil(wait / 1000)) } : {}) } });

const password = () => process.env.MIRA_PASSWORD ?? "";
const sign = (until: string) => createHmac("sha256", password()).update(`mira:${until}`).digest("hex");
const same = (a: string, b: string) => {
  const [x, y] = [a, b].map((s) => createHash("sha256").update(s).digest());
  return timingSafeEqual(x, y);
};

function hasPass(request: Request) {
  const value = request.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? "";
  const [until, mark] = value.split(".");
  return Boolean(until && mark) && Number(until) > Date.now() && same(mark, sign(until));
}

/** Null when the visitor may come in. */
export function atTheDoor(request: Request): Refusal | null {
  // Other websites must not be able to spend these keys through a visitor's browser.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return { error: "forbidden", status: 403 };
  if (password()) return hasPass(request) ? null : { error: "locked", status: 401 };
  if (process.env.NODE_ENV === "production" && process.env.MIRA_PUBLIC !== "1") return { error: "locked_setup", status: 503 };
  return null;
}

// ---- Counting
const seen = new Map<string, number[]>();
/** Notes one more event, or says how long to wait when the window is full. */
function count(key: string, limit: number, span: number): number {
  const now = Date.now();
  if (seen.size > 5000) for (const [k, times] of seen) if (now - times[times.length - 1] > TRY_WINDOW) seen.delete(k);
  const recent = (seen.get(key) ?? []).filter((t) => now - t < span);
  if (recent.length >= limit) return span - (now - recent[0]);
  seen.set(key, [...recent, now]);
  return 0;
}

/** The address the host reports. A visitor can fake it where no proxy sets it, hence the limits for everyone together. */
const visitor = (request: Request) =>
  request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";

let day = "", today = 0;
/** Counts one turn. Null when it fits the limits. */
export function countTurn(request: Request): Refusal | null {
  const wait = count(`turn ${visitor(request)}`, TURNS_A_MINUTE, MINUTE);
  if (wait) return { error: "slow_down", status: 429, wait };
  const date = new Date().toISOString().slice(0, 10);
  if (date !== day) { day = date; today = 0; }
  const set = process.env.MIRA_DAILY_TURNS?.trim();
  const limit = set && Number(set) >= 0 ? Number(set) : 300;
  if (today >= limit) return { error: "daily_limit", status: 429, wait: Date.parse(`${date}T24:00:00Z`) - Date.now() };
  today++;
  return null;
}

/** Checks a password. Gives the cookie to set, or why not. */
export function enter(request: Request, given: unknown): { cookie: string } | Refusal {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return { error: "forbidden", status: 403 };
  if (!password()) return { error: "locked_setup", status: 503 };
  const wait = count(`try ${visitor(request)}`, TRIES, TRY_WINDOW) || count("try all", TRIES_ALL, TRY_WINDOW);
  if (wait) return { error: "too_many_tries", status: 429, wait };
  if (typeof given !== "string" || !same(given, password())) return { error: "wrong_password", status: 401 };
  seen.delete(`try ${visitor(request)}`);
  const until = String(Date.now() + DAYS * 24 * 60 * MINUTE);
  const https = (request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol).startsWith("https");
  return { cookie: `${COOKIE}=${until}.${sign(until)}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; SameSite=Strict${https ? "; Secure" : ""}` };
}
