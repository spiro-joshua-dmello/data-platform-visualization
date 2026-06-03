/**
 * snapUtils.ts
 * kepler-lite/src/snapUtils.ts
 *
 * Vertex snapping utilities for the geoportal feature editor.
 *
 * Snap radius is expressed in METERS (converted to pixels at runtime using
 * the current zoom + latitude via the Web Mercator scale formula).
 *
 * Supports all geometry types:
 *   Point, MultiPoint, LineString, MultiLineString,
 *   Polygon, MultiPolygon, GeometryCollection
 *
 * Snap modes:
 *   vertex   — exact existing vertex (green square)
 *   midpoint — midpoint of each edge (amber circle)
 *   segment  — perpendicular projection onto an edge (cyan bar)
 */

export type SnapType = "vertex" | "midpoint" | "segment";

export type SnapResult = {
  lng: number;
  lat: number;
  snapped: boolean;
  snapType: SnapType | null;
  /** Screen-pixel distance to the snap target */
  dist: number;
};

export type GeoFeature = {
  id: string;
  geometry: any;
};

type Px = { x: number; y: number };

// ── Unit conversion ───────────────────────────────────────────────────────────

/**
 * Convert a distance in metres to screen pixels at the given zoom + latitude.
 * Uses the Web Mercator ground resolution formula.
 *   resolution (m/px) = 156543.03392 × cos(lat) / 2^zoom
 */
export function metresToPixels(metres: number, zoom: number, latDeg: number): number {
  const latRad = (latDeg * Math.PI) / 180;
  const metersPerPixel = (156543.03392 * Math.cos(latRad)) / Math.pow(2, zoom);
  return metres / metersPerPixel;
}

// ── Geometry helpers ──────────────────────────────────────────────────────────

function projectOnSegment(p: Px, a: Px, b: Px): { t: number; px: Px; dist: number } {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return { t: 0, px: a, dist: Math.hypot(p.x - a.x, p.y - a.y) };
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const px = { x: a.x + t * dx, y: a.y + t * dy };
  return { t, px, dist: Math.hypot(p.x - px.x, p.y - px.y) };
}

/**
 * Extract all rings from any geometry type as flat arrays of [lng, lat] pairs.
 * Returns { rings, isLinear } where isLinear=true means open polylines (no closing vertex).
 */
function extractRings(geometry: any): { coords: [number, number][]; isLinear: boolean }[] {
  if (!geometry?.type) return [];

  switch (geometry.type) {
    case "Point":
      return [{ coords: [geometry.coordinates], isLinear: true }];

    case "MultiPoint":
      return [{ coords: geometry.coordinates, isLinear: true }];

    case "LineString":
      return [{ coords: geometry.coordinates, isLinear: true }];

    case "MultiLineString":
      return geometry.coordinates.map((c: [number,number][]) => ({ coords: c, isLinear: true }));

    case "Polygon":
      // each ring: drop the closing duplicate vertex for snapping
      return geometry.coordinates.map((ring: [number,number][]) => ({
        coords: ring.slice(0, ring.length - 1),
        isLinear: false,
      }));

    case "MultiPolygon":
      return geometry.coordinates.flatMap((poly: [number,number][][]) =>
        poly.map((ring: [number,number][]) => ({
          coords: ring.slice(0, ring.length - 1),
          isLinear: false,
        }))
      );

    case "GeometryCollection":
      return (geometry.geometries ?? []).flatMap((g: any) => extractRings(g));

    default:
      return [];
  }
}

// ── Main snap function ────────────────────────────────────────────────────────

/**
 * Snap rawLng/rawLat to the nearest geometric target in `features`.
 *
 * @param rawLng            Unsnapped longitude
 * @param rawLat            Unsnapped latitude
 * @param features          All features available to snap against (edit layer + any reference layers)
 * @param draggingFeatureId ID of the feature whose vertex is being dragged
 * @param draggingRi        Ring index being dragged (-1 to skip same-feature exclusion)
 * @param draggingVi        Vertex index being dragged (-1 to skip same-feature exclusion)
 * @param map               MapLibre map instance
 * @param snapMetres        Snap radius in metres (converted to px internally)
 * @param snapTypes         Which snap types to enable
 */
export function snapVertex(
  rawLng: number,
  rawLat: number,
  features: GeoFeature[],
  draggingFeatureId: string,
  draggingRi: number,
  draggingVi: number,
  map: any,
  snapMetres: number = 20,
  snapTypes: Set<SnapType> = new Set(["vertex", "midpoint", "segment"] as SnapType[]),
): SnapResult {
  const noSnap: SnapResult = {
    lng: rawLng, lat: rawLat, snapped: false, snapType: null, dist: Infinity,
  };
  if (!map || !features.length) return noSnap;

  const zoom = map.getZoom();
  const snapPx = Math.max(metresToPixels(snapMetres, zoom, rawLat), 12);

  const rawPx: Px = map.project([rawLng, rawLat]);

  let bestDist = snapPx;
  let bestLng  = rawLng;
  let bestLat  = rawLat;
  let bestType: SnapType | null = null;

  for (const f of features) {
    if (!f.geometry) continue;

    const rings = extractRings(f.geometry);

    rings.forEach(({ coords: verts, isLinear }, ri) => {
      const n = verts.length;
      if (n === 0) return;

      verts.forEach((coord, vi) => {
        // Skip the exact vertex being dragged
        const isSameVert = f.id === draggingFeatureId
          && draggingRi >= 0 && draggingVi >= 0
          && ri === draggingRi && vi === draggingVi;
        if (isSameVert) return;

        // ── Vertex snap ───────────────────────────────────────────────────
        if (snapTypes.has("vertex")) {
          const px: Px = map.project([coord[0], coord[1]]);
          const d = Math.hypot(px.x - rawPx.x, px.y - rawPx.y);
          if (d < bestDist) {
            bestDist = d; bestLng = coord[0]; bestLat = coord[1]; bestType = "vertex";
          }
        }

        // ── Midpoint snap ─────────────────────────────────────────────────
        if (snapTypes.has("midpoint") && n > 1) {
          const nextVi = isLinear ? vi + 1 : (vi + 1) % n;
          if (isLinear && nextVi >= n) return;

          const isSameNext = f.id === draggingFeatureId
            && draggingRi >= 0 && draggingVi >= 0
            && ri === draggingRi && nextVi === draggingVi;
          if (isSameVert || isSameNext) return;

          const next = verts[nextVi];
          const midLng = (coord[0] + next[0]) / 2;
          const midLat = (coord[1] + next[1]) / 2;
          const mpx: Px = map.project([midLng, midLat]);
          const d = Math.hypot(mpx.x - rawPx.x, mpx.y - rawPx.y);
          if (d < bestDist) {
            bestDist = d; bestLng = midLng; bestLat = midLat; bestType = "midpoint";
          }
        }

        // ── Segment snap (perpendicular projection) ───────────────────────
        if (snapTypes.has("segment") && n > 1) {
          const nextVi = isLinear ? vi + 1 : (vi + 1) % n;
          if (isLinear && nextVi >= n) return;

          const next = verts[nextVi];
          const apx: Px = map.project([coord[0], coord[1]]);
          const bpx: Px = map.project([next[0], next[1]]);
          const proj = projectOnSegment(rawPx, apx, bpx);

          // Only use projection if not at an endpoint (those are vertex snaps)
          if (proj.dist < bestDist && proj.t > 0.05 && proj.t < 0.95) {
            const ll = map.unproject([proj.px.x, proj.px.y]);
            bestDist = proj.dist; bestLng = ll.lng; bestLat = ll.lat; bestType = "segment";
          }
        }
      });
    });
  }

  if (bestType === null) return noSnap;
  return { lng: bestLng, lat: bestLat, snapped: true, snapType: bestType, dist: bestDist };
}

// ── Snap indicator colours + labels ──────────────────────────────────────────

export const SNAP_COLORS: Record<SnapType, string> = {
  vertex:   "#22c55e",
  midpoint: "#f59e0b",
  segment:  "#06b6d4",
};

export const SNAP_LABELS: Record<SnapType, string> = {
  vertex:   "vertex",
  midpoint: "midpoint",
  segment:  "on edge",
};

/** Ensure snap radius is never visually smaller than MIN_SNAP_PX screen pixels */
const MIN_SNAP_PX = 12;

export function effectiveSnapPx(snapMetres: number, zoom: number, latDeg: number): number {
  return Math.max(metresToPixels(snapMetres, zoom, latDeg), MIN_SNAP_PX);
}
