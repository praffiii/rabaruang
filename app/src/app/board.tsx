import { router } from "expo-router";
import { useSpeechRecognitionEvent } from "expo-speech-recognition";
import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, PixelRatio, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ScrollViewInstance } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RabaTouchView } from "../../modules/raba-touch";
import { BOARD_WORDS, findPhrase, fitProject, fixCaption, formatCoordinate, isLine, matchSentence, project, rabaNodes, spokenOf, type BoardAnalysis, type BoardCalibration, type BoardElement, type FittedView, type Point } from "../lib/board";
import { checkOffline, startCaptions, stopCaptions, type Offline } from "../lib/captions";
import { captionLog, EMPTY_LOG, type CaptionLine } from "../lib/captions-log";
import { getPrefs, usePrefs } from "../lib/use-prefs";
import type { Reading } from "../lib/read-board";
import { buzz, playTone, restTone, say, speak, stopTone } from "../lib/sound";
import { getReading } from "../lib/store";
import { explainBoardWithLocalVlm } from "../lib/vlm";
import { BoardPhoto } from "../ui/BoardPhoto";
import { Button, Chip, Press, ReadoutCard, TopBar } from "../ui/components";
import { Icon } from "../ui/icons";
import { appear, rise, sink } from "../ui/motion";
import { FingerPoint, RabaCanvas } from "../ui/RabaCanvas";
import { t, type, themed } from "../ui/theme";

const FINGER = 24; // px either side of a line, about a fingertip
export type Mode = "raba" | "sorot";

// A board from the built-in sample (no camera). The live session shows the
// same BoardView with the camera watching behind it.
export default function BoardScreen() {
  const reading = getReading();
  if (!reading) return null;
  return <BoardView reading={reading} mode="raba" chip={<Chip kind="off" label={reading.photo ? "Tidak dipantau" : "Contoh"} />} />;
}

// Speech the app starts by itself goes through TalkBack when it is on, so the
// two voices never talk over each other. null until Android has answered.
export function useScreenReader() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    AccessibilityInfo.isScreenReaderEnabled().then(setOn);
    const sub = AccessibilityInfo.addEventListener("screenReaderChanged", setOn);
    return () => sub.remove();
  }, []);
  return on;
}

export function BoardView(props: {
  reading: Reading;
  mode: Mode;
  chip?: ReactNode;
  notice?: ReactNode;
  // A newer board read by the camera, waiting for the student (Raba only).
  pending?: { onLoad: () => void; onLater: () => void } | null;
  onTouching?: (touching: boolean) => void;
}) {
  const { reading, mode, chip, notice, pending, onTouching } = props;
  const insets = useSafeAreaInsets();
  const screenReader = useScreenReader();
  const [active, setActive] = useState<BoardElement | null>(null);
  const [finger, setFinger] = useState<Point | null>(null);
  const [focused, setFocused] = useState(false); // the readout follows TalkBack's focus
  const [area, setArea] = useState<{ width: number; height: number } | null>(null);

  // The board keeps the photo's shape (the sample is 4:3) and fits the space
  // the other parts leave, so every control stays on screen.
  const aspect = reading.photo ? reading.photo.height / reading.photo.width : 0.75;
  const size = area ? (area.width * aspect <= area.height ? { width: area.width, height: area.width * aspect } : { width: area.height / aspect, height: area.height }) : null;
  // Raba auto-fits the drawn graph to fill the vector canvas cleanly; Sorot
  // uses exact photo-aligned projection so the teal ring matches the photo.
  const rabaView = useMemo<FittedView | null>(() => (size ? fitProject(reading.board, size.width, size.height) : null), [reading, size?.width, size?.height]); // eslint-disable-line react-hooks/exhaustive-deps
  const photoView = useMemo(() => (size ? project(reading.board, size.width, size.height) : null), [reading, size?.width, size?.height]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      restTone();
      stopCaptions();
    },
    [],
  );

  // Each new board is described once in Raba; Sorot stays quiet so its own
  // microphone does not caption the phone. A replaced board says so first.
  // It waits until it is known whether TalkBack is on, or the first board
  // would be spoken over TalkBack.
  const first = useRef(reading);
  const described = useRef<Reading | null>(null);
  useEffect(() => {
    if (screenReader === null || described.current === reading) return;
    described.current = reading;
    if (mode !== "raba" || !getPrefs().autoSummary) return;
    const words = reading.board.found ? reading.board.summary : reading.board.hint;
    const text = reading === first.current ? words : `Papan berubah. ${words}`;
    if (screenReader) AccessibilityInfo.announceForAccessibility(text);
    else speak(text);
  }, [reading, screenReader, mode]);

  const { board } = reading;
  // A highlight from the previous board does not carry over to an updated one.
  const shown = active && [...board.lines, ...board.marks].includes(active) ? active : null;
  const unsure = board.marks.filter((m) => m.uncertain).length;
  const named = board.marks.filter((m) => m.kind === "point").length;

  const liveCoordinate = useMemo(() => {
    if (!finger || !rabaView || !board.calibration) return "";
    const bp = rabaView.toBoard(finger.x, finger.y);
    return formatCoordinate(board.calibration, bp.x, bp.y, true);
  }, [finger, rabaView, board.calibration]);

  const summary = () => {
    const text = board.found ? board.summary : board.hint;
    if (screenReader) AccessibilityInfo.announceForAccessibility(text);
    else speak(text);
  };

  return (
    <View style={[styles().page, { paddingTop: insets.top, paddingBottom: insets.bottom + 24 }]}>
      <TopBar
        title={mode === "raba" ? board.title || "Papan" : "Sorot"}
        subtitle={mode === "raba" ? (unsure ? `${unsure} tulisan kurang jelas` : named ? `${named} titik berlabel` : undefined) : "Takarir offline"}
        chip={chip}
        onBack={() => router.back()}
      />
      {notice}
      <View style={styles().area} onLayout={(e) => setArea({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
        {rabaView && photoView && size ? (
          mode === "raba" ? (
            <View style={[styles().canvas, size]}>
              {/* The drawing stays put while the finger moves; only the point is redrawn. */}
              <RabaCanvas board={reading.board} view={rabaView} width={size.width} height={size.height} ring={shown} />
              <FingerPoint finger={finger} width={size.width} height={size.height} />
              <RabaLayer
                view={rabaView}
                calibration={board.calibration}
                width={size.width}
                height={size.height}
                screenReader={!!screenReader}
                onActive={(element, source) => {
                  setActive(element);
                  // A plain touch drives the readout; with TalkBack the label
                  // stays "Fokus TalkBack" while the finger rests on a part.
                  if (source === "touch") setFocused(false);
                }}
                onFocused={(element) => {
                  setActive(element);
                  setFocused(!!element);
                }}
                onFinger={setFinger}
                onTouching={onTouching}
              />
            </View>
          ) : reading.photo ? (
            <BoardPhoto uri={reading.photo.uri} view={photoView} width={size.width} height={size.height} ring={shown} />
          ) : (
            <View style={[styles().canvas, size]} importantForAccessibility="no-hide-descendants">
              <RabaCanvas board={reading.board} view={rabaView} width={size.width} height={size.height} ring={shown} />
            </View>
          )
        ) : null}
      </View>

      {/* The two bottom panels trade places: the new-board card rises in and
          sinks away when answered. */}
      {mode === "raba" && pending ? (
        <Animated.View key="pending" entering={rise} exiting={sink} style={styles().bottom}>
          <ReadoutCard tone="teal" icon="retake" kicker="Papan berubah" value="Ada papan baru" detail="Papan ini tetap sampai kamu memuat yang baru." />
          <View style={styles().row}>
            <Button type="secondary" label="Nanti" onPress={pending.onLater} />
            <Button type="primary" label="Muat papan baru" icon="retake" onPress={pending.onLoad} style={{ flex: 1 }} />
          </View>
        </Animated.View>
      ) : mode === "raba" ? (
        <Animated.View key="readout" entering={appear} style={styles().bottom}>
          {board.analysis ? (
            <AnalysisPanel
              reading={reading}
              analysis={board.analysis}
              activeId={shown?.id ?? null}
              screenReader={!!screenReader}
              onSelectPoint={(id) => {
                const target = board.marks.find((m) => m.id === id) ?? null;
                setActive(target);
                setFocused(false);
                if (target) {
                  if (screenReader) AccessibilityInfo.announceForAccessibility(target.spoken);
                  else say(target.spoken);
                }
              }}
            />
          ) : null}
          <Readout element={shown} kicker={focused && screenReader ? "Fokus TalkBack" : "Di bawah jari"} coordinate={liveCoordinate} />
          <Button type="primary" label="Ringkasan" icon="summary" onPress={summary} />
        </Animated.View>
      ) : (
        <SorotPanel reading={reading} onActive={setActive} />
      )}
    </View>
  );
}

const ANALYSIS_KICKER: Record<NonNullable<BoardAnalysis["category"]>, string> = {
  graph: "INTERPRETASI GRAFIK",
  geometry: "INTERPRETASI GEOMETRI",
  flowchart: "INTERPRETASI ALUR",
  formula: "INTERPRETASI RUMUS",
  diagram: "INTERPRETASI PAPAN",
};

// Compact, collapsible general-STEM interpretation panel showing detected
// structure, interactive element chips, deterministic insights, and an optional
// lazy-loaded on-device VLM (LFM 2.5 VL 450M) explanation button.
function AnalysisPanel(props: {
  reading: Reading;
  analysis: BoardAnalysis;
  activeId: string | null;
  screenReader: boolean;
  onSelectPoint: (id: string) => void;
}) {
  const { reading, analysis, activeId, screenReader, onSelectPoint } = props;
  const [expanded, setExpanded] = useState(false);
  const [aiState, setAiState] = useState<"idle" | "downloading" | "thinking" | "ready" | "error">("idle");
  const [aiProgress, setAiProgress] = useState(0);
  const [aiText, setAiText] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  // Reset and abort any in-flight VLM request when switching boards or unmounting.
  useEffect(() => {
    setAiState("idle");
    setAiText("");
    setAiProgress(0);
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [reading]);

  const runLocalAi = async () => {
    if (!reading.photo) return;
    if (aiState === "downloading" || aiState === "thinking") {
      abortRef.current?.abort();
      setAiState("idle");
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setExpanded(true);
    setAiState("downloading");
    setAiProgress(0);
    setAiText("");
    try {
      const answer = await explainBoardWithLocalVlm({
        photoUri: reading.photo.uri,
        board: reading.board,
        texts: reading.texts,
        signal: ctrl.signal,
        onProgress: (pct) => {
          setAiProgress(pct);
          if (pct >= 100) setAiState("thinking");
        },
        onToken: (partial) => {
          setAiState("thinking");
          setAiText(partial);
        },
      });
      if (ctrl.signal.aborted) return;
      setAiText(answer || "Model tidak menghasilkan penjelasan tambahan.");
      setAiState("ready");
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setAiText(`AI lokal belum dapat dijalankan (${String(e)}). Interpretasi deterministik tetap aktif.`);
      setAiState("error");
    }
  };

  const speakAi = () => {
    if (!aiText) return;
    if (screenReader) AccessibilityInfo.announceForAccessibility(aiText);
    else speak(aiText);
  };

  const kicker = ANALYSIS_KICKER[analysis.category ?? "graph"];
  const s = styles();
  return (
    <View style={s.analysisCard}>
      <Press
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${kicker}. ${analysis.shape}. Ketuk untuk ${expanded ? "menutup" : "melihat"} detail.`}
        onPress={() => setExpanded((v) => !v)}
        style={s.analysisHead}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[type.kicker, { color: t.pointText }]}>{kicker}</Text>
          <Text style={[type.label, { color: t.text1, fontSize: 15 }]} numberOfLines={2}>
            {analysis.shape}
          </Text>
        </View>
        <Text style={[type.small, { color: t.primaryText, fontWeight: "700" }]}>{expanded ? "Tutup" : "Detail"}</Text>
      </Press>

      {analysis.points.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.pointRow}>
          {analysis.points.map((pt) => {
            const on = activeId === pt.id;
            const isPeak = pt.role === "peak" || pt.role === "valley";
            return (
              <Press
                key={pt.id}
                accessibilityRole="button"
                accessibilityLabel={`${pt.spokenName}, ${pt.roleLabel}${pt.coordText ? `, di ${pt.coordText}` : ""}`}
                onPress={() => onSelectPoint(pt.id)}
                style={[s.pointPill, (on || isPeak) && s.pointPillAccent, on && s.pointPillActive]}
              >
                <Text style={[type.small, { color: on ? t.onPrimary : t.text1, fontWeight: "700" }]}>
                  {pt.label}
                  {pt.role === "peak" ? " · Puncak" : pt.role === "valley" ? " · Lembah" : ""}
                </Text>
                {pt.coordText ? (
                  <Text style={[type.small, { color: on ? t.onPrimary : t.text3, fontSize: 12 }]}>{pt.coordText}</Text>
                ) : null}
              </Press>
            );
          })}
        </ScrollView>
      ) : null}

      {expanded ? (
        <ScrollView style={s.insightScroll} contentContainerStyle={s.insightList} nestedScrollEnabled>
          {analysis.insights.map((line, i) => (
            <Text key={i} style={[type.small, { color: t.text2, lineHeight: 20 }]}>
              {`• ${line}`}
            </Text>
          ))}
          {reading.photo ? (
            <View style={s.aiBox}>
              <View style={s.aiRow}>
                <Press
                  accessibilityRole="button"
                  onPress={runLocalAi}
                  style={s.aiBtn}
                >
                  <Text style={[type.small, { color: t.pointText, fontWeight: "700" }]}>
                    {aiState === "downloading"
                      ? `Mengunduh AI lokal… ${aiProgress}% (Batal)`
                      : aiState === "thinking"
                        ? "Menganalisis papan… (Hentikan)"
                        : aiState === "ready"
                          ? "Ulangi analisis AI lokal"
                          : "Jelaskan lebih dalam (AI lokal · 450M)"}
                  </Text>
                </Press>
                {aiState === "ready" && aiText ? (
                  <Press accessibilityRole="button" onPress={speakAi} style={s.aiSpeakBtn}>
                    <Text style={[type.small, { color: t.primaryText, fontWeight: "700" }]}>Bacakan</Text>
                  </Press>
                ) : null}
              </View>
              {aiText ? (
                <Text style={[type.small, { color: aiState === "error" ? t.warnText : t.text1, lineHeight: 20 }]}>
                  {aiText}
                </Text>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      ) : null}
    </View>
  );
}

// What is under the finger, as the app says it.
function Readout({ element, kicker, coordinate }: { element: BoardElement | null; kicker: string; coordinate?: string }) {
  if (!element) {
    return (
      <ReadoutCard
        kicker="Di bawah jari"
        value={coordinate || "Sentuh dan geser jari di gambar."}
        detail={coordinate ? "Area kosong di grafik" : undefined}
      />
    );
  }
  if (!isLine(element) && element.uncertain) {
    return <ReadoutCard tone="warn" icon="warning" kicker="Kurang yakin" value="Tulisan tidak terbaca" detail="Tulisan di bagian ini tidak terbaca dengan yakin." />;
  }
  const line = isLine(element);
  return (
    <ReadoutCard
      kicker={kicker}
      value={spokenOf(element)}
      detail={
        line && element.role !== "axis" ? (
          <View style={styles().cues}>
            <Icon name="tone" size={16} color={t.text3} />
            <Text style={[type.small, { color: t.text2 }]}>{coordinate ? `${coordinate} · Nada mengikuti tinggi` : "Nada mengikuti tinggi"}</Text>
            <Icon name="vibrate" size={16} color={t.text3} />
            <Text style={[type.small, { color: t.text2 }]}>Getar</Text>
          </View>
        ) : coordinate && line ? (
          coordinate
        ) : undefined
      }
    />
  );
}

// Touch surface for Raba: the native layer (modules/raba-touch) reports the
// finger with or without TalkBack, so the tone and vibration always follow it.
// With TalkBack on, TalkBack speaks the labels (the app stays quiet) and its
// focus can reach every part by touch or by swipe. The tutorial reuses it as
// its practice box.
export function RabaLayer(props: {
  view: NonNullable<ReturnType<typeof project>> & { toBoard?: (px: number, py: number) => Point };
  calibration?: BoardCalibration;
  width: number;
  height: number;
  screenReader: boolean;
  onActive: (element: BoardElement | null, source: "touch" | "hover") => void;
  onFocused: (element: BoardElement | null) => void;
  onFinger: (point: Point | null) => void;
  onTouching?: (touching: boolean) => void;
  hostLabel?: string;
}) {
  const { view, calibration, width, height, screenReader, onActive, onFocused, onFinger, onTouching, hostLabel = "Papan. Geser jari untuk menjelajah." } = props;
  const current = useRef<BoardElement | null>(null);
  const lineTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(lineTimer.current), []);
  const nodes = useMemo(() => rabaNodes(view), [view]);
  const byId = (id: string) => (id ? ([...view.lines.map((l) => l.source), ...view.marks.map((m) => m.source)].find((e) => e.id === id) ?? null) : null);

  // The native layer names the part under the finger, with TalkBack's rules,
  // so the tone, the readout and TalkBack's focus always agree.
  function explore(x: number, y: number, id: string, source: "touch" | "hover") {
    onFinger({ x, y });
    const element = byId(id);
    const prefs = getPrefs();
    if (element && isLine(element) && prefs.tone) playTone(element.role, 1 - y / height, x / width);
    else stopTone();
    if (element && isLine(element) && prefs.vibrate) buzz();
    if (element === current.current) return;
    current.current = element;
    onActive(element, source);
    clearTimeout(lineTimer.current);
    if (element && !isLine(element) && prefs.vibrate) buzz(true);
    // With TalkBack on, TalkBack speaks the labels; the app stays quiet.
    if (!element || screenReader) return;
    if (isLine(element)) {
      const bp = view.toBoard ? view.toBoard(x, y) : { x: (x / (width || 1)) * 1000, y: (y / (height || 1)) * 1000 };
      const coord = calibration && element.role === "curve" ? formatCoordinate(calibration, bp.x, bp.y) : "";
      lineTimer.current = setTimeout(() => say(coord ? `${element.label}, di ${coord}` : element.label), 450);
    } else {
      say(element.spoken);
    }
  }

  function leave() {
    onTouching?.(false);
    onFinger(null);
    restTone();
    clearTimeout(lineTimer.current);
    current.current = null;
    if (!screenReader) onActive(null, "touch");
  }

  return (
    <RabaTouchView
      style={[StyleSheet.absoluteFill, { width, height }]}
      nodes={nodes}
      tolerance={FINGER}
      hostLabel={hostLabel}
      onExplore={(e) => explore(e.nativeEvent.x, e.nativeEvent.y, e.nativeEvent.id, e.nativeEvent.source)}
      onTouching={(e) => {
        if (e.nativeEvent.down) onTouching?.(true);
        else leave();
      }}
      onFocusNode={(e) => onFocused(byId(e.nativeEvent.id))}
    />
  );
}

function SorotPanel(props: { reading: Reading; onActive: (element: BoardElement | null) => void }) {
  const { reading } = props;
  const prefs = usePrefs();
  const window = useWindowDimensions();
  const [offline, setOffline] = useState<Offline | null>(null);
  const [listening, setListening] = useState(false);
  const [log, dispatch] = useReducer(captionLog, EMPTY_LOG);
  const [error, setError] = useState("");
  const scroller = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    checkOffline().then(setOffline);
  }, []);

  useSpeechRecognitionEvent("result", (event) => {
    const text = fixCaption(event.results[0]?.transcript ?? "");
    if (!event.isFinal) return dispatch({ type: "interim", text });
    if (!text) return dispatch({ type: "interim", text: "" });
    const match = matchSentence(reading.board, text);
    // Low confidence means no highlight: a vague "ini" never guesses a part.
    if (match.how === "named") props.onActive(match.element);
    if (match.how === "pointing") props.onActive(null);
    dispatch({ type: "final", line: { text, phrase: match.phrase, vague: match.how === "pointing" } });
  });
  useSpeechRecognitionEvent("end", () => setListening(false));
  useSpeechRecognitionEvent("error", (event) => {
    setListening(false);
    setError(`${event.error} ${event.message}`.trim());
  });

  async function toggle() {
    if (listening) return stopCaptions();
    if (offline?.state !== "ready") return;
    const hints = [...BOARD_WORDS, ...[...reading.board.marks, ...reading.board.lines].flatMap((e) => [e.label, ...e.keywords])];
    try {
      await startCaptions(offline.locale, [...new Set(hints)]);
      setListening(true);
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }

  // Reaching the newest line again, by a fling or a slow drag, is back to live.
  const atBottom = (e: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } }) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    if (contentOffset.y + layoutMeasurement.height >= contentSize.height - 8) dispatch({ type: "back-to-live" });
  };

  const s = styles();
  if (offline && offline.state !== "ready") {
    return (
      <View style={s.bottom}>
        <ReadoutCard
          tone="warn"
          icon="download"
          kicker={offline.state === "missing" ? "Perlu satu unduhan" : "Tidak didukung"}
          value={offline.state === "missing" ? "Bahasa Indonesia offline belum terpasang" : "Takarir offline tidak tersedia"}
          detail={offline.state === "missing" ? "Pasang dari layar awal: Siapkan offline." : offline.reason}
        />
      </View>
    );
  }

  const size = { fontSize: prefs.captionSize, lineHeight: Math.round(prefs.captionSize * 1.4) };
  return (
    <View style={s.bottom}>
      {error ? (
        <Animated.View entering={appear}>
          <ReadoutCard tone="danger" icon="warning" kicker="Takarir berhenti" value="Mikrofon berhenti" detail={error} />
        </Animated.View>
      ) : (
        <View>
          {/* About three lines show; drag down to read back. The view stays
              still while you read, and new lines are counted on the pill. */}
          <ScrollView
            ref={scroller}
            showsVerticalScrollIndicator={false}
            // About three lines, but never more than a third of the screen, so
            // the board keeps its room at large sizes.
            style={[s.captions, { height: Math.min(size.lineHeight * PixelRatio.getFontScale() * 3 + 30, window.height / 3) }]}
            contentContainerStyle={s.captionsInner}
            onContentSizeChange={() => {
              if (log.pinned) scroller.current?.scrollToEnd({ animated: false });
            }}
            onScrollBeginDrag={() => dispatch({ type: "scroll-up" })}
            onScrollEndDrag={atBottom}
            onMomentumScrollEnd={atBottom}
          >
            {log.lines.slice(0, -1).map((line, i) => (
              <Caption key={i} line={line} old size={size} />
            ))}
            {/* Only the newest line is a live region, so TalkBack reads each new
                line once instead of the whole history. */}
            {log.lines.length ? (
              <View key="newest" accessibilityLiveRegion="polite">
                <Caption line={log.lines[log.lines.length - 1]!} old={!!log.interim} size={size} />
              </View>
            ) : null}
            {log.interim ? <Text style={[type.caption, size, { color: t.text3 }]}>{log.interim}</Text> : null}
            {!log.lines.length && !log.interim ? <Text style={[type.lead, { color: t.text3 }]}>{listening ? "Mendengarkan…" : "Takarir muncul di sini."}</Text> : null}
          </ScrollView>
          {!log.pinned ? (
            // The slide lives on a wrapper so it never fights the press scale.
            <Animated.View entering={rise} exiting={sink} style={s.pillWrap}>
              <Press
                accessibilityRole="button"
                onPress={() => {
                  dispatch({ type: "back-to-live" });
                  scroller.current?.scrollToEnd({ animated: true });
                }}
                style={s.pill}
              >
                <Text style={[type.label, { color: t.onPrimary, fontSize: 14 }]}>{log.unseen ? `Kembali ke live · ${log.unseen} baris baru` : "Kembali ke live"}</Text>
              </Press>
            </Animated.View>
          ) : null}
        </View>
      )}
      {listening ? (
        <Button type="danger" label="Berhenti mendengar" icon="stop" onPress={toggle} />
      ) : (
        <Button type="primary" label={error ? "Mulai lagi" : "Mulai takarir"} icon="mic" disabled={offline?.state !== "ready"} onPress={toggle} />
      )}
    </View>
  );
}

// One caption line. The words that named a part are bold and underlined in
// teal, the same colour as the ring on the board; vague words get a plain grey
// underline and nothing is ringed.
function Caption({ line, old, size }: { line: CaptionLine; old: boolean; size: { fontSize: number; lineHeight: number } }) {
  const color = old ? t.text4 : t.text1;
  const at = line.phrase ? findPhrase(line.text, line.phrase) : -1;
  if (at < 0) return <Text style={[type.caption, size, { color }]}>{line.text}</Text>;
  const end = at + line.phrase!.length;
  const mark = line.vague
    ? { textDecorationLine: "underline" as const, textDecorationColor: t.text3 }
    : { color: old ? t.text3 : t.pointText, fontWeight: "700" as const, textDecorationLine: "underline" as const };
  return (
    <Text style={[type.caption, size, { color }]}>
      {line.text.slice(0, at)}
      <Text style={mark}>{line.text.slice(at, end)}</Text>
      {line.text.slice(end)}
    </Text>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: t.bg },
    area: { flex: 1, alignItems: "center", justifyContent: "flex-start", marginHorizontal: 16 },
    canvas: { borderRadius: 16, overflow: "hidden", backgroundColor: t.recess, borderWidth: 1, borderColor: t.line },
    bottom: { gap: 12, paddingHorizontal: 16, paddingTop: 12 },
    row: { flexDirection: "row", gap: 10 },
    cues: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6, flexWrap: "wrap" },
    captions: { borderRadius: 16, backgroundColor: t.recess, borderWidth: 1, borderColor: t.line },
    captionsInner: { flexGrow: 1, justifyContent: "flex-end", paddingHorizontal: 18, paddingVertical: 14, gap: 2 },
    pillWrap: { position: "absolute", alignSelf: "center", bottom: 10 },
    pill: { minHeight: 40, paddingHorizontal: 16, borderRadius: 999, backgroundColor: t.primary, justifyContent: "center" },
    analysisCard: { borderRadius: 16, backgroundColor: t.surface, borderWidth: 1, borderColor: t.line, paddingHorizontal: 14, paddingVertical: 10, gap: 8 },
    analysisHead: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 36 },
    pointRow: { flexDirection: "row", gap: 8, paddingVertical: 2 },
    pointPill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: t.fill, borderWidth: 1, borderColor: t.line, gap: 1 },
    pointPillAccent: { borderColor: t.point },
    pointPillActive: { backgroundColor: t.primary, borderColor: t.primaryRing },
    insightScroll: { maxHeight: 180 },
    insightList: { gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: t.line },
    aiBox: { marginTop: 4, paddingTop: 8, borderTopWidth: 1, borderTopColor: t.line, gap: 6 },
    aiRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
    aiBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: t.fill, borderWidth: 1, borderColor: t.point },
    aiSpeakBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: t.fill, borderWidth: 1, borderColor: t.lineStrong },
  }),
);
