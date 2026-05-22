/**
 * athena-sync.ts
 * Place at: kepler-backend/upload-service/src/athena-sync.ts
 *
 * Queries Athena and streams rows into Postgres points table.
 * Mirrors the same insert pattern used by streamCSVIntoDB in server.ts.
 *
 * Install deps first:
 *   bun add @aws-sdk/client-athena @classmethod/athena-query
 */

import { Athena } from "@aws-sdk/client-athena";
import AthenaQuery from "@classmethod/athena-query";
import postgres from "postgres";

// ── Types ─────────────────────────────────────────────────────────────────────

export type AthenaSyncOptions = {
  /** Dataset name shown in the catalog (e.g. "Swap Stations – live") */
  datasetName: string;
  /** UUID to use as the dataset id. Caller generates this so it can register
   *  the dataset in the datasets table before/after the sync. */
  datasetId: string;
  projectId: string;
  /** Column name for longitude. Defaults to "location_nc_lng". */
  lngColumn?: string;
  /** Column name for latitude. Defaults to "location_nc_lat". */
  latColumn?: string;
  /** Max rows pulled from Athena (safety cap). Defaults to 50 000. */
  limit?: number;
  /**
   * Full SQL to run. Must SELECT lngColumn + latColumn.
   * A LIMIT clause is injected automatically if not present.
   */
  sql: string;
};

export type AthenaSyncResult = {
  inserted: number;
  skipped: number;
  queryMs: number;
  insertMs: number;
  columns: string[];
};

// ── Env helpers ───────────────────────────────────────────────────────────────

const REQUIRED_ENV = [
  "ATHENA_REGION",
  "ATHENA_ACCESS_KEY_ID",
  "ATHENA_SECRET_ACCESS_KEY",
  "ATHENA_OUTPUTLOCATION",
  "ATHENA_DATABASE",
  "ATHENA_CATALOG",
] as const;

export function isAthenaConfigured(): boolean {
  return REQUIRED_ENV.every((k) => Boolean(process.env[k]));
}

function assertAthenaEnv(): {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  outputLocation: string;
  database: string;
  catalog: string;
} {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length) {
    throw new Error(`Missing Athena env vars: ${missing.join(", ")}`);
  }
  return {
    region: process.env.ATHENA_REGION!,
    accessKeyId: process.env.ATHENA_ACCESS_KEY_ID!,
    secretAccessKey: process.env.ATHENA_SECRET_ACCESS_KEY!,
    outputLocation: process.env.ATHENA_OUTPUTLOCATION!,
    database: process.env.ATHENA_DATABASE!,
    catalog: process.env.ATHENA_CATALOG!,
  };
}

// ── Rate limiter — max 50 Athena queries per rolling hour ─────────────────────
//
// Uses a simple sliding-window log: stores the timestamp of each query and
// drops entries older than the window before checking the count.
// This is process-scoped (resets on restart), which is intentional —
// it guards against runaway usage within a single server session.

const RATE_LIMIT_MAX      = 50;               // max queries allowed …
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // … per rolling hour

const _queryTimestamps: number[] = [];

export type RateLimitStatus = {
  allowed: boolean;
  used: number;
  remaining: number;
  limit: number;
  windowMs: number;
  resetsInMs: number | null; // ms until the oldest query falls out of the window
};

/**
 * Check (and optionally record) a query against the rate limit.
 * Call with `record: false` to inspect without consuming a slot.
 */
export function checkRateLimit(record = true): RateLimitStatus {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  // Drop entries outside the rolling window
  while (_queryTimestamps.length > 0 && _queryTimestamps[0] < cutoff) {
    _queryTimestamps.shift();
  }

  const used      = _queryTimestamps.length;
  const remaining = Math.max(0, RATE_LIMIT_MAX - used);
  const allowed   = used < RATE_LIMIT_MAX;

  const oldest = _queryTimestamps[0] ?? null;
  const resetsInMs = oldest !== null ? oldest + RATE_LIMIT_WINDOW_MS - now : null;

  if (allowed && record) {
    _queryTimestamps.push(now);
  }

  return { allowed, used, remaining, limit: RATE_LIMIT_MAX, windowMs: RATE_LIMIT_WINDOW_MS, resetsInMs };
}

// ── Lazy singleton client ─────────────────────────────────────────────────────

let _client: InstanceType<typeof AthenaQuery> | null = null;

function getAthenaClient(): InstanceType<typeof AthenaQuery> {
  if (_client) return _client;
  const env = assertAthenaEnv();
  const athena = new Athena({
    region: env.region,
    credentials: {
      accessKeyId: env.accessKeyId,
      secretAccessKey: env.secretAccessKey,
    },
  });
  _client = new AthenaQuery(athena, {
    catalog: env.catalog,
    db: env.database,
    outputLocation: env.outputLocation,
  });
  return _client;
}

// ── Main export ───────────────────────────────────────────────────────────────

/**
 * Runs an Athena SQL query and bulk-inserts the results into the `points`
 * table in Postgres — exactly as if the user had uploaded a CSV.
 *
 * The caller is responsible for calling registerDataset() afterwards
 * (same as the CSV upload path in server.ts).
 */
// athena-sync.ts

export async function syncAthenaToPostgres(
  sql: ReturnType<typeof postgres>,
  opts: AthenaSyncOptions
): Promise<AthenaSyncResult> {
  const {
    datasetId,
    projectId,
    lngColumn = "location_nc_lng",
    latColumn = "location_nc_lat",
    limit = 50,   // ← was 50_000
  } = opts;

  // Hard cap — clamp whatever the caller passes to 50 during prototyping
  const safeCap = Math.min(limit, 50);  // ← add this line

  // Rewrite the existing LIMIT in the SQL or inject one
  const hasLimit = /\bLIMIT\s+\d+/i.test(opts.sql);
  const safeSql = hasLimit
    ? opts.sql.replace(/\bLIMIT\s+\d+/i, `LIMIT ${safeCap}`)  // ← override existing LIMIT
    : `${opts.sql.trimEnd().replace(/;$/, "")} LIMIT ${safeCap}`;
    
  // ── 1. Rate-limit check ───────────────────────────────────────────────────
  // record=true consumes a slot atomically — if the query is rejected the
  // timestamp is never pushed, so the slot isn't wasted.
  const rateLimit = checkRateLimit(true);
  if (!rateLimit.allowed) {
    const resets = rateLimit.resetsInMs !== null
      ? `Resets in ${Math.ceil(rateLimit.resetsInMs / 60_000)} min.`
      : "";
    throw new Error(
      `Athena rate limit reached: ${RATE_LIMIT_MAX} queries per hour. ${resets}`
    );
  }

  // ── 2. Query Athena ───────────────────────────────────────────────────────
  const client = getAthenaClient();
  const t0 = Date.now();
  const rows = (await Array.fromAsync(
    client.query(safeSql)
  )) as Record<string, unknown>[];
  const queryMs = Date.now() - t0;

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];

  // ── 3. Insert into Postgres ───────────────────────────────────────────────
  let inserted = 0;
  let skipped = 0;
  const t1 = Date.now();
  const BATCH = 500;

  await sql.begin(async (tx) => {
    let batch: { lng: number; lat: number; props: Record<string, unknown> }[] = [];

    const flush = async () => {
      for (const { lng, lat, props } of batch) {
        await tx.unsafe(
          `INSERT INTO points (dataset_id, project_id, geom, props)
           VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), $5::jsonb)`,
          [datasetId, projectId, lng, lat, JSON.stringify(props)]
        );
        inserted++;
      }
      batch = [];
    };

    for (const row of rows) {
      const lng = parseFloat(String(row[lngColumn] ?? ""));
      const lat = parseFloat(String(row[latColumn] ?? ""));

      if (
        !Number.isFinite(lng) ||
        !Number.isFinite(lat) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        skipped++;
        continue;
      }

      // Strip raw geometry columns from props — they live in the geom column
      const props: Record<string, unknown> = { dataset_id: datasetId };
      for (const [k, v] of Object.entries(row)) {
        props[k] = v;  // keep ALL columns including lat/lng
      }

      batch.push({ lng, lat, props });
      if (batch.length >= BATCH) await flush();
    }

    if (batch.length > 0) await flush();
  });

  const insertMs = Date.now() - t1;

  return { inserted, skipped, queryMs, insertMs, columns };
}
