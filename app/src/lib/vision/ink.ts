// Finds the ink on a board photo with plain image processing, no AI.
// The finger must follow real strokes, so geometry never comes from a model.
// Works on a small grayscale copy: every coordinate here is in that image's pixels.

import type { Point } from "../board";
import { corners, hull, nameShape } from "./shapes";

export type Gray = { data: Uint8Array; width: number; height: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Mask = { data: Uint8Array; width: number; height: number };

export type Segment = { a: Point; b: Point };
export type Stroke = { points: Point[]; straight: boolean };
export type Ink = {
  width: number;
  height: number;
  horizontal: Segment[];
  vertical: Segment[];
  strokes: Stroke[];
  shapes: Shape[];
  // Cross ("X") or tick markers drawn directly on a curve, in ink pixels.
  markers?: Point[];
};
// A closed shape, named the way a maths lesson names it, with its outline.
export type Shape = Rect & { name: string; outline: Point[] };

// Box-averages an RGBA image down so its longer side is at most maxSide.
export function toGray(rgba: Uint8Array, width: number, height: number, maxSide: number): Gray {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / w));
      let sum = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * width + sx) * 4;
          sum += rgba[i]! * 0.299 + rgba[i + 1]! * 0.587 + rgba[i + 2]! * 0.114;
        }
      }
      data[y * w + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return { data, width: w, height: h };
}

// The board is what the camera is aimed at, so it covers the middle of the
// view. A board seen from a seat has a wall or desk around it; that is not
// ink, and its edge against the board must not read as a line. Returns the
// board's colour and where it is, a few pixels in from its edge.
function boardArea(gray: Gray): { colour: number; inside: Uint8Array } {
  const { data, width: w, height: h } = gray;
  const inMiddle = (x: number, y: number) => x >= w / 4 && x < (w * 3) / 4 && y >= h / 4 && y < (h * 3) / 4;
  const middle: number[] = [];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (inMiddle(x, y)) middle.push(data[y * w + x]!);
  middle.sort((a, b) => a - b);
  const colour = middle[middle.length >> 1] ?? 0;
  const near = Math.max(40, colour * 0.35);
  const like = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) like[i] = Math.abs(data[i]! - colour) < near ? 1 : 0;

  // A shadow over part of the board (a phone held above paper) leaves only
  // one side the board's colour. Grow the board over smooth pixels: a shadow
  // fades over many pixels (seen on paper: under 8 levels a pixel), while the
  // board's own edge against a floor or bezel is a step of 25 or more. Every
  // pixel on such an edge is sharp, so the board can neither cross it nor
  // creep along it. A shadow dims the board; it does not turn it black.
  const SOFT = 12;
  const sharp = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const v = data[i]!;
      if (x < w - 1 && (v > data[i + 1]! ? v - data[i + 1]! : data[i + 1]! - v) > SOFT) sharp[i] = sharp[i + 1] = 1;
      if (y < h - 1 && (v > data[i + w]! ? v - data[i + w]! : data[i + w]! - v) > SOFT) sharp[i] = sharp[i + w] = 1;
    }
  // The pieces of board colour that fill a good part of the middle: a shape
  // drawn there cuts the board into an inside and an outside piece. Ink and
  // holes are inside the pieces' convex outline; a small light thing near the
  // middle, like a sticker below a screen, is not board.
  const board = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let top = 0;
  for (const c of components({ data: like, width: w, height: h })) {
    let count = 0;
    for (const i of c.pixels) if (inMiddle(i % w, Math.floor(i / w))) count++;
    if (count < (middle.length * 4) / 50) continue;
    for (const i of c.pixels) {
      board[i] = 1;
      if (!sharp[i]) stack[top++] = i;
    }
  }
  const low = colour * 0.4;
  const high = colour * 2.5;
  while (top) {
    const i = stack[--top]!;
    const x = i % w;
    // Left, right, up, down; no array per pixel (see pass()).
    for (let k = 0; k < 4; k++) {
      const j = k === 0 ? (x > 0 ? i - 1 : -1) : k === 1 ? (x < w - 1 ? i + 1 : -1) : k === 2 ? i - w : i + w;
      if (j < 0 || j >= w * h || board[j] || sharp[j] || data[j]! < low || data[j]! > high) continue;
      board[j] = 1;
      stack[top++] = j;
    }
  }
  const left = new Int32Array(h).fill(w);
  const right = new Int32Array(h).fill(-1);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++)
      if (board[i]) {
        if (x < left[y]!) left[y] = x;
        if (x > right[y]!) right[y] = x;
      }
  const ends: Point[] = [];
  for (let y = 0; y < h; y++) if (right[y]! >= 0) ends.push({ x: left[y]!, y }, { x: right[y]!, y });
  const outline = hull(ends);
  // No clear board (a busy, patchy view): read the whole picture, as before.
  if (outline.length < 3) return { colour, inside: new Uint8Array(w * h).fill(1) };
  const inside = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let x0 = Infinity;
    let x1 = -Infinity;
    outline.forEach((a, k) => {
      const b = outline[(k + 1) % outline.length]!;
      if ((y < a.y && y < b.y) || (y > a.y && y > b.y)) return;
      const xs = a.y === b.y ? [a.x, b.x] : [a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y)];
      for (const x of xs) [x0, x1] = [Math.min(x0, x), Math.max(x1, x)];
    });
    if (x1 >= x0) inside.fill(1, y * w + Math.max(0, Math.ceil(x0)), y * w + Math.min(w - 1, Math.floor(x1)) + 1);
  }
  // Step in from the edge, where the board blurs into what is around it. The
  // picture's own border is not an edge: a board can fill the view.
  const margin = Math.max(2, Math.round(Math.hypot(w, h) * 0.005));
  return { colour, inside: pass(pass(inside, w, h, margin, true, true), w, h, margin, false, true) };
}

// Ink is whatever on the board is clearly darker (whiteboard) or lighter
// (blackboard, a dark-mode screen) than its surroundings. Comparing with the
// local mean copes with glare and uneven light. Also returns each pixel's
// contrast against its surroundings, so faint marks can be told apart from the
// board's real ink.
// The amount the rank-th most standing-out pixel stands out by: a few noisy
// pixels, or a small bright label like a camera's date stamp, do not count.
function strongest(counts: Uint32Array, rank: number) {
  let n = 0;
  for (let v = counts.length - 1; v > 0; v--) if ((n += counts[v]!) >= rank) return v;
  return 0;
}

export function inkMask(gray: Gray, contrast = 12): Mask & { strength: Uint8Array } {
  const { data, width: w, height: h } = gray;
  const { colour, inside } = boardArea(gray);
  // Running sums of the board's pixels and of their count, so each pixel is
  // compared with the board around it only: near the board's edge, a dark
  // wall must not make the board look lighter than its surroundings.
  const integral = new Float64Array((w + 1) * (h + 1));
  const counts = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    let count = 0;
    for (let x = 0; x < w; x++) {
      row += inside[y * w + x]! * data[y * w + x]!;
      count += inside[y * w + x]!;
      integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1]! + row;
      counts[(y + 1) * (w + 1) + x + 1] = counts[y * (w + 1) + x + 1]! + count;
    }
  }
  const r = Math.max(7, Math.round(Math.max(w, h) / 40));
  const darker = new Float32Array(w * h);
  // How many pixels stand out darker (or lighter) by each amount.
  const dark = new Uint32Array(256);
  const light = new Uint32Array(256);
  // Inlined box sums and no calls per pixel: see pass().
  for (let y = 0; y < h; y++) {
    const top = (y > r ? y - r : 0) * (w + 1);
    const bottom = (y + r + 1 < h ? y + r + 1 : h) * (w + 1);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!inside[i]) {
        light[0]! += 1;
        continue;
      }
      const x0 = x > r ? x - r : 0;
      const x1 = x + r + 1 < w ? x + r + 1 : w;
      const sum = integral[bottom + x1]! - integral[top + x1]! - integral[bottom + x0]! + integral[top + x0]!;
      const count = counts[bottom + x1]! - counts[top + x1]! - counts[bottom + x0]! + counts[top + x0]!;
      const d = sum / count - data[i]!;
      darker[i] = d;
      const level = d > 0 ? d : -d;
      (d > 0 ? dark : light)[level >= 255 ? 255 : level | 0]! += 1;
    }
  }
  // Ink is the side that stands out most: the board's brightness alone
  // misleads, as a dark-mode drawing app's grey (seen on a Galaxy A55) is as
  // bright as a dim whiteboard. Not the side that stands out more often:
  // inside a small drawn triangle, the board between close sides looks
  // lighter than its surroundings, but far less than the ink looks darker.
  // Ranked by the board's size: a phone's white date stamp on a shadowed page
  // (about 500 pixels of 360,000) outvoted the drawing at a fixed 50th pixel.
  // 0.3% is also the least ink the live view reads (LIMITS.inkMin).
  const rank = Math.max(50, Math.round(counts[counts.length - 1]! * 0.003));
  const [inkDark, inkLight] = [strongest(dark, rank), strongest(light, rank)];
  const darkInk = inkDark > inkLight || (inkDark === inkLight && colour >= 110);
  // A shadow's edge across the board looks like a long dark line to a local
  // mean (seen on paper under a phone's shadow). Take the shading out first:
  // closing the board (or opening it, for light ink) wipes out strokes but
  // follows a shadow's edge exactly. Ink stands out from the mean by what
  // remains once the closed board's own difference from its mean is removed.
  // The same reach as the mean: what is too wide to wipe out is too wide to
  // stand out from the mean anyway, and a blurred stroke stays visible as ink.
  const spread = (a: Uint8Array) => brightest(brightest(a, w, h, r, true), w, h, r, false);
  const flip = (a: Uint8Array) => {
    for (let i = 0; i < a.length; i++) a[i] = 255 - a[i]!;
    return a;
  };
  const shading = darkInk ? flip(spread(flip(spread(data)))) : spread(flip(spread(flip(data.slice()))));
  integral.fill(0);
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += inside[y * w + x]! * shading[y * w + x]!;
      integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1]! + row;
    }
  }
  for (let y = 0; y < h; y++) {
    const top = (y > r ? y - r : 0) * (w + 1);
    const bottom = (y + r + 1 < h ? y + r + 1 : h) * (w + 1);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!inside[i]) continue;
      const x0 = x > r ? x - r : 0;
      const x1 = x + r + 1 < w ? x + r + 1 : w;
      const sum = integral[bottom + x1]! - integral[top + x1]! - integral[bottom + x0]! + integral[top + x0]!;
      const count = counts[bottom + x1]! - counts[top + x1]! - counts[bottom + x0]! + counts[top + x0]!;
      darker[i] = darker[i]! - (sum / count - shading[i]!);
    }
  }
  const out = new Uint8Array(w * h);
  const strength = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const above = darkInk ? darker[i]! : -darker[i]!;
    out[i] = above > contrast ? 1 : 0;
    strength[i] = Math.max(0, Math.min(255, above));
  }
  return { data: out, width: w, height: h, strength };
}

export function eraseRects(mask: Mask, rects: Rect[], pad: number) {
  const { data, width: w, height: h } = mask;
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x - pad));
    const x1 = Math.min(w, Math.ceil(r.x + r.w + pad));
    const y0 = Math.max(0, Math.floor(r.y - pad));
    const y1 = Math.min(h, Math.ceil(r.y + r.h + pad));
    for (let y = y0; y < y1; y++) data.fill(0, y * w + x0, y * w + x1);
  }
}

// Sliding-window max (dilate) or min (erode) along one axis. Pixels outside the
// image do not count, so erosion keeps strokes that touch the border.
// Plain index steps, no calls per pixel: the phone runs this a dozen times per
// reading without a JIT (seen on a Galaxy A55: 3 s of a 7.5 s reading).
function pass(src: Uint8Array, w: number, h: number, radius: number, horizontal: boolean, erode: boolean) {
  if (radius === 0) return src.slice();
  const out = new Uint8Array(w * h);
  const lines = horizontal ? h : w;
  const length = horizontal ? w : h;
  const step = horizontal ? 1 : w; // from one pixel of a line to the next
  const next = horizontal ? w : 1; // from one line to the next
  const prefix = new Int32Array(length + 1);
  for (let line = 0, start = 0; line < lines; line++, start += next) {
    for (let i = 0, j = start; i < length; i++, j += step) prefix[i + 1] = prefix[i]! + src[j]!;
    if (!prefix[length]) continue; // an empty line stays empty
    for (let i = 0, j = start; i < length; i++, j += step) {
      const lo = i > radius ? i - radius : 0;
      const hi = i + radius + 1 < length ? i + radius + 1 : length;
      const count = prefix[hi]! - prefix[lo]!;
      out[j] = erode ? (count === hi - lo ? 1 : 0) : count > 0 ? 1 : 0;
    }
  }
  return out;
}

// The brightest value within radius along one axis, for grey images. Pixels
// outside the image do not count. Blocks of 2 * radius + 1 with running maxima
// from each block's start and end (van Herk, Gil and Werman): three comparisons
// a pixel, however wide the radius.
function brightest(src: Uint8Array, w: number, h: number, radius: number, horizontal: boolean) {
  const out = new Uint8Array(w * h);
  const lines = horizontal ? h : w;
  const length = horizontal ? w : h;
  const step = horizontal ? 1 : w;
  const next = horizontal ? w : 1;
  const k = 2 * radius + 1;
  const n = length + 2 * radius;
  const line = new Uint8Array(n); // radius zeros either side: never the brightest
  const fromStart = new Uint8Array(n);
  const toEnd = new Uint8Array(n);
  for (let l = 0, start = 0; l < lines; l++, start += next) {
    for (let i = 0, j = start; i < length; i++, j += step) line[i + radius] = src[j]!;
    for (let i = 0; i < n; i++) fromStart[i] = i % k === 0 || line[i]! > fromStart[i - 1]! ? line[i]! : fromStart[i - 1]!;
    for (let i = n - 1; i >= 0; i--) toEnd[i] = i % k === k - 1 || i === n - 1 || line[i]! > toEnd[i + 1]! ? line[i]! : toEnd[i + 1]!;
    // The window around pixel i is line[i .. i + 2 * radius]: the end of one
    // block and the start of the next.
    for (let i = 0, j = start; i < length; i++, j += step) {
      const a = toEnd[i]!;
      const b = fromStart[i + 2 * radius]!;
      out[j] = a > b ? a : b;
    }
  }
  return out;
}

type Component = { pixels: number[]; x0: number; y0: number; x1: number; y1: number };

// 8-connected components.
export function components(mask: Mask): Component[] {
  const { data, width: w, height: h } = mask;
  const seen = new Uint8Array(w * h);
  const found: Component[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!data[start] || seen[start]) continue;
    const c: Component = { pixels: [], x0: w, y0: h, x1: 0, y1: 0 };
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      c.pixels.push(i);
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      // Rows and columns of neighbours that are inside the picture.
      const top = y > 0 ? i - w : i;
      const bottom = y < h - 1 ? i + w : i;
      const left = x > 0 ? 1 : 0;
      const right = x < w - 1 ? 1 : 0;
      for (let row = top; row <= bottom; row += w)
        for (let j = row - left; j <= row + right; j++)
          if (data[j] && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
    }
    found.push(c);
  }
  return found;
}

// Long, nearly horizontal (or vertical) strokes: axes and straight links.
// The mask is first thickened across the stroke so a hand-drawn, slightly
// tilted line still has long straight runs.
function straightLines(mask: Mask, horizontal: boolean): { segments: Segment[]; pixels: Uint8Array } {
  const { width: w, height: h } = mask;
  const along = horizontal ? w : h;
  const across = horizontal ? h : w;
  const thick = pass(mask.data, w, h, 3, !horizontal, false);
  const half = Math.max(4, Math.round(along * 0.03));
  const opened = pass(pass(thick, w, h, half, horizontal, true), w, h, half, horizontal, false);
  const kept = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) kept[i] = opened[i]! & mask.data[i]!;

  const segments: Segment[] = [];
  const pixels = new Uint8Array(w * h);
  for (const c of components({ data: kept, width: w, height: h })) {
    const length = horizontal ? c.x1 - c.x0 : c.y1 - c.y0;
    const spread = horizontal ? c.y1 - c.y0 : c.x1 - c.x0;
    if (length < along * 0.2 || spread > across * 0.15) continue;
    // Least-squares fit of the cross coordinate against the long one.
    const fit = (list: number[]) => {
      let n = 0;
      let su = 0;
      let sv = 0;
      let suu = 0;
      let suv = 0;
      for (const i of list) {
        const x = i % w;
        const y = (i - x) / w;
        const u = horizontal ? x : y;
        const v = horizontal ? y : x;
        n++;
        su += u;
        sv += v;
        suu += u * u;
        suv += u * v;
      }
      const denom = n * suu - su * su;
      const slope = denom ? (n * suv - su * sv) / denom : 0;
      const offset = (sv - slope * su) / n;
      const off = (i: number) => {
        const x = i % w;
        const y = (i - x) / w;
        return Math.abs((horizontal ? y : x) - (slope * (horizontal ? x : y) + offset));
      };
      return { slope, offset, off };
    };
    // A real straight line: tilted less than about 10 degrees, and every pixel
    // close to the fitted line. The steep arm of a curve fails one of these.
    const straight = (f: ReturnType<typeof fit>, list: number[]) => Math.abs(f.slope) <= 0.18 && Math.max(...list.map(f.off)) <= Math.max(4, length * 0.025);
    const all = fit(c.pixels);
    let line = c.pixels;
    let found = all;
    if (!straight(all, c.pixels)) {
      // A curve leaving the line steeply leaves some of its pixels in it (a
      // sine starting on the y axis: 18% of the pixels, measured). Then the
      // pixels off the line form one branch, and the rest is a line along
      // nearly every step of the length. A curving arm strays at both ends
      // and in the middle, so it is never rescued. The branch goes back to
      // the curve.
      const near = c.pixels.filter((i) => all.off(i) <= 3);
      const branch = new Uint8Array(w * h);
      for (const i of c.pixels) if (all.off(i) > 3) branch[i] = 1;
      const branches = components({ data: branch, width: w, height: h }).filter((b) => b.pixels.length > 3).length;
      const steps = new Set(near.map((i) => (horizontal ? i % w : Math.floor(i / w)))).size;
      const refit = fit(near);
      if (branches !== 1 || near.length < c.pixels.length * 0.7 || steps < (length + 1) * 0.9 || !straight(refit, near)) continue;
      line = near;
      found = refit;
    }
    const { slope, offset } = found;
    for (const i of line) pixels[i] = 1;
    const u0 = horizontal ? c.x0 : c.y0;
    const u1 = horizontal ? c.x1 : c.y1;
    const point = (u: number): Point => (horizontal ? { x: u, y: slope * u + offset } : { x: slope * u + offset, y: u });
    segments.push({ a: point(u0), b: point(u1) });
  }
  return { segments, pixels };
}

// A hand-drawn axis can lean and bow more than straightLines allows (seen on a
// tester's paper graph: a y axis about 7 px off straight over 200 px was cut
// into pieces too short to count, and the app saw no graph). The line through
// the most ink within 15 degrees of upright (or level) still holds nearly all
// of such an axis in a narrow corridor. Only a line that meets the axis already
// found counts, so a crease or a curve's arm elsewhere is not taken for one.
function leaningLine(mask: Mask, horizontal: boolean, axis: Segment, diagonal: number): { segment: Segment; pixels: number[] } | null {
  const { data, width: w } = mask;
  const along = horizontal ? w : mask.height;
  const across = horizontal ? mask.height : w;
  const SLOPES = 31;
  const slopeOf = (k: number) => (k - 15) * 0.018; // up to 0.27, about 15 degrees
  const BIN = 2; // px across the line per vote
  const shift = along * 0.3; // a leaning line may cross the picture's edge
  const bins = Math.ceil((across + 2 * shift) / BIN) + 1;
  const ink: number[] = [];
  for (let i = 0; i < data.length; i++) if (data[i]) ink.push(i);
  const place = (i: number) => {
    const x = i % w;
    const y = (i - x) / w;
    return horizontal ? { u: x, v: y } : { u: y, v: x };
  };
  const votes = new Uint32Array(SLOPES * bins);
  for (const i of ink) {
    const { u, v } = place(i);
    for (let k = 0; k < SLOPES; k++) votes[k * bins + Math.floor((v - slopeOf(k) * u + shift) / BIN)]! += 1;
  }
  // Lines with enough ink near them to span a fifth of the picture, most first.
  const candidates: { score: number; k: number; b: number }[] = [];
  for (let k = 0; k < SLOPES; k++)
    for (let b = 1; b < bins - 1; b++) {
      const score = votes[k * bins + b - 1]! + votes[k * bins + b]! + votes[k * bins + b + 1]!;
      if (score >= along * 0.2) candidates.push({ score, k, b });
    }
  candidates.sort((p, q) => q.score - p.score);
  const point = (u: number, v: number): Point => (horizontal ? { x: u, y: v } : { x: v, y: u });
  const meets = (a: Point, b: Point) =>
    Math.min(distanceToSegment(a, axis.a, axis.b), distanceToSegment(b, axis.a, axis.b), distanceToSegment(axis.a, a, b), distanceToSegment(axis.b, a, b)) <= diagonal * 0.03 ||
    crosses(a, b, axis.a, axis.b);
  for (const { k, b } of candidates.slice(0, 40)) {
    const slope = slopeOf(k);
    const offset = (b + 0.5) * BIN - shift;
    const near = ink.filter((i) => {
      const { u, v } = place(i);
      return Math.abs(v - (slope * u + offset)) <= 4;
    });
    // The longest stretch along the line with no gap wider than a pen lift.
    const rows = [...new Set(near.map((i) => place(i).u))].sort((p, q) => p - q);
    let best = { from: 0, to: -1 };
    for (let start = 0, r = 1; r <= rows.length; r++) {
      if (r < rows.length && rows[r]! - rows[r - 1]! <= diagonal * 0.02) continue;
      if (rows[r - 1]! - rows[start]! > best.to - best.from) best = { from: rows[start]!, to: rows[r - 1]! };
      start = r;
    }
    const length = best.to - best.from;
    if (length < along * 0.2) continue;
    const pixels = near.filter((i) => {
      const { u } = place(i);
      return u >= best.from && u <= best.to;
    });
    // A pen line is thin: a few pixels across per step, not a filled area.
    if (pixels.length > length * 8) continue;
    const a = point(best.from, slope * best.from + offset);
    const end = point(best.to, slope * best.to + offset);
    if (!meets(a, end)) continue;
    return { segment: { a, b: end }, pixels };
  }
  return null;
}

// Whether segments ab and cd cross.
function crosses(a: Point, b: Point, c: Point, d: Point) {
  const side = (p: Point, q: Point, r: Point) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
}

// A component seen as a closed shape, or null when it is not one. The flood
// fill from outside finds what the ink encloses; the outline is the outermost
// edge pixel in each direction from the shape's centre. A curve resting on an
// axis encloses a little too, but its ink does not run along that outline.
function closedShape(c: Component, w: number): Shape | null {
  const bw = c.x1 - c.x0 + 3;
  const bh = c.y1 - c.y0 + 3;
  const ink = new Uint8Array(bw * bh);
  for (const i of c.pixels) {
    const x = i % w;
    const y = (i - x) / w;
    ink[(y - c.y0 + 1) * bw + (x - c.x0 + 1)] = 1;
  }
  const outside = new Uint8Array(bw * bh);
  const stack = [0];
  outside[0] = 1;
  let reached = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % bw;
    const y = (i - x) / bw;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
      const j = ny * bw + nx;
      if (!ink[j] && !outside[j]) {
        outside[j] = 1;
        reached++;
        stack.push(j);
      }
    }
  }
  // Under a fifth of the box enclosed: an open stroke, not a shape.
  const enclosed = (bw * bh - reached - c.pixels.length) / (bw * bh);
  if (enclosed < 0.2) return null;

  let sx = 0;
  let sy = 0;
  let filled = 0;
  for (let i = 0; i < bw * bh; i++) {
    if (outside[i]) continue;
    sx += i % bw;
    sy += Math.floor(i / bw);
    filled++;
  }
  const cx = sx / filled + c.x0 - 1;
  const cy = sy / filled + c.y0 - 1;
  const BINS = 120;
  const far: (Point | null)[] = new Array(BINS).fill(null);
  const farDistance = new Float64Array(BINS);
  for (const i of c.pixels) {
    const x = i % w;
    const y = (i - x) / w;
    const local = (y - c.y0 + 1) * bw + (x - c.x0 + 1);
    if (!(outside[local - 1] || outside[local + 1] || outside[local - bw] || outside[local + bw])) continue;
    const bin = Math.floor(((Math.atan2(y - cy, x - cx) + Math.PI) / (2 * Math.PI)) * BINS) % BINS;
    const d = Math.hypot(x - cx, y - cy);
    if (d > farDistance[bin]!) {
      farDistance[bin] = d;
      far[bin] = { x, y };
    }
  }
  const outline = far.flatMap((p) => (p ? [p] : []));
  const rect = { x: c.x0, y: c.y0, w: c.x1 - c.x0, h: c.y1 - c.y0 };
  if (outline.length < BINS / 2) return enclosed > 0.6 ? { ...rect, name: "bentuk tertutup", outline } : null;

  const points = corners(outline);
  const round = outline.length > BINS * 0.8 ? roundName(outline, points) : null;
  if (round) return { ...rect, name: round, outline: outline.filter((_, i) => i % 4 === 0) };

  // A polygon: the ink must run along the sides between its corners.
  let perimeter = 0;
  for (let i = 0; i < points.length; i++) perimeter += Math.hypot(points[i]!.x - points[(i + 1) % points.length]!.x, points[i]!.y - points[(i + 1) % points.length]!.y);
  const tolerance = c.pixels.length / perimeter + 0.03 * Math.hypot(rect.w, rect.h);
  const onSides = c.pixels.filter((i) => {
    const x = i % w;
    const p = { x, y: (i - x) / w };
    return points.some((a, k) => distanceToSegment(p, a, points[(k + 1) % points.length]!) <= tolerance);
  }).length;
  // An outline that names no shape must enclose most of its box, as before:
  // a curve standing on an axis also has its ink along its outline.
  const name = nameShape(points);
  if (onSides >= c.pixels.length * 0.9 && (name !== "bentuk tertutup" || enclosed > 0.6)) return { ...rect, name, outline: points };
  return enclosed > 0.6 ? { ...rect, name: "bentuk tertutup", outline } : null;
}

// Round: every direction meets the outline on the ellipse that fits it along
// its own main axis (a tilted ellipse too), give or take a hand's wobble, and
// the outline bulges between its corners. A box's corners reach 1.4 of that
// ellipse and a triangle's sides fall well inside it; a hexagon stays within
// 10% of it but has straight sides.
function roundName(outline: Point[], points: Point[]): "lingkaran" | "elips" | null {
  const cx = outline.reduce((sum, p) => sum + p.x, 0) / outline.length;
  const cy = outline.reduce((sum, p) => sum + p.y, 0) / outline.length;
  const bulge =
    outline.reduce((sum, p) => {
      let best = Infinity;
      points.forEach((a, k) => {
        const b = points[(k + 1) % points.length]!;
        best = Math.min(best, distanceToSegment(p, a, b) / Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1));
      });
      return sum + best;
    }, 0) / outline.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of outline) {
    sxx += (p.x - cx) ** 2;
    syy += (p.y - cy) ** 2;
    sxy += (p.x - cx) * (p.y - cy);
  }
  const tilt = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const us = outline.map((p) => (p.x - cx) * Math.cos(tilt) + (p.y - cy) * Math.sin(tilt));
  const vs = outline.map((p) => -(p.x - cx) * Math.sin(tilt) + (p.y - cy) * Math.cos(tilt));
  const u0 = (Math.max(...us) + Math.min(...us)) / 2;
  const v0 = (Math.max(...vs) + Math.min(...vs)) / 2;
  const rx = Math.max((Math.max(...us) - Math.min(...us)) / 2, 1);
  const ry = Math.max((Math.max(...vs) - Math.min(...vs)) / 2, 1);
  const onEllipse = outline.filter((_, i) => Math.abs(Math.hypot((us[i]! - u0) / rx, (vs[i]! - v0) / ry) - 1) < 0.15).length;
  if (onEllipse < outline.length * 0.95 || bulge <= 0.035) return null;
  // A hand-drawn circle, or one photographed at an angle, is often a little
  // oval (seen on a Galaxy A55: a drawn circle at 1.25); an ellipse drawn on
  // purpose is clearly longer.
  return Math.max(rx, ry) / Math.min(rx, ry) > 1.4 ? "elips" : "lingkaran";
}

// The ink around each hole of a component, as components of their own. A hole
// is background that the component encloses, of at least minArea pixels; its
// rim is the component's ink within width pixels of it.
function rims(c: Component, w: number, width: number, minArea: number): Component[] {
  const bw = c.x1 - c.x0 + 3;
  const bh = c.y1 - c.y0 + 3;
  const local = (i: number) => (Math.floor(i / w) - c.y0 + 1) * bw + ((i % w) - c.x0 + 1);
  const ink = new Uint8Array(bw * bh);
  for (const i of c.pixels) ink[local(i)] = 1;
  // 0 unvisited background, 1 outside, 2+ hole number.
  const region = new Int32Array(bw * bh);
  const fill = (start: number, label: number) => {
    const stack = [start];
    region[start] = label;
    let size = 0;
    while (stack.length) {
      const i = stack.pop()!;
      size++;
      const x = i % bw;
      const y = (i - x) / bw;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
        const j = ny * bw + nx;
        if (!ink[j] && !region[j]) {
          region[j] = label;
          stack.push(j);
        }
      }
    }
    return size;
  };
  fill(0, 1);
  const holes: number[] = [];
  for (let i = 0, label = 2; i < bw * bh; i++) {
    if (ink[i] || region[i]) continue;
    if (fill(i, label) >= minArea) holes.push(label);
    label++;
  }
  if (holes.length < 2) return [];
  return holes.map((label) => {
    const hole = new Uint8Array(bw * bh);
    for (let i = 0; i < bw * bh; i++) if (region[i] === label) hole[i] = 1;
    const near = pass(pass(hole, bw, bh, width, true, false), bw, bh, width, false, false);
    const pixels = c.pixels.filter((i) => near[local(i)]);
    const xs = pixels.map((i) => i % w);
    const ys = pixels.map((i) => Math.floor(i / w));
    return { pixels, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
}

const heading = (from: Point, to: Point) => Math.atan2(to.y - from.y, to.x - from.x);
const bend = (a: number, b: number) => Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);

function distanceToSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

// Averages a stroke's pixels in bins along direction (ux, uy). Also returns how
// far pixels sit from their bin's average across that direction: small when
// the stroke crosses each bin once, large when it folds back over itself.
function binAlong(c: Component, w: number, ux: number, uy: number, binSize: number) {
  let tMin = Infinity;
  let tMax = -Infinity;
  const ts = c.pixels.map((i) => {
    const t = (i % w) * ux + Math.floor(i / w) * uy;
    if (t < tMin) tMin = t;
    if (t > tMax) tMax = t;
    return t;
  });
  const bins = Math.min(30, Math.max(8, Math.round((tMax - tMin) / binSize)));
  const binOf = (k: number) => Math.min(bins - 1, Math.floor(((ts[k]! - tMin) / (tMax - tMin || 1)) * bins));
  const sums = Array.from({ length: bins }, () => ({ x: 0, y: 0, n: 0 }));
  c.pixels.forEach((i, k) => {
    const s = sums[binOf(k)]!;
    s.x += i % w;
    s.y += Math.floor(i / w);
    s.n++;
  });
  let fold = 0;
  c.pixels.forEach((i, k) => {
    const s = sums[binOf(k)]!;
    fold += Math.abs(((i % w) - s.x / s.n) * -uy + (Math.floor(i / w) - s.y / s.n) * ux);
  });
  const filled = sums.map((s, b) => ({ ...s, b })).filter((s) => s.n > 0);
  const points = filled.map((s) => ({ x: s.x / s.n, y: s.y / s.n }));
  // A bin's average sits mid-bin, which pulls each end of the trace inward;
  // on a steep arm that leaves the tip well short of the axis it touches. End
  // the trace at the real tip instead: the middle of the end bin's pixels that
  // lie farthest from the neighbouring point.
  if (points.length >= 2) {
    for (const [bin, at, from] of [
      [filled[0]!.b, 0, points[1]!],
      [filled[filled.length - 1]!.b, points.length - 1, points[points.length - 2]!],
    ] as const) {
      const near = c.pixels
        .filter((_, k) => binOf(k) === bin)
        .map((i) => ({ x: i % w, y: Math.floor(i / w) }))
        .map((p) => ({ p, d: Math.hypot(p.x - from.x, p.y - from.y) }));
      const far = Math.max(...near.map((n) => n.d));
      const tip = near.filter((n) => n.d >= far - 2);
      points[at] = { x: tip.reduce((s, n) => s + n.p.x, 0) / tip.length, y: tip.reduce((s, n) => s + n.p.y, 0) / tip.length };
    }
  }
  return { points, fold: fold / c.pixels.length };
}

// Traces a stroke's centre line. Board curves are usually one height per
// left-to-right position, so a stroke is traced along whichever direction it
// crosses once: its main direction, left to right, or top to bottom. Tracing a
// tall parabola top to bottom would average both arms into one fake line.
function centreLine(c: Component, w: number, binSize: number): Stroke {
  let mx = 0;
  let my = 0;
  for (const i of c.pixels) {
    mx += i % w;
    my += Math.floor(i / w);
  }
  mx /= c.pixels.length;
  my /= c.pixels.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const i of c.pixels) {
    const dx = (i % w) - mx;
    const dy = Math.floor(i / w) - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const { points } = [
    binAlong(c, w, Math.cos(angle), Math.sin(angle), binSize),
    binAlong(c, w, 1, 0, binSize),
    binAlong(c, w, 0, 1, binSize),
  ].reduce((best, next) => (next.fold < best.fold ? next : best));
  return toStroke(points);
}

// Finds cross ("X") markers drawn directly on a curve: places where ink sticks
// out clearly on both sides of the traced centre line within a compact span.
function findCurveMarkers(c: Component, stroke: Stroke, w: number, diagonal: number): Point[] {
  const pts = stroke.points;
  if (stroke.straight || pts.length < 4) return [];
  const cumLen = [0];
  for (let i = 1; i < pts.length; i++) {
    cumLen.push(cumLen[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y));
  }
  const totalLen = cumLen.at(-1)!;
  if (totalLen < diagonal * 0.08) return [];

  const samples: { along: number; signed: number }[] = [];
  const absDists: number[] = [];
  for (const i of c.pixels) {
    const px = i % w;
    const py = (i - px) / w;
    let bestD = Infinity;
    let bestSigned = 0;
    let bestAlong = 0;
    for (let s = 1; s < pts.length; s++) {
      const a = pts[s - 1]!;
      const b = pts[s]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      const len = Math.sqrt(lenSq) || 1;
      const t = lenSq ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lenSq)) : 0;
      const projX = a.x + t * dx;
      const projY = a.y + t * dy;
      const rx = px - projX;
      const ry = py - projY;
      const d = Math.hypot(rx, ry);
      if (d < bestD) {
        bestD = d;
        bestSigned = (rx * -dy + ry * dx) / len;
        bestAlong = cumLen[s - 1]! + t * len;
      }
    }
    samples.push({ along: bestAlong, signed: bestSigned });
    absDists.push(bestD);
  }
  absDists.sort((a, b) => a - b);
  const baseHalf = absDists[Math.floor(absDists.length * 0.75)] ?? 2;
  const armThresh = Math.max(4.5, baseHalf * 2.3);
  const tipThresh = Math.max(5.5, baseHalf * 2.6);
  const arms = samples.filter((s) => Math.abs(s.signed) >= armThresh).sort((a, b) => a.along - b.along);
  if (!arms.length) return [];

  const clusterGap = Math.max(10, diagonal * 0.035);
  const maxSpan = Math.max(24, diagonal * 0.085);
  const clusters: { along: number; signed: number }[][] = [];
  for (const a of arms) {
    const last = clusters.at(-1);
    if (last && a.along - last.at(-1)!.along <= clusterGap) last.push(a);
    else clusters.push([a]);
  }

  const pointAt = (along: number): Point => {
    for (let s = 1; s < pts.length; s++) {
      if (along <= cumLen[s]! || s === pts.length - 1) {
        const segLen = cumLen[s]! - cumLen[s - 1]! || 1;
        const t = Math.max(0, Math.min(1, (along - cumLen[s - 1]!) / segLen));
        return { x: pts[s - 1]!.x + (pts[s]!.x - pts[s - 1]!.x) * t, y: pts[s - 1]!.y + (pts[s]!.y - pts[s - 1]!.y) * t };
      }
    }
    return pts[0]!;
  };

  const out: Point[] = [];
  for (const cl of clusters) {
    const span = cl.at(-1)!.along - cl[0]!.along;
    if (span > maxSpan) continue;
    let posCount = 0;
    let negCount = 0;
    let maxPos = 0;
    let maxNeg = 0;
    let sumAlong = 0;
    for (const s of cl) {
      sumAlong += s.along;
      if (s.signed > 0) {
        posCount++;
        if (s.signed > maxPos) maxPos = s.signed;
      } else {
        negCount++;
        if (-s.signed > maxNeg) maxNeg = -s.signed;
      }
    }
    if (posCount >= 3 && negCount >= 3 && maxPos >= tipThresh && maxNeg >= tipThresh) {
      out.push(pointAt(sumAlong / cl.length));
    }
  }
  return out;
}

// Straight when no point strays far from the chord between the ends.
function toStroke(points: Point[]): Stroke {
  const a = points[0]!;
  const b = points[points.length - 1]!;
  const chord = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const stray = Math.max(...points.map((p) => Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / chord));
  const straight = stray < Math.max(3, chord * 0.04);
  return { points: straight ? [a, b] : points, straight };
}

// Rejoins a curve that a straight line or erased marker cut into pieces. Two
// pieces join when one ends close to where the other starts and either:
// - the curve crossed a line: the curve and the gap run the same way, within
//   30 degrees (a sine crossing the x axis),
// - the curve ran along the line: both ends sit on the same line and the gap
//   runs along it (y = x squared with its vertex on the origin), or
// - the curve turned smoothly over a peak/valley cut by an erased text/marker
//   box (like an "X" written on a parabola's peak) or a brief pen lift.
// Strokes that merely end near each other stay apart.
function joinPieces(strokes: Stroke[], lines: Segment[], gap: number, near: number, erasedRects: Rect[] = []): Stroke[] {
  const onLine = (p: Point, q: Point) =>
    lines.some((l) => {
      const along = heading(l.a, l.b);
      return distanceToSegment(p, l.a, l.b) <= near && distanceToSegment(q, l.a, l.b) <= near && Math.min(bend(heading(p, q), along), bend(heading(q, p), along)) < Math.PI / 9;
    });
  const acrossErased = (p: Point, q: Point) => {
    const mx = (p.x + q.x) / 2;
    const my = (p.y + q.y) / 2;
    return erasedRects.some((r) => mx >= r.x - near && mx <= r.x + r.w + near && my >= r.y - near && my <= r.y + r.h + near);
  };
  // Always make the closest acceptable join first, so a piece is not joined
  // past its real neighbour.
  const out = [...strokes];
  for (;;) {
    let best: { i: number; j: number; points: Point[]; apart: number } | null = null;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i]!.points;
        const b = out[j]!.points;
        // Every way round: a then b, with either piece reversed.
        for (const [first, second] of [[a, b], [a, [...b].reverse()], [[...a].reverse(), b], [[...a].reverse(), [...b].reverse()]]) {
          const end = first.at(-1)!;
          const start = second[0]!;
          const apart = Math.hypot(start.x - end.x, start.y - end.y);
          if (apart > 2 * gap || (best && apart >= best.apart)) continue;
          const out1 = heading(first.at(-2)!, end);
          const in2 = heading(start, second[1]!);
          const across = heading(end, start);
          const crossed = bend(out1, in2) <= Math.PI / 6 && bend(out1, across) <= Math.PI / 6 && bend(across, in2) <= Math.PI / 6;
          // Smooth peak/valley continuation across an erased marker or small gap.
          const smoothTurn =
            apart <= gap &&
            bend(out1, across) <= Math.PI / 3 &&
            bend(across, in2) <= Math.PI / 3 &&
            bend(out1, in2) <= Math.PI * 0.65 &&
            (acrossErased(end, start) || apart <= gap * 0.55);
          if (!(crossed && apart <= gap) && !smoothTurn && !onLine(end, start)) continue;
          best = { i, j, points: [...first, ...second], apart };
        }
      }
    }
    if (!best) break;
    out[best.i] = toStroke(best.points);
    out.splice(best.j, 1);
  }
  return out;
}

// The whole ink pass. Text rectangles (from OCR) are erased first, then closed
// shapes, then long straight lines; what is left becomes strokes.
export function findInk(gray: Gray, textRects: Rect[]): Ink {
  const { width: w, height: h } = gray;
  const diagonal = Math.hypot(w, h);
  const mask = inkMask(gray);
  // A long line running through a text box is not writing: the reader can box
  // the tick marks on an axis, and the box covers the axis too (seen on a
  // tester's phone: a graph lost its x axis). Only the writing is erased.
  const through = textRects.length ? [straightLines(mask, true).pixels, straightLines(mask, false).pixels] : [];
  eraseRects(mask, textRects, 2);
  for (const line of through) for (let i = 0; i < line.length; i++) if (line[i]) mask.data[i] = 1;

  const contrastOf = (c: Component) => c.pixels.reduce((sum, i) => sum + mask.strength[i]!, 0) / c.pixels.length;
  let strongest = 0;
  const shapes: Shape[] = [];
  const rimWidth = Math.max(4, Math.round(diagonal * 0.008));
  const minHole = Math.max(150, w * h * 0.001);
  for (const c of components(mask)) {
    if (Math.hypot(c.x1 - c.x0, c.y1 - c.y0) < diagonal * 0.06) continue;
    strongest = Math.max(strongest, contrastOf(c));
    const shape = closedShape(c, w);
    if (!shape) continue;
    // Unnamed but with several holes: shapes joined by other ink, which the
    // hole pass below names one by one.
    if (shape.name === "bentuk tertutup" && rims(c, w, rimWidth, minHole).length) continue;
    shapes.push(shape);
    for (const i of c.pixels) mask.data[i] = 0;
  }

  // A hand leaves small gaps where strokes meet (seen on a Galaxy A55: 3 and
  // 4 px at two corners of a parallelogram, at a 1000 px diagonal). Grow the
  // ink to bridge gaps up to 0.8% of the diagonal and look again, but only
  // where that joins separate pieces into a closed shape.
  const bridge = Math.max(2, Math.round(diagonal * 0.004));
  const grown = pass(pass(mask.data, w, h, bridge, true, false), w, h, bridge, false, false);
  const pieces = components(mask).filter((p) => p.pixels.length >= 20);
  const pieceOf = new Int32Array(w * h).fill(-1);
  pieces.forEach((p, k) => p.pixels.forEach((i) => (pieceOf[i] = k)));
  for (const g of components({ data: grown, width: w, height: h })) {
    if (Math.hypot(g.x1 - g.x0, g.y1 - g.y0) < diagonal * 0.06) continue;
    const joined = new Set<number>();
    for (const i of g.pixels) if (pieceOf[i]! >= 0) joined.add(pieceOf[i]!);
    if (joined.size < 2) continue;
    const shape = closedShape(g, w);
    if (!shape) continue;
    // The grown outline sits bridge px outside the ink.
    shapes.push({ ...shape, x: shape.x + bridge, y: shape.y + bridge, w: shape.w - 2 * bridge, h: shape.h - 2 * bridge });
    for (const k of joined) for (const i of pieces[k]!.pixels) mask.data[i] = 0;
  }

  // Shapes joined by other ink, like the boxes of a flowchart joined by
  // arrows, are one piece of ink with several holes. Each hole's rim is a
  // shape of its own, unless the rim runs along a long line: a curve standing
  // on an axis makes a hole too.
  const long = [...straightLines(mask, true).segments, ...straightLines(mask, false).segments].filter(
    (l) => Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) > 0.4 * Math.max(w, h),
  );
  for (const c of components(mask)) {
    if (Math.hypot(c.x1 - c.x0, c.y1 - c.y0) < diagonal * 0.06) continue;
    for (const rim of rims(c, w, rimWidth, minHole)) {
      const touchesLong = rim.pixels.some((i) => {
        const p = { x: i % w, y: Math.floor(i / w) };
        return long.some((l) => distanceToSegment(p, l.a, l.b) <= 4);
      });
      if (touchesLong) continue;
      const shape = closedShape(rim, w);
      if (!shape) continue;
      shapes.push(shape);
      for (const i of rim.pixels) mask.data[i] = 0;
    }
  }

  const horizontal = straightLines(mask, true);
  const vertical = straightLines(mask, false);
  // One axis found but not the other: look again for a leaning, bowed one.
  for (const [missing, found, level] of [[vertical, horizontal, false], [horizontal, vertical, true]] as const) {
    if (missing.segments.length || !found.segments.length) continue;
    const longest = found.segments.reduce((p, q) => (Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) > Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y) ? q : p));
    const line = leaningLine(mask, level, longest, diagonal);
    if (!line) continue;
    missing.segments.push(line.segment);
    for (const i of line.pixels) missing.pixels[i] = 1;
  }
  const taken = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) taken[i] = horizontal.pixels[i]! | vertical.pixels[i]!;
  const around = pass(pass(taken, w, h, 3, true, false), w, h, 3, false, false);
  const rest = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) rest[i] = mask.data[i]! & (around[i]! ^ 1);

  const strokes: Stroke[] = [];
  const markers: Point[] = [];
  for (const c of components({ data: rest, width: w, height: h })) {
    const size = Math.hypot(c.x1 - c.x0, c.y1 - c.y0);
    if (size < diagonal * 0.06 || c.pixels.length < 20) continue;
    // A photographed screen adds moire: stripes and fringes far fainter than
    // the drawing. Measured on a Galaxy A55, moire fringes reach at most 25% of
    // the drawing's contrast, while marker colours on a whiteboard reach 50% or
    // more (green ~55%, red ~80% of black). So drop strokes under 35%, and thin
    // 1-2 px stripes under 60%; a real coloured stroke is still kept.
    const thickness = c.pixels.length / Math.max(c.x1 - c.x0, c.y1 - c.y0, 1);
    const relative = contrastOf(c) / strongest;
    if (relative < 0.35 || (thickness < 2 && relative < 0.6)) continue;
    const stroke = centreLine(c, w, diagonal * 0.02);
    strokes.push(stroke);
    markers.push(...findCurveMarkers(c, stroke, w, diagonal));
  }
  const joined = joinPieces(strokes, [...horizontal.segments, ...vertical.segments], diagonal * 0.1, diagonal * 0.03, textRects);
  // A curve that closes on itself once rejoined is a shape the axes cut
  // through: a circle centred on the origin.
  const open = joined.filter((s) => {
    if (s.straight) return true;
    const a = s.points[0]!;
    const b = s.points.at(-1)!;
    let length = 0;
    for (let i = 1; i < s.points.length; i++) length += Math.hypot(s.points[i]!.x - s.points[i - 1]!.x, s.points[i]!.y - s.points[i - 1]!.y);
    const gap = Math.hypot(a.x - b.x, a.y - b.y);
    if (gap > diagonal * 0.1 || length < gap * 6) return true;
    const points = corners(s.points);
    const round = roundName(s.points, points);
    const name = round ?? nameShape(points);
    if (name === "bentuk tertutup") return true;
    const xs = s.points.map((p) => p.x);
    const ys = s.points.map((p) => p.y);
    const x0 = Math.min(...xs);
    const y0 = Math.min(...ys);
    shapes.push({ x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0, name, outline: round ? s.points : points });
    return false;
  });
  return { width: w, height: h, horizontal: horizontal.segments, vertical: vertical.segments, strokes: open, shapes, markers };
}
