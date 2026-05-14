
app.get("/datasets/athena/status", (c) => {
  const rate = checkRateLimit(false); // inspect only — don't consume a slot
  return c.json({
    ok: true,
    athenaConfigured: isAthenaConfigured(),
    rateLimit: {
      used:        rate.used,
      remaining:   rate.remaining,
      limit:       rate.limit,
      windowMs:    rate.windowMs,
      resetsInMs:  rate.resetsInMs,
    },
  });
});

app.post("/datasets/athena/sync", async (c) => {
  if (!isAthenaConfigured()) {
    return c.json(
      {
        ok: false,
        code: "ATHENA_NOT_CONFIGURED",
        error:
          "Athena environment variables are not set. Add ATHENA_REGION, ATHENA_ACCESS_KEY_ID, ATHENA_SECRET_ACCESS_KEY, ATHENA_OUTPUTLOCATION, ATHENA_DATABASE, ATHENA_CATALOG to your environment.",
      },
      503
    );
  }

  let body: {
    datasetName?: string;
    sql?: string;
    lngColumn?: string;
    latColumn?: string;
    limit?: number;
    replace?: boolean;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json(
      { ok: false, code: "BAD_JSON", error: "Request body must be JSON." },
      400
    );
  }

  const { datasetName, sql: rawSql, lngColumn, latColumn, limit, replace } = body;

  if (!datasetName || typeof datasetName !== "string" || !datasetName.trim()) {
    return c.json(
      { ok: false, code: "MISSING_NAME", error: "datasetName is required." },
      400
    );
  }

  if (!rawSql || typeof rawSql !== "string" || !rawSql.trim()) {
    return c.json(
      { ok: false, code: "MISSING_SQL", error: "sql is required." },
      400
    );
  }

  // Basic SQL injection guard — only SELECT is allowed
  const firstWord = rawSql.trim().split(/\s+/)[0].toUpperCase();
  if (firstWord !== "SELECT") {
    return c.json(
      {
        ok: false,
        code: "SQL_NOT_SELECT",
        error: "Only SELECT queries are allowed.",
      },
      400
    );
  }

  const projectId = getProjectId(c); // reuse the existing helper from server.ts
  const startedAt = Date.now();

  // ── Optional: delete previous dataset with the same name ─────────────────
  if (replace) {
    const existing = await sql`
      SELECT id, table_name FROM datasets
      WHERE name = ${datasetName.trim()} AND project_id = ${projectId}
    `;
    for (const row of existing as any[]) {
      const tbl = row.table_name as string;
      if (["points", "lines", "polygons"].includes(tbl)) {
        await sql.unsafe(`DELETE FROM ${tbl} WHERE dataset_id = $1`, [row.id]);
      }
      await sql`DELETE FROM datasets WHERE id = ${row.id}`;
    }
  }

  // ── Run sync ──────────────────────────────────────────────────────────────
  const datasetId = crypto.randomUUID();

  let result: Awaited<ReturnType<typeof syncAthenaToPostgres>>;
  try {
    result = await syncAthenaToPostgres(sql, {
      datasetName: datasetName.trim(),
      datasetId,
      projectId,
      sql: rawSql,
      lngColumn,
      latColumn,
      limit,
    });
  } catch (err: any) {
    const isRateLimit = err?.message?.includes("rate limit");
    console.error("[athena-sync]", isRateLimit ? "rate limited" : "query/insert failed:", err);
    return c.json(
      {
        ok: false,
        code: isRateLimit ? "RATE_LIMIT_EXCEEDED" : "ATHENA_ERROR",
        error: err?.message ?? String(err),
      },
      isRateLimit ? 429 : 500
    );
  }

  if (result.inserted === 0) {
    return c.json(
      {
        ok: false,
        code: "NO_VALID_ROWS",
        error:
          "Athena returned rows but none had valid coordinates. Check lngColumn / latColumn.",
        skipped: result.skipped,
        meta: result,
      },
      400
    );
  }

  // ── Register in catalog (same as normal upload) ───────────────────────────
  await registerDataset(datasetId, datasetName.trim(), "point", projectId);

  const bounds = await getDatasetBounds(datasetId);

  return c.json({
    ok: true,
    datasetId,
    inserted: result.inserted,
    skipped: result.skipped,
    bounds,
    geometryTypes: ["Point"],
    suggestedLayerType: "circle",
    renderType: "point",
    tiles: {
      points: `${MARTIN_BASE}/points/{z}/{x}/{y}`,
    },
    processingMs: Date.now() - startedAt,
    meta: {
      queryMs: result.queryMs,
      insertMs: result.insertMs,
      columns: result.columns,
    },
  });
});
