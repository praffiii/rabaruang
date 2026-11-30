// Optional, lazy-loaded on-device Vision-Language Model (VLM) helper for
// general STEM interpretation (3D geometry, physics, chemistry, biology,
// circuits, flowcharts, formulas, and complex graphs).
//
// Uses Liquid AI LFM 2.5 VL 450M via react-native-executorch (already bundled):
// - Never loads at startup (zero RAM impact until the student explicitly asks).
// - Downscales the board photo to 384 px RGBA before vision encoding to keep
//   memory usage low and safe on mid-range Android devices.
// - Grounds every answer in deterministic OCR & CV facts so it explains broad
//   STEM concepts without inventing numbers or contradicting the board.

import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import jpeg from "jpeg-js";
import { createLLMChatSession, download, models, type LLMChatSession } from "react-native-executorch";
import type { ImageBuffer } from "react-native-executorch/cv";
import type { Board } from "./board";
import { forget } from "./read-board";
import type { Text } from "./vision/scene";

const VLM_SIDE = 384; // compact vision input for fast, low-RAM mobile inference

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function decodeBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let o = 0;
  for (let i = 0; i < clean.length; i++) {
    value = (value << 6) | BASE64.indexOf(clean[i]!);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (value >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

const SYSTEM_PROMPT = [
  "Kamu adalah asisten belajar STEM offline untuk mahasiswa (termasuk pengguna tunanetra) di aplikasi RabaRuang.",
  "Tugasmu menjelaskan isi papan tulis/kertas (bangun ruang 3D, geometri 2D, grafik, diagram, rangkaian, atau rumus) dalam bahasa Indonesia yang jelas, ringkas, dan runtut.",
  "Aturan ketat:",
  "1. Gunakan angka, satuan, dan label yang sudah terverifikasi dari hasil OCR/kalibrasi bila tersedia; jangan mengarang angka yang tidak terlihat.",
  "2. Sebutkan jenis materi/objek STEM utamanya, bagian-bagian penting beserta hubungan spasialnya, lalu jelaskan makna konsepnya secara singkat (maksimal 4 kalimat padat).",
  "3. Jangan gunakan markdown rumit atau tabel karena teks akan dibacakan lewat suara.",
].join("\n");

// Builds a grounded prompt combining deterministic CV/OCR facts with the photo.
export function buildVlmPrompt(board: Board, texts: Text[]): string {
  const verifiedTexts = texts
    .filter((t) => t.confidence >= 0.6)
    .map((t) => t.text.trim())
    .filter(Boolean)
    .slice(0, 20);

  const facts: string[] = [
    `Kategori awal CV: ${board.kind} (${board.title}).`,
    board.summary ? `Ringkasan deterministik: ${board.summary}` : "",
    board.analysis?.insights.length ? `Temuan terukur: ${board.analysis.insights.join(" ")}` : "",
    verifiedTexts.length ? `Teks terbaca OCR: ${verifiedTexts.join(", ")}.` : "",
  ].filter(Boolean);

  return [
    "Jelaskan gambar papan STEM ini secara jelas dan runtut dalam bahasa Indonesia untuk mahasiswa.",
    "Konteks hasil pembacaan lokal (gunakan sebagai acuan angka dan label):",
    ...facts,
  ].join("\n");
}

// Strips optional <think>...</think> reasoning tags and collapses whitespace.
export function parseVlmAnswer(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/[*#`_]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function loadCompactImageBuffer(uri: string): Promise<ImageBuffer> {
  const ctx = ImageManipulator.manipulate(uri);
  ctx.resize({ width: VLM_SIDE, height: null });
  const saved = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.82, base64: true });
  forget(saved.uri);
  const decoded = jpeg.decode(decodeBase64(saved.base64!), { useTArray: true, formatAsRGBA: true });
  const rgba = new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);
  return { data: rgba, width: decoded.width, height: decoded.height, format: "rgba", layout: "hwc" };
}

export type VlmRunOptions = {
  photoUri: string;
  board: Board;
  texts: Text[];
  onProgress?: (pct: number) => void;
  onToken?: (partial: string) => void;
  signal?: AbortSignal;
};

// Runs a single, memory-safe multimodal explanation using LFM 2.5 VL 450M and
// immediately disposes native KV cache/session when finished so RAM is freed.
export async function explainBoardWithLocalVlm(opts: VlmRunOptions): Promise<string> {
  const { photoUri, board, texts, onProgress, onToken, signal } = opts;
  if (signal?.aborted) throw new Error("Dibatalkan");

  const model = await download(models.llm.LFM2_5_VL_450M.DEFAULT, {
    signal,
    onProgress: (p) => {
      const pct = p <= 1 ? Math.round(p * 100) : Math.round(p);
      onProgress?.(Math.max(0, Math.min(100, pct)));
    },
  });
  if (signal?.aborted) throw new Error("Dibatalkan");

  const image = await loadCompactImageBuffer(photoUri);
  if (signal?.aborted) throw new Error("Dibatalkan");

  let session: LLMChatSession | null = null;
  const abortHandler = () => {
    try {
      session?.stop();
    } catch {
      // Ignore stop errors if already idle.
    }
  };
  signal?.addEventListener("abort", abortHandler);

  try {
    session = await createLLMChatSession(model, {
      initialMessages: [{ role: "system", content: SYSTEM_PROMPT }],
      generationConfig: {
        temperature: 0.2,
        maxNewTokens: 220,
        prefillLen: 64,
      },
    });
    if (signal?.aborted) throw new Error("Dibatalkan");

    let raw = "";
    const prompt = buildVlmPrompt(board, texts);
    const turn = await session.sendMessage(
      [{ kind: "image", image }, prompt],
      (token) => {
        raw += token;
        onToken?.(parseVlmAnswer(raw));
      },
    );
    const finalMsg = turn.messages[turn.messages.length - 1]?.content;
    const text = typeof finalMsg === "string" && finalMsg.trim() ? finalMsg : raw;
    return parseVlmAnswer(text);
  } finally {
    signal?.removeEventListener("abort", abortHandler);
    try {
      session?.dispose();
    } catch {
      // Best-effort native cleanup.
    }
  }
}
