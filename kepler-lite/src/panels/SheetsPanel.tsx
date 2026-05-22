import React, { useState } from "react";

const API = import.meta.env.VITE_API_URL ?? "/canvas-api";

type SyncResponse = {
  ok: true;
  datasetId: string;
  inserted: number;
  skipped: number;
  bounds: [number, number, number, number] | null;
  geometryTypes: string[];
  suggestedLayerType: string;
  renderType: string;
  tiles: { points?: string; lines?: string; polygons?: string };
  processingMs: number;
  detectedColumns: { lat: string | null; lng: string | null; wkt: string | null };
};

type Props = {
  onDatasetCreated?: (resp: SyncResponse & { datasetName: string }) => void;
  projectId?: string;
};

const styles = {
  panel: { display: "flex", flexDirection: "column" as const, gap: 10 },
  label: { fontSize: 11, color: "#94a3b8", marginBottom: 3, display: "block" as const },
  input: {
    width: "100%", boxSizing: "border-box" as const,
    background: "#0f172a", border: "1px solid #1e293b",
    borderRadius: 6, color: "#f1f5f9", fontSize: 12,
    padding: "6px 8px", fontFamily: "inherit", outline: "none",
  },
  btn: (disabled: boolean) => ({
    width: "100%", padding: "8px 0", borderRadius: 7, border: "none",
    background: disabled ? "#1e293b" : "#3b82f6",
    color: disabled ? "#475569" : "white",
    fontWeight: 700, fontSize: 13, cursor: disabled ? "not-allowed" : "pointer",
    fontFamily: "inherit", transition: "background 0.15s",
  }),
  banner: (type: "success" | "error" | "info") => ({
    padding: "7px 10px", borderRadius: 6, fontSize: 11,
    background: type === "success" ? "#14532d33" : type === "error" ? "#7f1d1d33" : "#1e3a5f33",
    border: `1px solid ${type === "success" ? "#16a34a55" : type === "error" ? "#dc262655" : "#3b82f655"}`,
    color: type === "success" ? "#86efac" : type === "error" ? "#fca5a5" : "#93c5fd",
  }),
};

export default function SheetsPanel({ onDatasetCreated, projectId }: Props) {
  const [sheetUrl, setSheetUrl] = useState("");
  const [datasetName, setDatasetName] = useState("");
  const [lngColumn, setLngColumn] = useState("");
  const [latColumn, setLatColumn] = useState("");
  const [wktColumn, setWktColumn] = useState("");

  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SyncResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSync() {
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch(`${API}/datasets/sheets/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(projectId ? { "X-Project-Id": projectId } : {}),
        },
        body: JSON.stringify({
          datasetName: datasetName.trim() || "Google Sheet",
          sheetUrl: sheetUrl.trim(),
          lngColumn: lngColumn.trim() || undefined,
          latColumn: latColumn.trim() || undefined,
          wktColumn: wktColumn.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (!data.ok) { setError(data.error ?? "Sync failed"); return; }

      setResult(data as SyncResponse);
      onDatasetCreated?.({ ...(data as SyncResponse), datasetName: data.datasetName || datasetName.trim() || "Google Sheet" });
    } catch (err: any) {
      setError(err?.message ?? "Network error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={styles.panel}>
      <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#f1f5f9", display: "flex", alignItems: "center", gap: 6 }}>
        <span>📊</span> Google Sheets Sync
      </h3>

      <div>
        <label style={styles.label}>Google Sheet URL (published or edit link)</label>
        <input
          style={styles.input}
          placeholder="https://docs.google.com/spreadsheets/d/..."
          value={sheetUrl}
          onChange={(e) => setSheetUrl(e.target.value)}
        />
        <div style={{ fontSize: 10, color: "#475569", marginTop: 3 }}>
          Supports pubhtml, /edit, or /pub links. Sheet must be publicly accessible.
        </div>
      </div>

      <div>
        <label style={styles.label}>Dataset name</label>
        <input style={styles.input} placeholder="My Sheet Dataset"
          value={datasetName} onChange={(e) => setDatasetName(e.target.value)} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <div>
          <label style={styles.label}>Lng column (auto-detect if blank)</label>
          <input style={styles.input} placeholder="longitude" value={lngColumn}
            onChange={(e) => setLngColumn(e.target.value)} />
        </div>
        <div>
          <label style={styles.label}>Lat column (auto-detect if blank)</label>
          <input style={styles.input} placeholder="latitude" value={latColumn}
            onChange={(e) => setLatColumn(e.target.value)} />
        </div>
      </div>

      <div>
        <label style={styles.label}>WKT geometry column (optional — for lines/polygons)</label>
        <input style={styles.input} placeholder="geometry" value={wktColumn}
          onChange={(e) => setWktColumn(e.target.value)} />
      </div>


      <button style={styles.btn(loading || !sheetUrl.trim())} disabled={loading || !sheetUrl.trim()} onClick={handleSync}>
        {loading ? "Syncing…" : "📊 Sync from Google Sheets"}
      </button>

      {error && <div style={styles.banner("error")}>{error}</div>}

      {result && (
        <div style={styles.banner("success")}>
          ✓ Inserted {result.inserted} features
          {result.skipped > 0 && ` (${result.skipped} skipped)`}
          {result.detectedColumns.lat && (
            <div style={{ marginTop: 4, fontSize: 10, color: "#86efac99" }}>
              Auto-detected: lat={result.detectedColumns.lat} lng={result.detectedColumns.lng}
            </div>
          )}
        </div>
      )}
    </div>
  );
}