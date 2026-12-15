import crypto from "crypto";
import { cookies } from "next/headers";

export const ADMIN_COOKIE_NAME = "pans_admin_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function getAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || "").trim();
}

function getSigningSecret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET ||
    process.env.ADMIN_PASSWORD ||
    "pans-courseware-session-key"
  ).trim();
}

export function isAdminPasswordConfigured(): boolean {
  return getAdminPassword().length >= 4;
}

export function verifyAdminPassword(inputPassword: string): boolean {
  const expected = getAdminPassword();
  if (!expected || !inputPassword) return false;

  const a = Buffer.from(inputPassword.trim());
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createAdminSessionToken(): string {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = `admin:${exp}`;
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("hex");
  return Buffer.from(`${payload}:${sig}`).toString("base64url");
}

export function verifyAdminSessionToken(token: string | undefined): boolean {
  if (!token || !isAdminPasswordConfigured()) return false;
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts = decoded.split(":");
    if (parts.length !== 3) return false;
    const [role, expStr, providedSig] = parts;
    if (role !== "admin") return false;

    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Date.now() > exp) return false;

    const expectedSig = crypto
      .createHmac("sha256", getSigningSecret())
      .update(`${role}:${expStr}`)
      .digest("hex");

    const a = Buffer.from(providedSig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function isAdminAuthenticated(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  return verifyAdminSessionToken(token);
}
