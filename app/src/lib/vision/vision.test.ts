/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { boardCoordinate, type Point } from "../board";
import { findInk, type Gray } from "./ink";
import { buildBoard, fixScales, looksLikeText, splitNumbers, SURE, trend, unreadMarks, withCloserLook, type Text } from "./scene";

const W = 400;
const H = 300;

// A light board with dark marker strokes, 3 px thick, plus a little noise.
function board(draw: (stroke: (points: Point[]) => void) => void, light = 225, ink = 50): Gray {
  const data = new Uint8Array(W * H);
  let seed = 7;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = light + ((seed % 9) - 4);
  }
  const dot = (cx: number, cy: number) => {
    for (let y = Math.floor(cy - 2); y <= cy + 2; y++)
      for (let x = Math.floor(cx - 2); x <= cx + 2; x++)
        if (x >= 0 && y >= 0 && x < W && y < H && (x - cx) ** 2 + (y - cy) ** 2 <= 2.25) data[y * W + x] = ink;
  };
  draw((points) => {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2);
      for (let s = 0; s <= steps; s++) dot(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps);
    }
  });
  return { data, width: W, height: H };
}

// Axes meeting at (40, 260), with a slight hand tilt, and a parabola above them.
const parabola = Array.from({ length: 60 }, (_, i) => {
  const x = 80 + i * 4;
  return { x, y: 240 - (180 * (1 - ((x - 198) / 118) ** 2)) };
});
const drawGraph = (stroke: (points: Point[]) => void, at = (p: Point) => p) => {
  stroke([{ x: 40, y: 260 }, { x: 380, y: 263 }].map(at));
  stroke([{ x: 40, y: 260 }, { x: 43, y: 20 }].map(at));
  stroke(parabola.map(at));
};
const graph = board((stroke) => drawGraph(stroke));

describe("findInk", () => {
  test("finds both hand-drawn axes as straight lines", () => {
    const ink = findInk(graph, []);
    expect(ink.horizontal).toHaveLength(1);
    expect(ink.vertical).toHaveLength(1);
    const x = ink.horizontal[0]!;
    expect(Math.min(x.a.x, x.b.x)).toBeLessThan(50);
    expect(Math.max(x.a.x, x.b.x)).toBeGreaterThan(370);
  });

  test("traces the curve along the real ink", () => {
    const ink = findInk(graph, []);
    const curves = ink.strokes.filter((s) => !s.straight);
    expect(curves).toHaveLength(1);
    for (const p of curves[0]!.points) {
      const nearest = Math.min(...parabola.map((q) => Math.hypot(p.x - q.x, p.y - q.y)));
      expect(nearest).toBeLessThan(6);
    }
  });

  test("a parabola cut at its peak by an erased X marker rejoins into one continuous curve", () => {
    const peakMarker = { x: 188, y: 50, w: 20, h: 20 };
    const ink = findInk(graph, [peakMarker]);
    expect(ink.strokes.filter((s) => !s.straight)).toHaveLength(1);
  });

  test("cross (X) markers drawn directly on a curve are detected as curve markers", () => {
    const cross = (cx: number, cy: number, r = 9) => [
      [{ x: cx - r, y: cy - r }, { x: cx + r, y: cy + r }],
      [{ x: cx - r, y: cy + r }, { x: cx + r, y: cy - r }],
    ];
    const marked = board((stroke) => {
      drawGraph(stroke);
      for (const seg of [...cross(120, 138), ...cross(198, 60), ...cross(276, 138)]) stroke(seg);
    });
    const ink = findInk(marked, []);
    expect(ink.strokes.filter((s) => !s.straight)).toHaveLength(1);
    expect(ink.markers?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  test("a closed rectangle is a box, not a stroke", () => {
    const ink = findInk(
      board((stroke) => stroke([{ x: 100, y: 100 }, { x: 220, y: 100 }, { x: 220, y: 170 }, { x: 100, y: 170 }, { x: 100, y: 100 }])),
      [],
    );
    expect(ink.shapes).toMatchObject([{ name: "persegi panjang" }]);
    expect(ink.strokes).toHaveLength(0);
  });

  test("a curve resting on the x axis stays a curve, not a box", () => {
    const resting = parabola.map((p) => ({ x: p.x, y: p.y + 20 }));
    const ink = findInk(
      board((stroke) => {
        stroke([{ x: 40, y: 260 }, { x: 380, y: 260 }]);
        stroke([{ x: 40, y: 260 }, { x: 40, y: 20 }]);
        stroke(resting);
      }),
      [],
    );
    expect(ink.shapes).toHaveLength(0);
    expect(ink.strokes.filter((s) => !s.straight)).toHaveLength(1);
  });

  test("a blackboard (light chalk on dark) reads the same as a whiteboard", () => {
    const chalk = board((stroke) => stroke(parabola), 40, 220);
    expect(findInk(chalk, []).strokes.filter((s) => !s.straight)).toHaveLength(1);
  });

  test("a board with a dark room around it reads only the board", () => {
    // The board is a quarter of the view, so the picture is dark on average,
    // and the board's edge against the room is a long sharp line.
    const seen = board((stroke) => drawGraph(stroke, (p) => ({ x: 100 + p.x / 2, y: 70 + p.y / 2 })));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < 95 || x > 300 || y < 65 || y > 210) seen.data[y * W + x] = 35;
    expect(buildBoard(findInk(seen, []), []).summary).toStartWith("Grafik. Ada dua sumbu, satu kurva.");
  });

  test("light ink on a mid-grey board, like a dark-mode drawing app, is the ink", () => {
    const screen = board((stroke) => drawGraph(stroke), 115, 235);
    expect(buildBoard(findInk(screen, []), []).summary).toStartWith("Grafik. Ada dua sumbu, satu kurva.");
  });

  test("ink inside a text rectangle is not traced", () => {
    const ink = findInk(graph, [{ x: 70, y: 40, w: 260, h: 215 }]);
    expect(ink.strokes).toHaveLength(0);
  });

  test("an axis whose tick marks were read as text is still an axis", () => {
    // Seen on a tester's phone: the reader boxed the ticks "+ + + +", and the
    // box covered most of the x axis, so the graph lost its x axis.
    const ticked = board((stroke) => {
      drawGraph(stroke);
      for (const x of [100, 160, 220, 280, 340]) stroke([{ x, y: 252 }, { x, y: 270 }]);
    });
    const ticks = { x: 80, y: 247, w: 280, h: 28 };
    const numbers = { x: 90, y: 278, w: 260, h: 16 };
    const ink = findInk(ticked, [ticks, numbers]);
    expect(ink.horizontal).toHaveLength(1);
    const x = ink.horizontal[0]!;
    expect(Math.min(x.a.x, x.b.x)).toBeLessThan(50);
    expect(Math.max(x.a.x, x.b.x)).toBeGreaterThan(370);
    expect(buildBoard(ink, []).summary).toStartWith("Grafik. Ada dua sumbu, satu kurva.");
  });

  describe("a freehand y axis", () => {
    // A tester's paper graph: the y axis leans and bows, and a curve rises
    // from the corner. It was read as one curve plus a line, not a graph.
    const yAxis = (bow: number, bottom = 262) =>
      Array.from({ length: 23 }, (_, i) => {
        const t = i / 22;
        return { x: 60 + 18 * t + bow * Math.sin(Math.PI * t), y: 40 + (bottom - 40) * t };
      });
    const rising = Array.from({ length: 40 }, (_, i) => {
      const x = 78 + i * 7;
      return { x, y: 262 - 190 * (1 - (1 - (x - 78) / 273) ** 2) };
    });
    const xAxis = [{ x: 50, y: 262 }, { x: 380, y: 260 }];

    test("leaning and bowed, is still an axis", () => {
      for (const bow of [0, 3, 6]) {
        const paper = board((stroke) => [xAxis, yAxis(bow), rising].forEach(stroke));
        expect(buildBoard(findInk(paper, []), []).summary).toStartWith("Grafik. Ada dua sumbu, satu kurva.");
      }
    });

    test("one that stops well short of the x axis is not an axis", () => {
      const paper = board((stroke) => [xAxis, yAxis(6, 190)].forEach(stroke));
      expect(buildBoard(findInk(paper, []), []).kind).not.toBe("graph");
    });
  });

  test("a blank board finds nothing", () => {
    const ink = findInk(board(() => {}), []);
    expect(ink.horizontal.length + ink.vertical.length + ink.strokes.length + ink.shapes.length).toBe(0);
  });
});

describe("buildBoard", () => {
  const texts: Text[] = [
    { text: "B", confidence: 0.95, rect: { x: 192, y: 42, w: 12, h: 14 } },
    { text: "waktu", confidence: 0.9, rect: { x: 350, y: 268, w: 40, h: 14 } },
    { text: "h4rg?", confidence: 0.3, rect: { x: 5, y: 5, w: 30, h: 12 } },
  ];
  const result = buildBoard(findInk(graph, texts.map((t) => t.rect)), texts);

  test("a graph gets two axes, the x axis named by the text at its far end", () => {
    expect(result.kind).toBe("graph");
    const axes = result.lines.filter((l) => l.role === "axis");
    expect(axes.map((a) => a.label)).toEqual(["Sumbu mendatar, waktu", "Sumbu tegak"]);
  });

  test("the curve says which way it goes", () => {
    expect(result.lines.find((l) => l.role === "curve")?.label).toBe("Kurva, naik lalu turun");
  });

  const at = (text: string, x: number, y: number): Text => ({ text, confidence: 0.9, rect: { x, y, w: 14, h: 14 } });
  test("words are read left to right, line by line, whatever order the reader gave", () => {
    const words = [at("Bab", 250, 10), at("Judul", 150, 12)];
    expect(buildBoard(findInk(graph, words.map((t) => t.rect)), words).summary).toEndWith("Tulisan terbaca: Judul, Bab.");
  });

  test("an axis's scale is spoken in full, smallest first, a number the reader missed filled in", () => {
    // Seen on a Galaxy A55: numbers under an axis spoken as "10, 2, 4, 6, 8";
    // and on a tester's graph, a scale's "-1" crossed by the line never read.
    const scale = [at("10", 300, 272), at("2", 100, 270), at("6", 200, 273), at("4", 150, 271), at("Judul", 150, 10)];
    const board = buildBoard(findInk(graph, scale.map((t) => t.rect)), scale);
    expect(board.summary).toEndWith("Skala sumbu mendatar: 2, 4, 6, 8, 10. Tulisan terbaca: Judul.");
    expect(board.lines.find((l) => l.id === "x")?.label).toBe("Sumbu mendatar, skala 2 sampai 10");
  });

  test("a number at the end of an axis is a scale value, not the axis name", () => {
    const end = [at("10", 360, 280), at("8", 300, 285)];
    const board = buildBoard(findInk(graph, end.map((t) => t.rect)), end);
    expect(board.lines.find((l) => l.id === "x")?.label).toBe("Sumbu mendatar, skala 8 sampai 10");
    expect(board.summary).toEndWith("Skala sumbu mendatar: 8, 10.");
  });

  test("a scale number beside the curve stays a number, not a named point", () => {
    const scale = [at("2", 73, 261), at("4", 150, 261)];
    const board = buildBoard(findInk(graph, scale.map((t) => t.rect)), scale);
    expect(board.marks.find((m) => m.label === "2")?.kind).toBe("text");
  });

  test("a short label beside the curve becomes a named point", () => {
    expect(result.marks.find((m) => m.label === "B")).toMatchObject({ kind: "point", spoken: "Titik B" });
  });

  test("a calibrated graph reports peak coordinates and plotted X-marker coordinates in its summary", () => {
    const calibratedTexts: Text[] = [
      at("1", 110, 272),
      at("2", 180, 272),
      at("3", 250, 272),
      at("4", 320, 272),
      at("0.1", 10, 215),
      at("0.2", 10, 175),
      at("0.5", 10, 55),
      { text: "X", confidence: 0.85, rect: { x: 192, y: 54, w: 12, h: 12 } },
    ];
    const board = buildBoard(findInk(graph, calibratedTexts.map((t) => t.rect)), calibratedTexts);
    expect(board.calibration?.x).toBeDefined();
    expect(board.calibration?.y).toBeDefined();
    const peakPoint = board.marks.find((m) => m.kind === "point");
    expect(peakPoint?.label).toBe("P1");
    expect(peakPoint?.spoken).toContain("puncak kurva");
    expect(peakPoint?.spoken).toContain("x =");
    expect(peakPoint?.spoken).toContain("y =");
    expect(board.summary).toContain("puncak di sekitar");
    expect(board.summary).toContain("titik pada kurva");
    const coord = boardCoordinate(board.calibration, peakPoint!.x, peakPoint!.y);
    expect(coord?.x).toBeGreaterThan(1.8);
    expect(coord?.x).toBeLessThan(2.6);
    expect(coord?.y).toBeGreaterThan(0.4);
  });

  test("an unsure reading is never spoken as fact", () => {
    const unsure = result.marks.find((m) => m.label === "h4rg?");
    expect(unsure?.spoken).toBe("Tulisan tidak terbaca");
    expect(unsure?.keywords).toEqual([]);
    // Flagged as data, so the canvas never has to compare spoken strings.
    expect(unsure?.uncertain).toBe(true);
    expect(result.marks.find((m) => m.label === "B")?.uncertain).toBeFalsy();
    expect(result.uncertain).toBe("Ada satu tulisan yang tidak terbaca dengan yakin.");
  });

  test("the summary spells out counts in Indonesian", () => {
    expect(result.summary).toContain("Ada dua sumbu, satu kurva.");
  });

  test("every word read clearly is in the summary, an axis name too", () => {
    expect(result.summary).toEndWith("Tulisan terbaca: waktu, B.");
    // and is drawn where it was read, for testers
    expect(result.labels).toEqual([{ text: "waktu", x: 925, y: 917, w: 100, h: 47 }]);
  });

  test("coordinates are 0-1000 of the image", () => {
    for (const p of result.lines.flatMap((l) => l.points)) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(1000);
    }
  });
});

test("trend ignores wobble smaller than the step", () => {
  const wobble = [0, 1, 0, 1, 0].map((y, i) => ({ x: i * 10, y: 100 + y }));
  expect(trend(wobble, 5)).toBe("datar");
  expect(trend([{ x: 0, y: 100 }, { x: 10, y: 50 }, { x: 20, y: 90 }], 5)).toBe("naik lalu turun");
});

test("trend follows the stroke, so a hand-drawn arm that curls back keeps its direction", () => {
  // A tester's cubic, traced from its top arm (which bends back left) down to
  // its bottom arm (which hooks right): it rises all the way.
  const cubic = [[654, 285], [656, 318], [657, 340], [659, 362], [654, 384], [645, 405], [632, 426], [617, 447], [567, 474], [427, 492], [381, 519], [360, 537], [337, 556], [321, 577], [311, 598], [305, 621], [333, 661]];
  expect(trend(cubic.map(([x, y]) => ({ x: x!, y: y! })), 20)).toBe("naik");
});

describe("withCloserLook", () => {
  const read = (text: string, x: number, y: number, h = 18): Text => ({ text, confidence: 0.95, rect: { x, y, w: 14, h } });
  const words = (texts: Text[]) => texts.map((t) => t.text).sort();

  test("adds what the first read missed and keeps the first reading of the rest", () => {
    // The closer look reads the same "2" a little to the side, and finds the "1".
    expect(words(withCloserLook([read("2", 100, 50)], [read("2", 104, 49), read("1", 60, 50)]))).toEqual(["1", "2"]);
  });

  test("takes the closer reading where it split one first reading in two", () => {
    expect(words(withCloserLook([read("3", 100, 50, 40)], [read("3", 100, 50), read("2", 100, 72)]))).toEqual(["2", "3"]);
  });
});

describe("fixScales", () => {
  // A + with the origin at (200, 150) and a step every 40 px: x numbers below
  // the x axis, y numbers left of the y axis, as a tester wrote them.
  const axes = [{ a: { x: 20, y: 150 }, b: { x: 380, y: 150 } }, { a: { x: 200, y: 280 }, b: { x: 200, y: 20 } }];
  const paper: Gray = { data: new Uint8Array(W * H), width: W, height: H };
  const onX = (text: string, v: number): Text => ({ text, confidence: 0.9, rect: { x: 193 + v * 40, y: 160, w: 14, h: 14 } });
  const onY = (text: string, v: number): Text => ({ text, confidence: 0.9, rect: { x: 178, y: 143 - v * 40, w: 14, h: 14 } });
  const read = (texts: Text[], unread: Parameters<typeof fixScales>[3] = []) => fixScales(axes, texts, paper, unread).map((t) => t.text);

  test("a number that breaks the order where its negative fits gets its minus back", () => {
    expect(read([onY("2", 2), onY("1", 1), onY("-1", -1), onY("2", -2)])).toEqual(["2", "1", "-1", "-2"]);
  });

  test("a letter between two numbers is the digit the scale puts there, a name past the end stays", () => {
    expect(read([onX("1", 1), onX("a", 2), onX("3", 3), onX("x", 4)])).toEqual(["1", "2", "3", "x"]);
    // The order proves it, however unsure the reader was of the letter.
    expect(fixScales(axes, [onX("1", 1), { ...onX("C", 2), confidence: 0.3 }, onX("3", 3)], paper)[1]!.confidence).toBeGreaterThanOrEqual(SURE);
  });

  test("a low-confidence garble between numbers and an OCR-confused end digit (9 for 4) are repaired", () => {
    expect(read([onX("1", 1), { ...onX("?", 2), confidence: 0.35 }, onX("3", 3), onX("9", 4)])).toEqual(["1", "2", "3", "4"]);
  });

  test("a round letter by the origin of two scales through zero is 0", () => {
    const origin: Text = { text: "a", confidence: 0.9, rect: { x: 203, y: 128, w: 14, h: 14 } };
    expect(read([onX("-1", -1), onX("1", 1), onX("2", 2), onY("-1", -1), onY("1", 1), onY("2", 2), origin]).at(-1)).toBe("0");
  });

  test("an unread mark one step past the end is the next number, if its minus agrees", () => {
    const scale = [onY("2", 2), onY("1", 1), onY("-1", -1)];
    const mark = (minus: boolean) => ({ rect: onY("", -2).rect, guess: null, minus });
    expect(read(scale, [mark(true)])).toEqual(["2", "1", "-1", "-2"]);
    expect(read(scale, [mark(false)])).toEqual(["2", "1", "-1"]);
  });

  test("unread ink where the steps put a missing number gets that number, no ink gets nothing", () => {
    // Seen on a tester's x axis: a "-1" the line crosses never read.
    const scale = [onX("1", 1), onX("2", 2), onX("4", 4), onX("5", 5)];
    const page = (...extra: Point[][]) => board((stroke) => [...axes.map(({ a, b }) => [a, b]), ...extra].forEach(stroke));
    expect(fixScales(axes, scale, page([{ x: 320, y: 162 }, { x: 320, y: 172 }])).map((t) => t.text)).toEqual(["1", "2", "4", "5", "3"]);
    expect(fixScales(axes, scale, page()).map((t) => t.text)).toEqual(["1", "2", "4", "5"]);
    // Under the origin, the y axis and a stroke drawn along it are the axis's
    // (seen on a tester's cubic, where no 0 was written there).
    const around = [onX("-2", -2), onX("-1", -1), onX("1", 1), onX("2", 2)];
    expect(fixScales(axes, around, page([{ x: 203, y: 156 }, { x: 203, y: 176 }])).map((t) => t.text)).toEqual(["-2", "-1", "1", "2"]);
  });

  test("a scale number's box is at least as big as its scale's others of as many characters", () => {
    // Seen on a tester's x axis: "-1" boxed on its minus only; a lone "1" boxed 5 px wide.
    const thin = { ...onX("1", 1), rect: { x: 237, y: 160, w: 5, h: 14 } };
    expect(fixScales(axes, [thin, onX("2", 2), onX("3", 3)], paper)[0]!.rect).toEqual({ x: 232.5, y: 160, w: 14, h: 14 });
  });

  test("a word of letters one step past the end is the next number only with a minus before it", () => {
    const scale = [onY("2", 2), onY("1", 1), onY("-1", -1)];
    const word = { ...onY("nt", -2), rect: { x: 182, y: 223, w: 14, h: 14 } };
    const minus = { rect: { x: 170, y: 229, w: 8, h: 3 }, guess: null, minus: true };
    expect(read([...scale, word], [minus])).toEqual(["2", "1", "-1", "-2"]);
    expect(read([...scale, word])).toEqual(["2", "1", "-1", "nt"]);
  });
});

test("an unread minus and its digit are one mark, though a number up the axis sits between them in x", () => {
  // Seen on a tester's y axis: "- 2" at the bottom, a "1" higher up between its pieces.
  const yAxis = { a: { x: 200, y: 280 }, b: { x: 200, y: 20 } };
  const paper = board((stroke) => {
    stroke([yAxis.a, yAxis.b]);
    stroke([{ x: 179, y: 104 }, { x: 179, y: 116 }]); // the "1"
    stroke([{ x: 168, y: 232 }, { x: 176, y: 232 }]); // the minus
    stroke([{ x: 182, y: 226 }, { x: 186, y: 222 }, { x: 190, y: 228 }, { x: 194, y: 224 }]); // the "2"
  });
  const read: Text[] = [2, -1].map((v) => ({ text: String(v), confidence: 0.9, rect: { x: 178, y: 143 - v * 40, w: 14, h: 14 } }));
  const minus = unreadMarks(paper, [yAxis], read).find((m) => m.minus);
  expect(minus?.rect.x).toBeLessThan(170);
  expect(minus!.rect.x + minus!.rect.w).toBeGreaterThan(192);
});

describe("splitNumbers", () => {
  // Digits as dark blocks 10 px wide and 16 px tall, at the given left edges.
  const written = (lefts: number[]) => {
    const g = board(() => {});
    for (const left of lefts) for (let y = 100; y < 116; y++) for (let x = left; x < left + 10; x++) g.data[y * W + x] = 50;
    return g;
  };
  const read = (text: string, lefts: number[]): Text => ({ text, confidence: 0.9, rect: { x: lefts[0]! - 2, y: 98, w: lefts.at(-1)! + 12 - lefts[0]!, h: 20 } });

  test("numbers on a scale read as one word are split where the ink has wide gaps", () => {
    // Seen on a tester's paper graph: "2 4 8 10" under an axis read as "24810".
    const lefts = [100, 140, 180, 220, 233];
    expect(splitNumbers(read("24810", lefts), written(lefts)).map((t) => t.text)).toEqual(["2", "4", "8", "10"]);
  });

  test("a padded box does not hide the gaps", () => {
    // The tester's graph: 21 px between numbers, 3 px inside "10", in a box
    // far taller than the digits.
    const lefts = [100, 131, 162, 193, 206];
    const padded = { ...read("24810", lefts), rect: { ...read("24810", lefts).rect, y: 84, h: 48 } };
    expect(splitNumbers(padded, written(lefts)).map((t) => t.text)).toEqual(["2", "4", "8", "10"]);
  });

  test("a number written close together stays one number", () => {
    const lefts = [100, 113, 126, 139];
    expect(splitNumbers(read("2024", lefts), written(lefts)).map((t) => t.text)).toEqual(["2024"]);
  });

  test("words are left alone", () => {
    const lefts = [100, 140, 180];
    expect(splitNumbers(read("abc", lefts), written(lefts)).map((t) => t.text)).toEqual(["abc"]);
  });
});

describe("looksLikeText", () => {
  const text = (value: string, w: number, h: number): Text => ({ text: value, confidence: 0.9, rect: { x: 10, y: 10, w, h } });

  test("keeps a handwritten label and a long axis name", () => {
    expect(looksLikeText(text("B", 18, 24), W, H)).toBe(true);
    expect(looksLikeText(text("waktu (s)", 150, 26), W, H)).toBe(true);
  });

  test("drops a few letters reported over the whole drawing", () => {
    // Seen on a Galaxy A55: "IA" at 62% over most of a photographed graph.
    expect(looksLikeText(text("IA", 360, 200), W, H)).toBe(false);
  });

  test("drops a short word stretched across the board", () => {
    expect(looksLikeText(text("x", 200, 20), W, H)).toBe(false);
  });
});

function toLine(p: Point, line: Point[]) {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const l = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y)));
  }
  return best;
}

// From a Galaxy A55 photo of a graph: a narrow parabola, taller than wide, and
// the monitor's bottom edge as a longer horizontal line below the axes.
describe("photographed graph", () => {
  const tall = Array.from({ length: 41 }, (_, i) => {
    const x = 150 + i * 2.5;
    return { x, y: 250 - 200 * (1 - ((x - 200) / 50) ** 2) };
  });
  const photo = board((stroke) => {
    stroke([{ x: 60, y: 252 }, { x: 330, y: 252 }]);
    stroke([{ x: 60, y: 252 }, { x: 58, y: 30 }]);
    stroke(tall);
    stroke([{ x: 10, y: 292 }, { x: 395, y: 292 }]);
  });

  test("a tall parabola is traced along its arms, not as one line down its middle", () => {
    const curves = findInk(photo, []).strokes.filter((s) => !s.straight);
    expect(curves).toHaveLength(1);
    // Distance to the drawn line, not to its sample points: on the steep arms
    // the samples are up to 20 px apart.
    for (const p of curves[0]!.points) expect(toLine(p, tall)).toBeLessThan(5);
  });

  test("the axes are the lines that meet, not the longer edge below them", () => {
    const board = buildBoard(findInk(photo, []), []);
    const axes = board.lines.filter((l) => l.role === "axis");
    expect(axes).toHaveLength(2);
    expect(Math.max(...axes.flatMap((l) => l.points.map((p) => p.y)))).toBeLessThan(900);
    expect(board.lines.find((l) => l.role === "curve")?.label).toContain("naik lalu turun");
  });

  test("the edge below the graph is left out, so the summary has only the graph", () => {
    const board = buildBoard(findInk(photo, []), []);
    expect(board.lines.filter((l) => l.role === "link")).toHaveLength(0);
    expect(board.summary).toContain("Ada dua sumbu, satu kurva.");
  });
});

// A tester's photo of paper: the phone's own shadow covered the middle, so
// the lit paper looked like a wall around the board, the shadow's edges like
// drawn lines, and the camera's white date stamp like light ink.
test("a phone's shadow over the page hides nothing and adds no lines", () => {
  const photo = board((stroke) => {
    stroke([{ x: 40, y: 260 }, { x: 380, y: 263 }]);
    stroke([{ x: 40, y: 260 }, { x: 43, y: 20 }]);
    stroke([{ x: 70, y: 240 }, { x: 360, y: 40 }]);
  }, 225, 120); // a pen, lighter than a marker
  // Paper under the shadow is 55% as bright, fading over 12 px at its edges.
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const t = Math.min(1, Math.max(0, (Math.max(x - 250, 70 - y) + 6) / 12));
      photo.data[y * W + x] = photo.data[y * W + x]! * (0.55 + 0.45 * t);
    }
  for (let y = 284; y < 294; y++) for (let x = 8; x < 70; x += 2) photo.data[y * W + x] = 255;
  expect(buildBoard(findInk(photo, []), []).summary).toStartWith("Grafik. Ada dua sumbu, satu garis lurus.");
});

describe("moire from a photographed screen", () => {
  test("drops faint stripes and fringes but keeps the drawing and a lighter marker stroke", () => {
    const picture = board((stroke) => {
      stroke([{ x: 40, y: 260 }, { x: 380, y: 263 }]);
      stroke([{ x: 40, y: 260 }, { x: 43, y: 20 }]);
      stroke(parabola);
    });
    // Moire seen on a Galaxy A55: rows 1 px tall, ~70 px long, far fainter than the ink.
    for (const y of [60, 64, 70, 76]) for (let x = 300; x < 370; x++) picture.data[y * W + x] = 195;
    // Moire fringe from a closer shot: 6 px thick, about 17% of the ink's contrast.
    for (let y = 140; y < 146; y++) for (let x = 120; x < 180; x++) picture.data[y * W + x] = 195;
    // A real but lighter stroke, 3 px thick, like a green marker (~55% of black).
    for (let y = 30; y < 33; y++) for (let x = 250; x < 330; x++) picture.data[y * W + x] = 130;

    const strokes = findInk(picture, []).strokes;
    expect(strokes.filter((s) => !s.straight)).toHaveLength(1);
    expect(strokes.filter((s) => s.straight)).toHaveLength(1);
    expect(strokes.find((s) => s.straight)!.points[0]!.y).toBeCloseTo(31, 0);
  });
});

test("a steep curve's trace reaches the tips of its arms", () => {
  // The A55 photo: the parabola's arms stopped well short of the x axis.
  const tall = Array.from({ length: 41 }, (_, i) => {
    const x = 150 + i * 2.5;
    return { x, y: 240 - 200 * (1 - ((x - 200) / 50) ** 2) };
  });
  const curve = findInk(board((stroke) => stroke(tall)), []).strokes.find((s) => !s.straight)!;
  for (const tip of [curve.points[0]!, curve.points.at(-1)!]) expect(tip.y).toBeGreaterThan(234);
});

// Closed outlines as a hand draws them: corners joined by strokes, with a small
// wobble along each side. Centred in the 400x300 board.
const loop = (rx: number, ry: number) =>
  Array.from({ length: 61 }, (_, i) => {
    const a = (i / 60) * 2 * Math.PI;
    const r = 1 + 0.03 * Math.sin(5 * a);
    return { x: 200 + rx * r * Math.cos(a), y: 150 + ry * r * Math.sin(a) };
  });
const polygon = (...corners: [number, number][]) => {
  const points: Point[] = [];
  corners.forEach(([x, y], i) => {
    const [nx, ny] = corners[(i + 1) % corners.length]!;
    for (let s = 0; s < 8; s++) {
      const t = s / 8;
      const wobble = Math.sin(t * Math.PI) * 1.5;
      points.push({ x: x + (nx - x) * t + wobble, y: y + (ny - y) * t - wobble });
    }
  });
  return [...points, points[0]!];
};
const regular = (n: number, start: number) =>
  Array.from({ length: n }, (_, i): [number, number] => [200 + 110 * Math.cos(start + (i * 2 * Math.PI) / n), 160 + 110 * Math.sin(start + (i * 2 * Math.PI) / n)]);
const star = Array.from({ length: 11 }, (_, i) => {
  const a = -Math.PI / 2 + (i * Math.PI) / 5;
  const r = i % 2 ? 40 : 100;
  return { x: 200 + r * Math.cos(a), y: 160 + r * Math.sin(a) };
});

describe("closed shapes get their maths names", () => {
  const cases: [string, Point[]][] = [
    ["lingkaran", loop(90, 90)],
    ["elips", loop(150, 70)],
    ["persegi", polygon([120, 70], [240, 70], [240, 190], [120, 190])],
    ["persegi panjang", polygon([80, 90], [320, 90], [320, 210], [80, 210])],
    ["jajar genjang", polygon([140, 80], [340, 80], [260, 200], [60, 200])],
    ["belah ketupat", polygon([200, 40], [270, 150], [200, 260], [130, 150])],
    ["trapesium", polygon([150, 80], [250, 80], [330, 210], [70, 210])],
    ["layang-layang", polygon([200, 40], [270, 110], [200, 270], [130, 110])],
    ["segitiga sama sisi", polygon([200, 40], [300, 213], [100, 213])],
    ["segitiga siku-siku", polygon([80, 60], [80, 240], [330, 240])],
    ["segitiga sama kaki", polygon([200, 30], [270, 250], [130, 250])],
    ["segitiga", polygon([50, 220], [330, 220], [214, 125])],
    ["segi lima", polygon(...regular(5, -Math.PI / 2))],
    ["segi enam", polygon(...regular(6, 0))],
    ["bintang", star],
  ];
  for (const [name, points] of cases) {
    test(name, () => {
      expect(findInk(board((stroke) => stroke(points)), []).shapes.map((r) => r.name)).toEqual([name]);
    });
  }

  test("small gaps at a hand-drawn shape's corners are bridged", () => {
    // Four separate sides, the corners left open by 3 px.
    const picture = board((stroke) => {
      stroke([{ x: 143, y: 80 }, { x: 337, y: 80 }]);
      stroke([{ x: 338, y: 84 }, { x: 262, y: 197 }]);
      stroke([{ x: 257, y: 200 }, { x: 63, y: 200 }]);
      stroke([{ x: 62, y: 196 }, { x: 138, y: 83 }]);
    });
    expect(findInk(picture, []).shapes.map((s) => s.name)).toEqual(["jajar genjang"]);
  });

  test("flowchart boxes joined by arrows are each a box", () => {
    const picture = board((stroke) => {
      for (const y of [20, 115, 210]) stroke([{ x: 140, y }, { x: 260, y }, { x: 260, y: y + 60 }, { x: 140, y: y + 60 }, { x: 140, y }]);
      stroke([{ x: 200, y: 80 }, { x: 200, y: 115 }]);
      stroke([{ x: 200, y: 175 }, { x: 200, y: 210 }]);
    });
    const result = buildBoard(findInk(picture, []), []);
    expect(result.summary).toStartWith("Diagram dengan kotak. Ada tiga persegi panjang");
  });

  test("writing inside a box is in the summary, not only on touch", () => {
    const picture = board((stroke) => stroke([{ x: 120, y: 100 }, { x: 280, y: 100 }, { x: 280, y: 190 }, { x: 120, y: 190 }, { x: 120, y: 100 }]));
    const texts: Text[] = [{ text: "Mulai", confidence: 0.95, rect: { x: 170, y: 132, w: 60, h: 24 } }];
    const result = buildBoard(findInk(picture, texts.map((t) => t.rect)), texts);
    expect(result.marks.find((m) => m.kind === "shape")?.spoken).toBe("Persegi panjang: Mulai");
    expect(result.summary).toBe("Gambar di papan. Ada satu persegi panjang. Tulisan terbaca: Mulai.");
  });

  test("a slightly oval hand-drawn circle is still a circle", () => {
    expect(findInk(board((stroke) => stroke(loop(100, 80))), []).shapes.map((s) => s.name)).toEqual(["lingkaran"]);
  });

  test("a shape is spoken by its name, and the summary counts each kind", () => {
    const picture = board((stroke) => {
      stroke(loop(40, 40).map((p) => ({ x: p.x - 90, y: p.y })));
      stroke([{ x: 230, y: 100 }, { x: 370, y: 100 }, { x: 330, y: 200 }, { x: 190, y: 200 }, { x: 230, y: 100 }]);
    });
    const result = buildBoard(findInk(picture, []), []);
    expect(result.marks.map((m) => m.spoken).sort()).toEqual(["Jajar genjang tanpa tulisan terbaca", "Lingkaran tanpa tulisan terbaca"]);
    expect(result.summary).toBe("Diagram dengan bentuk. Ada satu jajar genjang, satu lingkaran. Tidak ada tulisan yang terbaca.");
  });
});

// Graphs from school maths whose curve touches or crosses an axis: removing
// the axis cut the curve into pieces, or the axes were not found.
describe("common school graphs", () => {
  const curve = (fn: (x: number) => number, x0: number, x1: number) =>
    Array.from({ length: 120 }, (_, i) => {
      const x = x0 + ((x1 - x0) * i) / 119;
      return { x, y: fn(x) };
    }).filter((p) => p.y > 5 && p.y < 295);
  // Axes crossing in the middle, origin at (200, oy).
  const plus = (oy: number) => (stroke: (points: Point[]) => void) => {
    stroke([{ x: 20, y: oy }, { x: 385, y: oy }]);
    stroke([{ x: 200, y: 290 }, { x: 200, y: 10 }]);
  };
  const summary = (draw: (stroke: (points: Point[]) => void) => void) => buildBoard(findInk(board(draw), []), []).summary;

  test("y = sin x crossing the x axis is one curve", () => {
    const sine = curve((x) => 150 - 40 * Math.sin(((x - 200) / 340) * 4 * Math.PI), 40, 380);
    expect(summary((s) => (plus(150)(s), s(sine)))).toContain("Ada dua sumbu, satu kurva.");
  });

  test("y = x squared with its vertex on the origin is one curve", () => {
    expect(summary((s) => (plus(200)(s), s(curve((x) => 200 - ((x - 200) / 100) ** 2 * 180, 60, 340))))).toContain("Ada dua sumbu, satu kurva.");
  });

  test("y = x cubed, flat along the axis at the origin, is one curve", () => {
    expect(summary((s) => (plus(150)(s), s(curve((x) => 150 - ((x - 200) / 100) ** 3 * 120, 70, 330))))).toContain("Ada dua sumbu, satu kurva.");
  });

  test("y = 1/x is two curves, its flat tails are not straight lines", () => {
    const branch = (x0: number, x1: number) => curve((x) => 150 - 1500 / (x - 200), x0, x1);
    expect(summary((s) => (plus(150)(s), s(branch(210, 385)), s(branch(20, 190))))).toContain("Ada dua sumbu, dua kurva.");
  });

  test("a circle centred on the origin is a circle", () => {
    const ring = Array.from({ length: 73 }, (_, i) => ({ x: 200 + 90 * Math.cos((i / 72) * 2 * Math.PI), y: 150 + 90 * Math.sin((i / 72) * 2 * Math.PI) }));
    expect(summary((s) => (plus(150)(s), s(ring)))).toContain("Ada dua sumbu, satu lingkaran.");
  });

  test("a parabola standing on a line is a curve, not a closed shape", () => {
    const result = summary((s) => {
      s([{ x: 40, y: 250 }, { x: 380, y: 250 }]);
      s(curve((x) => 250 - 180 * (1 - ((x - 200) / 100) ** 2), 100, 300));
    });
    expect(result).not.toContain("bentuk");
    expect(result).toContain("satu kurva");
  });
});

test("buildBoard produces structured Vision-Model-grade graph analysis with shape, symmetry, peak, and point phases", () => {
  const pts = Array.from({ length: 21 }, (_, i) => {
    const t = i / 20;
    const x = 100 + t * 400;
    const y = 450 - 300 * Math.sin(Math.PI * t);
    return { x, y };
  });
  const ink = {
    width: 600,
    height: 600,
    horizontal: [{ a: { x: 100, y: 450 }, b: { x: 520, y: 450 } }],
    vertical: [{ a: { x: 100, y: 460 }, b: { x: 100, y: 80 } }],
    strokes: [{ points: pts, straight: false }],
    shapes: [],
    markers: [
      { x: 200, y: 450 - 300 * Math.sin(Math.PI * 0.25) },
      { x: 300, y: 150 },
      { x: 400, y: 450 - 300 * Math.sin(Math.PI * 0.75) },
    ],
  };
  const texts = [
    { text: "1", confidence: 0.95, rect: { x: 190, y: 465, w: 20, h: 24 } },
    { text: "2", confidence: 0.95, rect: { x: 290, y: 465, w: 20, h: 24 } },
    { text: "3", confidence: 0.95, rect: { x: 390, y: 465, w: 20, h: 24 } },
    { text: "4", confidence: 0.95, rect: { x: 490, y: 465, w: 20, h: 24 } },
    { text: "0.1", confidence: 0.95, rect: { x: 42, y: 340, w: 36, h: 24 } },
    { text: "0.2", confidence: 0.95, rect: { x: 42, y: 240, w: 36, h: 24 } },
    { text: "0.5", confidence: 0.95, rect: { x: 42, y: 140, w: 36, h: 24 } },
  ];
  const board = buildBoard(ink, texts);
  expect(board.analysis).toBeDefined();
  expect(board.analysis!.shape).toContain("parabola");
  expect(board.analysis!.symmetry).toContain("simetris");
  expect(board.analysis!.points.length).toBe(3);
  expect(board.analysis!.points[0]!.role).toBe("rising");
  expect(board.analysis!.points[1]!.role).toBe("peak");
  expect(board.analysis!.points[2]!.role).toBe("falling");
  expect(board.analysis!.insights.length).toBeGreaterThanOrEqual(4);
  expect(board.calibration?.y?.ticks?.length).toBeGreaterThanOrEqual(3);
});

describe("general STEM analysis", () => {
  test("flowcharts produce ordered step sequence analysis", () => {
    const picture = board((stroke) => {
      for (const y of [20, 115, 210]) stroke([{ x: 140, y }, { x: 260, y }, { x: 260, y: y + 60 }, { x: 140, y: y + 60 }, { x: 140, y }]);
      stroke([{ x: 200, y: 80 }, { x: 200, y: 115 }]);
      stroke([{ x: 200, y: 175 }, { x: 200, y: 210 }]);
    });
    const texts: Text[] = [
      { text: "Mulai", confidence: 0.95, rect: { x: 175, y: 40, w: 50, h: 20 } },
      { text: "Proses", confidence: 0.95, rect: { x: 175, y: 135, w: 50, h: 20 } },
      { text: "Selesai", confidence: 0.95, rect: { x: 175, y: 230, w: 50, h: 20 } },
    ];
    const result = buildBoard(findInk(picture, texts.map((t) => t.rect)), texts);
    expect(result.analysis?.category).toBe("flowchart");
    expect(result.analysis?.points.map((p) => p.label)).toEqual(["Mulai", "Proses", "Selesai"]);
    expect(result.analysis?.spoken).toContain("Mulai");
  });

  test("geometry board detects 3D solid projection cues and dimensional annotations", () => {
    const ink = {
      width: 400,
      height: 300,
      horizontal: [],
      vertical: [],
      strokes: [
        { points: [{ x: 100, y: 120 }, { x: 140, y: 80 }], straight: true },
        { points: [{ x: 220, y: 120 }, { x: 260, y: 80 }], straight: true },
      ],
      shapes: [
        { name: "persegi", x: 100, y: 120, w: 120, h: 120, outline: [{ x: 100, y: 120 }, { x: 220, y: 120 }, { x: 220, y: 240 }, { x: 100, y: 240 }] },
      ],
    };
    const texts: Text[] = [{ text: "6 cm", confidence: 0.95, rect: { x: 140, y: 250, w: 40, h: 20 } }];
    const result = buildBoard(ink, texts);
    expect(result.analysis?.category).toBe("geometry");
    expect(result.analysis?.insights.some((line) => line.includes("6 cm"))).toBe(true);
  });

  test("pure formula board is classified as formula with STEM insights", () => {
    const ink = { width: 400, height: 300, horizontal: [], vertical: [], strokes: [], shapes: [] };
    const texts: Text[] = [{ text: "F = m * a", confidence: 0.95, rect: { x: 120, y: 120, w: 120, h: 28 } }];
    const result = buildBoard(ink, texts);
    expect(result.kind).toBe("formula");
    expect(result.analysis?.category).toBe("formula");
    expect(result.analysis?.spoken).toContain("F = m * a");
  });
});
