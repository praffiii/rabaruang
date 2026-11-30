// Deterministic mathematical & semantic STEM interpretation engine.
// Smooths hand-drawn curve polylines and produces Vision-Model-grade Indonesian
// explanations for graphs, 2D/3D geometry, flowcharts, diagrams, and formulas
// with zero hallucination and 100% offline execution.

import { boardCoordinate, formatCoordinate, type Board, type BoardAnalysis, type BoardAnalysisPoint, type BoardCalibration, type BoardLine, type BoardMark, type Point } from "../board";

// Chaikin corner-cutting curve smoothing (preserves exact start & end points),
// turning jittery skeleton polylines into clean native vector curves.
export function smoothPolyline(points: Point[], iterations = 2): Point[] {
  if (points.length < 4 || iterations <= 0) return points;
  let pts = points;
  for (let iter = 0; iter < iterations; iter++) {
    const next: Point[] = [pts[0]!];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      if (i > 0) next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      if (i < pts.length - 2) next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    next.push(pts[pts.length - 1]!);
    pts = next;
  }
  // Lightly decimate if overly dense so touch hit-testing and SVG paths stay fast.
  if (pts.length > 48) {
    const step = (pts.length - 1) / 40;
    const sampled: Point[] = [];
    for (let i = 0; i <= 40; i++) sampled.push(pts[Math.min(pts.length - 1, Math.round(i * step))]!);
    return sampled;
  }
  return pts;
}

// Computes R^2 of a straight-line fit y = m*x + b to test linearity.
function linearR2(pts: Point[]): number {
  if (pts.length < 3) return 1;
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n;
  const my = pts.reduce((s, p) => s + p.y, 0) / n;
  let ssxx = 0;
  let ssyy = 0;
  let ssxy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    ssxx += dx * dx;
    ssyy += dy * dy;
    ssxy += dx * dy;
  }
  if (ssxx < 1e-6 || ssyy < 1e-6) return 1;
  return (ssxy * ssxy) / (ssxx * ssyy);
}

// Classifies curve shape, symmetry, and concavity in natural Indonesian.
function classifyCurve(walk: Point[], trendText: string, peak?: Point, valley?: Point): { shape: string; symmetry?: string } {
  const parts = trendText.split(" lalu ");
  const first = walk[0]!;
  const last = walk[walk.length - 1]!;
  const spanX = Math.max(1, Math.abs(last.x - first.x));

  if (trendText === "datar") return { shape: "Garis mendatar (konstan)" };

  if (parts.length === 2 && parts[0] === "naik" && parts[1] === "turun" && peak) {
    const leftSpan = Math.max(1, peak.x - first.x);
    const rightSpan = Math.max(1, last.x - peak.x);
    const ratio = leftSpan / rightSpan;
    const symmetry =
      ratio >= 0.78 && ratio <= 1.28
        ? "relatif simetris di sekitar puncak"
        : ratio > 1.28
          ? "condong ke kanan (kenaikan lebih landai daripada penurunan)"
          : "condong ke kiri (kenaikan lebih curam daripada penurunan)";
    return { shape: "Kurva puncak tunggal (parabola)", symmetry };
  }

  if (parts.length === 2 && parts[0] === "turun" && parts[1] === "naik" && valley) {
    const leftSpan = Math.max(1, valley.x - first.x);
    const rightSpan = Math.max(1, last.x - valley.x);
    const ratio = leftSpan / rightSpan;
    const symmetry =
      ratio >= 0.78 && ratio <= 1.28
        ? "relatif simetris di sekitar titik terendah"
        : ratio > 1.28
          ? "condong ke kanan"
          : "condong ke kiri";
    return { shape: "Kurva lembah tunggal (parabola terbuka ke atas)", symmetry };
  }

  if (parts.length >= 3) {
    return { shape: "Kurva bergelombang (beberapa puncak dan lembah)" };
  }

  // Monotonic rising or falling: distinguish linear vs concave up/down.
  const r2 = linearR2(walk);
  const mid = walk[walk.length >> 1]!;
  const chordY = first.y + ((mid.x - first.x) / spanX) * (last.y - first.y);
  // Remember image y grows downward: mid.y < chordY means curve bows UPWARD visually.
  const heightSpan = Math.max(1, Math.abs(last.y - first.y));
  const bow = (chordY - mid.y) / heightSpan;

  if (trendText === "naik") {
    if (r2 >= 0.965) return { shape: "Garis linear naik" };
    if (bow < -0.08) return { shape: "Kurva naik melengkung ke atas (eksponensial)" };
    if (bow > 0.08) return { shape: "Kurva naik melandai (logaritmik)" };
    return { shape: "Kurva monoton naik" };
  }

  if (trendText === "turun") {
    if (r2 >= 0.965) return { shape: "Garis linear turun" };
    if (bow < -0.08) return { shape: "Kurva turun meluruh (eksponensial)" };
    if (bow > 0.08) return { shape: "Kurva turun melengkung ke bawah" };
    return { shape: "Kurva monoton turun" };
  }

  return { shape: `Kurva ${trendText}` };
}

export type PlottedInput = {
  id: string;
  label: string;
  spokenName: string;
  at: Point;
  norm: Point;
  coordText: string;
  isPeak: boolean;
  isValley: boolean;
};

// Determines a point's phase on the primary curve ("puncak kurva", "fase naik", "fase turun", etc.).
export function pointPhase(
  at: Point,
  walk: Point[],
  isPeak: boolean,
  isValley: boolean,
  peak?: Point,
  valley?: Point,
): { role: BoardAnalysisPoint["role"]; roleLabel: string; spokenPhrase: string } {
  if (isPeak) return { role: "peak", roleLabel: "Puncak kurva", spokenPhrase: "puncak kurva" };
  if (isValley) return { role: "valley", roleLabel: "Titik terendah", spokenPhrase: "titik terendah" };
  if (peak && !valley) {
    return at.x <= peak.x
      ? { role: "rising", roleLabel: "Fase naik", spokenPhrase: "pada fase naik" }
      : { role: "falling", roleLabel: "Fase turun", spokenPhrase: "pada fase turun" };
  }
  if (valley && !peak) {
    return at.x <= valley.x
      ? { role: "falling", roleLabel: "Fase turun", spokenPhrase: "pada fase turun" }
      : { role: "rising", roleLabel: "Fase naik", spokenPhrase: "pada fase naik" };
  }
  // Estimate local slope on the curve around the nearest sample.
  if (walk.length >= 3) {
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < walk.length; i++) {
      const d = Math.hypot(walk[i]!.x - at.x, walk[i]!.y - at.y);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    const prev = walk[Math.max(0, bestIdx - 2)]!;
    const next = walk[Math.min(walk.length - 1, bestIdx + 2)]!;
    const dy = prev.y - next.y; // positive = rising visually
    const dx = Math.max(1, Math.abs(next.x - prev.x));
    if (dy / dx > 0.12) return { role: "rising", roleLabel: "Fase naik", spokenPhrase: "pada fase naik" };
    if (dy / dx < -0.12) return { role: "falling", roleLabel: "Fase turun", spokenPhrase: "pada fase turun" };
    return { role: "flat", roleLabel: "Bagian datar", spokenPhrase: "pada bagian datar" };
  }
  return { role: "point", roleLabel: "Titik pada kurva", spokenPhrase: "" };
}

export function analyzeGraph(params: {
  curves: { points: Point[]; trendText: string; peak?: Point; valley?: Point }[];
  calibration?: BoardCalibration;
  plottedPoints: PlottedInput[];
  xScaleValues: string[];
  yScaleValues: string[];
  np: (p: Point) => Point;
}): BoardAnalysis | undefined {
  const { curves, calibration, plottedPoints, xScaleValues, yScaleValues, np } = params;
  const primary = curves[0];
  if (!primary || primary.points.length < 2) return undefined;

  const walk = primary.points[0]!.x <= primary.points[primary.points.length - 1]!.x ? primary.points : [...primary.points].reverse();
  const { shape, symmetry } = classifyCurve(walk, primary.trendText, primary.peak, primary.valley);

  const xRange = xScaleValues.length >= 2 ? `${xScaleValues[0]} sampai ${xScaleValues.at(-1)}` : undefined;
  const yRange = yScaleValues.length >= 2 ? `${yScaleValues[0]} sampai ${yScaleValues.at(-1)}` : undefined;

  const startNorm = np(walk[0]!);
  const endNorm = np(walk[walk.length - 1]!);
  const startCoord = formatCoordinate(calibration, startNorm.x, startNorm.y);
  const endCoord = formatCoordinate(calibration, endNorm.x, endNorm.y);

  let peakInfo: { coordText: string; point: Point } | undefined;
  if (primary.peak) {
    const pNorm = np(primary.peak);
    peakInfo = { coordText: formatCoordinate(calibration, pNorm.x, pNorm.y), point: pNorm };
  }

  let valleyInfo: { coordText: string; point: Point } | undefined;
  if (primary.valley) {
    const vNorm = np(primary.valley);
    valleyInfo = { coordText: formatCoordinate(calibration, vNorm.x, vNorm.y), point: vNorm };
  }

  const segments: string[] = [];
  if (peakInfo && peakInfo.coordText && startCoord && endCoord) {
    segments.push(`Naik dari ${startCoord} menuju puncak di sekitar ${peakInfo.coordText}.`);
    segments.push(`Turun dari puncak hingga sekitar ${endCoord}.`);
  } else if (valleyInfo && valleyInfo.coordText && startCoord && endCoord) {
    segments.push(`Turun dari ${startCoord} menuju titik terendah di sekitar ${valleyInfo.coordText}.`);
    segments.push(`Naik kembali hingga sekitar ${endCoord}.`);
  } else if (startCoord && endCoord) {
    segments.push(`Bergerak ${primary.trendText} dari sekitar ${startCoord} hingga ${endCoord}.`);
  }

  const orderedPoints = [...plottedPoints].sort((a, b) => a.norm.x - b.norm.x);
  const analysisPoints: BoardAnalysisPoint[] = orderedPoints.map((p) => {
    const phase = pointPhase(p.at, walk, p.isPeak, p.isValley, primary.peak, primary.valley);
    const coordinate = boardCoordinate(calibration, p.norm.x, p.norm.y) ?? undefined;
    return {
      id: p.id,
      label: p.label,
      spokenName: p.spokenName,
      ...(coordinate ? { coordinate } : {}),
      coordText: p.coordText,
      role: phase.role,
      roleLabel: phase.roleLabel,
    };
  });

  const insights: string[] = [];
  insights.push(`Bentuk: ${shape}${symmetry ? `, ${symmetry}` : ""}.`);
  if (xRange || yRange) {
    const xLabel = calibration?.xName || "X";
    const yLabel = calibration?.yName || "Y";
    const ranges = [xRange ? `sumbu ${xLabel} (${xRange})` : "", yRange ? `sumbu ${yLabel} (${yRange})` : ""].filter(Boolean);
    insights.push(`Skala terkalibrasi: ${ranges.join(" dan ")}.`);
  }
  for (const seg of segments) insights.push(seg);
  if (analysisPoints.length) {
    const summaryPts = analysisPoints
      .slice(0, 6)
      .map((p) => `${p.label}${p.coordText ? ` (${p.coordText})` : ""}${p.role === "peak" ? " · Puncak" : p.role === "valley" ? " · Lembah" : ` · ${p.roleLabel}`}`);
    insights.push(`Titik penting: ${summaryPts.join("; ")}.`);
  }

  const spokenParts: string[] = [
    `Ini ${shape.toLowerCase()}${symmetry ? `, ${symmetry}` : ""}.`,
    ...segments,
  ];
  if (analysisPoints.length) {
    const spokenPts = analysisPoints
      .slice(0, 6)
      .map((p) => `${p.spokenName}${p.roleLabel ? ` (${p.roleLabel.toLowerCase()})` : ""}${p.coordText ? ` di ${p.coordText}` : ""}`);
    spokenParts.push(`Terdapat ${analysisPoints.length} titik pada kurva: ${spokenPts.join("; ")}.`);
  }

  return {
    category: "graph",
    shape,
    trend: primary.trendText,
    ...(symmetry ? { symmetry } : {}),
    ...(xRange ? { xRange } : {}),
    ...(yRange ? { yRange } : {}),
    ...(peakInfo ? { peak: peakInfo } : {}),
    ...(valleyInfo ? { valley: valleyInfo } : {}),
    segments,
    points: analysisPoints,
    insights,
    spoken: spokenParts.join(" "),
  };
}

// Matches dimensional / STEM measurement annotations like "6 cm", "r = 5", "t = 12 m", "90°", "x = 3".
const MEASUREMENT_RE = /(?:\b[a-zA-Z]{1,3}\s*=\s*-?\d+(?:[.,]\d+)?(?:\s*(?:cm|mm|m|km|kg|g|s|ms|Hz|N|J|W|V|A|Ω|mol|K|°C|°))?\b|\b\d+(?:[.,]\d+)?\s*(?:cm|mm|m|km|kg|g|s|ms|Hz|N|J|W|V|A|Ω|mol|K|°C|°)\b)/gi;

// Matches mathematical or scientific formulas/equations.
export const FORMULA_RE = /(?:[=≈≠≤≥<>±√∫∑π]|\b(?:sin|cos|tan|log|ln|lim)\b|[a-zA-Z]\s*[+\-*/^²³]\s*[a-zA-Z0-9])/i;

// Deterministic general-STEM interpreter for non-graph boards:
// - 3D solid projection cues (cube/cuboid/prism, pyramid, cylinder/cone, sphere)
// - 2D geometry shapes with extracted dimensions & labels
// - Flowcharts with ordered step sequence
// - Formulas & equations
export function analyzeGeneralBoard(params: {
  kind: Board["kind"];
  lines: BoardLine[];
  marks: BoardMark[];
  readableTexts: string[];
}): BoardAnalysis | undefined {
  const { kind, lines, marks, readableTexts } = params;
  const shapes = marks.filter((m) => m.kind === "shape" && m.shape);
  const textMarks = marks.filter((m) => m.kind === "text" && !m.uncertain);
  const allText = [...shapes.map((s) => s.label), ...textMarks.map((t) => t.label), ...readableTexts].join(" ");
  const measurements = [...new Set((allText.match(MEASUREMENT_RE) ?? []).map((m) => m.trim()))].slice(0, 6);

  // 1. Formula / Equation board
  if (kind === "formula" || (!shapes.length && !lines.length && readableTexts.some((t) => FORMULA_RE.test(t)))) {
    const exprs = readableTexts.filter((t) => t.trim().length > 0).slice(0, 6);
    if (!exprs.length) return undefined;
    const insights = [
      `Terdeteksi ekspresi atau rumus STEM: ${exprs.join("; ")}.`,
      ...(measurements.length ? [`Besaran / nilai tercatat: ${measurements.join(", ")}.`] : []),
      "Gunakan tombol AI Lokal di bawah bila ingin penjelasan konsep langkah demi langkah.",
    ];
    return {
      category: "formula",
      shape: "Rumus / Persamaan STEM",
      trend: "rumus",
      segments: [],
      points: [],
      insights,
      spoken: `Terdeteksi rumus atau persamaan: ${exprs.join(", ")}.`,
    };
  }

  // 2. Flowchart / Process Diagram
  if (kind === "flowchart" && shapes.length >= 2) {
    // Order steps primarily top-to-bottom, then left-to-right.
    const spanY = Math.max(...shapes.map((s) => s.y)) - Math.min(...shapes.map((s) => s.y));
    const spanX = Math.max(...shapes.map((s) => s.x)) - Math.min(...shapes.map((s) => s.x));
    const verticalFlow = spanY >= spanX * 0.7;
    const ordered = [...shapes].sort((a, b) => (verticalFlow ? a.y - b.y || a.x - b.x : a.x - b.x || a.y - b.y));
    const stepLabels = ordered.map((s, idx) => (s.label && s.label !== s.shape?.name ? s.label : `Langkah ${idx + 1}`));
    const links = lines.filter((l) => l.role === "link").length;
    const insights = [
      `Alur ${verticalFlow ? "atas ke bawah" : "kiri ke kanan"} terdiri dari ${ordered.length} blok${links ? ` dengan ${links} garis penghubung` : ""}.`,
      `Urutan blok: ${stepLabels.join(" → ")}.`,
      ...(measurements.length ? [`Nilai tercatat: ${measurements.join(", ")}.`] : []),
    ];
    return {
      category: "flowchart",
      shape: `Diagram alir (${ordered.length} langkah)`,
      trend: verticalFlow ? "atas ke bawah" : "kiri ke kanan",
      segments: [`Urutan: ${stepLabels.join(" → ")}.`],
      points: ordered.map((s, idx) => ({
        id: s.id,
        label: stepLabels[idx]!.length > 14 ? `${stepLabels[idx]!.slice(0, 13)}…` : stepLabels[idx]!,
        spokenName: s.spoken,
        coordText: `Langkah ${idx + 1}`,
        role: "point",
        roleLabel: `Langkah ${idx + 1}`,
      })),
      insights,
      spoken: `Diagram alir ${verticalFlow ? "dari atas ke bawah" : "dari kiri ke kanan"} dengan ${ordered.length} langkah: ${stepLabels.join(", lalu ")}.`,
    };
  }

  // 3. 2D Geometry & 3D Solid Projection cues
  if (shapes.length >= 1) {
    const names = shapes.map((s) => s.shape!.name);
    const hasRect = names.some((n) => n === "persegi" || n === "persegi panjang");
    const hasPara = names.some((n) => n === "jajar genjang");
    const hasTri = names.some((n) => n.startsWith("segitiga"));
    const hasEllipse = names.some((n) => n === "elips");
    const hasCircle = names.some((n) => n === "lingkaran");
    const linkCount = lines.filter((l) => l.role === "link").length;

    let solidHint = "";
    if ((hasRect && hasPara) || (shapes.filter((s) => s.shape!.name.startsWith("persegi")).length >= 2 && linkCount >= 2)) {
      solidHint = "Proyeksi bangun ruang (kubus / balok / prisma)";
    } else if (hasEllipse && linkCount >= 2) {
      solidHint = "Proyeksi bangun ruang (tabung / kerucut)";
    } else if (hasCircle && hasEllipse) {
      solidHint = "Proyeksi bangun ruang (bola)";
    } else if (hasTri && linkCount >= 2) {
      solidHint = "Proyeksi bangun ruang (limas / prisma segitiga)";
    }

    const uniqueNames = [...new Set(names)];
    const shapeHeadline = solidHint || `Bangun geometri (${uniqueNames.join(", ")})`;
    const insights = [
      `Terdeteksi ${shapes.length} bidang: ${uniqueNames.join(", ")}${linkCount ? `, dengan ${linkCount} garis/rusuk tambahan` : ""}.`,
      ...(solidHint ? [`Pola garis dan bidang menunjukkan ${solidHint.toLowerCase()}.`] : []),
      ...(measurements.length ? [`Ukuran / anotasi terbaca: ${measurements.join(", ")}.`] : []),
    ];

    return {
      category: "geometry",
      shape: shapeHeadline,
      trend: solidHint ? "bangun ruang" : "bangun datar",
      segments: [],
      points: shapes.slice(0, 6).map((s, idx) => ({
        id: s.id,
        label: s.label.length > 14 ? `${s.label.slice(0, 13)}…` : s.label,
        spokenName: s.spoken,
        coordText: s.shape!.name,
        role: "point",
        roleLabel: `Bidang ${idx + 1}`,
      })),
      insights,
      spoken: `${shapeHeadline}. ${insights[0]}${measurements.length ? ` Ukuran terbaca: ${measurements.join(", ")}.` : ""}`,
    };
  }

  // 4. General STEM diagram (lines/strokes/labels without axes or closed shapes)
  if (lines.length || textMarks.length) {
    const insights = [
      `Sketsa umum dengan ${lines.length} garis/kurva dan ${textMarks.length} label terbaca.`,
      ...(measurements.length ? [`Ukuran / nilai terbaca: ${measurements.join(", ")}.`] : []),
      "Gunakan AI Lokal untuk interpretasi konteks STEM secara lebih mendalam.",
    ];
    return {
      category: "diagram",
      shape: "Diagram / Sketsa STEM",
      trend: "sketsa",
      segments: [],
      points: [],
      insights,
      spoken: `Sketsa STEM dengan ${lines.length} garis dan ${textMarks.length} label.`,
    };
  }

  return undefined;
}
