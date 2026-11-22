import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

export const DEMO_EMAIL_DOMAIN = "@demo.masarik.local";
export const DEMO_SEED_TAG = "masarik-t046-demo";
export const DEMO_UUID_PREFIX = "d0460000-0000-4000-8000-";

/**
 * Loads environment variables from `.env.local` and `.env` (without overriding
 * already-set shell environment variables). Never logs secret values.
 */
export function loadLocalEnv(cwd = process.cwd()) {
  for (const fileName of [".env.local", ".env"]) {
    const filePath = path.join(cwd, fileName);
    if (!fs.existsSync(filePath)) {
      continue;
    }

    const content = fs.readFileSync(filePath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) {
        continue;
      }
      const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!match) {
        continue;
      }
      const key = match[1];
      let value = match[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

/**
 * Creates a server-side Supabase administrative client for CLI seeding/cleanup.
 * Requires `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
 */
export function createSeedAdminClient() {
  loadLocalEnv();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment / .env.local.",
    );
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

/**
 * Checks whether an auth user strictly belongs to the T-046 demo dataset.
 */
export function isDemoAuthUser(user) {
  if (!user || typeof user.email !== "string") {
    return false;
  }
  const emailLower = user.email.trim().toLowerCase();
  const hasDemoDomain = emailLower.endsWith(DEMO_EMAIL_DOMAIN);
  const hasDemoTag = user.user_metadata?.demo_seed_tag === DEMO_SEED_TAG;
  return hasDemoDomain && hasDemoTag;
}

/**
 * Lists all auth users matching the T-046 demo marker (paginated safely).
 */
export async function listDemoAuthUsers(supabase) {
  const demoUsers = [];
  let page = 1;
  const perPage = 100;

  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error) {
      throw new Error(`Failed to list auth users: ${error.message}`);
    }
    const batch = data?.users ?? [];
    for (const user of batch) {
      if (isDemoAuthUser(user)) {
        demoUsers.push(user);
      }
    }
    if (batch.length < perPage) {
      break;
    }
    page += 1;
  }

  return demoUsers;
}
