/// <reference types="bun" />
import { expect, test } from "bun:test";
import { SAMPLE_GRAPH, boardCoordinate, boardShape, findPhrase, fitProject, fixCaption, formatCoordinate, formatNumberId, hitTest, isNewBoard, matchSentence, project, rabaNodes, type Board } from "./board";

const view = project(SAMPLE_GRAPH, 1000, 1000);

test("a finger on the curve finds the curve, not the axis below it", () => {
  expect(hitTest(view, 380, 220, 24)?.id).toBe("curve");
});

test("a named point wins over the curve running through it", () => {
  expect(hitTest(view, 510, 140, 24)?.id).toBe("b");
});

test("blank board finds nothing", () => {
  expect(hitTest(view, 510, 600, 24)).toBeNull();
});

test("a sentence naming a part anchors to that part", () => {
  expect(matchSentence(SAMPLE_GRAPH, "Lalu naik sampai puncak di titik B.").element?.id).toBe("b");
  expect(matchSentence(SAMPLE_GRAPH, "Sumbu tegak menunjukkan harga barang.").element?.id).toBe("y");
});

test("bare pointing is reported as pointing, never as a confident match", () => {
  expect(matchSentence(SAMPLE_GRAPH, "Perhatikan bagian ini ya.")).toEqual({ element: null, how: "pointing", phrase: "ini" });
});

test("unrelated talk matches nothing", () => {
  expect(matchSentence(SAMPLE_GRAPH, "Tugas dikumpulkan minggu depan.").how).toBe("none");
});

test("an axis misheard as 'subuh' is corrected, but the word subuh alone is kept", () => {
  // Heard on a Galaxy A55: "lalu liat subuh mendatar itu waktu".
  expect(fixCaption("lalu liat subuh mendatar itu waktu")).toBe("lalu liat sumbu mendatar itu waktu");
  expect(fixCaption("Subuh tegak")).toBe("Sumbu tegak");
  expect(fixCaption("kuliah subuh tadi")).toBe("kuliah subuh tadi");
});

test("the same board read with different text keeps its shape; a new curve changes it", () => {
  const text = (label: string) => ({ id: "t", label, spoken: label, kind: "text" as const, x: 0, y: 0, w: 1, h: 1, keywords: [] });
  const misread = { ...SAMPLE_GRAPH, marks: [...SAMPLE_GRAPH.marks, text("Scroll whee or Space")] };
  expect(boardShape(misread)).toBe(boardShape(SAMPLE_GRAPH));
  const curve = SAMPLE_GRAPH.lines.find((l) => l.role === "curve")!;
  const more = { ...SAMPLE_GRAPH, lines: [...SAMPLE_GRAPH.lines, { ...curve, id: "k2" }] };
  expect(boardShape(more)).not.toBe(boardShape(SAMPLE_GRAPH));
});

test("a match says which words named the part, as heard, so the caption can mark them", () => {
  expect(matchSentence(SAMPLE_GRAPH, "lalu naik sampai titik B").phrase).toBe("titik B");
  expect(matchSentence(SAMPLE_GRAPH, "Lihat Sumbu Y di kiri").phrase).toBe("Sumbu Y");
  expect(matchSentence(SAMPLE_GRAPH, "Tugas dikumpulkan minggu depan.").phrase).toBeUndefined();
});

test("an unsure label does not change the board's shape, so re-reads do not loop", () => {
  const unsure = { id: "u", label: "h4rg?", spoken: "Tulisan tidak terbaca", kind: "text" as const, x: 0, y: 0, w: 1, h: 1, keywords: [], uncertain: true };
  expect(boardShape({ ...SAMPLE_GRAPH, marks: [...SAMPLE_GRAPH.marks, unsure] })).toBe(boardShape(SAMPLE_GRAPH));
});

test("a pointing word is found as a whole word only", () => {
  expect(matchSentence(SAMPLE_GRAPH, "yang lainnya nanti, perhatikan ini").phrase).toBe("ini");
});

test("the native canvas gets axes, then curves, then labels left to right", () => {
  const nodes = rabaNodes(project(SAMPLE_GRAPH, 360, 360));
  // TalkBack's swipe order; labels last so they sit on top of the curve.
  expect(nodes.map((n) => n.id)).toEqual(["x", "y", "curve", "a", "b", "c"]);
  expect(nodes.find((n) => n.id === "b")).toMatchObject({ kind: "mark", label: "Titik B, harga 9, ini puncaknya" });
  const curve = nodes.find((n) => n.id === "curve")!;
  expect(curve).toMatchObject({ kind: "line", role: "curve", label: "Kurva harga" });
  // Points go across flattened (x0, y0, x1, y1, …) in the view's dp.
  expect(curve.points!.length).toBe(SAMPLE_GRAPH.lines[2]!.points.length * 2);
  expect(curve.points!.slice(0, 2)).toEqual([(120 / 1000) * 360, (860 / 1000) * 360]);
});

test("a board the student put off with Nanti is not offered again; a new drawing is", () => {
  const known = boardShape(SAMPLE_GRAPH);
  const curve = SAMPLE_GRAPH.lines.find((l) => l.role === "curve")!;
  const twoCurves = boardShape({ ...SAMPLE_GRAPH, lines: [...SAMPLE_GRAPH.lines, { ...curve, id: "k2" }] });
  expect(isNewBoard(twoCurves, known, new Set())).toBe(true);
  expect(isNewBoard(twoCurves, known, new Set([twoCurves]))).toBe(false);
  expect(isNewBoard(known, known, new Set())).toBe(false);
  expect(isNewBoard("", known, new Set())).toBe(false);
});

test("the caption marks the phrase as a whole word, not inside another word", () => {
  expect(findPhrase("Kini perhatikan bagian ini", "ini")).toBe(23);
  expect(findPhrase("lalu naik sampai titik B", "titik B")).toBe(17);
  expect(findPhrase("tidak ada", "ini")).toBe(-1);
});

test("a name split by punctuation in the caption is still found and marked", () => {
  const match = matchSentence(SAMPLE_GRAPH, "lalu naik sampai titik, B");
  expect(match.phrase).toBe("titik, B");
  expect(findPhrase("lalu naik sampai titik, B", match.phrase!)).toBe(17);
});

test("calibrated coordinates format cleanly in Indonesian and map back through fitProject", () => {
  const calibration = {
    x: { ax: 200, ay: 700, ux: 1, uy: 0, slope: 0.01, intercept: 0, decimals: 1 },
    y: { ax: 200, ay: 700, ux: 0, uy: -1, slope: 0.001, intercept: 0, decimals: 2 },
  };
  expect(formatNumberId(0.2, 2)).toBe("0,2");
  expect(formatNumberId(-0.0000001, 2)).toBe("0");
  expect(boardCoordinate(calibration, 450, 450)).toEqual({ x: 2.5, y: 0.25 });
  expect(formatCoordinate(calibration, 450, 450)).toBe("x = 2,5, y = 0,25");
  expect(formatCoordinate(calibration, 450, 450, true)).toBe("x ≈ 2,5 · y ≈ 0,25");

  // A small drawing occupying the middle 30% of the photo zooms to fill the Raba canvas,
  // and toBoard maps screen coordinates back to the original 0-1000 board space.
  const small: Board = {
    ...SAMPLE_GRAPH,
    lines: [
      { id: "x", label: "Sumbu x", role: "axis", points: [{ x: 350, y: 600 }, { x: 650, y: 600 }], keywords: [] },
      { id: "y", label: "Sumbu y", role: "axis", points: [{ x: 350, y: 600 }, { x: 350, y: 350 }], keywords: [] },
    ],
    marks: [{ id: "p1", label: "P1", spoken: "Titik 1", kind: "point", x: 500, y: 450, w: 30, h: 30, keywords: [] }],
  };
  const fitted = fitProject(small, 400, 400);
  const p1 = fitted.marks[0]!;
  const back = fitted.toBoard(p1.x, p1.y);
  expect(back.x).toBeCloseTo(500, 1);
  expect(back.y).toBeCloseTo(450, 1);
  // The axis now spans most of the 400 px width instead of staying cramped at 120 px.
  const xLine = fitted.lines[0]!;
  expect(xLine.points[1]!.x - xLine.points[0]!.x).toBeGreaterThan(250);
});

test("piecewise-linear ticks calibrate non-uniform hand-drawn scales (0.1, 0.2, 0.5) exactly at every tick", () => {
  const cal = {
    y: {
      ax: 100,
      ay: 900,
      ux: 0,
      uy: -1,
      slope: 0.0005,
      intercept: 0,
      decimals: 2,
      ticks: [
        { pos: 0, value: 0, label: "0", point: { x: 100, y: 900 } },
        { pos: 200, value: 0.1, label: "0,1", point: { x: 100, y: 700 } },
        { pos: 400, value: 0.2, label: "0,2", point: { x: 100, y: 500 } },
        { pos: 600, value: 0.5, label: "0,5", point: { x: 100, y: 300 } },
      ],
    },
  };
  expect(boardCoordinate(cal, 100, 700)?.y).toBeCloseTo(0.1, 5);
  expect(boardCoordinate(cal, 100, 500)?.y).toBeCloseTo(0.2, 5);
  expect(boardCoordinate(cal, 100, 300)?.y).toBeCloseTo(0.5, 5);
  // Halfway between 0.2 (y=500) and 0.5 (y=300) is 0.35.
  expect(boardCoordinate(cal, 100, 400)?.y).toBeCloseTo(0.35, 5);
});
