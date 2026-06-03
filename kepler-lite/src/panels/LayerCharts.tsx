/**
 * LayerCharts.tsx
 * kepler-lite/src/panels/LayerCharts.tsx
 *
 * Renders published charts under each layer row in LayersTab,
 * with interactive range selection that filters the map.
 *
 * ── Integration in FeltUI.tsx ────────────────────────────────────────────────
 *
 * 1. Import at top:
 *      import { LayerChartsStore, LayerChartList } from "./panels/LayerCharts";
 *
 * 2. In LayersTab, after the LayerLegend render for each layer, add:
 *      <LayerChartList layerId={layer.id} datasetId={layer.datasetId} />
 *
 * 3. In StatisticsDialog, pass onPublish that calls LayerChartsStore.add():
 *      import { LayerChartsStore } from "./panels/LayerCharts";
 *      // In StatisticsDialog, the onPublish already exists — just wire it:
 *      <StatisticsTab
 *        datasetId={layer.datasetId}
 *        onPublish={(chart) => {
 *          LayerChartsStore.add(layerId, chart);
 *          setActiveTab("dashboard");  // keep existing behaviour
 *        }}
 *      />
 *
 * That's it — no store.ts changes needed.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useAppStore } from "../store";

// ── Tiny in-memory store for published charts, per layer ──────────────────────
// Using a module-level singleton + React subscriptions (no Zustand needed)
type PublishedChart = {
  id:        string;
  title:     string;
  kind:      string;
  col:       string;
  col2:      string;
  datasetId: string;
  vals:      { value: string; count: number }[];
  vals2:     { value: string; count: number }[];
  stats:     { min: number; max: number; mean: number } | null;
  numeric:   boolean;
  cfg: {
    bins: number; topN: number; yMode: string;
    prefix: string; unit: string; decimals: number;
    colorIdx: number;
  };
};

type Listener = () => void;

const STORAGE_KEY = "kepler-layer-charts";

function loadFromStorage(): Record<string, PublishedChart[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

function saveToStorage(data: Record<string, PublishedChart[]>) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch {}
}

const _charts: Record<string, PublishedChart[]> = loadFromStorage();
const _listeners = new Set<Listener>();

function notify() { _listeners.forEach(l => l()); }

export const LayerChartsStore = {
  // Track which chart is being edited (read by StyleDialog to pre-populate StatisticsTab)
  _editingChart: null as (PublishedChart & { layerId: string }) | null,

  setEditing(layerId: string, chart: PublishedChart | null) {
    this._editingChart = chart ? { ...chart, layerId } : null;
  },

  getEditing(): (PublishedChart & { layerId: string }) | null {
    return this._editingChart;
  },

  add(layerId: string, chart: PublishedChart) {
    const existing = _charts[layerId] ?? [];
    // Replace if same id (edit), otherwise append
    const idx = existing.findIndex(c => c.id === chart.id);
    if (idx >= 0) {
      _charts[layerId] = existing.map(c => c.id === chart.id ? chart : c);
    } else {
      _charts[layerId] = [...existing, chart];
    }
    saveToStorage(_charts);
    notify();
  },
  update(layerId: string, chartId: string, patch: Partial<PublishedChart>) {
    _charts[layerId] = (_charts[layerId] ?? []).map(c =>
      c.id === chartId ? { ...c, ...patch, cfg: { ...c.cfg, ...(patch.cfg ?? {}) } } : c
    );
    saveToStorage(_charts);
    notify();
  },
  remove(layerId: string, chartId: string) {
    _charts[layerId] = (_charts[layerId] ?? []).filter(c => c.id !== chartId);
    if (_charts[layerId].length === 0) delete _charts[layerId];
    saveToStorage(_charts);
    notify();
  },
  get(layerId: string): PublishedChart[] {
    return _charts[layerId] ?? [];
  },
  subscribe(fn: Listener) {
    _listeners.add(fn);
    return () => _listeners.delete(fn);
  },
};

function useLayerCharts(layerId: string): PublishedChart[] {
  const [, tick] = useState(0);
  useEffect(() => LayerChartsStore.subscribe(() => tick(t => t + 1)), []);
  return LayerChartsStore.get(layerId);
}

// ── Design tokens (match FeltUI light card) ───────────────────────────────────
const T = {
  font:      "'Inter', -apple-system, system-ui, sans-serif",
  text:      "#111827",
  textMuted: "#6b7280",
  textLight: "#9ca3af",
  border:    "#e5e7eb",
  hover:     "#f9fafb",
  accent:    "#3b82f6",
  orange:    "#f59e0b",
  green:     "#10b981",
};

const PALETTE = [
  "#3b82f6","#10b981","#f59e0b","#ef4444","#8b5cf6",
  "#06b6d4","#f97316","#84cc16","#ec4899","#6366f1",
];

function fmtN(n: number, prefix="", unit=""): string {
  if (!Number.isFinite(n)) return "—";
  // Don't abbreviate years or small integers
  if (Number.isInteger(n) && Math.abs(n) < 10000) return `${prefix}${n}${unit}`;
  if (Math.abs(n) >= 1e6) return `${prefix}${(n/1e6).toFixed(1)}M${unit}`;
  if (Math.abs(n) >= 1e3) return `${prefix}${(n/1e3).toFixed(1)}k${unit}`;
  return `${prefix}${parseFloat(n.toPrecision(4))}${unit}`;
}

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const idx = (p/100)*(sorted.length-1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo]+(sorted[hi]-sorted[lo])*(idx-lo);
}

// ── LayerChartList — renders all published charts for a layer ─────────────────
export function LayerChartList({ layerId, datasetId, onEditChart }: {
  layerId: string; datasetId: string; onEditChart?: () => void;
}) {
  const charts = useLayerCharts(layerId);
  if (!charts.length) return null;

  return (
    <div style={{ borderTop: `1px solid ${T.border}` }}>
      {charts.map(chart => (
        <LayerChartCard
          key={chart.id}
          chart={chart}
          layerId={layerId}
          datasetId={datasetId}
          onEditChart={onEditChart}
        />
      ))}
    </div>
  );
}

// ── Individual chart card ─────────────────────────────────────────────────────
function LayerChartCard({ chart, layerId, datasetId, onEditChart }: {
  chart: PublishedChart; layerId: string; datasetId: string; onEditChart?: () => void;
}) {
  const { setFilterRules } = useAppStore();
  const [selection, setSelection] = useState<[number,number] | null>(null);
  const [catFilter, setCatFilter] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const [showColors, setShowColors] = useState(false);
  // Editable fields
  const [editTitle, setEditTitle] = useState(chart.title);
  const [editBins, setEditBins] = useState(chart.cfg.bins);
  const [editTopN, setEditTopN] = useState(chart.cfg.topN);
  const [editPrefix, setEditPrefix] = useState(chart.cfg.prefix);
  const [editUnit, setEditUnit] = useState(chart.cfg.unit);
  const [editColorIdx, setEditColorIdx] = useState(chart.cfg.colorIdx);
  // Per-category colours for bar/pie (stored as {label: hex})
  const [catColors, setCatColors] = useState<Record<string,string>>(
    (chart as any).catColors ?? {}
  );

  const fmt = (n: number) => fmtN(n, chart.cfg.prefix, chart.cfg.unit);

  const sortedNums = useMemo(() =>
    chart.vals.filter(v=>v.value!=="No Data"&&v.value!=="")
      .flatMap(v=>Array(Math.min(v.count,500)).fill(Number(v.value)))
      .sort((a,b)=>a-b),
    [chart.vals]);

  // Apply filter to map whenever selection changes
  useEffect(() => {
    if (chart.numeric) {
      if (selection === null) {
        setFilterRules(datasetId, [], "AND");
      } else {
        setFilterRules(datasetId, [
          { col: chart.col, op: "≥", val: String(selection[0]) },
          { col: chart.col, op: "≤", val: String(selection[1]) },
        ], "AND");
      }
    } else {
      if (catFilter.size === 0) {
        setFilterRules(datasetId, [], "AND");
      } else {
        setFilterRules(datasetId, [{
          col: chart.col, op: "=",
          val: Array.from(catFilter)[0],
          vals: Array.from(catFilter),
        }], "AND");
      }
    }
  }, [selection, catFilter, chart.col, chart.numeric, datasetId]); // eslint-disable-line

  function clearFilter() {
    setSelection(null);
    setCatFilter(new Set());
    setFilterRules(datasetId, []);
  }

  function saveEdits() {
    LayerChartsStore.update(layerId, chart.id, {
      title: editTitle,
      catColors,
      cfg: {
        ...chart.cfg,
        bins: editBins,
        topN: editTopN,
        prefix: editPrefix,
        unit: editUnit,
        colorIdx: editColorIdx,
      },
    } as any);
    setEditing(false);
    setShowColors(false);
  }

  const hasFilter = selection !== null || catFilter.size > 0;
  // Merge stored catColors into PALETTE for rendering
  const paletteWithOverrides = (i: number, label?: string) => {
    if (label && (chart as any).catColors?.[label]) return (chart as any).catColors[label];
    return PALETTE[i % PALETTE.length];
  };

  return (
    <div style={{ padding:"10px 12px", borderBottom:`1px solid ${T.border}` }}>
      {/* Header */}
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:6 }}>
        {editing ? (
          <input value={editTitle} onChange={e=>setEditTitle(e.target.value)}
            style={{ fontSize:11, fontWeight:600, color:T.text, fontFamily:T.font,
              background:"transparent", border:`1px solid ${T.border}`, borderRadius:4,
              padding:"1px 5px", flex:1, marginRight:6 }} />
        ) : (
          <span style={{ fontSize:11, fontWeight:600, color:T.text, fontFamily:T.font }}>
            {chart.title || chart.col}
          </span>
        )}
        <div style={{ display:"flex", gap:4, alignItems:"center" }}>
          {hasFilter && !editing && (
            <button onClick={clearFilter} title="Clear filter" style={{
              fontSize:9, padding:"2px 6px", borderRadius:4, border:`1px solid ${T.accent}`,
              background:"rgba(59,130,246,0.08)", color:T.accent,
              cursor:"pointer", fontFamily:T.font,
            }}>✕ clear</button>
          )}
          {editing ? (
            <>
              <button onClick={()=>setShowColors(s=>!s)} title="Colours" style={{
                fontSize:9, padding:"2px 6px", borderRadius:4, cursor:"pointer",
                border:`1px solid ${T.border}`, background:T.hover, color:T.text, fontFamily:T.font,
              }}>🎨</button>
              <button onClick={saveEdits} style={{
                fontSize:9, padding:"2px 7px", borderRadius:4, cursor:"pointer",
                border:"none", background:T.accent, color:"white", fontFamily:T.font, fontWeight:600,
              }}>Save</button>
              <button onClick={()=>setEditing(false)} style={{
                fontSize:9, padding:"2px 4px", borderRadius:4, border:"none",
                background:"none", color:T.textLight, cursor:"pointer",
              }}>✕</button>
            </>
          ) : (
            <>
              <button onClick={()=>{ LayerChartsStore.setEditing(layerId, chart); onEditChart?.(); }}
                title="Edit in Statistics" style={{
                  fontSize:9, padding:"2px 5px", borderRadius:4, border:"none",
                  background:"none", color:T.textLight, cursor:"pointer",
                }}>✎</button>
              <button onClick={()=>LayerChartsStore.remove(layerId, chart.id)} title="Remove" style={{
                fontSize:9, padding:"2px 4px", borderRadius:4, border:"none",
                background:"none", color:T.textLight, cursor:"pointer",
              }}>✕</button>
            </>
          )}
        </div>
      </div>

      {/* Edit panel */}
      {editing && (
        <div style={{ background:T.hover, borderRadius:7, padding:"8px 10px", marginBottom:8,
          display:"flex", flexDirection:"column", gap:7, border:`1px solid ${T.border}` }}>
          {chart.numeric && (
            <div style={{ display:"flex", alignItems:"center", gap:8 }}>
              <span style={{ fontSize:10, color:T.textMuted, fontFamily:T.font, width:36 }}>Bins</span>
              <input type="range" min={3} max={80} step={1} value={editBins}
                onChange={e=>setEditBins(Number(e.target.value))}
                style={{ flex:1, accentColor:T.accent }} />
              <span style={{ fontSize:10, color:T.text, fontFamily:T.font, width:20 }}>{editBins}</span>
            </div>
          )}
          {!chart.numeric && (
            <div style={{ display:"flex", alignItems:"center", gap:8 }}>
              <span style={{ fontSize:10, color:T.textMuted, fontFamily:T.font, width:36 }}>Top</span>
              <input type="range" min={3} max={20} step={1} value={editTopN}
                onChange={e=>setEditTopN(Number(e.target.value))}
                style={{ flex:1, accentColor:T.accent }} />
              <span style={{ fontSize:10, color:T.text, fontFamily:T.font, width:20 }}>{editTopN}</span>
            </div>
          )}
          <div style={{ display:"flex", gap:6 }}>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:9, color:T.textMuted, fontFamily:T.font, marginBottom:2 }}>Prefix</div>
              <input value={editPrefix} onChange={e=>setEditPrefix(e.target.value)}
                placeholder="e.g. $" style={{ ...editInputSty }} />
            </div>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:9, color:T.textMuted, fontFamily:T.font, marginBottom:2 }}>Suffix</div>
              <input value={editUnit} onChange={e=>setEditUnit(e.target.value)}
                placeholder="e.g. km" style={{ ...editInputSty }} />
            </div>
          </div>
          {/* Colour for single-series charts */}
          {chart.numeric && (
            <div>
              <div style={{ fontSize:9, color:T.textMuted, fontFamily:T.font, marginBottom:4 }}>Colour</div>
              <div style={{ display:"flex", gap:4 }}>
                {PALETTE.slice(0,8).map((c,i)=>(
                  <button key={c} onClick={()=>setEditColorIdx(i)} style={{
                    width:18, height:18, borderRadius:4, padding:0, cursor:"pointer",
                    background:c, border:`2px solid ${editColorIdx===i?"#111":"transparent"}`,
                  }}/>
                ))}
              </div>
            </div>
          )}
          {/* Per-category colour overrides for bar/pie */}
          {showColors && !chart.numeric && (
            <div>
              <div style={{ fontSize:9, color:T.textMuted, fontFamily:T.font, marginBottom:4 }}>Category colours</div>
              <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
                {chart.vals.slice(0,editTopN).map((v,i)=>(
                  <div key={v.value} style={{ display:"flex", alignItems:"center", gap:6 }}>
                    <div style={{ width:8, height:8, borderRadius:"50%",
                      background: catColors[v.value] ?? PALETTE[i%PALETTE.length], flexShrink:0 }}/>
                    <span style={{ fontSize:10, color:T.text, fontFamily:T.font, flex:1,
                      overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                      {v.value||"No Data"}
                    </span>
                    <input type="color"
                      value={catColors[v.value] ?? PALETTE[i%PALETTE.length]}
                      onChange={e=>setCatColors(prev=>({...prev,[v.value]:e.target.value}))}
                      style={{ width:24, height:20, padding:1, borderRadius:4, border:`1px solid ${T.border}`,
                        cursor:"pointer", background:"none" }} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Chart */}
      {chart.kind === "histogram" && chart.numeric && (
        <InteractiveHistogram
          sorted={sortedNums}
          stats={chart.stats}
          col={chart.col}
          bins={chart.cfg.bins}
          fmt={fmt}
          selection={selection}
          onSelect={setSelection}
        />
      )}
      {chart.kind === "bar" && (
        <InteractiveBar
          chart={chart}
          datasetId={datasetId}
          fmt={fmt}
          catFilter={catFilter}
          catColors={(chart as any).catColors ?? {}}
          onToggle={(label) => setCatFilter(prev => {
            const next = new Set(prev);
            next.has(label) ? next.delete(label) : next.add(label);
            return next;
          })}
        />
      )}
      {chart.kind === "pie" && (
        <InteractivePie
          chart={chart}
          datasetId={datasetId}
          fmt={fmt}
          catFilter={catFilter}
          onToggle={(label) => setCatFilter(prev => {
            const next = new Set(prev);
            next.has(label) ? next.delete(label) : next.add(label);
            return next;
          })}
        />
      )}
      {chart.kind === "stats" && (
        <MiniStatsGrid sorted={sortedNums} isNumeric={chart.numeric} catVals={chart.vals} fmt={fmt}/>
      )}

      {/* Filter indicator */}
      {hasFilter && (
        <div style={{ fontSize:9, color:T.accent, fontFamily:T.font, marginTop:5, fontStyle:"italic" }}>
          {chart.numeric && selection
            ? `Filtering: ${fmt(selection[0])} – ${fmt(selection[1])}`
            : `Filtering: ${catFilter.size} selected`}
        </div>
      )}
    </div>
  );
}

// ── Interactive histogram with drag selection ─────────────────────────────────
function InteractiveHistogram({ sorted, stats, col, bins, fmt, selection, onSelect }: {
  sorted: number[]; stats: { min:number; max:number; mean:number } | null;
  col: string; bins: number; fmt: (n:number)=>string;
  selection: [number,number] | null;
  onSelect: (sel: [number,number] | null) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState(false);
  const [dragStart, setDragStart] = useState<number|null>(null);
  const [dragEnd, setDragEnd] = useState<number|null>(null);

  if (!sorted.length) return null;
  const mn = sorted[0], mx = sorted[sorted.length-1];
  if (mn === mx) return null;

  const bSz = (mx-mn)/bins;
  const counts = Array(bins).fill(0);
  for (const v of sorted) { const i=Math.min(Math.floor((v-mn)/bSz),bins-1); counts[i]++; }
  const maxC = Math.max(...counts, 1);
  const mean = stats?.mean ?? sorted.reduce((s,v)=>s+v,0)/sorted.length;

  const W=256, H=70, P={t:4,r:4,b:20,l:4};
  const cW=W-P.l-P.r, cH=H-P.t-P.b;
  const scX = (v:number) => P.l + ((v-mn)/(mx-mn))*cW;
  const valAtX = (px:number) => mn + ((px-P.l)/cW)*(mx-mn);

  function getSVGX(e: React.MouseEvent<SVGSVGElement>) {
    const rect = svgRef.current!.getBoundingClientRect();
    return ((e.clientX - rect.left) / rect.width) * W;
  }

  function onMouseDown(e: React.MouseEvent<SVGSVGElement>) {
    const x = getSVGX(e);
    setDragging(true);
    setDragStart(x); setDragEnd(x);
    onSelect(null);
  }
  function onMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    if (!dragging) return;
    setDragEnd(getSVGX(e));
  }
  function onMouseUp() {
    if (!dragging || dragStart === null || dragEnd === null) return;
    setDragging(false);
    const lo = Math.min(dragStart, dragEnd), hi = Math.max(dragStart, dragEnd);
    if (hi - lo < 3) { onSelect(null); return; }
    const vLo = Math.max(valAtX(lo), mn);
    const vHi = Math.min(valAtX(hi), mx);
    onSelect([vLo, vHi]);
  }

  const selX1 = selection ? scX(selection[0]) : (dragStart !== null ? Math.min(dragStart, dragEnd??dragStart) : null);
  const selX2 = selection ? scX(selection[1]) : (dragEnd !== null ? Math.max(dragStart??dragEnd, dragEnd) : null);

  return (
    <div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%"
        style={{ display:"block", cursor:"crosshair", userSelect:"none" }}
        onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}>

        {/* Bars */}
        {counts.map((c,i)=>{
          const bH=(c/maxC)*cH;
          const bX=P.l+i*(cW/bins);
          const bW=Math.max(cW/bins-0.5,1);
          const inSel = selection
            ? (mn+i*bSz >= selection[0] && mn+(i+1)*bSz <= selection[1])
            : true;
          return <rect key={i} x={bX} y={P.t+cH-bH} width={bW} height={bH}
            fill={T.accent} opacity={inSel ? 0.85 : 0.2} rx={1}/>;
        })}

        {/* Mean line */}
        {(() => { const x=scX(mean); return (
          <line x1={x} y1={P.t} x2={x} y2={P.t+cH}
            stroke={T.orange} strokeWidth={1.2} strokeDasharray="3 2"/>
        ); })()}

        {/* Selection overlay */}
        {selX1 !== null && selX2 !== null && (
          <>
            <rect x={selX1} y={P.t} width={selX2-selX1} height={cH}
              fill="rgba(59,130,246,0.12)" stroke={T.accent} strokeWidth={1}/>
            <line x1={selX1} y1={P.t} x2={selX1} y2={P.t+cH} stroke={T.accent} strokeWidth={1.5}/>
            <line x1={selX2} y1={P.t} x2={selX2} y2={P.t+cH} stroke={T.accent} strokeWidth={1.5}/>
          </>
        )}

        {/* X axis */}
        <line x1={P.l} y1={P.t+cH} x2={P.l+cW} y2={P.t+cH} stroke={T.border} strokeWidth={1}/>
        <text x={P.l} y={H-2} fontSize={8} fill={T.textLight} fontFamily={T.font}>{fmt(mn)}</text>
        <text x={P.l+cW} y={H-2} textAnchor="end" fontSize={8} fill={T.textLight} fontFamily={T.font}>{fmt(mx)}</text>
      </svg>
      <div style={{ fontSize:9, color:T.textLight, fontFamily:T.font, marginTop:2 }}>
        Drag to filter · mean: {fmt(mean)}
      </div>
    </div>
  );
}

// ── Interactive pie (donut) with click-to-filter ──────────────────────────────
function InteractivePie({ chart, datasetId, fmt, catFilter, onToggle }: {
  chart: PublishedChart; datasetId: string; fmt:(n:number)=>string;
  catFilter: Set<string>; onToggle: (label:string)=>void;
}) {
  const [items, setItems] = useState<{label:string;value:number}[]>([]);
  const [loading, setLoading] = useState(false);
  const [hov, setHov] = useState<number|null>(null);

  useEffect(()=>{
    if (!chart.col2 || !datasetId) {
      const sorted = [...chart.vals].sort((a,b)=>b.count-a.count).slice(0,chart.cfg.topN);
      setItems(sorted.map(v=>({label:v.value||"No Data",value:v.count})));
      return;
    }
    setLoading(true);
    fetch(`/canvas-api/datasets/${datasetId}/rows?limit=2000`)
      .then(r=>r.json()).then(d=>{
        const rows:any[] = d.rows ?? d.features ?? [];
        const grouped:Record<string,number[]> = {};
        for (const row of rows) {
          const props = row.props ?? row.properties ?? row;
          const k = String(props[chart.col] ?? "No Data");
          const v = Number(props[chart.col2]);
          if (!grouped[k]) grouped[k] = [];
          if (Number.isFinite(v)) grouped[k].push(v);
        }
        const agg=(arr:number[])=>{
          if (!arr.length) return 0;
          if (chart.cfg.yMode==="sum")  return arr.reduce((s,v)=>s+v,0);
          if (chart.cfg.yMode==="mean") return arr.reduce((s,v)=>s+v,0)/arr.length;
          if (chart.cfg.yMode==="max")  return Math.max(...arr);
          if (chart.cfg.yMode==="min")  return Math.min(...arr);
          return arr.length;
        };
        const result = Object.entries(grouped)
          .map(([label,arr])=>({label,value:agg(arr)}))
          .sort((a,b)=>b.value-a.value)
          .slice(0,chart.cfg.topN);
        setItems(result);
      }).catch(()=>{}).finally(()=>setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[chart.col, chart.col2, chart.cfg.topN, chart.cfg.yMode, datasetId]);

  if (loading) return <div style={{fontSize:10,color:T.textLight,fontFamily:T.font}}>Loading…</div>;

  const total = items.reduce((s,v)=>s+v.value,0);
  const R=38, IR=20, CX=44, CY=44;
  let angle = -Math.PI/2;

  const slices = items.map((v,i)=>{
    const frac = v.value/total;
    const sa=angle, ea=angle+frac*Math.PI*2;
    angle=ea;
    return {...v, frac, sa, ea, lA:(sa+ea)/2, col:PALETTE[i%PALETTE.length]};
  });

  function donutPath(cx:number,cy:number,r:number,sa:number,ea:number,ir:number){
    const lg=ea-sa>Math.PI?1:0;
    const p=(a:number,rd:number)=>[cx+rd*Math.cos(a),cy+rd*Math.sin(a)] as [number,number];
    const[x1,y1]=p(sa,r),[x2,y2]=p(ea,r);
    const[ix1,iy1]=p(ea,ir),[ix2,iy2]=p(sa,ir);
    return`M ${x1} ${y1} A ${r} ${r} 0 ${lg} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${ir} ${ir} 0 ${lg} 0 ${ix2} ${iy2} Z`;
  }

  return (
    <div style={{display:"flex",gap:8,alignItems:"center"}}>
      {/* Donut */}
      <svg viewBox="0 0 88 88" width={88} style={{flexShrink:0}}>
        {slices.map((s,i)=>{
          const isH=hov===i;
          const sel=catFilter.size===0||catFilter.has(s.label);
          const off=isH?3:0;
          const mx=CX+off*Math.cos(s.lA), my=CY+off*Math.sin(s.lA);
          return (
            <path key={s.label}
              d={donutPath(mx,my,R,s.sa,s.ea,IR)}
              fill={s.col}
              opacity={sel?(isH?1:0.85):0.2}
              style={{cursor:"pointer",transition:"opacity 0.15s"}}
              onClick={()=>onToggle(s.label)}
              onMouseEnter={()=>setHov(i)}
              onMouseLeave={()=>setHov(null)}>
              <title>{`${s.label}: ${fmt(s.value)} (${(s.frac*100).toFixed(1)}%)`}</title>
            </path>
          );
        })}
        <text x={CX} y={CY-3} textAnchor="middle" fontSize={7} fill={T.textLight} fontFamily={T.font}>total</text>
        <text x={CX} y={CY+8} textAnchor="middle" fontSize={11} fontWeight={700} fill={T.text} fontFamily={T.font}>{total}</text>
      </svg>

      {/* Legend */}
      <div style={{flex:1,display:"flex",flexDirection:"column",gap:4}}>
        {slices.map((s,i)=>{
          const sel=catFilter.size===0||catFilter.has(s.label);
          return (
            <div key={s.label}
              onClick={()=>onToggle(s.label)}
              onMouseEnter={()=>setHov(i)}
              onMouseLeave={()=>setHov(null)}
              style={{display:"flex",alignItems:"center",gap:5,cursor:"pointer",opacity:sel?1:0.35,transition:"opacity 0.15s"}}>
              <div style={{width:8,height:8,borderRadius:"50%",background:s.col,flexShrink:0}}/>
              <div style={{fontSize:10,color:T.text,fontFamily:T.font,flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                {s.label}
              </div>
              <div style={{fontSize:9,color:T.textLight,fontFamily:T.font,flexShrink:0}}>
                {fmt(s.value)} · {(s.frac*100).toFixed(0)}%
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Interactive bar chart with click-to-filter ────────────────────────────────
function InteractiveBar({ chart, datasetId, fmt, catFilter, onToggle, catColors = {} }: {
  chart: PublishedChart; datasetId: string; fmt:(n:number)=>string;
  catFilter: Set<string>; onToggle: (label:string)=>void;
  catColors?: Record<string,string>;
}) {
  const [items, setItems] = useState<{label:string;value:number}[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(()=>{
    if (!chart.col2 || !datasetId) {
      const sorted = [...chart.vals].sort((a,b)=>b.count-a.count).slice(0,chart.cfg.topN);
      setItems(sorted.map(v=>({label:v.value||"No Data",value:v.count})));
      return;
    }
    setLoading(true);
    fetch(`/canvas-api/datasets/${datasetId}/rows?limit=2000`)
      .then(r=>r.json()).then(d=>{
        const rows:any[] = d.rows ?? d.features ?? [];
        const grouped:Record<string,number[]> = {};
        for (const row of rows) {
          const props = row.props ?? row.properties ?? row;
          const k = String(props[chart.col] ?? "No Data");
          const v = Number(props[chart.col2]);
          if (!grouped[k]) grouped[k] = [];
          if (Number.isFinite(v)) grouped[k].push(v);
        }
        const agg=(arr:number[])=>{
          if (!arr.length) return 0;
          if (chart.cfg.yMode==="sum")  return arr.reduce((s,v)=>s+v,0);
          if (chart.cfg.yMode==="mean") return arr.reduce((s,v)=>s+v,0)/arr.length;
          if (chart.cfg.yMode==="max")  return Math.max(...arr);
          if (chart.cfg.yMode==="min")  return Math.min(...arr);
          return arr.length;
        };
        const result = Object.entries(grouped)
          .map(([label,arr])=>({label,value:agg(arr)}))
          .sort((a,b)=>b.value-a.value)
          .slice(0,chart.cfg.topN);
        setItems(result);
      }).catch(()=>{}).finally(()=>setLoading(false));
  },[chart.col, chart.col2, chart.cfg.topN, chart.cfg.yMode, datasetId]);

  if (loading) return <div style={{fontSize:10,color:T.textLight,fontFamily:T.font}}>Loading…</div>;
  const maxV = Math.max(...items.map(v=>v.value),1);

  return (
    <div style={{display:"flex",flexDirection:"column",gap:4}}>
      {items.map((v,i)=>{
        const sel = catFilter.size===0 || catFilter.has(v.label);
        return (
          <div key={v.label} onClick={()=>onToggle(v.label)}
            style={{display:"flex",alignItems:"center",gap:6,cursor:"pointer",opacity:sel?1:0.35,transition:"opacity 0.15s"}}>
            <div style={{width:56,fontSize:9,color:T.textMuted,fontFamily:T.font,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",textAlign:"right",flexShrink:0}} title={v.label}>
              {v.label}
            </div>
            <div style={{flex:1,height:12,background:T.hover,borderRadius:2,overflow:"hidden",border:`1px solid ${T.border}`}}>
              <div style={{width:`${(v.value/maxV)*100}%`,height:"100%",background:catColors[v.label]??PALETTE[i%PALETTE.length],transition:"width 0.3s"}}/>
            </div>
            <div style={{fontSize:9,color:T.textMuted,fontFamily:T.font,width:44,textAlign:"right",flexShrink:0}}>
              {fmt(v.value)}
            </div>
          </div>
        );
      })}
      <div style={{fontSize:9,color:T.textLight,fontFamily:T.font,marginTop:2}}>
        Click bars to filter map
      </div>
    </div>
  );
}

// ── Mini stats grid ───────────────────────────────────────────────────────────
function MiniStatsGrid({ sorted, isNumeric, catVals, fmt }: {
  sorted:number[]; isNumeric:boolean; catVals:{value:string;count:number}[]; fmt:(n:number)=>string;
}) {
  if (isNumeric && sorted.length) {
    const mean=sorted.reduce((s,v)=>s+v,0)/sorted.length;
    const std=Math.sqrt(sorted.reduce((s,v)=>s+(v-mean)**2,0)/sorted.length);
    const rows=[
      {label:"Count", val:sorted.length.toLocaleString()},
      {label:"Min",   val:fmt(sorted[0])},
      {label:"Max",   val:fmt(sorted[sorted.length-1])},
      {label:"Mean",  val:fmt(mean)},
      {label:"Median",val:fmt(percentile(sorted,50))},
      {label:"Std",   val:fmt(std)},
    ];
    return (
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"3px 8px"}}>
        {rows.map(r=>(
          <div key={r.label} style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",padding:"3px 6px",background:T.hover,borderRadius:5}}>
            <span style={{fontSize:9,color:T.textLight,fontFamily:T.font,textTransform:"uppercase",letterSpacing:"0.04em"}}>{r.label}</span>
            <span style={{fontSize:11,color:T.text,fontFamily:T.font,fontWeight:600}}>{r.val}</span>
          </div>
        ))}
      </div>
    );
  }
  const total=catVals.reduce((s,v)=>s+v.count,0);
  const top=[...catVals].sort((a,b)=>b.count-a.count)[0];
  return (
    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"3px 8px"}}>
      {[
        {label:"Total", val:total.toLocaleString()},
        {label:"Unique",val:catVals.length.toString()},
        {label:"Top",   val:top?.value||"—"},
        {label:"Count", val:top?`${top.count} (${((top.count/total)*100).toFixed(0)}%)`:"—"},
      ].map(r=>(
        <div key={r.label} style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",padding:"3px 6px",background:T.hover,borderRadius:5}}>
          <span style={{fontSize:9,color:T.textLight,fontFamily:T.font,textTransform:"uppercase",letterSpacing:"0.04em"}}>{r.label}</span>
          <span style={{fontSize:11,color:T.text,fontFamily:T.font,fontWeight:600,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",maxWidth:80}}>{r.val}</span>
        </div>
      ))}
    </div>
  );
}
