import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppStore } from "../store";
import { Card, IconBtn } from "../FeltUI";

const API = "/canvas-api";

// ── Design tokens (match document-4 style exactly) ────────────────────────────
const T = {
  font:      "'Inter', -apple-system, system-ui, sans-serif",
  text:      "#111827",
  textMuted: "#6b7280",
  textLight: "#9ca3af",
  border:    "#e5e7eb",
  border2:   "#d1d5db",
  hover:     "#f3f4f6",
  accent:    "#3b82f6",
  green:     "#10b981",
  orange:    "#f59e0b",
  red:       "#ef4444",
  purple:    "#8b5cf6",
  cyan:      "#06b6d4",
};

const PALETTE = [
  "#3b82f6","#10b981","#f59e0b","#ef4444","#8b5cf6",
  "#06b6d4","#f97316","#84cc16","#ec4899","#6366f1",
  "#14b8a6","#eab308","#a855f7","#0ea5e9","#22c55e",
];

// ── Types ─────────────────────────────────────────────────────────────────────
type ColValue  = { value: string; count: number };
type ColStats  = { min: number; max: number; mean: number };
type ChartKind = "histogram"|"bar"|"pie"|"boxplot"|"scatter"|"line"|"heatmap"|"stats";

// A published chart saved to the "Dashboard" tab
interface PublishedChart {
  id:        string;
  title:     string;
  kind:      ChartKind;
  col:       string;
  col2:      string;
  cfg:       ChartCfg;
  vals:      ColValue[];
  vals2:     ColValue[];
  stats:     ColStats | null;
  numeric:   boolean;
  datasetId: string;
}

interface ChartCfg {
  bins:      number;
  topN:      number;
  xMin:      string;
  xMax:      string;
  yMin:      string;
  yMax:      string;
  unit:      string;
  prefix:    string;
  decimals:  number;
  showMean:  boolean;
  showMedian:boolean;
  showGrid:  boolean;
  colorIdx:  number;
  // bar/pie Y axis control
  yMode:     "count"|"sum"|"mean"|"max"|"min"; // how to aggregate the value col
}

const DEFAULT_CFG: ChartCfg = {
  bins:20, topN:10,
  xMin:"", xMax:"", yMin:"", yMax:"",
  unit:"", prefix:"", decimals:-1,
  showMean:true, showMedian:true, showGrid:true, colorIdx:0,
  yMode:"sum",
};

function uid() { return Math.random().toString(36).slice(2,9); }

function isNumeric(vals: ColValue[]) {
  return vals.length > 0 &&
    vals.filter(v => v.value !== "" && v.value !== "No Data")
        .every(v => Number.isFinite(Number(v.value)));
}
function percentile(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const idx = (p/100)*(sorted.length-1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo]+(sorted[hi]-sorted[lo])*(idx-lo);
}
function fmt(n: number, cfg: ChartCfg): string {
  if (!Number.isFinite(n)) return "—";
  const d = cfg.decimals === -1
    ? (Number.isInteger(n) ? n.toString() : parseFloat(n.toPrecision(4)).toString())
    : n.toFixed(cfg.decimals);
  if (cfg.prefix || cfg.unit) return `${cfg.prefix}${d}${cfg.unit}`;
  // Don't abbreviate years or small integers
  if (Number.isInteger(n) && Math.abs(n) < 10000) return n.toString();
  if (Math.abs(n) >= 1e6) return (n/1e6).toFixed(2)+"M";
  if (Math.abs(n) >= 1e3) return (n/1e3).toFixed(1)+"k";
  return d;
}
function fmtAuto(n: number): string {
  if (!Number.isFinite(n)) return "—";
  // Don't abbreviate plausible year values or small integers
  if (Number.isInteger(n) && Math.abs(n) < 10000) return n.toString();
  if (Math.abs(n)>=1e6) return (n/1e6).toFixed(2)+"M";
  if (Math.abs(n)>=1e3) return (n/1e3).toFixed(1)+"k";
  return parseFloat(n.toPrecision(5)).toString();
}

// ── CHART TYPE METADATA ───────────────────────────────────────────────────────
const CHART_TYPES: { key: ChartKind; label: string; numOnly: boolean; catOnly: boolean; needsY: boolean }[] = [
  { key:"histogram", label:"Histogram",  numOnly:true,  catOnly:false, needsY:false },
  { key:"boxplot",   label:"Box Plot",   numOnly:true,  catOnly:false, needsY:false },
  { key:"scatter",   label:"Scatter",    numOnly:true,  catOnly:false, needsY:true  },
  { key:"line",      label:"Line",       numOnly:true,  catOnly:false, needsY:true  },
  { key:"heatmap",   label:"Heatmap",    numOnly:true,  catOnly:false, needsY:true  },
  { key:"bar",       label:"Bar",        numOnly:false, catOnly:false, needsY:true  },
  { key:"pie",       label:"Pie",        numOnly:false, catOnly:false, needsY:true  },
  { key:"stats",     label:"Statistics", numOnly:false, catOnly:false, needsY:false },
];

import { LayerChartsStore } from "./LayerCharts";

// ── StatisticsDialog ──────────────────────────────────────────────────────────
export function StatisticsDialog({ layerId, onClose }: { layerId:string; onClose:()=>void }) {
  const { layers } = useAppStore();
  const layer = layers.find(l => l.id === layerId);

  if (!layer) return null;

  function publish(chart: PublishedChart) {
    LayerChartsStore.add(layerId, { ...chart, datasetId: layer!.datasetId });
  }

  return (
    <Card style={{ width:320 }}>
      {/* Header */}
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"10px 14px", borderBottom:`1px solid ${T.border}` }}>
        <div style={{ minWidth:0 }}>
          <div style={{ fontSize:12, fontWeight:700, color:T.text, fontFamily:T.font, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
            Statistics
          </div>
          <div style={{ fontSize:10, color:T.textLight, fontFamily:T.font, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
            {layer.name}
          </div>
        </div>
        <IconBtn onClick={onClose} title="Close">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
            <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
        </IconBtn>
      </div>
      {/* Body */}
      <div style={{ overflowY:"auto", maxHeight:"calc(100vh - 160px)" }}>
        <StatisticsTab datasetId={layer.datasetId} onPublish={publish} />
      </div>
    </Card>
  );
}

// ── BUILD TAB ─────────────────────────────────────────────────────────────────
export function StatisticsTab({ datasetId, onPublish, initialChart }: {
  datasetId:string;
  onPublish?:(c:PublishedChart)=>void;
  initialChart?: PublishedChart;
}) {
  const [columns,     setColumns]     = useState<string[]>([]);
  const [col,         setCol]         = useState(initialChart?.col ?? "");
  const [col2,        setCol2]        = useState(initialChart?.col2 ?? "");
  const [vals,        setVals]        = useState<ColValue[]>([]);
  const [vals2,       setVals2]       = useState<ColValue[]>([]);
  const [apiStats,    setApiStats]    = useState<ColStats|null>(null);
  const [colLoading,  setColLoading]  = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [kind,        setKind]        = useState<ChartKind>((initialChart?.kind as ChartKind) ?? "histogram");
  const [cfg,         setCfg]         = useState<ChartCfg>(initialChart?.cfg ?? DEFAULT_CFG);
  const [paramsOpen,  setParamsOpen]  = useState(false);
  const [chartTitle,  setChartTitle]  = useState(initialChart?.title ?? "");

  const patchCfg = (p: Partial<ChartCfg>) => setCfg(c => ({...c,...p}));

  // Load columns
  useEffect(() => {
    if (!datasetId) return;
    setColLoading(true);
    fetch(`${API}/datasets/${datasetId}/columns`)
      .then(r=>r.json()).then(d => {
        if (!d.ok) return;
        const cols = (d.columns as string[]).filter(c=>c!=="dataset_id");
        setColumns(cols);
        // Only set defaults if not pre-populated from an existing chart
        if (!initialChart) {
          const skipCols = ["_fid","geometry","dataset_id"];
          const firstCat = cols.find(c=>!skipCols.includes(c)) ?? cols[0];
          const firstNum = cols.find(c=>!skipCols.includes(c)&&c!==firstCat) ?? cols[0];
          setCol(firstCat??""); setCol2(firstNum??"");
        }
      }).catch(()=>{}).finally(()=>setColLoading(false));
  }, [datasetId]);

  // Load primary column
  useEffect(() => {
    if (!datasetId||!col) return;
    setDataLoading(true); setVals([]); setApiStats(null);
    const vP = fetch(`${API}/datasets/${datasetId}/column-values/${encodeURIComponent(col)}?limit=500`).then(r=>r.json()).catch(()=>({ok:false}));
    const sP = fetch(`${API}/datasets/${datasetId}/column-stats/${encodeURIComponent(col)}`).then(r=>r.json()).catch(()=>({ok:false}));
    Promise.all([vP,sP]).then(([vd,sd]) => {
      if (vd.ok&&vd.values) {
        const v: ColValue[] = (vd.values as any[]).map((x:any)=>({
          value: x.value==null?"No Data":String(x.value), count:Number(x.count),
        }));
        setVals(v);
        setKind(isNumeric(v)?"histogram":"bar");
      }
      if (sd.ok&&sd.min!=null) setApiStats({min:Number(sd.min),max:Number(sd.max),mean:Number(sd.mean)});
      setDataLoading(false);
    });
  }, [datasetId, col]);

  // Load secondary column (Y axis value col for bar/pie/scatter/line/heatmap)
  useEffect(() => {
    if (!datasetId||!col2) return;
    fetch(`${API}/datasets/${datasetId}/column-values/${encodeURIComponent(col2)}?limit=500`)
      .then(r=>r.json()).then(d=>{
        if (d.ok&&d.values) setVals2((d.values as any[]).map((x:any)=>({
          value:x.value==null?"No Data":String(x.value),count:Number(x.count),
        })));
      }).catch(()=>{});
  }, [datasetId, col2]);

  const numeric    = isNumeric(vals);
  const sortedNums = useMemo(()=>[...vals.filter(v=>v.value!=="No Data"&&v.value!=="").flatMap(v=>Array(Math.min(v.count,500)).fill(Number(v.value)))].sort((a,b)=>a-b),[vals]);

  // Quick stats strip
  const qStats = useMemo(()=>{
    if (!sortedNums.length) return null;
    const mean=sortedNums.reduce((s,v)=>s+v,0)/sortedNums.length;
    const std=Math.sqrt(sortedNums.reduce((s,v)=>s+(v-mean)**2,0)/sortedNums.length);
    return {n:sortedNums.length,min:sortedNums[0],max:sortedNums[sortedNums.length-1],mean,std,
      med:percentile(sortedNums,50)};
  },[sortedNums]);

  // Available kinds based on column type
  const availableKinds = CHART_TYPES.filter(k => {
    if (k.numOnly && !numeric) return false;
    if (k.catOnly && numeric)  return false;
    return true;
  });

  const needsY = CHART_TYPES.find(k=>k.key===kind)?.needsY ?? false;

  function handlePublish() {
    if (!vals.length) return;
    const title = chartTitle.trim() || `${kind} of ${col}`;
    onPublish?.({
      // Reuse existing id if editing — LayerChartsStore.add deduplicates by id
      id: initialChart?.id ?? uid(),
      title, kind, col, col2, cfg,
      vals, vals2, stats: apiStats, numeric, datasetId,
    });
    setChartTitle("");
  }

  return (
    <div style={{ display:"flex", flexDirection:"column" }}>

      {/* ── Chart type selector ── */}
      {vals.length > 0 && (
        <div style={{ display:"flex", borderBottom:`1px solid ${T.border}` }}>
          {availableKinds.map(k => (
            <button key={k.key} onClick={()=>setKind(k.key)} style={{
              flex:1, padding:"9px 0", background:"none", border:"none", cursor:"pointer",
              fontSize:10, fontWeight:600, fontFamily:T.font,
              color: kind===k.key ? T.accent : T.textLight,
              borderBottom: `2px solid ${kind===k.key ? T.accent : "transparent"}`,
              marginBottom:-1, transition:"color 0.12s",
            }}>{k.label}</button>
          ))}
        </div>
      )}

      <div style={{ padding:"0 14px" }}>

        {/* ── HORIZONTAL AXIS ── */}
        <Section label="Horizontal axis">
          <Row label="Attribute">
            <select value={col} onChange={e=>setCol(e.target.value)}
              disabled={colLoading||!columns.length} style={selSty}>
              {columns.map(c=><option key={c} value={c}>{c}</option>)}
            </select>
          </Row>

          {kind==="histogram" && (
            <Row label="Bins">
              <div style={{ display:"flex", alignItems:"center", gap:8, flex:1 }}>
                <input type="range" min={3} max={80} step={1} value={cfg.bins}
                  onChange={e=>patchCfg({bins:Number(e.target.value)})}
                  style={{ flex:1, accentColor:T.accent }} />
                <span style={{ fontSize:11, color:T.text, fontFamily:T.font, width:24, textAlign:"right" }}>{cfg.bins}</span>
              </div>
            </Row>
          )}

          {(kind==="bar"||kind==="pie") && (
            <Row label="Show top">
              <div style={{ display:"flex", alignItems:"center", gap:8, flex:1 }}>
                <input type="range" min={3} max={30} step={1} value={cfg.topN}
                  onChange={e=>patchCfg({topN:Number(e.target.value)})}
                  style={{ flex:1, accentColor:T.accent }} />
                <span style={{ fontSize:11, color:T.text, fontFamily:T.font, width:24, textAlign:"right" }}>{cfg.topN}</span>
              </div>
            </Row>
          )}

          {numeric && kind==="histogram" && (
            <Row label="Range">
              <div style={{ display:"flex", gap:6, flex:1 }}>
                <input value={cfg.xMin} onChange={e=>patchCfg({xMin:e.target.value})}
                  placeholder={`min (${fmtAuto(apiStats?.min??0)})`} style={{ ...inputSty, flex:1 }} />
                <input value={cfg.xMax} onChange={e=>patchCfg({xMax:e.target.value})}
                  placeholder={`max (${fmtAuto(apiStats?.max??0)})`} style={{ ...inputSty, flex:1 }} />
              </div>
            </Row>
          )}

          {(kind==="scatter"||kind==="line"||kind==="heatmap") && (
            <Row label="Range">
              <div style={{ display:"flex", gap:6, flex:1 }}>
                <input value={cfg.xMin} onChange={e=>patchCfg({xMin:e.target.value})}
                  placeholder="min" style={{ ...inputSty, flex:1 }} />
                <input value={cfg.xMax} onChange={e=>patchCfg({xMax:e.target.value})}
                  placeholder="max" style={{ ...inputSty, flex:1 }} />
              </div>
            </Row>
          )}

          <Row label="Format">
            <div style={{ display:"flex", gap:6, flex:1 }}>
              <input value={cfg.prefix} onChange={e=>patchCfg({prefix:e.target.value})}
                placeholder="prefix" style={{ ...inputSty, flex:1 }} />
              <input value={cfg.unit} onChange={e=>patchCfg({unit:e.target.value})}
                placeholder="suffix" style={{ ...inputSty, flex:1 }} />
              <select value={cfg.decimals} onChange={e=>patchCfg({decimals:Number(e.target.value)})}
                style={{ ...inputSty, flex:1 }}>
                <option value={-1}>Auto</option>
                {[0,1,2,3,4].map(n=><option key={n} value={n}>{n} dp</option>)}
              </select>
            </div>
          </Row>
        </Section>

        {/* ── VERTICAL AXIS ── */}
        <Section label="Vertical axis">
          {(kind==="bar"||kind==="pie") ? (
            <>
              <Row label="Statistics">
                <div style={{ display:"flex", gap:6, flex:1 }}>
                  <select value={col2} onChange={e=>setCol2(e.target.value)}
                    disabled={colLoading||!columns.length} style={{ ...selSty, flex:1 }}>
                    <option value="">Feature count</option>
                    {columns.map(c=><option key={c} value={c}>{c}</option>)}
                  </select>
                  {col2 && (
                    <select value={cfg.yMode} onChange={e=>patchCfg({yMode:e.target.value as any})}
                      style={{ ...selSty, width:80, flex:"none" }}>
                      <option value="sum">Sum</option>
                      <option value="mean">Mean</option>
                      <option value="max">Max</option>
                      <option value="min">Min</option>
                      <option value="count">Count</option>
                    </select>
                  )}
                </div>
              </Row>
            </>
          ) : (kind==="scatter"||kind==="line"||kind==="heatmap") ? (
            <>
              <Row label="Attribute">
                <select value={col2} onChange={e=>setCol2(e.target.value)}
                  disabled={colLoading||!columns.length} style={selSty}>
                  {columns.map(c=><option key={c} value={c}>{c}</option>)}
                </select>
              </Row>
              <Row label="Range">
                <div style={{ display:"flex", gap:6, flex:1 }}>
                  <input value={cfg.yMin} onChange={e=>patchCfg({yMin:e.target.value})}
                    placeholder="min" style={{ ...inputSty, flex:1 }} />
                  <input value={cfg.yMax} onChange={e=>patchCfg({yMax:e.target.value})}
                    placeholder="max" style={{ ...inputSty, flex:1 }} />
                </div>
              </Row>
            </>
          ) : kind==="histogram" ? (
            <>
              <Row label="Statistics">
                <span style={{ fontSize:12, color:T.textMuted, fontFamily:T.font }}>Feature count</span>
              </Row>
              <Row label="Range">
                <div style={{ display:"flex", gap:6, flex:1 }}>
                  <input value={cfg.yMin} onChange={e=>patchCfg({yMin:e.target.value})}
                    placeholder="min (0)" style={{ ...inputSty, flex:1 }} />
                  <input value={cfg.yMax} onChange={e=>patchCfg({yMax:e.target.value})}
                    placeholder="max" style={{ ...inputSty, flex:1 }} />
                </div>
              </Row>
            </>
          ) : kind==="boxplot" ? (
            <Row label="Statistics">
              <span style={{ fontSize:12, color:T.textMuted, fontFamily:T.font }}>Q1 / median / Q3</span>
            </Row>
          ) : null}
        </Section>

        {/* ── DISPLAY ── */}
        {(kind==="histogram"||kind==="scatter"||kind==="line"||kind==="boxplot") && (
          <Section label="Display">
            {numeric && kind!=="boxplot" && (
              <Row label="Overlays">
                <div style={{ display:"flex", gap:8 }}>
                  <label style={{ display:"flex", alignItems:"center", gap:5, cursor:"pointer" }}>
                    <input type="checkbox" checked={cfg.showMean} onChange={e=>patchCfg({showMean:e.target.checked})}
                      style={{ accentColor:T.accent }} />
                    <span style={{ fontSize:11, color:T.textMuted, fontFamily:T.font }}>Mean</span>
                  </label>
                  <label style={{ display:"flex", alignItems:"center", gap:5, cursor:"pointer" }}>
                    <input type="checkbox" checked={cfg.showMedian} onChange={e=>patchCfg({showMedian:e.target.checked})}
                      style={{ accentColor:T.accent }} />
                    <span style={{ fontSize:11, color:T.textMuted, fontFamily:T.font }}>Median</span>
                  </label>
                  <label style={{ display:"flex", alignItems:"center", gap:5, cursor:"pointer" }}>
                    <input type="checkbox" checked={cfg.showGrid} onChange={e=>patchCfg({showGrid:e.target.checked})}
                      style={{ accentColor:T.accent }} />
                    <span style={{ fontSize:11, color:T.textMuted, fontFamily:T.font }}>Grid</span>
                  </label>
                </div>
              </Row>
            )}
            <Row label="Colour">
              <div style={{ display:"flex", gap:5 }}>
                {PALETTE.slice(0,8).map((c,i)=>(
                  <button key={c} onClick={()=>patchCfg({colorIdx:i})} style={{
                    width:20, height:20, borderRadius:5, padding:0, cursor:"pointer",
                    border:`2px solid ${cfg.colorIdx===i ? "white" : "transparent"}`,
                    background:c,
                  }}/>
                ))}
              </div>
            </Row>
          </Section>
        )}

        {/* ── Loading / empty ── */}
        {dataLoading && <div style={{ padding:"16px 0" }}><Loader /></div>}
        {!dataLoading && vals.length===0 && col && <Empty msg="No data for this column." />}

        {/* ── Chart ── */}
        {!dataLoading && vals.length > 0 && (
          <div style={{ paddingTop:4, paddingBottom:8 }}>
            {/* Quick stats strip for numeric */}
            {qStats && kind!=="stats" && (
              <div style={{ display:"flex", gap:0, borderRadius:7, overflow:"hidden", border:`1px solid ${T.border}`, marginBottom:10 }}>
                {[
                  {label:"N",   val:qStats.n.toLocaleString()},
                  {label:"Min", val:fmt(qStats.min,cfg)},
                  {label:"Avg", val:fmt(qStats.mean,cfg)},
                  {label:"Max", val:fmt(qStats.max,cfg)},
                ].map((s,i,arr)=>(
                  <div key={s.label} style={{ flex:1, padding:"6px 4px", textAlign:"center", borderRight:i<arr.length-1?`1px solid ${T.border}`:"none", background:T.hover }}>
                    <div style={{ fontSize:11, fontWeight:700, color:T.text, fontFamily:T.font }}>{s.val}</div>
                    <div style={{ fontSize:8, color:T.textLight, fontFamily:T.font, textTransform:"uppercase", letterSpacing:"0.06em", marginTop:1 }}>{s.label}</div>
                  </div>
                ))}
              </div>
            )}
            <ChartRenderer kind={kind} vals={vals} vals2={vals2}
              sorted={sortedNums} stats={apiStats} numeric={numeric}
              col={col} col2={col2} cfg={cfg} datasetId={datasetId} />
          </div>
        )}

        {/* ── Publish ── */}
        {onPublish && vals.length > 0 && (
          <div style={{ display:"flex", gap:6, paddingBottom:14, paddingTop:4 }}>
            <input value={chartTitle} onChange={e=>setChartTitle(e.target.value)}
              placeholder={initialChart ? initialChart.title : `Title, e.g. "${kind} of ${col}"`}
              style={{ ...inputSty, flex:1 }} />
            <button onClick={handlePublish} style={{
              padding:"6px 14px", borderRadius:7, border:"none", cursor:"pointer",
              background:T.accent, color:"white", fontSize:11, fontWeight:700,
              fontFamily:T.font, whiteSpace:"nowrap", flexShrink:0,
            }}>{initialChart ? "↑ Update" : "↑ Add to layer"}</button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── CHART RENDERER — dispatches to the right chart ───────────────────────────
function ChartRenderer({ kind, vals, vals2, sorted, stats, numeric, col, col2, cfg, datasetId }: {
  kind:ChartKind; vals:ColValue[]; vals2:ColValue[];
  sorted:number[]; stats:ColStats|null; numeric:boolean;
  col:string; col2:string; cfg:ChartCfg; datasetId?:string;
}) {
  if (kind==="histogram" && numeric)  return <HistogramChart sorted={sorted} stats={stats} col={col} cfg={cfg}/>;
  if (kind==="boxplot"   && numeric)  return <BoxPlotChart sorted={sorted} stats={stats} cfg={cfg}/>;
  if (kind==="scatter"   && numeric)  return <ScatterChart vals={vals} vals2={vals2} col={col} col2={col2} cfg={cfg}/>;
  if (kind==="line"      && numeric)  return <LineChart vals={vals} vals2={vals2} col={col} col2={col2} cfg={cfg}/>;
  if (kind==="heatmap"   && numeric)  return <HeatmapChart vals={vals} vals2={vals2} col={col} col2={col2} cfg={cfg}/>;
  if (kind==="bar")  return <BarChart vals={vals} vals2={vals2} col2={col2} cfg={cfg} datasetId={datasetId} xCol={col}/>;
  if (kind==="pie")  return <DonutChart vals={vals} vals2={vals2} col2={col2} cfg={cfg} datasetId={datasetId} xCol={col}/>;
  if (kind==="stats")                 return <StatsGrid sorted={sorted} isNumeric={numeric} catVals={vals} cfg={cfg}/>;
  return <Empty msg="Select a column to get started."/>;
}

// ── HISTOGRAM ─────────────────────────────────────────────────────────────────
function HistogramChart({ sorted, stats, col, cfg }: { sorted:number[]; stats:ColStats|null; col:string; cfg:ChartCfg }) {
  if (!sorted.length) return null;
  const rawMn = sorted[0], rawMx = sorted[sorted.length-1];
  if (rawMn===rawMx) return <Empty msg="All values are identical."/>;

  const mn   = cfg.xMin !== "" ? Number(cfg.xMin) : rawMn;
  const mx   = cfg.xMax !== "" ? Number(cfg.xMax) : rawMx;
  const inRange = sorted.filter(v=>v>=mn&&v<=mx);

  const bSz   = (mx-mn)/cfg.bins;
  const counts = Array(cfg.bins).fill(0);
  for (const v of inRange) { const i=Math.min(Math.floor((v-mn)/bSz),cfg.bins-1); counts[i]++; }
  const rawMaxC = Math.max(...counts,1);
  const rawMinC = 0;
  const minC    = cfg.yMin !== "" ? Number(cfg.yMin) : rawMinC;
  const maxC    = cfg.yMax !== "" ? Number(cfg.yMax) : rawMaxC;
  const mean    = stats?.mean ?? sorted.reduce((s,v)=>s+v,0)/sorted.length;
  const median  = percentile(sorted,50);
  const color   = PALETTE[cfg.colorIdx] ?? T.accent;

  const W=254,H=130,P={t:12,r:6,b:28,l:34};
  const cW=W-P.l-P.r,cH=H-P.t-P.b;
  const sc=(v:number)=>P.l+((v-mn)/(mx-mn))*cW;
  // Y scale: maps count value → SVG y coordinate
  const scY=(c:number)=>P.t+cH-Math.max(0,Math.min((c-minC)/(maxC-minC),1))*cH;
  const yTx=[minC, Math.round((minC+maxC)/2), maxC];

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{overflow:"visible",display:"block"}}>
        {cfg.showGrid && yTx.map(t=>{
          const y=scY(t);
          return <g key={t}>
            <line x1={P.l} y1={y} x2={P.l+cW} y2={y} stroke={T.border} strokeWidth={0.5} strokeDasharray="3 3"/>
            <text x={P.l-4} y={y+3.5} textAnchor="end" fontSize={7} fill={T.textLight} fontFamily={T.font}>{t}</text>
          </g>;
        })}

        {counts.map((c,i)=>{
          const barTop=scY(c);
          const barBot=scY(minC);
          const bH=Math.max(barBot-barTop,0);
          const bX=P.l+i*(cW/cfg.bins);
          const bW=Math.max(cW/cfg.bins-0.8,1);
          return <rect key={i} x={bX} y={barTop} width={bW} height={bH}
            fill={color} rx={1.5} opacity={0.82}>
            <title>{`${fmt(mn+i*bSz,cfg)}–${fmt(mn+(i+1)*bSz,cfg)}: ${c}`}</title>
          </rect>;
        })}

        {cfg.showMean && mn<=mean&&mean<=mx && (()=>{const x=sc(mean);return<>
          <line x1={x} y1={P.t} x2={x} y2={P.t+cH} stroke={T.orange} strokeWidth={1.5} strokeDasharray="5 2"/>
          <text x={x+2} y={P.t+9} fontSize={7} fill={T.orange} fontFamily={T.font} fontWeight={600}>μ {fmt(mean,cfg)}</text>
        </>;})()}

        {cfg.showMedian && mn<=median&&median<=mx && (()=>{const x=sc(median);return<>
          <line x1={x} y1={P.t} x2={x} y2={P.t+cH} stroke={T.green} strokeWidth={1.5} strokeDasharray="3 3"/>
          <text x={x+2} y={P.t+20} fontSize={7} fill={T.green} fontFamily={T.font} fontWeight={600}>m {fmt(median,cfg)}</text>
        </>;})()}

        {[0,0.25,0.5,0.75,1].map(t=>{
          const x=P.l+t*cW;
          return <g key={t}>
            <line x1={x} y1={P.t+cH} x2={x} y2={P.t+cH+3} stroke={T.border2} strokeWidth={1}/>
            <text x={x} y={H-3} textAnchor="middle" fontSize={7} fill={T.textLight} fontFamily={T.font}>{fmt(mn+t*(mx-mn),cfg)}</text>
          </g>;
        })}
        <text x={P.l+cW/2} y={H+2} textAnchor="middle" fontSize={8} fill={T.textMuted} fontFamily={T.font}>{col}</text>
        <line x1={P.l} y1={P.t} x2={P.l} y2={P.t+cH} stroke={T.border2} strokeWidth={1}/>
        <line x1={P.l} y1={P.t+cH} x2={P.l+cW} y2={P.t+cH} stroke={T.border2} strokeWidth={1}/>
      </svg>
      <div style={{display:"flex",gap:10,justifyContent:"center",marginTop:4}}>
        {cfg.showMean   && <Dot color={T.orange} label="mean"   dash/>}
        {cfg.showMedian && <Dot color={T.green}  label="median" dash/>}
      </div>
      <Strip items={[
        {label:"Min",  val:fmt(rawMn,cfg)},
        {label:"Mean", val:fmt(mean,cfg)},
        {label:"Max",  val:fmt(rawMx,cfg)},
        {label:"N",    val:sorted.length.toLocaleString()},
      ]}/>
    </div>
  );
}

// ── BOX PLOT ──────────────────────────────────────────────────────────────────
function BoxPlotChart({ sorted, stats, cfg }: { sorted:number[]; stats:ColStats|null; cfg:ChartCfg }) {
  if (!sorted.length) return null;
  const mn=sorted[0],mx=sorted[sorted.length-1];
  if (mn===mx) return <Empty msg="All values are identical."/>;
  const q1=percentile(sorted,25),med=percentile(sorted,50),q3=percentile(sorted,75);
  const mean=stats?.mean??sorted.reduce((s,v)=>s+v,0)/sorted.length;
  const color=PALETTE[cfg.colorIdx]??T.accent;

  const W=254,H=90,P={l:32,r:6,t:18,b:28};
  const cW=W-P.l-P.r;
  const sc=(v:number)=>P.l+((v-mn)/(mx-mn))*cW;
  const midY=P.t+(H-P.t-P.b)/2,boxH=22;

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{overflow:"visible",display:"block"}}>
        <line x1={sc(mn)} y1={midY} x2={sc(mx)} y2={midY} stroke={T.border2} strokeWidth={1.5}/>
        {[mn,mx].map(v=><line key={v} x1={sc(v)} y1={midY-8} x2={sc(v)} y2={midY+8} stroke={T.textMuted} strokeWidth={1.5}/>)}
        <rect x={sc(q1)} y={midY-boxH/2} width={Math.max(sc(q3)-sc(q1),2)} height={boxH}
          fill={color+"30"} stroke={color} strokeWidth={1.5} rx={3}/>
        <line x1={sc(med)} y1={midY-boxH/2} x2={sc(med)} y2={midY+boxH/2} stroke={T.green} strokeWidth={2.5}/>
        {(()=>{const mx2=sc(mean),s=5;return<polygon points={`${mx2},${midY-s} ${mx2+s},${midY} ${mx2},${midY+s} ${mx2-s},${midY}`} fill={T.orange}/>;})()}
        <line x1={P.l} y1={H-P.b+4} x2={P.l+cW} y2={H-P.b+4} stroke={T.border2} strokeWidth={1}/>
        {[mn,q1,med,q3,mx].map((v,i)=>(
          <text key={i} x={sc(v)} y={H-3} textAnchor="middle" fontSize={7} fill={T.textLight} fontFamily={T.font}>{fmt(v,cfg)}</text>
        ))}
      </svg>
      <div style={{display:"flex",gap:10,justifyContent:"center",marginTop:4}}>
        <Dot color={color}   label="IQR"/>
        <Dot color={T.green} label="median"/>
        <Dot color={T.orange} label="mean" diamond/>
      </div>
      <Strip items={[
        {label:"Min",val:fmt(mn,cfg)},{label:"Q1",val:fmt(q1,cfg)},
        {label:"Med",val:fmt(med,cfg)},{label:"Q3",val:fmt(q3,cfg)},
        {label:"Max",val:fmt(mx,cfg)},
      ]}/>
    </div>
  );
}

// ── SCATTER PLOT ──────────────────────────────────────────────────────────────
function ScatterChart({ vals, vals2, col, col2, cfg }: { vals:ColValue[]; vals2:ColValue[]; col:string; col2:string; cfg:ChartCfg }) {
  const numX = vals.filter(v=>v.value!=="No Data"&&Number.isFinite(Number(v.value))).flatMap(v=>Array(Math.min(v.count,500)).fill(Number(v.value)));
  const numY = vals2.filter(v=>v.value!=="No Data"&&Number.isFinite(Number(v.value))).flatMap(v=>Array(Math.min(v.count,500)).fill(Number(v.value)));
  const pts  = Array.from({length:Math.min(numX.length,numY.length,300)},(_,i)=>({x:numX[i],y:numY[i]}));
  if (!pts.length) return <Empty msg="Select two numeric columns."/>;

  const rawMnX=Math.min(...pts.map(p=>p.x)),rawMxX=Math.max(...pts.map(p=>p.x));
  const rawMnY=Math.min(...pts.map(p=>p.y)),rawMxY=Math.max(...pts.map(p=>p.y));
  const mnX=cfg.xMin!==""?Number(cfg.xMin):rawMnX,mxX=cfg.xMax!==""?Number(cfg.xMax):rawMxX;
  const mnY=cfg.yMin!==""?Number(cfg.yMin):rawMnY,mxY=cfg.yMax!==""?Number(cfg.yMax):rawMxY;
  const color=PALETTE[cfg.colorIdx]??T.accent;

  const W=254,H=150,P={t:12,r:8,b:32,l:36};
  const cW=W-P.l-P.r,cH=H-P.t-P.b;
  const sx=(v:number)=>P.l+((v-mnX)/(mxX-mnX||1))*cW;
  const sy=(v:number)=>P.t+cH-((v-mnY)/(mxY-mnY||1))*cH;

  // Simple linear regression for trendline
  const n=pts.length,sumX=pts.reduce((s,p)=>s+p.x,0),sumY=pts.reduce((s,p)=>s+p.y,0);
  const sumXY=pts.reduce((s,p)=>s+p.x*p.y,0),sumX2=pts.reduce((s,p)=>s+p.x*p.x,0);
  const slope=(n*sumXY-sumX*sumY)/(n*sumX2-sumX*sumX||1);
  const intercept=(sumY-slope*sumX)/n;
  const trendY=(x:number)=>slope*x+intercept;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{overflow:"visible",display:"block"}}>
      {cfg.showGrid && [0.25,0.5,0.75].map(t=><g key={t}>
        <line x1={P.l+t*cW} y1={P.t} x2={P.l+t*cW} y2={P.t+cH} stroke={T.border} strokeWidth={0.5} strokeDasharray="3 3"/>
        <line x1={P.l} y1={P.t+t*cH} x2={P.l+cW} y2={P.t+t*cH} stroke={T.border} strokeWidth={0.5} strokeDasharray="3 3"/>
      </g>)}
      {/* Trendline */}
      <line x1={sx(mnX)} y1={sy(trendY(mnX))} x2={sx(mxX)} y2={sy(trendY(mxX))}
        stroke={T.orange} strokeWidth={1} strokeDasharray="4 3" opacity={0.7}/>
      {pts.map((p,i)=>(
        <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={2.5} fill={color} opacity={0.65}>
          <title>{`${col}: ${fmt(p.x,cfg)}, ${col2}: ${fmt(p.y,cfg)}`}</title>
        </circle>
      ))}
      <line x1={P.l} y1={P.t} x2={P.l} y2={P.t+cH} stroke={T.border2} strokeWidth={1}/>
      <line x1={P.l} y1={P.t+cH} x2={P.l+cW} y2={P.t+cH} stroke={T.border2} strokeWidth={1}/>
      {[0,0.5,1].map(t=><g key={t}>
        <text x={P.l+t*cW} y={P.t+cH+12} textAnchor="middle" fontSize={7} fill={T.textLight} fontFamily={T.font}>{fmt(mnX+t*(mxX-mnX),cfg)}</text>
        <text x={P.l-4} y={P.t+(1-t)*cH+3} textAnchor="end" fontSize={7} fill={T.textLight} fontFamily={T.font}>{fmt(mnY+t*(mxY-mnY),cfg)}</text>
      </g>)}
      <text x={P.l+cW/2} y={H+2} textAnchor="middle" fontSize={8} fill={T.textMuted} fontFamily={T.font}>{col}</text>
      <text x={10} y={P.t+cH/2} textAnchor="middle" fontSize={8} fill={T.textMuted} fontFamily={T.font} transform={`rotate(-90,10,${P.t+cH/2})`}>{col2}</text>
    </svg>
  );
}

// ── LINE CHART ────────────────────────────────────────────────────────────────
function LineChart({ vals, vals2, col, col2, cfg }: { vals:ColValue[]; vals2:ColValue[]; col:string; col2:string; cfg:ChartCfg }) {
  const numX = vals.filter(v=>v.value!=="No Data"&&Number.isFinite(Number(v.value))).flatMap(v=>Array(Math.min(v.count,500)).fill(Number(v.value)));
  const numY = vals2.filter(v=>v.value!=="No Data"&&Number.isFinite(Number(v.value))).flatMap(v=>Array(Math.min(v.count,500)).fill(Number(v.value)));
  const pts  = Array.from({length:Math.min(numX.length,numY.length,200)},(_,i)=>({x:numX[i],y:numY[i]}));
  if (!pts.length) return <Empty msg="Select two numeric columns."/>;

  const mnX=cfg.xMin!==""?Number(cfg.xMin):Math.min(...pts.map(p=>p.x));
  const mxX=cfg.xMax!==""?Number(cfg.xMax):Math.max(...pts.map(p=>p.x));
  const mnY=cfg.yMin!==""?Number(cfg.yMin):Math.min(...pts.map(p=>p.y));
  const mxY=cfg.yMax!==""?Number(cfg.yMax):Math.max(...pts.map(p=>p.y));
  const color=PALETTE[cfg.colorIdx]??T.accent;

  const W=254,H=150,P={t:12,r:8,b:32,l:36};
  const cW=W-P.l-P.r,cH=H-P.t-P.b;
  const sx=(v:number)=>P.l+((v-mnX)/(mxX-mnX||1))*cW;
  const sy=(v:number)=>P.t+cH-((v-mnY)/(mxY-mnY||1))*cH;
  const d=pts.map((p,i)=>`${i===0?"M":"L"}${sx(p.x)},${sy(p.y)}`).join(" ");
  const area=`${d} L${sx(pts[pts.length-1].x)},${P.t+cH} L${sx(pts[0].x)},${P.t+cH} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{overflow:"visible",display:"block"}}>
      <defs>
        <linearGradient id="lg1" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.2"/>
          <stop offset="100%" stopColor={color} stopOpacity="0"/>
        </linearGradient>
      </defs>
      {cfg.showGrid && [0.25,0.5,0.75].map(t=>(
        <line key={t} x1={P.l} y1={P.t+t*cH} x2={P.l+cW} y2={P.t+t*cH} stroke={T.border} strokeWidth={0.5} strokeDasharray="3 3"/>
      ))}
      <path d={area} fill="url(#lg1)"/>
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"/>
      {pts.filter((_,i)=>i%Math.ceil(pts.length/20)===0).map((p,i)=>(
        <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={2.5} fill={color}>
          <title>{`${col}: ${fmt(p.x,cfg)}, ${col2}: ${fmt(p.y,cfg)}`}</title>
        </circle>
      ))}
      <line x1={P.l} y1={P.t} x2={P.l} y2={P.t+cH} stroke={T.border2} strokeWidth={1}/>
      <line x1={P.l} y1={P.t+cH} x2={P.l+cW} y2={P.t+cH} stroke={T.border2} strokeWidth={1}/>
      {[0,0.5,1].map(t=><g key={t}>
        <text x={P.l+t*cW} y={P.t+cH+12} textAnchor="middle" fontSize={7} fill={T.textLight} fontFamily={T.font}>{fmt(mnX+t*(mxX-mnX),cfg)}</text>
        <text x={P.l-4} y={P.t+(1-t)*cH+3} textAnchor="end" fontSize={7} fill={T.textLight} fontFamily={T.font}>{fmt(mnY+t*(mxY-mnY),cfg)}</text>
      </g>)}
      <text x={P.l+cW/2} y={H+2} textAnchor="middle" fontSize={8} fill={T.textMuted} fontFamily={T.font}>{col}</text>
    </svg>
  );
}

// ── HEATMAP (2D density grid) ─────────────────────────────────────────────────
function HeatmapChart({ vals, vals2, col, col2, cfg }: { vals:ColValue[]; vals2:ColValue[]; col:string; col2:string; cfg:ChartCfg }) {
  const numX = vals.filter(v=>v.value!=="No Data"&&Number.isFinite(Number(v.value))).flatMap(v=>Array(Math.min(v.count,500)).fill(Number(v.value)));
  const numY = vals2.filter(v=>v.value!=="No Data"&&Number.isFinite(Number(v.value))).flatMap(v=>Array(Math.min(v.count,500)).fill(Number(v.value)));
  const pts  = Array.from({length:Math.min(numX.length,numY.length,300)},(_,i)=>({x:numX[i],y:numY[i]}));
  if (!pts.length) return <Empty msg="Select two numeric columns."/>;

  const BINS=12;
  const mnX=Math.min(...pts.map(p=>p.x)),mxX=Math.max(...pts.map(p=>p.x));
  const mnY=Math.min(...pts.map(p=>p.y)),mxY=Math.max(...pts.map(p=>p.y));
  const grid=Array.from({length:BINS},()=>Array(BINS).fill(0));
  for (const p of pts) {
    const xi=Math.min(Math.floor((p.x-mnX)/(mxX-mnX+1e-10)*BINS),BINS-1);
    const yi=Math.min(Math.floor((p.y-mnY)/(mxY-mnY+1e-10)*BINS),BINS-1);
    grid[yi][xi]++;
  }
  const maxVal=Math.max(...grid.flat(),1);

  const W=254,H=160,P={t:8,r:8,b:32,l:36};
  const cW=W-P.l-P.r,cH=H-P.t-P.b;
  const cellW=cW/BINS,cellH=cH/BINS;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{overflow:"visible",display:"block"}}>
      {grid.map((row,yi)=>row.map((cnt,xi)=>{
        const intensity=cnt/maxVal;
        const r=Math.round(59+(1-intensity)*180);
        const g=Math.round(130+(1-intensity)*60);
        const b=Math.round(246-(1-intensity)*200);
        return <rect key={`${xi}-${yi}`}
          x={P.l+xi*cellW} y={P.t+(BINS-1-yi)*cellH}
          width={cellW-0.5} height={cellH-0.5}
          fill={`rgba(${r},${g},${b},${0.1+intensity*0.9})`} rx={1}>
          <title>{`${fmt(mnX+xi*(mxX-mnX)/BINS,cfg)}–${fmt(mnX+(xi+1)*(mxX-mnX)/BINS,cfg)}, ${fmt(mnY+yi*(mxY-mnY)/BINS,cfg)}–${fmt(mnY+(yi+1)*(mxY-mnY)/BINS,cfg)}: ${cnt}`}</title>
        </rect>;
      }))}
      <line x1={P.l} y1={P.t} x2={P.l} y2={P.t+cH} stroke={T.border2} strokeWidth={1}/>
      <line x1={P.l} y1={P.t+cH} x2={P.l+cW} y2={P.t+cH} stroke={T.border2} strokeWidth={1}/>
      {[0,0.5,1].map(t=><g key={t}>
        <text x={P.l+t*cW} y={P.t+cH+12} textAnchor="middle" fontSize={7} fill={T.textLight} fontFamily={T.font}>{fmt(mnX+t*(mxX-mnX),cfg)}</text>
        <text x={P.l-4} y={P.t+(1-t)*cH+3} textAnchor="end" fontSize={7} fill={T.textLight} fontFamily={T.font}>{fmt(mnY+t*(mxY-mnY),cfg)}</text>
      </g>)}
      <text x={P.l+cW/2} y={H+2} textAnchor="middle" fontSize={8} fill={T.textMuted} fontFamily={T.font}>{col}</text>
      <text x={10} y={P.t+cH/2} textAnchor="middle" fontSize={8} fill={T.textMuted} fontFamily={T.font} transform={`rotate(-90,10,${P.t+cH/2})`}>{col2}</text>
    </svg>
  );
}

// ── Helper: fetch rows and aggregate ─────────────────────────────────────────
async function fetchAggregated(
  datasetId: string, xCol: string, yCol: string,
  yMode: string, topN: number
): Promise<{label:string;value:number}[]> {
  const res = await fetch(`${API}/datasets/${datasetId}/rows?limit=2000`);
  const d   = await res.json();
  const rows: any[] = d.rows ?? d.features ?? [];
  const grouped: Record<string,number[]> = {};
  for (const row of rows) {
    const props = row.props ?? row.properties ?? row;
    const k = String(props[xCol] ?? "No Data");
    const v = Number(props[yCol]);
    if (!grouped[k]) grouped[k] = [];
    if (Number.isFinite(v)) grouped[k].push(v);
  }
  const agg = (arr:number[]) => {
    if (!arr.length) return 0;
    if (yMode==="sum")  return arr.reduce((s,v)=>s+v,0);
    if (yMode==="mean") return arr.reduce((s,v)=>s+v,0)/arr.length;
    if (yMode==="max")  return Math.max(...arr);
    if (yMode==="min")  return Math.min(...arr);
    return arr.length;
  };
  return Object.entries(grouped)
    .map(([label,arr])=>({label,value:agg(arr)}))
    .sort((a,b)=>b.value-a.value)
    .slice(0,topN);
}

// ── BAR CHART ─────────────────────────────────────────────────────────────────
function BarChart({ vals, vals2, col2, cfg, datasetId, xCol }: {
  vals:ColValue[]; vals2:ColValue[]; col2:string; cfg:ChartCfg;
  datasetId?:string; xCol?:string;
}) {
  const [items, setItems] = useState<{label:string;value:number}[]>([]);
  const [loading, setLoading] = useState(false);
  const useValue = !!(col2 && datasetId && xCol);

  useEffect(()=>{
    if (useValue) {
      setLoading(true);
      fetchAggregated(datasetId!, xCol!, col2, cfg.yMode, cfg.topN)
        .then(setItems).catch(()=>{}).finally(()=>setLoading(false));
    } else {
      setItems([...vals].sort((a,b)=>b.count-a.count).slice(0,cfg.topN)
        .map(v=>({label:v.value||"No Data",value:v.count})));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[datasetId,xCol,col2,cfg.topN,cfg.yMode,JSON.stringify(vals)]);

  if (loading) return <Loader/>;

  const maxV  = Math.max(...items.map(v=>v.value), 1);
  const total = items.reduce((s,v)=>s+v.value, 0);
  const yLabel = useValue ? `${cfg.yMode} of ${col2}` : "count";

  return (
    <div style={{display:"flex",flexDirection:"column",gap:5}}>
      {items.map((v,i)=>(
        <div key={v.label} style={{display:"flex",alignItems:"center",gap:6}}>
          <div style={{width:72,fontSize:10,color:T.textMuted,fontFamily:T.font,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",textAlign:"right",flexShrink:0}} title={v.label}>
            {v.label}
          </div>
          <div style={{flex:1,height:14,background:T.hover,borderRadius:3,overflow:"hidden",border:`1px solid ${T.border}`}}>
            <div style={{width:`${(v.value/maxV)*100}%`,height:"100%",background:PALETTE[i%PALETTE.length],borderRadius:3,transition:"width 0.35s ease"}}/>
          </div>
          <div style={{fontSize:10,color:T.textLight,fontFamily:T.font,width:64,textAlign:"right",flexShrink:0}}>
            {fmt(v.value,cfg)}
            {!useValue && <span style={{fontSize:9,marginLeft:2}}>({((v.value/total)*100).toFixed(0)}%)</span>}
          </div>
        </div>
      ))}
      <div style={{fontSize:9,color:T.textLight,fontFamily:T.font,textAlign:"right",marginTop:2,fontStyle:"italic"}}>
        Y: {yLabel}
      </div>
    </div>
  );
}

// ── DONUT CHART ───────────────────────────────────────────────────────────────
function DonutChart({ vals, vals2, col2, cfg, datasetId, xCol }: {
  vals:ColValue[]; vals2:ColValue[]; col2:string; cfg:ChartCfg;
  datasetId?:string; xCol?:string;
}) {
  const [hov,setHov]=useState<number|null>(null);
  const [items, setItems] = useState<{label:string;value:number}[]>([]);
  const [loading, setLoading] = useState(false);
  const useValue = !!(col2 && datasetId && xCol);

  useEffect(()=>{
    if (useValue) {
      setLoading(true);
      fetchAggregated(datasetId!, xCol!, col2, cfg.yMode, cfg.topN)
        .then(setItems).catch(()=>{}).finally(()=>setLoading(false));
    } else {
      setItems([...vals].sort((a,b)=>b.count-a.count).slice(0,cfg.topN)
        .map(v=>({label:v.value||"No Data",value:v.count})));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[datasetId,xCol,col2,cfg.topN,cfg.yMode,JSON.stringify(vals)]);

  if (loading) return <Loader/>;

  const total = items.reduce((s,v)=>s+v.value, 0);
  const R=44,IR=22,CX=56,CY=56;
  let angle=-Math.PI/2;
  const slices = items.map((v,i)=>{
    const frac=v.value/total, sa=angle, ea=angle+frac*Math.PI*2;
    angle=ea;
    return {...v,frac,sa,ea,lA:(sa+ea)/2,col:PALETTE[i%PALETTE.length]};
  });

  function path(cx:number,cy:number,r:number,sa:number,ea:number,ir:number){
    const lg=ea-sa>Math.PI?1:0;
    const p=(a:number,rd:number)=>[cx+rd*Math.cos(a),cy+rd*Math.sin(a)] as [number,number];
    const[x1,y1]=p(sa,r),[x2,y2]=p(ea,r);
    const[ix1,iy1]=p(ea,ir),[ix2,iy2]=p(sa,ir);
    return`M ${x1} ${y1} A ${r} ${r} 0 ${lg} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${ir} ${ir} 0 ${lg} 0 ${ix2} ${iy2} Z`;
  }

  return (
    <div style={{display:"flex",gap:8,alignItems:"flex-start"}}>
      <svg viewBox="0 0 112 112" width={112} style={{flexShrink:0}}>
        {slices.map((s,i)=>{
          const isH=hov===i,off=isH?4:0;
          const mx=CX+off*Math.cos(s.lA),my=CY+off*Math.sin(s.lA);
          return<path key={s.label} d={path(mx,my,R,s.sa,s.ea,IR)}
            fill={s.col} opacity={hov===null||isH?1:0.45}
            style={{cursor:"pointer",transition:"opacity 0.15s"}}
            onMouseEnter={()=>setHov(i)} onMouseLeave={()=>setHov(null)}>
            <title>{`${s.label}: ${fmt(s.value,cfg)} (${(s.frac*100).toFixed(1)}%)`}</title>
          </path>;
        })}
        <text x={CX} y={CY-4} textAnchor="middle" fontSize={7.5} fill={T.textLight} fontFamily={T.font}>
          {useValue ? cfg.yMode : "total"}
        </text>
        <text x={CX} y={CY+9} textAnchor="middle" fontSize={11} fontWeight={700} fill={T.text} fontFamily={T.font}>
          {fmt(total,cfg)}
        </text>
      </svg>
      <div style={{flex:1,display:"flex",flexDirection:"column",gap:4,paddingTop:2,overflowY:"auto",maxHeight:130}}>
        {slices.map((s,i)=>(
          <div key={s.label} style={{display:"flex",alignItems:"center",gap:5,cursor:"default"}}
            onMouseEnter={()=>setHov(i)} onMouseLeave={()=>setHov(null)}>
            <div style={{width:8,height:8,borderRadius:"50%",background:s.col,flexShrink:0,opacity:hov===null||hov===i?1:0.35,transition:"opacity 0.15s"}}/>
            <div style={{fontSize:10,color:hov===i?T.text:T.textMuted,fontFamily:T.font,flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",transition:"color 0.15s"}}>
              {s.label}
            </div>
            <div style={{fontSize:9,color:T.textLight,flexShrink:0}}>
              {fmt(s.value,cfg)} · {(s.frac*100).toFixed(0)}%
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── STATS GRID ────────────────────────────────────────────────────────────────
function StatsGrid({ sorted, isNumeric, catVals, cfg }: { sorted:number[]; isNumeric:boolean; catVals:ColValue[]; cfg:ChartCfg }) {
  if (isNumeric&&sorted.length) {
    const mean=sorted.reduce((s,v)=>s+v,0)/sorted.length;
    const std=Math.sqrt(sorted.reduce((s,v)=>s+(v-mean)**2,0)/sorted.length);
    const cv=std/Math.abs(mean||1)*100;
    const skew=3*(mean-percentile(sorted,50))/(std||1);
    const rows=[
      {label:"Count",   val:sorted.length.toLocaleString()},
      {label:"Sum",     val:fmt(sorted.reduce((s,v)=>s+v,0),cfg)},
      {label:"Min",     val:fmt(sorted[0],cfg)},
      {label:"Max",     val:fmt(sorted[sorted.length-1],cfg)},
      {label:"Range",   val:fmt(sorted[sorted.length-1]-sorted[0],cfg)},
      {label:"Mean",    val:fmt(mean,cfg)},
      {label:"Median",  val:fmt(percentile(sorted,50),cfg)},
      {label:"Mode",    val:fmt(Number([...sorted].sort((a,b)=>sorted.filter(v=>v===b).length-sorted.filter(v=>v===a).length)[0]),cfg)},
      {label:"Std Dev", val:fmt(std,cfg)},
      {label:"Variance",val:fmt(std*std,cfg)},
      {label:"CV %",    val:cv.toFixed(1)+"%"},
      {label:"Skewness",val:skew.toFixed(3)},
      {label:"Q1",      val:fmt(percentile(sorted,25),cfg)},
      {label:"Q3",      val:fmt(percentile(sorted,75),cfg)},
      {label:"IQR",     val:fmt(percentile(sorted,75)-percentile(sorted,25),cfg)},
      {label:"P5",      val:fmt(percentile(sorted,5),cfg)},
      {label:"P95",     val:fmt(percentile(sorted,95),cfg)},
      {label:"P99",     val:fmt(percentile(sorted,99),cfg)},
    ];
    return (
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"4px 6px"}}>
        {rows.map(r=><StatCell key={r.label} label={r.label} val={r.val}/>)}
      </div>
    );
  }
  const total=catVals.reduce((s,v)=>s+v.count,0);
  const sorted2=[...catVals].sort((a,b)=>b.count-a.count);
  const entropy=-catVals.reduce((s,v)=>{const p=v.count/total;return s+(p>0?p*Math.log2(p):0);},0);
  return (
    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"4px 6px"}}>
      <StatCell label="Total"     val={total.toLocaleString()}/>
      <StatCell label="Unique"    val={catVals.length.toString()}/>
      <StatCell label="Top value" val={sorted2[0]?.value||"—"}/>
      <StatCell label="Top count" val={sorted2[0]?`${sorted2[0].count} (${((sorted2[0].count/total)*100).toFixed(0)}%)`:"—"}/>
      <StatCell label="Bottom"    val={sorted2[sorted2.length-1]?.value||"—"}/>
      <StatCell label="Entropy"   val={entropy.toFixed(3)+" bits"}/>
    </div>
  );
}

function StatCell({ label, val }: { label:string; val:string }) {
  return (
    <div style={{background:T.hover,borderRadius:7,padding:"6px 9px"}}>
      <div style={{fontSize:9,color:T.textLight,fontFamily:T.font,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.05em"}}>{label}</div>
      <div style={{fontSize:12,color:T.text,fontFamily:T.font,fontWeight:600,marginTop:2,wordBreak:"break-all"}}>{val}</div>
    </div>
  );
}

// ── SHARED ATOMS ──────────────────────────────────────────────────────────────
function Strip({ items }: { items:{label:string;val:string}[] }) {
  return (
    <div style={{display:"flex",gap:4,marginTop:8}}>
      {items.map(s=>(
        <div key={s.label} style={{flex:1,background:T.hover,borderRadius:6,padding:"4px 0",textAlign:"center"}}>
          <div style={{fontSize:8,color:T.textLight,fontFamily:T.font,fontWeight:700,textTransform:"uppercase",letterSpacing:"0.04em"}}>{s.label}</div>
          <div style={{fontSize:11,color:T.text,fontFamily:T.font,fontWeight:600,marginTop:1}}>{s.val}</div>
        </div>
      ))}
    </div>
  );
}

// ── Layout helpers (Felt-style sections) ─────────────────────────────────────
function Section({ label, children }: { label:string; children:React.ReactNode }) {
  return (
    <div style={{ paddingTop:16, paddingBottom:4 }}>
      <div style={{ fontSize:11, fontWeight:700, color:T.text, fontFamily:T.font, marginBottom:10 }}>{label}</div>
      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>{children}</div>
    </div>
  );
}

function Row({ label, children }: { label:string; children:React.ReactNode }) {
  return (
    <div style={{ display:"flex", alignItems:"center", gap:12 }}>
      <span style={{ fontSize:12, color:T.textMuted, fontFamily:T.font, width:72, flexShrink:0 }}>{label}</span>
      <div style={{ flex:1, display:"flex", alignItems:"center" }}>{children}</div>
    </div>
  );
}

function Dot({ color, label, dash, diamond }: { color:string; label:string; dash?:boolean; diamond?:boolean }) {
  return (
    <div style={{display:"flex",alignItems:"center",gap:4}}>
      {diamond
        ? <svg width="9" height="9" viewBox="0 0 9 9"><polygon points="4.5,0 9,4.5 4.5,9 0,4.5" fill={color}/></svg>
        : dash
        ? <svg width="13" height="3" viewBox="0 0 13 3"><line x1={0} y1={1.5} x2={13} y2={1.5} stroke={color} strokeWidth={1.5} strokeDasharray="3 2"/></svg>
        : <div style={{width:8,height:8,borderRadius:"50%",background:color}}/>}
      <span style={{fontSize:9,color:T.textLight,fontFamily:T.font}}>{label}</span>
    </div>
  );
}

function Empty({ msg }: { msg:string }) {
  return <div style={{fontSize:11,color:T.textLight,textAlign:"center",padding:"16px 0",fontFamily:T.font}}>{msg}</div>;
}

function Loader() {
  return (
    <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,padding:"20px 0"}}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" style={{animation:"spin 0.8s linear infinite"}}>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <circle cx="12" cy="12" r="9" stroke={T.border} strokeWidth="3"/>
        <path d="M12 3a9 9 0 019 9" stroke={T.accent} strokeWidth="3" strokeLinecap="round"/>
      </svg>
      <span style={{fontSize:11,color:T.textMuted,fontFamily:T.font}}>Loading…</span>
    </div>
  );
}

const selSty: React.CSSProperties = {
  width:"100%", padding:"6px 8px",
  background:"white", border:`1px solid ${T.border2}`,
  borderRadius:7, color:T.text, fontSize:12, fontFamily:T.font,
  outline:"none", cursor:"pointer",
};
const labelSty: React.CSSProperties = {
  fontSize:10, fontWeight:700, color:T.textLight,
  fontFamily:T.font, letterSpacing:"0.06em", textTransform:"uppercase",
};
const inputSty: React.CSSProperties = {
  width:"100%", padding:"5px 7px",
  background:"white", border:`1px solid ${T.border2}`,
  borderRadius:6, color:T.text, fontSize:11, fontFamily:T.font,
  outline:"none",
};
