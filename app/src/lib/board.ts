// A board is what the phone reads from a photo. Coordinates are 0-1000 of the image.
// Ported from the web prototype (rabaruang/board.js) so both read the same shape.

export type Point = { x: number; y: number };

// One calibrated scale tick on an axis, in 0-1000 board coordinates.
export type AxisTick = {
  // Projection along the axis unit vector (in 0-1000 board coordinates).
  pos: number;
  value: number;
  label: string;
  // Anchor point on the axis line itself (0-1000 board coordinates).
  point: Point;
};

// Mapping from 0-1000 board coordinates along an axis to its numeric scale.
// When `ticks` has >= 2 monotonic entries, piecewise-linear interpolation is
// used so hand-drawn non-uniform scales (e.g. 0.1, 0.2, 0.5 at equal visual
// spacing) stay exact at every tick and interpolate smoothly in between.
export type AxisScale = {
  // Anchor point and unit direction along the axis in 0-1000 board coordinates.
  ax: number;
  ay: number;
  ux: number;
  uy: number;
  // Fallback linear mapping: value = slope * projection + intercept.
  slope: number;
  intercept: number;
  // Suggested decimal places when formatting values along this axis.
  decimals: number;
  // Optional monotonic tick anchors along this axis (sorted by pos ascending).
  ticks?: AxisTick[];
};

export type BoardCalibration = {
  x?: AxisScale;
  y?: AxisScale;
  xName?: string;
  yName?: string;
};

export type BoardAnalysisPoint = {
  id: string;
  label: string;
  spokenName: string;
  coordinate?: { x?: number; y?: number };
  coordText: string;
  role: "peak" | "valley" | "rising" | "falling" | "flat" | "point";
  roleLabel: string;
};

// Structured mathematical & semantic interpretation of any STEM board
// (graphs, 2D/3D geometry, flowcharts, diagrams, or formulas), computed
// deterministically on-device.
export type BoardAnalysis = {
  category?: "graph" | "geometry" | "flowchart" | "formula" | "diagram";
  shape: string;
  trend: string;
  symmetry?: string;
  xRange?: string;
  yRange?: string;
  peak?: { coordText: string; point: Point };
  valley?: { coordText: string; point: Point };
  segments: string[];
  points: BoardAnalysisPoint[];
  insights: string[];
  spoken: string;
};

export type BoardLine = {
  id: string;
  label: string;
  role: "axis" | "curve" | "link";
  points: Point[];
  keywords: string[];
};

export type BoardMark = {
  id: string;
  label: string;
  spoken: string;
  kind: "point" | "shape" | "text" | "formula";
  // For a shape: its name ("jajar genjang") and outline, 0-1000 like the rest.
  shape?: { name: string; outline: Point[] };
  // Calibrated data coordinates when the graph has numeric axis scales.
  coordinate?: { x?: number; y?: number };
  x: number;
  y: number;
  w: number;
  h: number;
  keywords: string[];
  // The text model was not sure of this writing; it is spoken as unreadable.
  uncertain?: boolean;
};

// A word read on the board that belongs to a part (an axis name, the writing
// in a box): where it is, 0-1000 like the rest, so testers can see it was read.
export type BoardLabel = { text: string; x: number; y: number; w: number; h: number };

export type Board = {
  found: boolean;
  hint: string;
  kind: "graph" | "flowchart" | "diagram" | "formula";
  title: string;
  summary: string;
  uncertain: string;
  lines: BoardLine[];
  marks: BoardMark[];
  labels: BoardLabel[];
  // Present on graphs where at least one axis has a calibrated numeric scale.
  calibration?: BoardCalibration;
  // Structured mathematical & semantic interpretation for graphs.
  analysis?: BoardAnalysis;
};

export type BoardElement = BoardLine | BoardMark;

export const isLine = (element: BoardElement): element is BoardLine => "points" in element;

export const spokenOf = (element: BoardElement) => (isLine(element) ? element.label : element.spoken);

// Formats a numeric value for Indonesian speech and readout (comma decimal, no "-0").
export function formatNumberId(value: number, decimals = 1): string {
  const safe = Math.abs(value) < 1e-9 ? 0 : value;
  const fixed = safe.toFixed(Math.max(0, Math.min(4, decimals)));
  const trimmed = fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
  return (trimmed === "-0" ? "0" : trimmed).replace(".", ",");
}

// Evaluates a single axis scale at projection `proj`. Uses piecewise-linear
// interpolation across monotonic ticks when available (exact at every tick,
// even on non-uniform hand-drawn scales like 0.1, 0.2, 0.5).
function evaluateAxis(axis: AxisScale, proj: number): number | undefined {
  const ticks = axis.ticks;
  if (ticks && ticks.length >= 2) {
    // Before first tick: extrapolate with first segment slope.
    if (proj <= ticks[0]!.pos) {
      const a = ticks[0]!;
      const b = ticks[1]!;
      const dp = b.pos - a.pos;
      if (Math.abs(dp) > 1e-6) return a.value + ((proj - a.pos) / dp) * (b.value - a.value);
    }
    // After last tick: extrapolate with last segment slope.
    const last = ticks.length - 1;
    if (proj >= ticks[last]!.pos) {
      const a = ticks[last - 1]!;
      const b = ticks[last]!;
      const dp = b.pos - a.pos;
      if (Math.abs(dp) > 1e-6) return b.value + ((proj - b.pos) / dp) * (b.value - a.value);
    }
    // Inside tick span: piecewise-linear between bracketing ticks.
    for (let i = 1; i < ticks.length; i++) {
      const a = ticks[i - 1]!;
      const b = ticks[i]!;
      if (proj >= a.pos && proj <= b.pos) {
        const dp = b.pos - a.pos;
        if (Math.abs(dp) > 1e-6) return a.value + ((proj - a.pos) / dp) * (b.value - a.value);
        return a.value;
      }
    }
  }
  const raw = axis.slope * proj + axis.intercept;
  return Number.isFinite(raw) ? raw : undefined;
}

// Projects a 0-1000 board coordinate onto the calibrated axis values, if any.
export function boardCoordinate(calibration: BoardCalibration | undefined, x: number, y: number): { x?: number; y?: number } | null {
  if (!calibration || (!calibration.x && !calibration.y)) return null;
  const evalAxis = (axis: AxisScale) => {
    const proj = (x - axis.ax) * axis.ux + (y - axis.ay) * axis.uy;
    const raw = evaluateAxis(axis, proj);
    return raw !== undefined && Number.isFinite(raw) ? raw : undefined;
  };
  const cx = calibration.x ? evalAxis(calibration.x) : undefined;
  const cy = calibration.y ? evalAxis(calibration.y) : undefined;
  if (cx === undefined && cy === undefined) return null;
  return { ...(cx !== undefined ? { x: cx } : {}), ...(cy !== undefined ? { y: cy } : {}) };
}

// Formats a calibrated board position as Indonesian text for speech or readout.
// compact: "x ≈ 2,1 · y ≈ 0,48"; full: "x = 2,1, y = 0,48".
export function formatCoordinate(calibration: BoardCalibration | undefined, x: number, y: number, compact = false): string {
  const coord = boardCoordinate(calibration, x, y);
  if (!coord) return "";
  const parts: string[] = [];
  if (coord.x !== undefined && calibration?.x) {
    const label = calibration.xName || "x";
    const val = formatNumberId(coord.x, calibration.x.decimals);
    parts.push(compact ? `${label} ≈ ${val}` : `${label} = ${val}`);
  }
  if (coord.y !== undefined && calibration?.y) {
    const label = calibration.yName || "y";
    const val = formatNumberId(coord.y, calibration.y.decimals);
    parts.push(compact ? `${label} ≈ ${val}` : `${label} = ${val}`);
  }
  return parts.join(compact ? " · " : ", ");
}

// What a board is made of, for telling a new drawing from the same one read
// again. Free text is left out: the text model reads the same words a little
// differently each time (seen on a Galaxy A55: three spellings of one tooltip in
// a minute), so it would make every reading look new. Named points stay in.
export function boardShape(board: Board): string {
  const count = (items: string[]) => [...items].sort().join(",");
  return [
    board.kind,
    count(board.lines.map((l) => l.role)),
    count(board.marks.flatMap((m) => (m.shape ? [m.shape.name] : []))),
    count(board.marks.filter((m) => m.kind === "point").map((m) => m.label)),
  ].join("|");
}

const parabola = Array.from({ length: 25 }, (_, i) => {
  const x = i / 4;
  return { x: Math.round(120 + x * 130), y: Math.round(860 - (6 * x - x * x) * 80) };
});

export const SAMPLE_GRAPH: Board = {
  found: true,
  hint: "",
  kind: "graph",
  title: "Harga terhadap waktu",
  summary: "Contoh. Grafik dengan satu kurva. Harga naik dari titik A ke puncak di titik B, lalu turun ke titik C.",
  uncertain: "",
  lines: [
    { id: "x", label: "Sumbu waktu", role: "axis", points: [{ x: 120, y: 860 }, { x: 950, y: 860 }], keywords: ["waktu", "sumbu x", "mendatar"] },
    { id: "y", label: "Sumbu harga", role: "axis", points: [{ x: 120, y: 860 }, { x: 120, y: 80 }], keywords: ["harga", "sumbu y", "tegak"] },
    { id: "curve", label: "Kurva harga", role: "curve", points: parabola, keywords: ["kurva", "parabola", "garis lengkung"] },
  ],
  marks: [
    { id: "a", label: "A", spoken: "Titik A, harga 5", kind: "point", x: 250, y: 460, w: 60, h: 60, keywords: ["titik a"] },
    { id: "b", label: "B", spoken: "Titik B, harga 9, ini puncaknya", kind: "point", x: 510, y: 140, w: 60, h: 60, keywords: ["titik b", "puncak", "maksimum", "tertinggi"] },
    { id: "c", label: "C", spoken: "Titik C, harga 5", kind: "point", x: 770, y: 460, w: 60, h: 60, keywords: ["titik c"] },
  ],
  labels: [],
};

const POINTING_WORDS = ["ini", "itu", "sini", "situ", "tersebut", "tadi"];

// Words lecturers use about any board. Given to the recognizer as hints so it
// expects them ("sumbu" was heard as "subuh" and "sungguh" without them); they
// do not decide what is highlighted.
export const BOARD_WORDS = ["sumbu", "sumbu x", "sumbu y", "kurva", "grafik", "titik", "garis", "kotak", "bentuk", "lingkaran", "elips", "segitiga", "persegi", "persegi panjang", "jajar genjang", "belah ketupat", "trapesium", "layang-layang", "segi lima", "segi enam", "bintang", "panah", "mendatar", "tegak"];

// The offline recognizer hears "sumbu" as "subuh" (seen on a Galaxy A55).
// "subuh" alone is a real word, so it is fixed only where it names an axis.
const MISHEARD: [RegExp, string][] = [[/\bsubuh(?=\s+(?:mendatar|tegak|x|y|horizontal|vertikal)\b)/gi, "sumbu"]];

// Corrects known mishearings of board words, for both the caption and matching.
export const fixCaption = (text: string) =>
  MISHEARD.reduce(
    (t, [wrong, right]) => t.replace(wrong, (heard) => (heard[0] === heard[0]!.toUpperCase() ? right[0]!.toUpperCase() + right.slice(1) : right)),
    text,
  );

const normalize = (text: string) =>
  ` ${text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim()} `;

// phrase: the words in the sentence that named the part (or pointed), as heard,
// so the caption can mark exactly those words.
export type Match =
  | { element: BoardElement; how: "named"; phrase: string }
  | { element: null; how: "pointing"; phrase: string }
  | { element: null; how: "none"; phrase?: undefined };

// The words of `name` as they appear in `sentence`, keeping the speaker's case.
// Whole words only: "ini" must not be found inside "lainnya" or "Kini".
// Words of a name may be split by punctuation as well as spaces ("titik, B"),
// since matching ignores punctuation too.
const wholeWord = (name: string) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])${name
      .trim()
      .split(/\s+/)
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[\\s\\p{P}]+")}(?![\\p{L}\\p{N}])`,
    "iu",
  );
const heard = (sentence: string, name: string) => sentence.match(wholeWord(name))?.[0] ?? name;

// Where `phrase` stands in `text` as a whole word, or -1. The caption marks it there.
export const findPhrase = (text: string, phrase: string) => text.search(wholeWord(phrase));

// Picks the part of the board a sentence is about. "pointing" means the lecturer
// said something like "ini" with no name, so the words alone cannot say where.
export function matchSentence(board: Board, sentence: string): Match {
  const text = normalize(sentence);
  let best: { element: BoardElement; name: string } | null = null;
  let bestScore = 0;
  for (const element of [...board.marks, ...board.lines]) {
    const names = [...element.keywords, element.label].filter((name) => name.trim().length > 1 && text.includes(normalize(name)));
    const score = names.reduce((sum, name) => sum + name.length, 0);
    if (score > bestScore) {
      const longest = names.reduce((a, b) => (b.length > a.length ? b : a));
      best = { element, name: longest };
      bestScore = score;
    }
  }
  if (best) return { element: best.element, how: "named", phrase: heard(sentence, best.name) };
  const pointing = POINTING_WORDS.find((word) => text.includes(` ${word} `));
  return pointing ? { element: null, how: "pointing", phrase: heard(sentence, pointing) } : { element: null, how: "none" };
}

export type ProjectedLine = { source: BoardLine; points: Point[] };
export type ProjectedMark = { source: BoardMark; x: number; y: number; w: number; h: number; outline?: Point[] };
export type View = { lines: ProjectedLine[]; marks: ProjectedMark[]; labels: BoardLabel[] };
export type FittedView = View & {
  toBoard: (px: number, py: number) => Point;
  toView: (bx: number, by: number) => Point;
};

// Scales a board onto a screen area of the same aspect ratio as the photo.
export function project(board: Board, width: number, height: number): View {
  const sx = (x: number) => (x / 1000) * width;
  const sy = (y: number) => (y / 1000) * height;
  return {
    lines: board.lines.map((line) => ({ source: line, points: line.points.map((p) => ({ x: sx(p.x), y: sy(p.y) })) })),
    marks: board.marks.map((mark) => ({
      source: mark,
      x: sx(mark.x),
      y: sy(mark.y),
      w: sx(mark.w),
      h: sy(mark.h),
      outline: mark.shape?.outline.map((p) => ({ x: sx(p.x), y: sy(p.y) })),
    })),
    labels: board.labels.map((label) => ({ ...label, x: sx(label.x), y: sy(label.y), w: sx(label.w), h: sy(label.h) })),
  };
}

// Scales a board to cleanly fill a Raba vector canvas while preserving aspect
// ratio and leaving comfortable padding for labels. Unlike project(), a small
// drawing photographed in the middle of a large page fills the canvas instead
// of staying cramped in the centre. toBoard maps screen pixels back to 0-1000;
// toView maps 0-1000 board points to screen pixels.
export function fitProject(board: Board, width: number, height: number, padShare = 0.1): FittedView {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const include = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const line of board.lines) for (const p of line.points) include(p.x, p.y);
  for (const mark of board.marks) {
    include(mark.x - mark.w / 2, mark.y - mark.h / 2);
    include(mark.x + mark.w / 2, mark.y + mark.h / 2);
    if (mark.shape) for (const p of mark.shape.outline) include(p.x, p.y);
  }
  for (const label of board.labels) {
    include(label.x - label.w / 2, label.y - label.h / 2);
    include(label.x + label.w / 2, label.y + label.h / 2);
  }

  // Fallback to standard projection if empty or already filling most of the frame.
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  if (!Number.isFinite(spanX) || spanX < 10 || spanY < 10 || (spanX >= 780 && spanY >= 780)) {
    const base = project(board, width, height);
    return {
      ...base,
      toBoard: (px, py) => ({ x: (px / (width || 1)) * 1000, y: (py / (height || 1)) * 1000 }),
      toView: (bx, by) => ({ x: (bx / 1000) * width, y: (by / 1000) * height }),
    };
  }

  const usableW = width * (1 - 2 * padShare);
  const usableH = height * (1 - 2 * padShare);
  // Preserve visual proportions in the source photo's aspect ratio (width : height).
  const scale = Math.min(usableW / ((spanX / 1000) * width), usableH / ((spanY / 1000) * height));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const sx = (x: number) => width / 2 + ((x - cx) / 1000) * width * scale;
  const sy = (y: number) => height / 2 + ((y - cy) / 1000) * height * scale;
  const sw = (w: number) => (w / 1000) * width * scale;
  const sh = (h: number) => (h / 1000) * height * scale;

  return {
    lines: board.lines.map((line) => ({ source: line, points: line.points.map((p) => ({ x: sx(p.x), y: sy(p.y) })) })),
    marks: board.marks.map((mark) => ({
      source: mark,
      x: sx(mark.x),
      y: sy(mark.y),
      w: sw(mark.w),
      h: sh(mark.h),
      outline: mark.shape?.outline.map((p) => ({ x: sx(p.x), y: sy(p.y) })),
    })),
    labels: board.labels.map((label) => ({ ...label, x: sx(label.x), y: sy(label.y), w: sw(label.w), h: sh(label.h) })),
    toBoard: (px, py) => ({
      x: cx + ((px - width / 2) / ((width || 1) * scale)) * 1000,
      y: cy + ((py - height / 2) / ((height || 1) * scale)) * 1000,
    }),
    toView: (bx, by) => ({ x: sx(bx), y: sy(by) }),
  };
}

function distanceToSegment(px: number, py: number, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / length)) : 0;
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

const ROLE_ORDER = { curve: 0, link: 1, axis: 2 } as const;

// Marks win over lines, and curves win over axes, so a finger on a crossing hears the content.
export function hitTest(view: View, x: number, y: number, tolerance: number): BoardElement | null {
  for (const mark of view.marks) {
    const inside =
      Math.abs(x - mark.x) <= Math.max(mark.w / 2, tolerance) && Math.abs(y - mark.y) <= Math.max(mark.h / 2, tolerance);
    if (inside) return mark.source;
  }
  const lines = [...view.lines].sort((a, b) => ROLE_ORDER[a.source.role] - ROLE_ORDER[b.source.role]);
  for (const line of lines) {
    for (let i = 1; i < line.points.length; i++) {
      if (distanceToSegment(x, y, line.points[i - 1]!, line.points[i]!) <= tolerance) return line.source;
    }
  }
  return null;
}

// A board part for the native Raba canvas (modules/raba-touch), in the view's
// dp. Lines carry their points flattened (x0, y0, x1, y1, …).
export type CanvasNode = {
  id: string;
  label: string;
  kind: "line" | "mark";
  role?: BoardLine["role"];
  points?: number[];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
};
const ROLE_ORDER_TALKBACK = { axis: 0, curve: 1, link: 2 } as const;

// What TalkBack can reach on the canvas, in swipe order: axes, then curves,
// then labelled parts left to right. Labels come last on purpose: TalkBack
// reaches them last, after the lines that frame them.
export function rabaNodes(view: View): CanvasNode[] {
  const lines = [...view.lines]
    .sort((a, b) => ROLE_ORDER_TALKBACK[a.source.role] - ROLE_ORDER_TALKBACK[b.source.role])
    .map((l): CanvasNode => ({ id: l.source.id, label: l.source.label, kind: "line", role: l.source.role, points: l.points.flatMap((p) => [p.x, p.y]) }));
  const marks = [...view.marks]
    .sort((a, b) => a.x - b.x)
    .map((m): CanvasNode => ({ id: m.source.id, label: m.source.spoken, kind: "mark", x: m.x, y: m.y, w: m.w, h: m.h }));
  return [...lines, ...marks];
}

// Whether a freshly read board should be offered to the student: it must be a
// real drawing, differ from the one being explored, and not be one they
// already put off with "Nanti" (or the camera would offer it every re-read).
export const isNewBoard = (shape: string, known: string, dismissed: ReadonlySet<string>) => shape !== "" && shape !== known && !dismissed.has(shape);
