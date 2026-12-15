import { createClient, SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = (
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.SUPABASE_URL ||
  ""
).trim();

const supabaseAnonKey = (
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  ""
).trim();

const supabaseServiceKey = (
  process.env.SUPABASE_SERVICE_ROLE_KEY || ""
).trim();

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    supabaseUrl.startsWith("http") &&
    !supabaseUrl.includes("your-project") &&
    !supabaseUrl.includes("placeholder")
);

export const supabase: SupabaseClient = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
      },
    })
  : createClient("https://placeholder.supabase.co", "placeholder-anon-key", {
      auth: { persistSession: false },
    });

/**
 * Elevated server-side client for admin API routes (uses SUPABASE_SERVICE_ROLE_KEY when set)
 */
export const supabaseAdmin: SupabaseClient =
  isSupabaseConfigured && supabaseServiceKey
    ? createClient(supabaseUrl, supabaseServiceKey, {
        auth: {
          persistSession: false,
        },
      })
    : supabase;

export function getSupabaseConfigStatus() {
  return {
    isConfigured: isSupabaseConfigured,
    urlConfigured: Boolean(
      supabaseUrl &&
        supabaseUrl.startsWith("http") &&
        !supabaseUrl.includes("your-project") &&
        !supabaseUrl.includes("placeholder")
    ),
    anonKeyConfigured: Boolean(
      supabaseAnonKey &&
        supabaseAnonKey !== "placeholder-anon-key" &&
        supabaseAnonKey.length > 20
    ),
    serviceKeyConfigured: Boolean(
      supabaseServiceKey &&
        !supabaseServiceKey.includes("your-supabase") &&
        supabaseServiceKey.length > 20
    ),
    projectHost: supabaseUrl
      ? supabaseUrl.replace(/^https?:\/\//, "").split("/")[0]
      : null,
  };
}
