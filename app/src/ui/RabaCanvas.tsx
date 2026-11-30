// The board drawn from what the phone read: calibrated grid & axis ticks,
// smooth native Bezier curves with a blue glow, labelled points, unsure labels
// as amber dashed boxes, and the teal point under the finger. Matches the
// Figma "RabaCanvas" component.
// A newly read board draws itself: the lines trace in, then the labels fade
// in, so a sighted helper sees the phone has read it. Visual only; TalkBack
// reads the native layer above.

import { memo, useEffect, type ComponentProps } from "react";
import { View } from "react-native";
import Animated, { interpolate, useAnimatedProps, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import Svg, { Circle, G, Line, Path, Polygon, Polyline, Rect, Text as SvgText } from "react-native-svg";
import type { AxisScale, Board, BoardElement, Point, View as BoardView } from "../lib/board";
import { easeOut, useLessMotion } from "./motion";
import { font, t } from "./theme";

const AnimatedPolyline = Animated.createAnimatedComponent(Polyline);
const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedG = Animated.createAnimatedComponent(G);
const DRAW_MS = 700; // the board's one big moment; labels finish by the end

const pts = (points: Point[]) => points.map((p) => `${p.x},${p.y}`).join(" ");
// Keeps a box of the given half size inside 0..max, with a small margin.
const inside = (v: number, half: number, max: number) => Math.min(Math.max(v, half + 6), max - half - 6);
const length = (points: Point[]) => Math.max(1, points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y), 0));

// Converts a polyline into a silky Catmull-Rom cubic Bezier SVG path so
// hand-drawn curves render as clean native vector strokes.
function smoothSvgPath(points: Point[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  if (points.length === 2) {
    return `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)} L ${points[1]!.x.toFixed(1)} ${points[1]!.y.toFixed(1)}`;
  }
  const segs: string[] = [`M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    segs.push(`C ${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`);
  }
  return segs.join(" ");
}

// A polyline that traces in as the drawing progresses from 0 to 1.
function DrawnLine({ points, drawn, ...rest }: { points: Point[]; drawn: SharedValue<number> } & Omit<ComponentProps<typeof Polyline>, "points">) {
  const len = length(points);
  const props = useAnimatedProps(() => ({ strokeDashoffset: len * (1 - drawn.get()) }));
  return <AnimatedPolyline points={pts(points)} strokeDasharray={[len, len]} animatedProps={props} {...rest} />;
}

// A smooth cubic Bezier curve that traces in from 0 to 1.
function DrawnCurve({ points, drawn, ...rest }: { points: Point[]; drawn: SharedValue<number> } & Omit<ComponentProps<typeof Path>, "d">) {
  const len = length(points) * 1.08;
  const d = smoothSvgPath(points);
  const props = useAnimatedProps(() => ({ strokeDashoffset: len * (1 - drawn.get()) }));
  return <AnimatedPath d={d} strokeDasharray={[len, len]} animatedProps={props} {...rest} />;
}

// Small vector arrowhead at the positive end of an axis line.
function axisArrowPath(from: Point, to: Point, size = 7): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const d = Math.hypot(dx, dy);
  if (d < 16) return "";
  const ux = dx / d;
  const uy = dy / d;
  const lx = to.x - ux * size - uy * (size * 0.55);
  const ly = to.y - uy * size + ux * (size * 0.55);
  const rx = to.x - ux * size + uy * (size * 0.55);
  const ry = to.y - uy * size - ux * (size * 0.55);
  return `M ${lx.toFixed(1)} ${ly.toFixed(1)} L ${to.x.toFixed(1)} ${to.y.toFixed(1)} L ${rx.toFixed(1)} ${ry.toFixed(1)}`;
}

type CanvasView = BoardView & { toView?: (bx: number, by: number) => Point };

// Memoised: the drawing only changes with the board, not with the finger.
// board: drawing in follows a new board only, not a new size of the same one.
export const RabaCanvas = memo(function RabaCanvas(props: { board: Board; view: CanvasView; width: number; height: number; finger?: Point | null; ring?: BoardElement | null }) {
  const { board, view, width, height, finger, ring } = props;
  const less = useLessMotion();
  const drawn = useSharedValue(less ? 1 : 0);
  useEffect(() => {
    if (less) return drawn.set(1);
    drawn.set(0);
    drawn.set(withTiming(1, { duration: DRAW_MS, easing: easeOut }));
  }, [board, less, drawn]);
  const labels = useAnimatedProps(() => ({ opacity: interpolate(drawn.get(), [0.45, 1], [0, 1], "clamp") }));

  const toScreen = (p: Point): Point => (view.toView ? view.toView(p.x, p.y) : { x: (p.x / 1000) * width, y: (p.y / 1000) * height });

  const step = Math.max(28, Math.round(width / 9));
  const cols = Math.ceil(width / step);
  const rows = Math.ceil(height / step);

  // Calibrated tick positions on screen (for native tick marks & subtle guide lines).
  const projectTicks = (scale?: AxisScale) =>
    (scale?.ticks ?? [])
      .filter((tk) => tk.label !== "0" || (scale?.ticks?.length ?? 0) <= 2)
      .map((tk) => ({ ...tk, screen: toScreen(tk.point) }));
  const xTicks = projectTicks(board.calibration?.x);
  const yTicks = projectTicks(board.calibration?.y);

  // Greedy de-overlapping for label pill boxes so scale/point badges never collide.
  const placedBoxes: { x: number; y: number; w: number; h: number }[] = [];
  const placeBadge = (cx: number, cy: number, w: number, h: number) => {
    let x = inside(cx, w / 2, width);
    let y = inside(cy, h / 2, height);
    const overlaps = (ax: number, ay: number) =>
      placedBoxes.some((b) => Math.abs(ax - b.x) < (w + b.w) / 2 + 2 && Math.abs(ay - b.y) < (h + b.h) / 2 + 2);
    if (overlaps(x, y)) {
      for (const dy of [-26, 26, -42, 42]) {
        const ny = inside(cy + dy, h / 2, height);
        if (!overlaps(x, ny)) {
          y = ny;
          break;
        }
      }
    }
    placedBoxes.push({ x, y, w, h });
    return { x, y };
  };

  return (
    <Svg width={width} height={height}>
      {/* Background reference grid */}
      <G>
        {Array.from({ length: cols }, (_, i) => (
          <Line key={`c${i}`} x1={(i + 0.5) * step} y1={0} x2={(i + 0.5) * step} y2={height} stroke={t.graphGrid} strokeWidth={1} />
        ))}
        {Array.from({ length: rows }, (_, i) => (
          <Line key={`r${i}`} x1={0} y1={(i + 0.5) * step} x2={width} y2={(i + 0.5) * step} stroke={t.graphGrid} strokeWidth={1} />
        ))}
      </G>

      {/* Subtle calibrated tick guide lines & crisp axis ticks */}
      {xTicks.length || yTicks.length ? (
        <AnimatedG animatedProps={labels}>
          {xTicks.map((tk, i) => (
            <G key={`xt${i}`}>
              <Line x1={tk.screen.x} y1={0} x2={tk.screen.x} y2={height} stroke={t.graphAxis} strokeOpacity={0.1} strokeWidth={1} strokeDasharray="3 4" />
              <Line x1={tk.screen.x} y1={tk.screen.y - 4.5} x2={tk.screen.x} y2={tk.screen.y + 4.5} stroke={t.graphAxis} strokeWidth={2} strokeLinecap="round" />
            </G>
          ))}
          {yTicks.map((tk, i) => (
            <G key={`yt${i}`}>
              <Line x1={0} y1={tk.screen.y} x2={width} y2={tk.screen.y} stroke={t.graphAxis} strokeOpacity={0.1} strokeWidth={1} strokeDasharray="3 4" />
              <Line x1={tk.screen.x - 4.5} y1={tk.screen.y} x2={tk.screen.x + 4.5} y2={tk.screen.y} stroke={t.graphAxis} strokeWidth={2} strokeLinecap="round" />
            </G>
          ))}
        </AnimatedG>
      ) : null}

      {view.lines.map((line) => {
        const p = line.points;
        const on = ring?.id === line.source.id;
        if (line.source.role === "axis") {
          const isX = line.source.id === "x";
          const a = p[0];
          const b = p[p.length - 1];
          // Positive direction tip: rightmost for x-axis, topmost for y-axis.
          const [tail, tip] = a && b ? (isX ? (a.x <= b.x ? [a, b] : [b, a]) : a.y >= b.y ? [a, b] : [b, a]) : [null, null];
          const arrow = tail && tip ? axisArrowPath(tail, tip) : "";
          return (
            <G key={line.source.id}>
              <DrawnLine points={p} drawn={drawn} fill="none" stroke={on ? t.point : t.graphAxis} strokeWidth={on ? 4 : 2.5} strokeLinecap="round" strokeLinejoin="round" />
              {arrow ? <AnimatedG animatedProps={labels}><Path d={arrow} fill="none" stroke={on ? t.point : t.graphAxis} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" /></AnimatedG> : null}
            </G>
          );
        }
        if (line.source.role === "curve") {
          return (
            <G key={line.source.id}>
              <DrawnCurve points={p} drawn={drawn} fill="none" stroke={on ? "rgba(20,184,166,0.35)" : t.graphGlow} strokeWidth={14} strokeLinecap="round" strokeLinejoin="round" />
              <DrawnCurve points={p} drawn={drawn} fill="none" stroke={on ? t.point : t.graphCurve} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />
            </G>
          );
        }
        return (
          <G key={line.source.id}>
            <DrawnLine points={p} drawn={drawn} fill="none" stroke={on ? "rgba(20,184,166,0.35)" : t.graphGlow} strokeWidth={14} strokeLinecap="round" strokeLinejoin="round" />
            <DrawnLine points={p} drawn={drawn} fill="none" stroke={on ? t.point : t.graphCurve} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />
          </G>
        );
      })}

      <AnimatedG animatedProps={labels}>
        {view.marks.map((mark) => {
          const m = mark.source;
          if (mark.outline) return <Polygon key={m.id} points={pts(mark.outline)} fill="none" stroke={t.graphCurve} strokeWidth={3} strokeLinejoin="round" />;
          if (m.uncertain) {
            const w = Math.max(34, Math.min(mark.w, 120));
            const { x, y } = placeBadge(mark.x, mark.y, w, 26);
            return (
              <G key={m.id}>
                <Rect x={x - w / 2} y={y - 13} width={w} height={26} rx={7} fill="rgba(245,158,11,0.16)" stroke={t.warn} strokeWidth={1.5} strokeDasharray="4 3" />
                <SvgText x={x} y={y + 5.5} fill={t.warnText} fontSize={16} fontWeight="700" fontFamily={font.read} textAnchor="middle">
                  ?
                </SvgText>
              </G>
            );
          }
          const label = m.label.length > 14 ? `${m.label.slice(0, 13)}…` : m.label;
          const w = Math.max(28, label.length * 9 + 14);
          const point = m.kind === "point";
          const isExtremum = point && m.keywords.some((k) => k === "puncak" || k === "maksimum" || k === "lembah" || k === "minimum");
          const isSelected = ring?.id === m.id;
          // A point's label sits above it, or below it when the top edge is too close.
          const preferredY = point ? (mark.y - 38 < 6 ? mark.y + 26 : mark.y - 26) : mark.y;
          const { x: lx, y: ly } = placeBadge(mark.x, preferredY, w, 24);
          return (
            <G key={m.id}>
              {point ? (
                <G>
                  {isSelected || isExtremum ? <Circle cx={mark.x} cy={mark.y} r={isSelected ? 12 : 9} fill={t.point} fillOpacity={isSelected ? 0.24 : 0.14} /> : null}
                  <Circle cx={mark.x} cy={mark.y} r={5.5} fill={isSelected ? t.point : t.text1} stroke={t.recess} strokeWidth={2} />
                </G>
              ) : null}
              <Rect
                x={lx - w / 2}
                y={ly - 12}
                width={w}
                height={24}
                rx={7}
                fill={t.labelBg}
                stroke={isSelected || isExtremum ? t.point : t.labelRing}
                strokeWidth={isSelected ? 2 : isExtremum ? 1.5 : 1}
              />
              <SvgText x={lx} y={ly + 5} fill={t.text1} fontSize={15} fontWeight="700" fontFamily={font.read} textAnchor="middle">
                {label}
              </SvgText>
            </G>
          );
        })}
      </AnimatedG>

      {finger ? (
        <G>
          <Circle cx={finger.x} cy={finger.y} r={30} fill={t.point} fillOpacity={0.08} />
          <Circle cx={finger.x} cy={finger.y} r={20} fill="none" stroke={t.point} strokeOpacity={0.45} strokeWidth={1.5} />
          <Circle cx={finger.x} cy={finger.y} r={9} fill={t.point} stroke="#FFFFFF" strokeWidth={3.5} />
        </G>
      ) : null}
    </Svg>
  );
});

// The teal point under the finger, drawn on its own small layer.
export function FingerPoint({ finger, width, height }: { finger: Point | null; width: number; height: number }) {
  if (!finger) return null;
  return (
    <View style={{ position: "absolute", left: 0, top: 0, width, height }} pointerEvents="none">
      <Svg width={width} height={height}>
        <Circle cx={finger.x} cy={finger.y} r={30} fill={t.point} fillOpacity={0.08} />
        <Circle cx={finger.x} cy={finger.y} r={20} fill="none" stroke={t.point} strokeOpacity={0.45} strokeWidth={1.5} />
        <Circle cx={finger.x} cy={finger.y} r={9} fill={t.point} stroke="#FFFFFF" strokeWidth={3.5} />
      </Svg>
    </View>
  );
}
