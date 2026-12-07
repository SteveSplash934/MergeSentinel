import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Pool } from "pg";
import { requireEnvVar } from "@/lib/env";

let pgPool: Pool | null = null;
let serviceClient: SupabaseClient | null = null;
let anonClient: SupabaseClient | null = null;

/**
 * Direct Postgres pool using hosted Supabase DATABASE_URL.
 * Used by Better Auth and transactional server operations.
 */
export function getPgPool(): Pool {
  if (pgPool) return pgPool;
  const connectionString = requireEnvVar("DATABASE_URL");
  pgPool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: { rejectUnauthorized: false },
  });
  return pgPool;
}

/**
 * Server-only Supabase client with service_role key.
 * NEVER import or call from client components.
 */
export function getSupabaseServiceClient(): SupabaseClient {
  if (typeof window !== "undefined") {
    throw new Error("getSupabaseServiceClient must never run in the browser.");
  }
  if (serviceClient) return serviceClient;
  const url = requireEnvVar("NEXT_PUBLIC_SUPABASE_URL");
  const serviceKey = requireEnvVar("SUPABASE_SERVICE_ROLE_KEY");
  serviceClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return serviceClient;
}

/**
 * Supabase anon client (subject to RLS).
 */
export function getSupabaseAnonClient(): SupabaseClient {
  if (anonClient) return anonClient;
  const url = requireEnvVar("NEXT_PUBLIC_SUPABASE_URL");
  const anonKey = requireEnvVar("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  anonClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return anonClient;
}
