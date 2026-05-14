/**
 * AthenaPanel.tsx
 * Place at: kepler-lite/src/AthenaPanel.tsx
 *
 * A sidebar panel that lets users sync an Athena query straight into the
 * geoportal as a normal dataset — no file upload needed.
 *
 * Usage in your app (e.g. App.tsx or wherever your sidebar lives):
 *
 *   import AthenaPanel from "./AthenaPanel";
 *   // then render it in your sidebar:
 *   <AthenaPanel onDatasetCreated={(uploadResp) => {
 *     // treat exactly like a normal upload response
 *     addLayerFromUpload(uploadResp);
 *   }} />
 */

import React, { useEffect, useState } from "react";

const API = import.meta.env.VITE_API_URL ?? "/canvas-api";

// ── Types — mirrors the server response shape ─────────────────────────────────

type SyncResponse = {
  ok: true;
  datasetId: string;
  datasetName: string;   // echoed back so parent can label the layer
  inserted: number;
  skipped: number;
  bounds: [number, number, number, number] | null;
  geometryTypes: string[];
  suggestedLayerType: string;
  renderType: string;
  tiles: { points?: string };
  processingMs: number;
  meta: { queryMs: number; insertMs: number; columns: string[] };
};

type Props = {
  /** Called with the full sync response so the parent can add the layer. */
  onDatasetCreated?: (resp: SyncResponse) => void;
  /** Active project id forwarded as X-Project-Id header. */
  projectId?: string;
};

// ── Default SQL template — pre-filled for swap stations ──────────────────────

const DEFAULT_SQL = `SELECT
  station_name,
  station_code,
  station_type,
  status,
  service_city,
  country,
  total_swaps,
  station_capacity,
  charging_capacity,
  inventory_nc_total_avail_battery,
  model_number,
  location_nc_lng,
  location_nc_lat
FROM prod_curated_db.mongo_stations
LIMIT 5000`;

// ── Component ─────────────────────────────────────────────────────────────────

export default function AthenaPanel({ onDatasetCreated, projectId }: Props) {
  const [athenaAvailable, setAthenaAvailable] = useState<boolean | null>(null);
  const [rateLimit, setRateLimit] = useState<{
    used: number; remaining: number; limit: number; resetsInMs: number | null;
  } | null>(null);
  const [datasetName, setDatasetName] = useState("Swap Stations");
  const [sqlText, setSqlText] = useState(DEFAULT_SQL);
  const [lngColumn, setLngColumn] = useState("location_nc_lng");
  const [latColumn, setLatColumn] = useState("location_nc_lat");
  const [limit, setLimit] = useState(50000);
  const [replace, setReplace] = useState(true);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SyncResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Check if Athena env vars are configured on the server
  useEffect(() => {
    fetch(`${API}/datasets/athena/status`)
      .then((r) => r.json())
      .then((d) => {
        setAthenaAvailable(Boolean(d?.athenaConfigured));
        if (d?.rateLimit) setRateLimit(d.rateLimit);
      })
      .catch(() => setAthenaAvailable(false));
  }, []);

  async function handleSync() {
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch(`${API}/datasets/athena/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(projectId ? { "X-Project-Id": projectId } : {}),
        },
        body: JSON.stringify({
          datasetName,
          sql: sqlText,
          lngColumn,
          latColumn,
          limit,
          replace,
        }),
      });

      const data = await res.json();

      // Refresh rate limit display after every attempt
      fetch(`${API}/datasets/athena/status`)
        .then((r) => r.json())
        .then((d) => { if (d?.rateLimit) setRateLimit(d.rateLimit); })
        .catch(() => {});

      if (!data.ok) {
        setError(data.error ?? "Sync failed");
        return;
      }

      setResult({ ...(data as SyncResponse), datasetName });
      onDatasetCreated?.(data as SyncResponse);
    } catch (err: any) {
      setError(err?.message ?? "Network error");
    } finally {
      setLoading(false);
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div style={styles.panel}>
      <h3 style={styles.heading}>
        <span style={styles.icon}>⚡</span> Athena Sync
      </h3>

      {/* Athena availability badge */}
      {athenaAvailable === false && (
        <div style={styles.banner("warning")}>
          Athena env vars are not set on the server. Add{" "}
          <code>ATHENA_REGION</code>, <code>ATHENA_ACCESS_KEY_ID</code>,{" "}
          <code>ATHENA_SECRET_ACCESS_KEY</code>,{" "}
          <code>ATHENA_OUTPUTLOCATION</code>, <code>ATHENA_DATABASE</code>,{" "}
          <code>ATHENA_CATALOG</code> to your environment and restart the
          upload-service.
        </div>
      )}
      {athenaAvailable === true && (
        <div style={styles.banner("success")}>Athena connected ✓</div>
      )}

      {/* Rate limit gauge */}
      {rateLimit !== null && (
        <div style={styles.rateLimitBox}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
            <span style={{ fontSize: 11, color: "#aaa" }}>Queries this hour</span>
            <span style={{
              fontSize: 11, fontWeight: 700,
              color: rateLimit.remaining === 0 ? "#f87171"
                   : rateLimit.remaining <= 10  ? "#fbbf24"
                   : "#86efac",
            }}>
              {rateLimit.used} / {rateLimit.limit}
            </span>
          </div>
          {/* Progress bar */}
          <div style={{ height: 4, background: "#1e293b", borderRadius: 999, overflow: "hidden" }}>
            <div style={{
              height: "100%",
              width: `${(rateLimit.used / rateLimit.limit) * 100}%`,
              background: rateLimit.remaining === 0 ? "#ef4444"
                        : rateLimit.remaining <= 10  ? "#f59e0b"
                        : "#22c55e",
              borderRadius: 999,
              transition: "width 0.3s",
            }} />
          </div>
          {rateLimit.remaining === 0 && rateLimit.resetsInMs !== null && (
            <div style={{ fontSize: 10, color: "#f87171", marginTop: 4 }}>
              Limit reached — resets in {Math.ceil(rateLimit.resetsInMs / 60_000)} min
            </div>
          )}
        </div>
      )}

      {/* Dataset name */}
      <label style={styles.label}>
        Dataset name
        <input
          style={styles.input}
          value={datasetName}
          onChange={(e) => setDatasetName(e.target.value)}
          placeholder="My Athena Dataset"
        />
      </label>

      {/* SQL editor */}
      <label style={styles.label}>
        SQL query
        <textarea
          style={styles.textarea}
          value={sqlText}
          onChange={(e) => setSqlText(e.target.value)}
          rows={10}
          spellCheck={false}
        />
      </label>

      {/* Geometry columns */}
      <div style={styles.row}>
        <label style={{ ...styles.label, flex: 1 }}>
          Lng column
          <input
            style={styles.input}
            value={lngColumn}
            onChange={(e) => setLngColumn(e.target.value)}
          />
        </label>
        <label style={{ ...styles.label, flex: 1 }}>
          Lat column
          <input
            style={styles.input}
            value={latColumn}
            onChange={(e) => setLatColumn(e.target.value)}
          />
        </label>
      </div>

      {/* Limit */}
      <label style={styles.label}>
        Row limit (safety cap)
        <input
          style={styles.input}
          type="number"
          min={1}
          max={500000}
          value={limit}
          onChange={(e) => setLimit(Number(e.target.value))}
        />
      </label>

      {/* Replace toggle */}
      <label style={styles.checkLabel}>
        <input
          type="checkbox"
          checked={replace}
          onChange={(e) => setReplace(e.target.checked)}
          style={{ marginRight: 6 }}
        />
        Replace existing dataset with same name
      </label>

      {/* Sync button */}
      <button
        style={{
          ...styles.button,
          opacity: loading || athenaAvailable === false || rateLimit?.remaining === 0 ? 0.5 : 1,
          cursor: loading || athenaAvailable === false || rateLimit?.remaining === 0 ? "not-allowed" : "pointer",
        }}
        onClick={handleSync}
        disabled={loading || athenaAvailable === false || rateLimit?.remaining === 0}
      >
        {loading ? "Syncing…" : rateLimit?.remaining === 0 ? "Rate limit reached" : "Sync from Athena"}
      </button>

      {/* Error */}
      {error && <div style={styles.banner("error")}>{error}</div>}

      {/* Success */}
      {result && (
        <div style={styles.resultBox}>
          <div style={styles.resultTitle}>✅ Sync complete</div>
          <table style={styles.table}>
            <tbody>
              <StatRow label="Inserted" value={result.inserted.toLocaleString()} />
              <StatRow label="Skipped" value={result.skipped.toLocaleString()} />
              <StatRow label="Athena query" value={`${result.meta.queryMs} ms`} />
              <StatRow label="DB insert" value={`${result.meta.insertMs} ms`} />
              <StatRow label="Total" value={`${result.processingMs} ms`} />
              <StatRow label="Dataset ID" value={<code style={{fontSize:10}}>{result.datasetId}</code>} />
            </tbody>
          </table>
          {result.meta.columns.length > 0 && (
            <div style={styles.columns}>
              <span style={{ color: "#888", fontSize: 11 }}>Columns: </span>
              {result.meta.columns.map((c) => (
                <span key={c} style={styles.pill}>
                  {c}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StatRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <tr>
      <td style={{ color: "#aaa", paddingRight: 12, paddingBottom: 4, fontSize: 12 }}>{label}</td>
      <td style={{ color: "#fff", fontSize: 12 }}>{value}</td>
    </tr>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = {
  panel: {
    padding: "16px",
    background: "#1a1a2e",
    borderRadius: 8,
    fontFamily: "sans-serif",
    color: "#e0e0e0",
    maxWidth: 420,
    display: "flex",
    flexDirection: "column" as const,
    gap: 10,
  },
  heading: {
    margin: 0,
    fontSize: 15,
    fontWeight: 600,
    color: "#fff",
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  icon: { fontSize: 16 },
  label: {
    display: "flex",
    flexDirection: "column" as const,
    gap: 4,
    fontSize: 12,
    color: "#aaa",
  },
  input: {
    background: "#0d0d1a",
    border: "1px solid #333",
    borderRadius: 4,
    color: "#e0e0e0",
    padding: "6px 8px",
    fontSize: 12,
    width: "100%",
    boxSizing: "border-box" as const,
  },
  textarea: {
    background: "#0d0d1a",
    border: "1px solid #333",
    borderRadius: 4,
    color: "#e0e0e0",
    padding: "6px 8px",
    fontSize: 11,
    fontFamily: "monospace",
    width: "100%",
    resize: "vertical" as const,
    boxSizing: "border-box" as const,
  },
  row: { display: "flex", gap: 8 },
  checkLabel: { fontSize: 12, color: "#aaa", display: "flex", alignItems: "center" },
  button: {
    background: "#4f46e5",
    color: "#fff",
    border: "none",
    borderRadius: 6,
    padding: "9px 16px",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
    width: "100%",
  },
  banner: (type: "success" | "warning" | "error") => ({
    padding: "8px 10px",
    borderRadius: 4,
    fontSize: 12,
    background:
      type === "success" ? "#14532d" : type === "warning" ? "#422006" : "#450a0a",
    color:
      type === "success" ? "#86efac" : type === "warning" ? "#fdba74" : "#fca5a5",
    border: `1px solid ${
      type === "success" ? "#166534" : type === "warning" ? "#92400e" : "#991b1b"
    }`,
  }),
  resultBox: {
    background: "#0d1a0d",
    border: "1px solid #166534",
    borderRadius: 6,
    padding: "10px 12px",
    display: "flex",
    flexDirection: "column" as const,
    gap: 8,
  },
  resultTitle: { fontWeight: 600, fontSize: 13, color: "#86efac" },
  table: { borderCollapse: "collapse" as const, width: "100%" },
  columns: { display: "flex", flexWrap: "wrap" as const, gap: 4 },
  pill: {
    background: "#1e3a5f",
    color: "#93c5fd",
    borderRadius: 3,
    padding: "1px 6px",
    fontSize: 10,
    fontFamily: "monospace",
  },
  rateLimitBox: {
    background: "#0d1020",
    border: "1px solid #1e293b",
    borderRadius: 6,
    padding: "8px 10px",
  },
};
