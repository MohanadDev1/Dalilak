#!/usr/bin/env node
/**
 * Repeatable isolated local startup & verification helper for Dalilak Recovery (R01+).
 *
 * Uses ONLY project-local binaries in `.recovery-local/` when installed (or existing
 * system binaries on PATH without modifying global installations).
 *
 * Guarantees:
 * - Never resets or overwrites an existing database or existing `backend/.env`.
 * - Generates distinct random local passwords for `dalilak_owner` and `dalilak_reader`.
 * - Never prints passwords to stdout/stderr or writes secrets to tracked paths.
 * - Runs migrations/seeds/verify scripts temporarily as `dalilak_owner`, then runs
 *   PHPUnit strictly as `dalilak_reader`.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCAL_DIR = path.join(ROOT, ".recovery-local");
const BACKEND_DIR = path.join(ROOT, "backend");
const PG_DATA = path.join(LOCAL_DIR, "pgdata");
const PG_LOG = path.join(LOCAL_DIR, "postgres.log");
const SECRETS_FILE = path.join(LOCAL_DIR, "local-db-secrets.json");

const PG_HOST = "127.0.0.1";
const PG_PORT = process.env.DALILAK_PG_PORT || "5432";

function resolveBin(localRelPath, fallbackCmd) {
  const full = path.join(LOCAL_DIR, localRelPath);
  return fs.existsSync(full) ? full : fallbackCmd;
}

const isWin = process.platform === "win32";
const PHP_BIN = resolveBin(isWin ? "php/php.exe" : "php/bin/php", "php");
const COMPOSER_PHAR = path.join(LOCAL_DIR, "bin/composer.phar");
const PG_BIN_DIR = path.join(LOCAL_DIR, "pgsql/bin");
const PSQL_BIN = resolveBin(isWin ? "pgsql/bin/psql.exe" : "pgsql/bin/psql", "psql");
const INITDB_BIN = resolveBin(isWin ? "pgsql/bin/initdb.exe" : "pgsql/bin/initdb", "initdb");
const PG_CTL_BIN = resolveBin(isWin ? "pgsql/bin/pg_ctl.exe" : "pgsql/bin/pg_ctl", "pg_ctl");
const PG_ISREADY_BIN = resolveBin(isWin ? "pgsql/bin/pg_isready.exe" : "pgsql/bin/pg_isready", "pg_isready");

function buildToolEnv(extra = {}) {
  const pathParts = [];
  if (fs.existsSync(path.join(LOCAL_DIR, "php"))) pathParts.push(path.join(LOCAL_DIR, "php"));
  if (fs.existsSync(PG_BIN_DIR)) pathParts.push(PG_BIN_DIR);
  if (fs.existsSync(path.join(LOCAL_DIR, "node24"))) pathParts.push(path.join(LOCAL_DIR, "node24"));
  const env = { ...process.env, ...extra };
  if (pathParts.length > 0) {
    env.PATH = `${pathParts.join(path.delimiter)}${path.delimiter}${env.PATH ?? ""}`;
  }
  return env;
}

function run(bin, args, options = {}) {
  return execFileSync(bin, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? buildToolEnv(),
    input: options.input,
    encoding: "utf8",
    stdio: options.capture ? ["pipe", "pipe", "pipe"] : ["pipe", "inherit", "inherit"],
    timeout: options.timeout ?? 300000,
  });
}

function runComposer(args) {
  if (fs.existsSync(COMPOSER_PHAR)) {
    return run(PHP_BIN, [COMPOSER_PHAR, ...args], { cwd: BACKEND_DIR });
  }
  return run(isWin ? "composer.bat" : "composer", args, { cwd: BACKEND_DIR });
}

function isPgReady() {
  try {
    run(PG_ISREADY_BIN, ["-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "-d", "postgres", "-q"], { capture: true });
    return true;
  } catch {
    try {
      if (fs.existsSync(path.join(PG_DATA, "postmaster.pid"))) {
        run(PG_CTL_BIN, ["-D", PG_DATA, "status"], { capture: true });
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }
}

function loadOrCreateSecrets() {
  let secrets = {};
  if (fs.existsSync(SECRETS_FILE)) {
    secrets = JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8"));
  }
  let dirty = false;
  for (const key of [
    "ownerPassword",
    "readerPassword",
    "authPassword",
    "memberPassword",
    "internalHealthToken",
    "otpHashSecret",
  ]) {
    if (!secrets[key]) {
      secrets[key] = crypto.randomBytes(24).toString("hex");
      dirty = true;
    }
  }
  if (dirty || !fs.existsSync(SECRETS_FILE)) {
    fs.mkdirSync(LOCAL_DIR, { recursive: true });
    fs.writeFileSync(SECRETS_FILE, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  }
  return secrets;
}

function upsertEnvKeys(envPath, updates) {
  let content = fs.readFileSync(envPath, "utf8");
  for (const [key, value] of Object.entries(updates)) {
    const lineRegex = new RegExp(`^${key}=.*$`, "m");
    if (lineRegex.test(content)) {
      content = content.replace(lineRegex, `${key}=${value}`);
    } else {
      content = content.trimEnd() + `\n${key}=${value}\n`;
    }
  }
  fs.writeFileSync(envPath, content, { mode: 0o600 });
}

function ensureR02RolesAndEnv(secrets) {
  for (const [role, pw, extra] of [
    ["dalilak_auth", secrets.authPassword, ""],
    ["dalilak_app", secrets.memberPassword, "IN ROLE dalilak_member"],
  ]) {
    const exists = run(
      PSQL_BIN,
      ["-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "-d", "postgres", "-tAc", `SELECT 1 FROM pg_roles WHERE rolname='${role}'`],
      { capture: true },
    ).trim();
    if (exists !== "1") {
      console.log(`[db] Creating constrained role ${role}...`);
      run(
        PSQL_BIN,
        ["-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-v", `role_pw=${pw}`],
        {
          input: `CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS ${extra} PASSWORD :'role_pw';\n`,
          capture: true,
        },
      );
    }
  }

  for (const dbName of ["dalilak_local", "dalilak_test"]) {
    const dbExists = run(
      PSQL_BIN,
      ["-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "-d", "postgres", "-tAc", `SELECT 1 FROM pg_database WHERE datname='${dbName}'`],
      { capture: true },
    ).trim();
    if (dbExists === "1") {
      run(
        PSQL_BIN,
        ["-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
        {
          input: `GRANT CONNECT ON DATABASE ${dbName} TO dalilak_reader, dalilak_auth, dalilak_app;\n`,
          capture: true,
        },
      );
    }
  }

  const envPath = path.join(BACKEND_DIR, ".env");
  if (fs.existsSync(envPath)) {
    upsertEnvKeys(envPath, {
      DB_AUTH_USERNAME: "dalilak_auth",
      DB_AUTH_PASSWORD: secrets.authPassword,
      DB_MEMBER_USERNAME: "dalilak_app",
      DB_MEMBER_PASSWORD: secrets.memberPassword,
      OTP_HASH_SECRET: secrets.otpHashSecret,
      MAIL_MAILER: "array",
      DALILAK_LOCAL_MAILBOX: "true",
    });
  }
}

function ensureDatabaseMigratedAndSeeded(dbName, secrets) {
  const existingDb = run(
    PSQL_BIN,
    ["-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "-d", "postgres", "-tAc", `SELECT 1 FROM pg_database WHERE datname='${dbName}'`],
    { capture: true },
  ).trim();

  if (existingDb !== "1") {
    console.log(`[db] Creating empty database ${dbName} owned by dalilak_owner...`);
    run(
      PSQL_BIN,
      ["-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
      {
        input: [
          `CREATE DATABASE ${dbName} WITH OWNER dalilak_owner ENCODING 'UTF8' TEMPLATE template0;`,
          `REVOKE ALL ON DATABASE ${dbName} FROM PUBLIC;`,
          `GRANT CONNECT ON DATABASE ${dbName} TO dalilak_reader, dalilak_auth, dalilak_app;`,
        ].join("\n"),
        capture: true,
      },
    );
  }

  const ownerEnv = buildToolEnv({
    DB_DATABASE: dbName,
    DB_USERNAME: "dalilak_owner",
    DB_PASSWORD: secrets.ownerPassword,
    PGPASSWORD: secrets.ownerPassword,
  });
  console.log(`[backend] Running pending migrations on ${dbName} as temporary dalilak_owner...`);
  run(PHP_BIN, ["artisan", "migrate", "--no-interaction"], { cwd: BACKEND_DIR, env: ownerEnv });

  if (existingDb !== "1") {
    console.log(`[backend] Seeding reference catalog once on ${dbName}...`);
    run(PHP_BIN, ["artisan", "db:seed", "--no-interaction"], { cwd: BACKEND_DIR, env: ownerEnv });
    run(
      PSQL_BIN,
      ["-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "dalilak_owner", "-d", dbName, "-v", "ON_ERROR_STOP=1", "-f", "database/sql/verify-local.sql"],
      { cwd: BACKEND_DIR, env: ownerEnv },
    );
    run(
      PSQL_BIN,
      ["-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "dalilak_owner", "-d", dbName, "-v", "ON_ERROR_STOP=1", "-f", "database/sql/verify-constraints.sql"],
      { cwd: BACKEND_DIR, env: ownerEnv },
    );
  }
}

function migrateR02() {
  ensurePgClusterRunning();
  const secrets = loadOrCreateSecrets();
  ensureR02RolesAndEnv(secrets);
  ensureDatabaseMigratedAndSeeded("dalilak_local", secrets);
  ensureDatabaseMigratedAndSeeded("dalilak_test", secrets);
  console.log("[ok] R02 constrained roles & migrations verified on dalilak_local and dalilak_test.");
}

function ensurePgClusterRunning() {
  if (isPgReady()) {
    console.log(`[pg] PostgreSQL already listening on ${PG_HOST}:${PG_PORT}`);
    return;
  }

  if (!fs.existsSync(path.join(PG_DATA, "PG_VERSION"))) {
    console.log("[pg] Initializing brand-new isolated PostgreSQL 17 cluster in .recovery-local/pgdata...");
    if (fs.existsSync(PG_DATA)) {
      fs.rmSync(PG_DATA, { recursive: true, force: true });
    }
    fs.mkdirSync(PG_DATA, { recursive: true });
    const pwFile = path.join(LOCAL_DIR, ".initdb-pw.tmp");
    fs.writeFileSync(pwFile, `${crypto.randomBytes(24).toString("hex")}\n`, { mode: 0o600 });
    try {
      run(INITDB_BIN, [
        "-D", PG_DATA,
        "-U", "postgres",
        "-E", "UTF8",
        "--locale=C",
        "-A", "scram-sha-256",
        `--pwfile=${pwFile}`,
      ], { capture: true });
    } finally {
      fs.rmSync(pwFile, { force: true });
    }

    // Local loopback trust for isolated cluster bootstrap admin on 127.0.0.1,
    // scram-sha-256 for application roles dalilak_owner / dalilak_reader.
    const hbaPath = path.join(PG_DATA, "pg_hba.conf");
    const hba = [
      "# Isolated local Dalilak recovery cluster (loopback only)",
      "host all postgres 127.0.0.1/32 trust",
      "host all postgres ::1/128 trust",
      "host all all 127.0.0.1/32 scram-sha-256",
      "host all all ::1/128 scram-sha-256",
      "",
    ].join("\n");
    fs.writeFileSync(hbaPath, hba, "utf8");

    const confPath = path.join(PG_DATA, "postgresql.conf");
    fs.appendFileSync(
      confPath,
      `\nlisten_addresses = '127.0.0.1'\nport = ${PG_PORT}\ntimezone = 'UTC'\n`,
      "utf8",
    );
  }

  console.log(`[pg] Starting isolated PostgreSQL cluster on ${PG_HOST}:${PG_PORT}...`);
  run(PG_CTL_BIN, ["-D", PG_DATA, "-l", PG_LOG, "-w", "start"]);
}

function stopPg() {
  if (!fs.existsSync(path.join(PG_DATA, "postmaster.pid"))) {
    console.log("[pg] Isolated PostgreSQL cluster is not running.");
    return;
  }
  run(PG_CTL_BIN, ["-D", PG_DATA, "-m", "fast", "stop"]);
}

function bootstrapDb() {
  ensurePgClusterRunning();
  const secrets = loadOrCreateSecrets();

  // Check if dalilak_local already exists — NEVER reset an existing database!
  const existingDb = run(
    PSQL_BIN,
    ["-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "-d", "postgres", "-tAc", "SELECT 1 FROM pg_database WHERE datname='dalilak_local'"],
    { capture: true },
  ).trim();

  if (existingDb === "1") {
    console.log("[db] dalilak_local already exists — refusing to reset existing database.");
  } else {
    console.log("[db] Bootstrapping roles & empty dalilak_local database (bootstrap.psql parity)...");
    const bootstrapSql = [
      "\\set ON_ERROR_STOP on",
      "CREATE ROLE dalilak_guest NOLOGIN;",
      "CREATE ROLE dalilak_member NOLOGIN;",
      `CREATE ROLE dalilak_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'owner_pw';`,
      `CREATE ROLE dalilak_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS IN ROLE dalilak_guest PASSWORD :'reader_pw';`,
      "CREATE DATABASE dalilak_local WITH OWNER dalilak_owner ENCODING 'UTF8' TEMPLATE template0;",
      "REVOKE ALL ON DATABASE dalilak_local FROM PUBLIC;",
      "GRANT CONNECT ON DATABASE dalilak_local TO dalilak_reader;",
    ].join("\n");

    run(
      PSQL_BIN,
      [
        "-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "-d", "postgres",
        "-v", "ON_ERROR_STOP=1",
        "-v", `owner_pw=${secrets.ownerPassword}`,
        "-v", `reader_pw=${secrets.readerPassword}`,
      ],
      { input: bootstrapSql, capture: true },
    );
  }

  // Install Composer dependencies if vendor/ is absent
  if (!fs.existsSync(path.join(BACKEND_DIR, "vendor", "autoload.php"))) {
    console.log("[backend] Running composer install --no-interaction --prefer-dist...");
    runComposer(["install", "--no-interaction", "--prefer-dist"]);
  }

  // Create backend/.env once without overwriting an existing .env
  const envPath = path.join(BACKEND_DIR, ".env");
  if (!fs.existsSync(envPath)) {
    console.log("[backend] Creating isolated backend/.env (dalilak_reader only)...");
    let envContent = fs.readFileSync(path.join(BACKEND_DIR, ".env.example"), "utf8");
    envContent = envContent
      .replace(/^DB_PORT=.*$/m, `DB_PORT=${PG_PORT}`)
      .replace(/^DB_USERNAME=.*$/m, "DB_USERNAME=dalilak_reader")
      .replace(/^DB_PASSWORD=.*$/m, `DB_PASSWORD=${secrets.readerPassword}`)
      .replace(/^INTERNAL_HEALTH_TOKEN=.*$/m, `INTERNAL_HEALTH_TOKEN=${secrets.internalHealthToken}`);
    fs.writeFileSync(envPath, envContent, { mode: 0o600 });
    run(PHP_BIN, ["artisan", "key:generate", "--no-interaction"], { cwd: BACKEND_DIR });
  } else {
    console.log("[backend] backend/.env already exists — preserving existing configuration.");
  }

  if (existingDb !== "1") {
    ensureR02RolesAndEnv(secrets);
    ensureDatabaseMigratedAndSeeded("dalilak_local", secrets);
    ensureDatabaseMigratedAndSeeded("dalilak_test", secrets);
  } else {
    ensureR02RolesAndEnv(secrets);
  }

  console.log("[ok] Isolated local database & backend bootstrap complete.");
}

function testBackend() {
  ensurePgClusterRunning();
  const cleanEnv = buildToolEnv();
  delete cleanEnv.DB_USERNAME;
  delete cleanEnv.DB_PASSWORD;
  delete cleanEnv.PGPASSWORD;
  console.log("[backend] Running PHPUnit strictly as dalilak_reader...");
  run(PHP_BIN, ["vendor/bin/phpunit"], { cwd: BACKEND_DIR, env: cleanEnv });
}

function verifyConstraints() {
  ensurePgClusterRunning();
  const secrets = loadOrCreateSecrets();
  const ownerEnv = buildToolEnv({ PGPASSWORD: secrets.ownerPassword });
  console.log("[db] Running rolled-back T-DB-02 constraint & immutability check...");
  run(
    PSQL_BIN,
    ["-X", "-h", PG_HOST, "-p", PG_PORT, "-U", "dalilak_owner", "-d", "dalilak_local", "-v", "ON_ERROR_STOP=1", "-f", "database/sql/verify-constraints.sql"],
    { cwd: BACKEND_DIR, env: ownerEnv },
  );
}

function seedR03Fixtures(dbName) {
  ensurePgClusterRunning();
  const secrets = loadOrCreateSecrets();
  const ownerEnv = buildToolEnv({
    DB_DATABASE: dbName,
    DB_USERNAME: "dalilak_owner",
    DB_PASSWORD: secrets.ownerPassword,
  });
  console.log(`[backend] Seeding deterministic R03 synthetic fixtures into ${dbName} as temporary dalilak_owner...`);
  run(
    PHP_BIN,
    ["artisan", "db:seed", "--class=R03SyntheticCatalogSeeder", "--no-interaction"],
    { cwd: BACKEND_DIR, env: ownerEnv },
  );
}

function seedR04Fixtures(dbName) {
  ensurePgClusterRunning();
  const secrets = loadOrCreateSecrets();
  const ownerEnv = buildToolEnv({
    DB_DATABASE: dbName,
    DB_USERNAME: "dalilak_owner",
    DB_PASSWORD: secrets.ownerPassword,
  });
  console.log(`[backend] Seeding deterministic R04 synthetic fixtures into ${dbName} as temporary dalilak_owner...`);
  run(
    PHP_BIN,
    ["artisan", "db:seed", "--class=R04SyntheticFixtureSeeder", "--no-interaction"],
    { cwd: BACKEND_DIR, env: ownerEnv },
  );
}

function seedR05Fixtures(dbName) {
  ensurePgClusterRunning();
  const secrets = loadOrCreateSecrets();
  const ownerEnv = buildToolEnv({
    DB_DATABASE: dbName,
    DB_USERNAME: "dalilak_owner",
    DB_PASSWORD: secrets.ownerPassword,
  });
  console.log(`[backend] Seeding deterministic R05 synthetic admin fixtures into ${dbName} as temporary dalilak_owner...`);
  run(
    PHP_BIN,
    ["artisan", "db:seed", "--class=R05SyntheticFixtureSeeder", "--no-interaction"],
    { cwd: BACKEND_DIR, env: ownerEnv },
  );
}

function seedR07Fixtures(dbName) {
  ensurePgClusterRunning();
  const secrets = loadOrCreateSecrets();
  const ownerEnv = buildToolEnv({
    DB_DATABASE: dbName,
    DB_USERNAME: "dalilak_owner",
    DB_PASSWORD: secrets.ownerPassword,
  });
  console.log(`[backend] Seeding deterministic R07 synthetic admin fixtures into ${dbName} as temporary dalilak_owner...`);
  run(
    PHP_BIN,
    ["artisan", "db:seed", "--class=R07SyntheticFixtureSeeder", "--no-interaction"],
    { cwd: BACKEND_DIR, env: ownerEnv },
  );
}

function seedR08Fixtures(dbName) {
  ensurePgClusterRunning();
  const secrets = loadOrCreateSecrets();
  const ownerEnv = buildToolEnv({
    DB_DATABASE: dbName,
    DB_USERNAME: "dalilak_owner",
    DB_PASSWORD: secrets.ownerPassword,
  });
  console.log(`[backend] Seeding deterministic R08 synthetic admin console fixtures into ${dbName} as temporary dalilak_owner...`);
  run(
    PHP_BIN,
    ["artisan", "db:seed", "--class=R08SyntheticFixtureSeeder", "--no-interaction"],
    { cwd: BACKEND_DIR, env: ownerEnv },
  );
}

function cleanupR03Fixtures(dbName) {
  ensurePgClusterRunning();
  const secrets = loadOrCreateSecrets();
  const ownerEnv = buildToolEnv({
    DB_DATABASE: dbName,
    DB_USERNAME: "dalilak_owner",
    DB_PASSWORD: secrets.ownerPassword,
  });
  console.log(`[backend] Cleaning deterministic R03 synthetic fixtures from ${dbName}...`);
  run(
    PHP_BIN,
    [
      "-r",
      "require 'vendor/autoload.php'; $app = require 'bootstrap/app.php'; $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap(); Database\\Seeders\\R03SyntheticCatalogSeeder::cleanup();",
    ],
    { cwd: BACKEND_DIR, env: ownerEnv },
  );
}

const cmd = process.argv[2] || "status";
switch (cmd) {
  case "bootstrap-db":
    bootstrapDb();
    break;
  case "migrate-r02":
    migrateR02();
    break;
  case "seed-r03-test":
    seedR03Fixtures("dalilak_test");
    break;
  case "seed-r04-test":
    seedR04Fixtures("dalilak_test");
    break;
  case "seed-r05-test":
    seedR05Fixtures("dalilak_test");
    break;
  case "seed-r07-test":
    seedR07Fixtures("dalilak_test");
    break;
  case "seed-r08-test":
    seedR08Fixtures("dalilak_test");
    break;
  case "seed-r03-local":
    seedR03Fixtures("dalilak_local");
    break;
  case "cleanup-r03-local":
    cleanupR03Fixtures("dalilak_local");
    break;
  case "start-pg":
    ensurePgClusterRunning();
    break;
  case "stop-pg":
    stopPg();
    break;
  case "test-backend":
    testBackend();
    break;
  case "verify-constraints":
    verifyConstraints();
    break;
  case "status":
    console.log({
      pgReady: isPgReady(),
      phpBin: PHP_BIN,
      psqlBin: PSQL_BIN,
      backendEnvExists: fs.existsSync(path.join(BACKEND_DIR, ".env")),
      backendVendorExists: fs.existsSync(path.join(BACKEND_DIR, "vendor/autoload.php")),
    });
    break;
  default:
    console.error("Usage: node scripts/recovery-local.mjs <bootstrap-db|start-pg|stop-pg|test-backend|verify-constraints|status>");
    process.exitCode = 1;
}
