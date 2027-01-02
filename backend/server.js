import express from "express";
import cors from "cors";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { EdgeTTS } from "node-edge-tts";

const app = express();
const PORT = Number(process.env.PORT || 10000);
const MAX_VIDEO_MB = Math.max(1, Number(process.env.MAX_VIDEO_MB || 500));
const UPLOAD_DIR = process.env.UPLOAD_DIR || "/tmp/ai-voice-clone-khmer-pro/uploads";
const OUTPUT_DIR = process.env.OUTPUT_DIR || "/tmp/ai-voice-clone-khmer-pro/outputs";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const ELEVENLABS_MODEL = process.env.ELEVENLABS_MODEL || "eleven_multilingual_v2";
const DEFAULT_VOICE_ID = process.env.ELEVENLABS_DEFAULT_VOICE_ID || "";
const AI_VOICE_2_ID = process.env.ELEVENLABS_AI_VOICE_2_ID || "";

// Cache account voices for automatic male/female voice selection.
let elevenVoicesCache = { expiresAt: 0, voices: [] };
async function getElevenLabsVoices() {
  if (elevenVoicesCache.expiresAt > Date.now() && elevenVoicesCache.voices.length) return elevenVoicesCache.voices;
  const response = await fetch("https://api.elevenlabs.io/v1/voices", {
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY },
    signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail?.message || "មិនអាចទាញយកបញ្ជីសំឡេងពី ElevenLabs បានទេ។");
  const voices = Array.isArray(data.voices) ? data.voices : [];
  if (!voices.length) throw new Error("គណនី ElevenLabs មិនទាន់មានសំឡេងដែលអាចប្រើបានទេ។");
  elevenVoicesCache = { expiresAt: Date.now() + 10 * 60 * 1000, voices };
  return voices;
}
async function chooseAccountVoiceId(voiceType = "female") {
  const voices = await getElevenLabsVoices();
  const wanted = voiceType === "male" ? "male" : "female";
  const chosen = voices.find(v => String(v.labels?.gender || "").toLowerCase() === wanted)
    || voices.find(v => String(v.labels?.gender || "").toLowerCase() === "neutral")
    || voices[0];
  const id = String(chosen?.voice_id || "").trim();
  if (!id) throw new Error("មិនអាចជ្រើស Voice ID ពីគណនី ElevenLabs បានទេ។");
  return id;
}

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

app.use(
  cors({
    origin: process.env.ALLOWED_ORIGIN
      ? process.env.ALLOWED_ORIGIN.split(",").map((v) => v.trim())
      : true,
  })
);
app.use(express.json({ limit: "2mb" }));

// Log រាល់ request ដើម្បីងាយស្រួលពិនិត្យលើ Render Logs
app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

const videoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) =>
      cb(
        null,
        crypto.randomUUID() +
          path.extname(file.originalname || ".mp4").toLowerCase().slice(0, 10)
      ),
  }),
  limits: { fileSize: MAX_VIDEO_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const allowed =
      file.mimetype?.startsWith("video/") ||
      [".mp4", ".m4v", ".mov", ".mkv", ".webm", ".3gp"].includes(ext);
    cb(allowed ? null : new Error("សូមជ្រើសរើសឯកសារវីដេអូ។"), allowed);
  },
});

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    /^audio\//.test(file.mimetype)
      ? cb(null, true)
      : cb(new Error("សូមជ្រើសរើសឯកសារសំឡេង MP3, WAV ឬ M4A។")),
});

const jobs = new Map();
const ffmpegAvailable = Boolean(ffmpegPath && fs.existsSync(ffmpegPath));

function safeUnlink(filePath) {
  if (!filePath) return;
  fs.unlink(filePath, () => {});
}

function runFfmpeg(args, timeoutMs = 120000, onProgress = null) {
  return new Promise((resolve, reject) => {
    if (!ffmpegAvailable) {
      return reject(new Error("FFmpeg មិនទាន់អាចប្រើបាននៅលើ Server នេះទេ។"));
    }
    const child = spawn(ffmpegPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let stdoutBuffer = "";
    let settled = false;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      if (!settled) {
        settled = true;
        reject(new Error("FFmpeg ដំណើរការលើសពេលកំណត់ (Timeout)។"));
      }
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      if (!onProgress) return;
      stdoutBuffer = (stdoutBuffer + chunk.toString()).slice(-4000);
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || "";
      for (const line of lines) {
        // FFmpeg versions may emit out_time_us or legacy out_time_ms; both are microseconds.
        const match = line.match(/^out_time_(?:us|ms)=(\d+)/);
        if (match) onProgress(Number(match[1]));
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-20000);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      if (!settled) { settled = true; reject(err); }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (code === 0) return resolve(stderr);
      reject(new Error(`FFmpeg error (code ${code}): ${stderr.slice(-1000)}`));
    });
  });
}

function recoverOcrJson(raw) {
  const frames = [];
  const framePattern = /"time"\s*:\s*([0-9]+(?:\.[0-9]+)?)[\s\S]*?"boxes"\s*:\s*\[([\s\S]*?)\]/g;
  for (const frameMatch of raw.matchAll(framePattern)) {
    const boxes = [];
    for (const objectMatch of frameMatch[2].matchAll(/\{([^{}]*)\}/g)) {
      const values = [...objectMatch[1].matchAll(/-?\d+(?:\.\d+)?/g)].map(v => Number(v[0]));
      if (values.length < 4 || values.slice(0, 4).some(v => !Number.isFinite(v))) continue;
      const [x, y, width, height] = values;
      if (x < 0 || x > 1 || y < 0 || y > 1 || width <= 0 || width > 1 || height <= 0 || height > 1) continue;
      boxes.push({ x, y, width, height });
    }
    frames.push({ time: Number(frameMatch[1]), boxes });
  }
  return frames.length ? { frames } : null;
}

async function callGeminiJson(contents, label) {
  let data = {};
  let response = null;
  const isOcr = label.startsWith("OCR source text cover");
  const maxAttempts = isOcr ? 3 : 6;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
          body: JSON.stringify({ contents, generationConfig: { temperature: 0.1, responseMimeType: "application/json", maxOutputTokens: 8192 } }),
          signal: AbortSignal.timeout(180000)
        }
      );
      data = await response.json().catch(() => ({}));
      if (response.ok) break;
      const retryable = [408, 429, 500, 502, 503, 504].includes(response.status);
      if (!retryable || attempt === maxAttempts - 1) {
        throw new Error(data.error?.message || `Gemini ${label} failed (HTTP ${response.status}).`);
      }
      const delay = isOcr ? [2500, 5000][attempt] : [5000, 10000, 20000, 35000, 50000][attempt];
      console.warn(`Gemini ${label} unavailable (${response.status}); retry ${attempt + 1}/${maxAttempts - 1} after ${delay}ms`);
      await wait(delay);
    } catch (error) {
      // HTTP errors already handled above should not be retried unless explicitly transient.
      if (response && !response.ok && ![408, 429, 500, 502, 503, 504].includes(response.status)) throw error;
      if (response && !response.ok && attempt === maxAttempts - 1) throw error;
      response = null;
      if (attempt === maxAttempts - 1) {
        throw new Error(`មិនអាចភ្ជាប់ Gemini សម្រាប់ ${label} បានទេ បន្ទាប់ពីសាកល្បង ${maxAttempts} ដង។ ${error.message || ""}`);
      }
      const delay = [5000, 10000, 20000, 35000, 50000][attempt];
      console.warn(`Gemini network error (${label}); retry ${attempt + 1}/${maxAttempts - 1} after ${delay}ms: ${error.message}`);
      await wait(delay);
    }
  }
  if (!response?.ok) throw new Error(`Gemini ${label} មិនបានឆ្លើយតបត្រឹមត្រូវទេ។`);
  const candidate = data.candidates?.[0];
  const raw = candidate?.content?.parts?.map(p => p.text || "").join("").trim() || "";
  const cleaned = raw.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  try { return JSON.parse(cleaned); }
  catch {
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");
    if (first >= 0 && last > first) { try { return JSON.parse(cleaned.slice(first, last + 1)); } catch {} }
    if (isOcr) {
      const recovered = recoverOcrJson(cleaned);
      if (recovered) {
        console.warn("Recovered malformed Gemini OCR JSON into " + recovered.frames.reduce((n, frame) => n + frame.boxes.length, 0) + " cover boxes.");
        return recovered;
      }
    }
    const reason = candidate?.finishReason || "unknown";
    console.error(`Gemini invalid JSON (${label}); finishReason=${reason}; response=${raw.slice(0, 1200)}`);
    if (reason === "MAX_TOKENS") throw new Error(`Gemini បានកាត់លទ្ធផល ${label} ព្រោះលើសចំនួន Token។ សូមប្រើវីដេអូខ្លីជាងនេះ។`);
    throw new Error(`Gemini មិនបានផ្ញើ JSON ពេញលេញសម្រាប់ ${label} ទេ។ សូមសាកល្បងម្ដងទៀត។`);
  }
}
function isValidKhmerText(value) {
  const text = String(value || "").trim();
  const khmerLetters = (text.match(/[\u1780-\u17FF]/g) || []).length;
  // Names, abbreviations and numbers may legitimately remain in Latin script.
  return text.length >= 2 && khmerLetters >= 1;
}

async function transcribeAndDiarizeAudioToKhmer(audioPath, sourceLanguage = "auto") {
  if (!process.env.GEMINI_API_KEY) throw new Error("សូមកំណត់ GEMINI_API_KEY នៅ Render ជាមុនសិន។");
  const probe = await runFfmpeg(["-hide_banner", "-i", audioPath, "-f", "null", "-"], 60000);
  const durationMatch = probe.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}\.\d+)/);
  const duration = durationMatch
    ? Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])
    : 0;
  if (!duration) throw new Error("មិនអាចអានរយៈពេលសំឡេងដើមបានទេ។");
  // Short chunks keep Gemini's structured response below its output-token limit.
  const CHUNK_SECONDS = 18;
  const allSegments = [];
  // The user does not need to know or select the source language.
  // Always identify the spoken language from the audio itself.
  const langHint = "Automatically detect the actual spoken language from this audio. Do not assume a language based on the video, filename, or user settings.";

  // Ignore a trailing fragment shorter than 250 ms; it cannot contain a usable speech segment and FFmpeg emits an empty WAV header for it.
  for (let offset = 0, chunkIndex = 0; offset + 0.25 <= duration; offset += CHUNK_SECONDS, chunkIndex++) {
    const chunkPath = path.join(OUTPUT_DIR, crypto.randomUUID() + "-transcribe-chunk.wav");
    try {
      // Use uncompressed PCM WAV for Gemini; MP3 segments can occasionally be rejected as malformed.
      let audioBuffer = null;
      let extractionError = null;
      for (let extractAttempt = 0; extractAttempt < 2; extractAttempt++) {
        try {
          safeUnlink(chunkPath);
          const chunkDuration = Math.min(CHUNK_SECONDS, duration - offset);
          if (!Number.isFinite(chunkDuration) || chunkDuration < 0.25) {
            // Safety guard for a tiny trailing fragment; skip it rather than sending an empty WAV to Gemini.
            break;
          }
          const ffmpegDetails = await runFfmpeg([
            "-y", "-hide_banner", "-i", audioPath,
            "-map", "0:a:0", "-vn",
            "-af", "atrim=start=" + offset + ":duration=" + chunkDuration + ",asetpts=PTS-STARTPTS,aresample=16000",
            "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav", chunkPath
          ], 90000);
          const candidateAudio = await fs.promises.readFile(chunkPath);
          const hasRiff = candidateAudio.length >= 44 &&
            candidateAudio.toString("ascii", 0, 4) === "RIFF" &&
            candidateAudio.toString("ascii", 8, 12) === "WAVE";
          const dataChunk = hasRiff ? candidateAudio.indexOf("data", 12, "ascii") : -1;
          const pcmBytes = dataChunk >= 0 && dataChunk + 8 <= candidateAudio.length
            ? candidateAudio.readUInt32LE(dataChunk + 4) : 0;
          if (!hasRiff || pcmBytes < 2048 || candidateAudio.length < 2048) {
            throw new Error("FFmpeg produced no usable PCM audio at chunk " + (chunkIndex + 1) +
              " (offset=" + offset + "s, duration=" + chunkDuration + "s, bytes=" +
              candidateAudio.length + ", pcmBytes=" + pcmBytes + "). FFmpeg: " +
              String(ffmpegDetails || "").slice(-500));
          }
          audioBuffer = candidateAudio;
          break;
        } catch (error) {
          extractionError = error;
          console.warn("Audio chunk " + (chunkIndex + 1) + " extraction retry " + (extractAttempt + 1) + "/2: " + error.message);
          if (extractAttempt === 0) await wait(1000);
        }
      }
      if (!audioBuffer) {
        throw new Error("មិនអាចបង្កើតឯកសារសំឡេង WAV ត្រឹមត្រូវនៅផ្នែកទី " + (chunkIndex + 1) + " បានទេ។ " + (extractionError?.message || ""));
      }

      let transcript = null;
      let transcriptError = null;
      for (let transcriptAttempt = 0; transcriptAttempt < 3; transcriptAttempt++) {
        try {
          transcript = await callGeminiJson([{
            parts: [
              { text: `Listen carefully to this audio. ${langHint}
Transcribe only dialogue actually spoken in its ORIGINAL language. Timestamps are seconds relative to this audio chunk.
Return one valid JSON object, with no markdown or extra text, using exactly this structure:
{"segments":[{"start":0.0,"end":2.5,"speaker":"speaker_1","gender":"female","sourceText":"exact spoken words"}]}
Every segment MUST have numeric start and end, a string speaker, gender male or female based on the audible voice, and non-empty sourceText. Listen to the voice itself to identify whether each speaker sounds male or female; do not guess from the dialogue, names, or story. Use unknown only when the voice genuinely cannot be identified. Keep the same gender for the same speaker throughout this audio chunk.
If there is no intelligible speech, return exactly {"segments":[]}. Never omit the segments array. Never invent dialogue. Split at speaker changes and sentence boundaries; exclude music and sound effects.` },
              { inlineData: { mimeType: "audio/wav", data: audioBuffer.toString("base64") } }
            ]
          }], "audio transcription chunk " + (chunkIndex + 1));
          if (!Array.isArray(transcript?.segments)) {
            throw new Error("missing segments array");
          }
          break;
        } catch (error) {
          transcriptError = error;
          transcript = null;
          console.warn("Gemini transcription chunk " + (chunkIndex + 1) + " invalid; retry " + (transcriptAttempt + 1) + "/3: " + error.message);
          if (transcriptAttempt < 2) await wait([1500, 4000][transcriptAttempt]);
        }
      }
      if (!transcript || !Array.isArray(transcript.segments)) {
        throw new Error("Gemini មិនបានផ្តល់បញ្ជីសំឡេងត្រឹមត្រូវនៅផ្នែកទី " + (chunkIndex + 1) + " បន្ទាប់ពីសាកល្បង 3 ដង។ " + (transcriptError?.message || ""));
      }
      const sourceSegments = transcript.segments.map((item, i) => {
        if (!item || typeof item !== "object") return null;
        const localStart = Number(item.start);
        const localEnd = Number(item.end);
        const sourceText = String(item.sourceText || item.text || "").trim();
        if (!Number.isFinite(localStart) || !Number.isFinite(localEnd) || localEnd <= localStart || !sourceText) return null;
        return {
          start: offset + Math.max(0, localStart),
          end: offset + Math.min(CHUNK_SECONDS, Math.max(localStart, localEnd)),
          speaker: "chunk" + chunkIndex + "_" + String(item.speaker || ("speaker_" + (i + 1))),
          gender: ["male", "female"].includes(String(item.gender || "").toLowerCase()) ? String(item.gender).toLowerCase() : "unknown",
          sourceText
        };
      }).filter(Boolean);
      if (!sourceSegments.length) continue;

      let translated = null;
      let translationError = null;
      for (let translationAttempt = 0; translationAttempt < 3; translationAttempt++) {
        try {
          translated = await callGeminiJson([{
            parts: [{ text: `Translate every sourceText into natural, faithful, conversational Khmer.
Return valid JSON only. Keep exactly one output item for every input item, in the SAME ORDER. Preserve each item's start, end, speaker and gender exactly.
Required format: {"segments":[{"start":0.0,"end":2.5,"speaker":"speaker_1","gender":"female","text":"អត្ថបទខ្មែរ"}]}
Every text field MUST contain Khmer script. Never return source-language text, empty text, explanations, summaries, or markdown. Keep names and numbers accurate. Do not merge or omit any segment.
Input:
${JSON.stringify({ segments: sourceSegments })}` }]
          }], "Khmer text translation chunk " + (chunkIndex + 1));
          if (!Array.isArray(translated?.segments) || translated.segments.length !== sourceSegments.length) {
            throw new Error("Gemini returned a missing or incomplete segments array.");
          }
          break;
        } catch (error) {
          translationError = error;
          translated = null;
          console.warn("Gemini translation chunk " + (chunkIndex + 1) + " retry " + (translationAttempt + 1) + "/3: " + error.message);
          if (translationAttempt < 2) await wait([4000, 10000][translationAttempt]);
        }
      }
      if (!translated || !Array.isArray(translated.segments) || translated.segments.length !== sourceSegments.length) {
        throw new Error("Gemini មិនអាចបកប្រែអត្ថបទនៅផ្នែកទី " + (chunkIndex + 1) + " បានទេ។ " + (translationError?.message || ""));
      }

      const segments = sourceSegments.map((source, i) => ({
        start: source.start,
        end: source.end,
        speaker: source.speaker,
        gender: source.gender,
        text: String(translated.segments[i]?.text || "").trim()
      }));
      for (let i = 0; i < segments.length; i++) {
        // Keep a valid Khmer translation; repair only empty or foreign-script output.
        let repairedText = isValidKhmerText(segments[i].text) ? segments[i].text : "";
        let repairError = null;
        if (!repairedText) {
          for (let repairAttempt = 0; repairAttempt < 3; repairAttempt++) {
            try {
              const repairPrompt = `Translate this spoken dialogue from ANY language into natural, faithful Cambodian Khmer.
Identify the source language from the words. Preserve meaning, names and intent.
Return exactly one JSON object: {"text":"ឃ្លាខ្មែរ"}.
The text value MUST contain Khmer Unicode letters (U+1780-U+17FF).
Never copy or transliterate the source language. Do not explain or summarize.
Dialogue: ${sourceSegments[i].sourceText}`;
              const repaired = await callGeminiJson([
                { parts: [{ text: repairPrompt }] }
              ], "single-segment Khmer repair");
              const candidateText = String(repaired?.text || "").trim();
              if (isValidKhmerText(candidateText)) {
                repairedText = candidateText;
                break;
              }
              repairError = new Error("Gemini returned text without Khmer script.");
            } catch (error) {
              repairError = error;
              console.warn("Khmer repair retry " + (repairAttempt + 1) + "/3: " + error.message);
            }
            if (!repairedText && repairAttempt < 2) await wait([5000, 12000][repairAttempt]);
          }
        }
        if (!repairedText) {
          throw new Error("Gemini មិនអាចបកប្រែឃ្លាមួយនៅផ្នែកទី " + (chunkIndex + 1) + " ជាភាសាខ្មែរបានទេ។ " + (repairError?.message || ""));
        }
        segments[i].text = repairedText;
      }
      allSegments.push(...segments);
    } finally {
      safeUnlink(chunkPath);
    }
  }
  if (!allSegments.length) throw new Error("មិនអាចរកឃើញសំឡេងនិយាយក្នុងវីដេអូនេះទេ។");
  return allSegments.sort((a, b) => a.start - b.start);
}

let lastEdgeTtsRequestAt = 0;
const EDGE_TTS_MIN_INTERVAL_MS = 1000;
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function synthesizeKhmerSpeech(text, voiceId, voiceType = "female") {
  const cleanText = String(text || "").trim().slice(0, 4500);
  if (!cleanText || !isValidKhmerText(cleanText)) {
    throw new Error("អត្ថបទសម្រាប់បង្កើតសំឡេងមិនមែនជាភាសាខ្មែរត្រឹមត្រូវទេ។");
  }
  // AI dubbing uses Microsoft Khmer Neural TTS by default.
  // ElevenLabs is used only when an explicitly consented Human Voice Clone ID is supplied.
  const selectedVoiceId = String(voiceId || "").trim();
  if (selectedVoiceId && process.env.ELEVENLABS_API_KEY) {
    const response = await fetch("https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(selectedVoiceId) + "?output_format=mp3_44100_128", {
      method: "POST",
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "Content-Type": "application/json", "Accept": "audio/mpeg" },
      body: JSON.stringify({ text: cleanText, model_id: ELEVENLABS_MODEL, voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
      signal: AbortSignal.timeout(120000)
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw new Error(detail.detail?.message || "ElevenLabs TTS failed (HTTP " + response.status + ").");
    }
    const audio = Buffer.from(await response.arrayBuffer());
    if (!audio.length) throw new Error("ElevenLabs មិនបានបង្កើតឯកសារសំឡេងទេ។");
    return audio;
  }
  const voice = voiceType === "male" ? "km-KH-PisethNeural" : "km-KH-SreymomNeural";
  const audioPath = path.join(OUTPUT_DIR, crypto.randomUUID() + "-khmer-tts.mp3");
  try {
    let lastError;
    for (let attempt = 0; attempt < 4; attempt++) {
      const waitForSlot = Math.max(0, EDGE_TTS_MIN_INTERVAL_MS - (Date.now() - lastEdgeTtsRequestAt));
      if (waitForSlot) await wait(waitForSlot);
      lastEdgeTtsRequestAt = Date.now();
      try {
        const tts = new EdgeTTS({ voice, lang: "km-KH", outputFormat: "audio-24khz-96kbitrate-mono-mp3", timeout: 90000 });
        await tts.ttsPromise(cleanText, audioPath);
        const audio = await fs.promises.readFile(audioPath);
        if (!audio.length) throw new Error("Khmer TTS បានបង្កើតឯកសារសំឡេងទទេ។");
        return audio;
      } catch (error) {
        lastError = error;
        safeUnlink(audioPath);
        const message = String(error?.message || error);
        const rateLimited = /429|too many requests|unexpected server response/i.test(message);
        if (!rateLimited || attempt === 3) break;
        const backoff = [8000, 20000, 45000][attempt];
        console.warn("Khmer TTS rate limited; retry " + (attempt + 1) + "/3 after " + backoff + "ms");
        await wait(backoff);
      }
    }
    console.error("Microsoft Khmer TTS error:", lastError);
    throw new Error("សេវា Khmer TTS កំពុងកំណត់ចំនួនសំណើ។ សូមសាកល្បងម្ដងទៀតពេលក្រោយ។ (" + (lastError?.message || "TTS unavailable") + ")");
  } finally {
    safeUnlink(audioPath);
  }
}
async function getAudioDurationSeconds(audioPath) {
  // Some streamed TTS MP3 files do not expose a container Duration field.
  const probe = await runFfmpeg(["-hide_banner", "-i", audioPath, "-f", "null", "-"], 60000);
  const duration = probe.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}\.\d+)/);
  if (duration) return Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
  const progress = [...probe.matchAll(/time=(\d{2}):(\d{2}):(\d{2}\.\d+)/g)].pop();
  if (progress) return Number(progress[1]) * 3600 + Number(progress[2]) * 60 + Number(progress[3]);
  throw new Error("មិនអាចអានរយៈពេលសំឡេង TTS បានទេ។ ឯកសារសំឡេងអាចខូច ឬមិនពេញលេញ។");
}


function escapeAssText(value) {
  return String(value || "").replace(/\\/g, "／").replace(/[{}\r\n]/g, " ").replace(/\s+/g, " ").trim();
}

async function createOcrOverlay(videoPath, duration, width, height, job) {
  const frameDir = path.join(OUTPUT_DIR, crypto.randomUUID() + "-ocr-frames");
  fs.mkdirSync(frameDir, { recursive: true });
  const frameInterval = Math.max(1.5, duration / 24);
  const sampleTimes = [];
  for (let time = 0.4; time < duration && sampleTimes.length < 24; time += frameInterval) {
    sampleTimes.push(Number(time.toFixed(2)));
  }
  if (!sampleTimes.length) sampleTimes.push(0);
  const detections = [];
  try {
    const frames = [];
    for (let i = 0; i < sampleTimes.length; i++) {
      const framePath = path.join(frameDir, "frame-" + i + ".jpg");
      await runFfmpeg(["-y", "-hide_banner", "-ss", String(sampleTimes[i]), "-i", videoPath,
        "-frames:v", "1", "-vf", "scale=768:-2", "-q:v", "4", framePath], 45000);
      const bytes = await fs.promises.readFile(framePath);
      if (bytes.length) frames.push({ time: sampleTimes[i], data: bytes.toString("base64") });
    }
    for (let offset = 0; offset < frames.length; offset += 6) {
      const batch = frames.slice(offset, offset + 6);
      const prompt = `Inspect these video frames in order. Timestamps in seconds: ${batch.map(f => f.time).join(", ")}.
Detect ALL visible non-Khmer writing (Chinese, Thai, Vietnamese, Japanese, Korean, etc.) that is readable. Ignore logos and watermarks only when they contain no readable writing. Do not invent text.
Return bounding boxes for every readable original text region, normalized from 0 to 1 relative to each full frame. Include the full text plus a VERY GENEROUS margin on every side (at least 12% of the box width and height) so no original character or edge is left visible. Track the same text across frames. Do not translate it and do not generate replacement text. Every box must include x, y, width, height; sourceText is optional.
Return strict JSON only in this exact shape:
{"frames":[{"time":0.4,"boxes":[{"x":0.1,"y":0.7,"width":0.8,"height":0.1,"sourceText":"visible words"}]}]}
Include a frame row for each supplied timestamp.`;
      const parts = [{ text: prompt }];
      for (const frame of batch) {
        parts.push({ text: "FRAME_TIME_SECONDS=" + frame.time });
        parts.push({ inlineData: { mimeType: "image/jpeg", data: frame.data } });
      }
      let result;
      try {
        result = await callGeminiJson([{ parts }], "OCR source text cover " + (Math.floor(offset / 6) + 1));
      } catch (error) {
        // OCR is a visual enhancement: a temporary Gemini outage must not cancel Khmer dubbing.
        console.warn("OCR batch skipped after Gemini failure; continuing MP4 render:", error.message);
        continue;
      }
      for (const row of (Array.isArray(result.frames) ? result.frames : [])) {
        const time = Number(row.time);
        if (!Number.isFinite(time)) continue;
        const frameEnd = Math.min(duration, time + frameInterval + 0.5);
        for (const box of (Array.isArray(row.boxes) ? row.boxes : [])) {
          const x = Math.max(0, Math.min(0.98, Number(box.x) || 0));
          const y = Math.max(0, Math.min(0.98, Number(box.y) || 0));
          const w = Math.max(0.02, Math.min(1 - x, Number(box.width) || 0));
          const h = Math.max(0.02, Math.min(1 - y, Number(box.height) || 0));
          detections.push({ start: Math.max(0, time - 0.25), end: Math.max(time + 0.5, frameEnd),
            x: Math.round(x * width), y: Math.round(y * height),
            w: Math.round(w * width), h: Math.round(h * height) });
        }
      }
    }
    // Blur only the detected text areas. Enlarged crops ensure every original glyph is concealed.
    // Each patch is blurred independently and overlaid only during the detected time window.
    const graph = [];
    let currentVideo = "[0:v:0]";
    for (let i = 0; i < detections.length; i++) {
      const item = detections[i];
      const marginX = Math.max(24, Math.round(item.w * 0.18));
      const marginY = Math.max(18, Math.round(item.h * 0.28));
      let x = Math.max(0, item.x - marginX);
      let y = Math.max(0, item.y - marginY);
      let right = Math.min(width, item.x + item.w + marginX);
      let bottom = Math.min(height, item.y + item.h + marginY);
      // H.264 4:2:0 crop dimensions and offsets must be even.
      x = Math.max(0, x - (x % 2));
      y = Math.max(0, y - (y % 2));
      let w = Math.max(2, right - x);
      let h = Math.max(2, bottom - y);
      w -= w % 2;
      h -= h % 2;
      const blurRadius = Math.max(18, Math.min(48, Math.round(Math.min(w, h) * 0.32)));
      const base = "ocrbase" + i;
      const source = "ocrsrc" + i;
      const patch = "ocrblur" + i;
      const output = "ocrvideo" + i;
      graph.push(currentVideo + "split=2[" + base + "][" + source + "]");
      graph.push("[" + source + "]crop=" + w + ":" + h + ":" + x + ":" + y +
        ",boxblur=" + blurRadius + ":10:2:2[" + patch + "]");
      graph.push("[" + base + "][" + patch + "]overlay=" + x + ":" + y +
        ":enable='between(t," + item.start.toFixed(2) + "," + item.end.toFixed(2) + ")'[" + output + "]");
      currentVideo = "[" + output + "]";
    }
    job.storyTitle = "";
    job.ocrCount = detections.length;
    job.ocrMode = "localized-strong-blur";
    console.log("OCR localized blur regions:", detections.length);
    return { assPath: null, filter: graph.length ? graph.join(";") + ";" + currentVideo + "null[vout]" : "[0:v:0]null[vout]" };
  } finally {
    for (const name of await fs.promises.readdir(frameDir).catch(() => [])) safeUnlink(path.join(frameDir, name));
    fs.rmdir(frameDir, () => {});
  }
}

async function processVideoJob(jobId, inputVideoPath) {
  const job = jobs.get(jobId);
  if (!job) return;

  const extractedAudioPath = path.join(OUTPUT_DIR, `${jobId}-source.mp3`);
  const dubbedAudioPath = path.join(OUTPUT_DIR, `${jobId}-khmer.mp3`);
  const outputVideoPath = path.join(OUTPUT_DIR, `${jobId}-dubbed.mp4`);

  let segmentAudioPaths = [];
  let ocrOverlay = null;
  try {
    // 1. ដកសំឡេងចេញពីវីដេអូដើម
    job.status = "extracting_audio";
    job.progress = 15;
    job.message = "កំពុងដកសំឡេងចេញពីវីដេអូ...";
    const sourceProbe = await runFfmpeg([
      "-y",
      "-hide_banner",
      "-i",
      inputVideoPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-b:a",
      "64k",
      extractedAudioPath,
    ]);
    const durationMatch = sourceProbe.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}\.\d+)/);
    const sourceDuration = durationMatch
      ? (Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])).toFixed(3)
      : null;
    const sourceHasAudio = /Audio:/i.test(sourceProbe);
    if (!sourceHasAudio && !job.replaceOriginalAudio) {
      job.message = "វីដេអូនេះគ្មានសំឡេងដើម ដូច្នេះនឹងដាក់សំឡេងខ្មែរថ្មីជំនួស។";
    }

    // 2. Gemini បកប្រែ និងបែងចែកអ្នកនិយាយតាមពេលវេលា
    job.status = "translating";
    job.progress = 35;
    job.message = "កំពុងស្តាប់ បកប្រែ និងសម្គាល់សំឡេងប្រុស/ស្រីតាមតួអង្គ...";
    const speakerSegments = await transcribeAndDiarizeAudioToKhmer(extractedAudioPath, job.sourceLanguage);
    job.translatedText = speakerSegments.map(s => s.text).join(" ");
    job.speakerCount = new Set(speakerSegments.map(s => s.speaker)).size;
    job.segmentCount = speakerSegments.length;

    // 2b. Detect visible writing in sampled frames, translate it, and prepare timed cover/text overlays.
    if (job.translateOnScreenText) {
      // The audio extraction command uses -vn, so probe the original video stream separately.
      const videoProbe = await runFfmpeg([
        "-hide_banner", "-i", inputVideoPath, "-map", "0:v:0",
        "-frames:v", "1", "-f", "null", "-"
      ], 60000);
      const videoSize = videoProbe.match(/Video:.*?(\d{2,5})x(\d{2,5})/s);
      if (!videoSize) throw new Error("មិនអាចអានទំហំរូបភាពវីដេអូសម្រាប់ OCR បានទេ។");
      job.status = "ocr_translating";
      job.progress = 40;
      job.message = "កំពុងស្គាល់អក្សរលើវីដេអូ បកប្រែជាខ្មែរ និងរៀបចំបិទអក្សរដើម...";
      ocrOverlay = await createOcrOverlay(inputVideoPath, Number(sourceDuration) || 0, Number(videoSize[1]), Number(videoSize[2]), job);
      job.message = "បានស្គាល់អក្សរលើវីដេអូ " + (job.ocrCount || 0) + " កន្លែង" + (job.storyTitle ? " · បានបង្កើតចំណងជើងខ្មែរ" : "") + "។";
    }

    // 3. បង្កើតសំឡេងខ្មែរដាច់ដោយឡែកសម្រាប់អ្នកនិយាយនីមួយៗ
    job.status = "generating_speech";
    segmentAudioPaths = [];
    const filterParts = [];
    const mixInputs = [];
    const scheduledStarts = [];
    const tempoFilters = [];
    // Generate two Khmer Neural TTS segments at a time to reduce total waiting time.
    const generated = new Array(speakerSegments.length);
    let nextTtsIndex = 0;
    async function ttsWorker() {
      while (true) {
        const i = nextTtsIndex++;
        if (i >= speakerSegments.length) return;
        const segment = speakerSegments[i];
        const gender = segment.gender === "male" || segment.gender === "female" ? segment.gender : "female";
        const audioBuffer = await synthesizeKhmerSpeech(segment.text, job.useHumanVoice ? job.voiceId : null, gender);
        const segmentPath = path.join(OUTPUT_DIR, jobId + "-segment-" + i + ".mp3");
        await fs.promises.writeFile(segmentPath, audioBuffer);
        const actualDuration = await getAudioDurationSeconds(segmentPath);
        generated[i] = { segmentPath, actualDuration, gender };
        job.progress = Math.min(78, 42 + Math.round((generated.filter(Boolean).length / speakerSegments.length) * 34));
        job.message = "កំពុងបង្កើតសំឡេងខ្មែរ " + generated.filter(Boolean).length + "/" + speakerSegments.length + " · ដំណើរការពីរផ្នែកក្នុងពេលតែមួយ...";
      }
    }
    await Promise.all(Array.from({ length: Math.min(2, speakerSegments.length) }, () => ttsWorker()));
    for (let i = 0; i < speakerSegments.length; i++) {
      const segment = speakerSegments[i];
      const item = generated[i];
      segmentAudioPaths.push(item.segmentPath);
      // Keep the translated line anchored to the original speaker's timestamp.
      // Speed up longer Khmer lines to fit their original speech window as closely as possible.
      const scheduledStart = Math.max(0, Number(segment.start) || 0);
      const targetDuration = Math.max(0.35, (Number(segment.end) || scheduledStart + item.actualDuration) - scheduledStart);
      const tempoRatio = Math.min(1.6, Math.max(1, item.actualDuration / targetDuration));
      let remainingTempo = tempoRatio;
      const tempoParts = [];
      while (remainingTempo > 2.0) {
        tempoParts.push("atempo=2.0");
        remainingTempo /= 2.0;
      }
      if (remainingTempo > 1.001) tempoParts.push("atempo=" + remainingTempo.toFixed(4));
      tempoFilters.push(tempoParts.length ? tempoParts.join(",") + "," : "");
      scheduledStarts.push(scheduledStart);
    }
    const audioMixArgs = ["-y", "-hide_banner"];
    for (const segmentPath of segmentAudioPaths) audioMixArgs.push("-i", segmentPath);
    speakerSegments.forEach((segment, i) => {
      const delay = Math.max(0, Math.round(scheduledStarts[i] * 1000));
      filterParts.push("[" + i + ":a]" + tempoFilters[i] + "adelay=" + delay + ":all=1,volume=1.0[a" + i + "]");
      mixInputs.push("[a" + i + "]");
    });
    filterParts.push(`${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=longest:dropout_transition=0,alimiter=limit=0.95[outa]`);
    audioMixArgs.push("-filter_complex", filterParts.join(";"), "-map", "[outa]", "-c:a", "libmp3lame", "-b:a", "128k", dubbedAudioPath);
    await runFfmpeg(audioMixArgs, 10 * 60 * 1000);

    // 4. បញ្ចូលសំឡេងខ្មែរត្រឡប់ចូលវីដេអូ MP4
    job.status = "rendering_mp4";
    job.progress = 85;
    job.message = "កំពុងផលិតវីដេអូ MP4...";
    console.log("Starting MP4 render for job " + jobId + " (duration=" + (sourceDuration || "unknown") + "s, OCR=" + Boolean(ocrOverlay) + ")");

    if (job.replaceOriginalAudio) {
      const renderArgs = [
        "-y", "-hide_banner",
        "-i", inputVideoPath,
        "-i", dubbedAudioPath,
        ...(ocrOverlay
          ? ["-filter_complex", ocrOverlay.filter, "-map", "[vout]"]
          : ["-map", "0:v:0"]),
        "-map", "1:a:0",
        ...(ocrOverlay
          ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p"]
          : ["-c:v", "copy"]),
        "-c:a", "aac",
        "-b:a", "128k",
        "-af", "apad",
        "-movflags", "+faststart",
      ];
      if (sourceDuration) renderArgs.push("-t", sourceDuration);
      renderArgs.push("-progress", "pipe:1", "-nostats", outputVideoPath);
      await runFfmpeg(renderArgs, 30 * 60 * 1000, (outTimeUs) => {
        const durationUs = Math.max(1, (Number(sourceDuration) || 1) * 1000000);
        const renderPercent = Math.max(0, Math.min(1, outTimeUs / durationUs));
        job.progress = Math.min(99, 85 + Math.floor(renderPercent * 14));
        job.message = "កំពុងផលិត MP4... " + job.progress + "%";
        if (job.progress % 2 === 1) console.log("MP4 render progress " + job.progress + "% for job " + jobId);
      });
    } else {
      const combinedFilters = [];
      if (sourceHasAudio) {
        combinedFilters.push("[0:a]volume=0.25[a0];[1:a]apad,volume=1.0[a1];[a0][a1]amix=inputs=2:duration=first:dropout_transition=2[aout]");
      }
      if (ocrOverlay) combinedFilters.push(ocrOverlay.filter);
      const renderArgs = [
        "-y", "-hide_banner",
        "-i", inputVideoPath,
        "-i", dubbedAudioPath,
        ...(combinedFilters.length ? ["-filter_complex", combinedFilters.join(";")] : []),
        ...(ocrOverlay ? ["-map", "[vout]"] : ["-map", "0:v:0"]),
        ...(sourceHasAudio ? ["-map", "[aout]"] : ["-map", "1:a:0"]),
        ...(ocrOverlay
          ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p"]
          : ["-c:v", "copy"]),
        "-c:a", "aac",
        "-b:a", "128k",
        "-movflags", "+faststart",
      ];
      if (sourceDuration) renderArgs.push("-t", sourceDuration);
      renderArgs.push("-progress", "pipe:1", "-nostats", outputVideoPath);
      await runFfmpeg(renderArgs, 30 * 60 * 1000, (outTimeUs) => {
        const durationUs = Math.max(1, (Number(sourceDuration) || 1) * 1000000);
        const renderPercent = Math.max(0, Math.min(1, outTimeUs / durationUs));
        job.progress = Math.min(99, 85 + Math.floor(renderPercent * 14));
        job.message = "កំពុងផលិត MP4... " + job.progress + "%";
        if (job.progress % 2 === 1) console.log("MP4 render progress " + job.progress + "% for job " + jobId);
      });
    }

    const renderedFile = await fs.promises.stat(outputVideoPath).catch(() => null);
    if (!renderedFile || renderedFile.size < 1024) {
      throw new Error("ការផលិត MP4 មិនបានបង្កើតឯកសារលទ្ធផលត្រឹមត្រូវទេ។ សូមពិនិត្យ FFmpeg Logs។");
    }
    job.status = "completed";
    job.progress = 100;
    job.outputPath = outputVideoPath;
    job.downloadUrl = `/api/jobs/${jobId}/download`;
    job.message = "រួចរាល់! អាចទាញយកវីដេអូ MP4 បាន។";
  } catch (err) {
    console.error(`Job ${jobId} failed:`, err);
    job.status = "failed";
    job.error = err.message || "មានបញ្ហាក្នុងការបំលែងវីដេអូ។";
    job.message = job.error;
    safeUnlink(outputVideoPath);
  } finally {
    safeUnlink(inputVideoPath);
    safeUnlink(extractedAudioPath);
    safeUnlink(dubbedAudioPath);
    for (const segmentPath of segmentAudioPaths) safeUnlink(segmentPath);
    if (ocrOverlay?.assPath) safeUnlink(ocrOverlay.assPath);
  }
}

app.get("/", (_req, res) =>
  res.json({
    ok: true,
    app: "AI-VOICE-CLONE-KHMER-PRO",
    message: "Backend is running. Use /health for diagnostics.",
    health: "/health",
  })
);

app.get("/health", (_req, res) => {
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY);
  const elevenLabsConfigured = Boolean(process.env.ELEVENLABS_API_KEY);
  res.json({
    ok: true,
    app: "AI-VOICE-CLONE-KHMER-PRO",
    service: "independent-backend",
    uploadLimitMB: MAX_VIDEO_MB,
    geminiConfigured,
    elevenLabsConfigured,
    ttsProvider: "Microsoft Edge Khmer Neural TTS",
    ttsConfigured: true,
    ffmpegConfigured: ffmpegAvailable,
    processingReady: ffmpegAvailable && geminiConfigured,
  });
});

app.post("/api/translate", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY)
      return res.status(503).json({ ok: false, error: "សូមកំណត់ GEMINI_API_KEY នៅ Render ជាមុនសិន។" });
    const text = String(req.body?.text || "").trim();
    if (!text) return res.status(400).json({ ok: false, error: "សូមបញ្ចូលអត្ថបទសម្រាប់បកប្រែ។" });
    if (text.length > 30000)
      return res.status(413).json({ ok: false, error: "អត្ថបទវែងពេក។ សូមបំបែកជាផ្នែកតូចៗ។" });

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        GEMINI_MODEL
      )}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": process.env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Translate the following spoken transcript into natural, faithful Khmer. Preserve meaning, names, numbers and speaker intent. Return only the Khmer translation, without explanation.\n\n${text}`,
                },
              ],
            },
          ],
        }),
      }
    );
    const data = await response.json();
    if (!response.ok)
      return res
        .status(response.status)
        .json({ ok: false, error: data.error?.message || "Gemini មិនអាចបកប្រែបានទេ។" });
    const translatedText = data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || "")
      .join("")
      .trim();
    if (!translatedText)
      return res.status(502).json({ ok: false, error: "Gemini មិនបានត្រឡប់អត្ថបទបកប្រែទេ។" });
    res.json({ ok: true, model: GEMINI_MODEL, translatedText });
  } catch (error) {
    console.error("Gemini translation error:", error);
    res.status(500).json({ ok: false, error: "មានបញ្ហាក្នុងការភ្ជាប់ Gemini។" });
  }
});

app.post("/api/voices/clone", (req, res) => {
  audioUpload.single("sample")(req, res, async (error) => {
    if (error) return res.status(400).json({ ok: false, error: error.message });
    let rawPath = "";
    let mp3Path = "";
    try {
      if (!process.env.ELEVENLABS_API_KEY) {
        return res.status(503).json({ ok: false, error: "សូមកំណត់ ELEVENLABS_API_KEY នៅ Render ជាមុនសិន។" });
      }
      if (req.body?.voiceConsent !== "true") {
        return res.status(403).json({ ok: false, error: "ត្រូវមានការយល់ព្រមច្បាស់លាស់ពីម្ចាស់សំឡេងជាមុនសិន។" });
      }
      if (!req.file) {
        return res.status(400).json({ ok: false, error: "សូមផ្ទុកឯកសារសំឡេងគំរូ ឬថតសំឡេងម្ចាស់សំឡេងជាមុនសិន។" });
      }

      await fs.promises.mkdir(UPLOAD_DIR, { recursive: true });
      const ext = path.extname(req.file.originalname || "") || ".webm";
      rawPath = path.join(UPLOAD_DIR, crypto.randomUUID() + "-voice-sample" + ext);
      mp3Path = path.join(UPLOAD_DIR, crypto.randomUUID() + "-voice-sample.mp3");
      await fs.promises.writeFile(rawPath, req.file.buffer);
      await runFfmpeg([
        "-y", "-hide_banner", "-i", rawPath, "-vn", "-ac", "1",
        "-ar", "44100", "-b:a", "128k", mp3Path
      ], 90000);
      const normalizedAudio = await fs.promises.readFile(mp3Path);
      if (!normalizedAudio.length) {
        throw new Error("មិនអាចបម្លែងសំឡេងគំរូទៅជា MP3 បានទេ។");
      }

      const form = new FormData();
      form.append("name", String(req.body?.name || "Khmer Authorized Voice").trim().slice(0, 80));
      form.append("description", "Voice clone created with explicit voice-owner consent.");
      form.append("files", new Blob([normalizedAudio], { type: "audio/mpeg" }), "authorized-voice-sample.mp3");

      const upstream = await fetch("https://api.elevenlabs.io/v1/voices/add", {
        method: "POST",
        headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY },
        body: form,
        signal: AbortSignal.timeout(120000),
      });
      const data = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const detail = typeof data.detail === "string"
          ? data.detail
          : (data.detail?.message || data.detail?.status || "");
        return res.status(upstream.status).json({
          ok: false,
          error: detail || data.message || "ElevenLabs មិនអាចបង្កើត Voice Clone បានទេ។ សូមពិនិត្យគុណភាពសំឡេង និងគម្រោងគណនី។",
        });
      }
      if (!data.voice_id) {
        throw new Error("ElevenLabs មិនបានផ្ញើ Voice ID ត្រឡប់មកវិញទេ។");
      }
      return res.status(201).json({
        ok: true,
        voiceId: data.voice_id,
        requiresVerification: Boolean(data.requires_verification),
        message: "បានបង្កើត Voice Clone ពីសំឡេងដែលម្ចាស់បានអនុញ្ញាត។",
      });
    } catch (error) {
      console.error("Voice clone error:", error);
      return res.status(500).json({
        ok: false,
        error: error.message || "មានបញ្ហាក្នុងការបង្កើត Voice Clone។",
      });
    } finally {
      if (rawPath) safeUnlink(rawPath);
      if (mp3Path) safeUnlink(mp3Path);
    }
  });
});

app.post("/api/speech", async (req, res) => {
  try {
    const text = String(req.body?.text || "").trim();
    const voiceId = String(req.body?.voiceId || DEFAULT_VOICE_ID || "").trim();
    if (!text || text.length > 5000)
      return res.status(400).json({ ok: false, error: "អត្ថបទត្រូវមានពី 1 ដល់ 5000 តួអក្សរ។" });

    const audio = await synthesizeKhmerSpeech(text, voiceId);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Disposition", 'attachment; filename="khmer-voice.mp3"');
    res.setHeader("Content-Length", audio.length);
    res.send(audio);
  } catch (e) {
    console.error("Speech generation error:", e);
    res.status(500).json({ ok: false, error: e.message || "មានបញ្ហាក្នុងការបង្កើតសំឡេង។" });
  }
});

app.post("/api/media/probe", (req, res) => {
  videoUpload.single("video")(req, res, (error) => {
    if (error) {
      const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
      return res.status(tooLarge ? 413 : 400).json({
        ok: false,
        error: tooLarge
          ? `វីដេអូធំពេក។ ទំហំអតិបរមា ${MAX_VIDEO_MB} MB។`
          : error.message || "មិនអាចទទួលឯកសារបានទេ។",
      });
    }
    if (!req.file) return res.status(400).json({ ok: false, error: "សូមភ្ជាប់ឯកសារវីដេអូ។" });
    if (!ffmpegAvailable) {
      safeUnlink(req.file.path);
      return res.status(503).json({ ok: false, error: "FFmpeg មិនទាន់អាចប្រើបាននៅលើ Server នេះទេ។" });
    }
    const child = spawn(
      ffmpegPath,
      ["-hide_banner", "-i", req.file.path, "-map", "0:v:0", "-frames:v", "1", "-f", "null", "-"],
      { stdio: ["ignore", "ignore", "pipe"] }
    );
    let stderr = "";
    const timeout = setTimeout(() => child.kill("SIGKILL"), 30000);
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-20000);
    });
    child.on("error", (err) => {
      clearTimeout(timeout);
      safeUnlink(req.file.path);
      res.status(500).json({ ok: false, error: "មិនអាចចាប់ផ្តើម FFmpeg បានទេ។", detail: err.message });
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      safeUnlink(req.file.path);
      const duration = stderr.match(/Duration:\s*(\d{2}:\d{2}:\d{2}\.\d+)/)?.[1] || null;
      const videoStream = stderr.match(
        /Stream #\d+:\d+[^\n]*Video:([^,\n]+)[^\n]*?(\d{2,5}x\d{2,5})/
      );
      const audioStream = /Stream #\d+:\d+[^\n]*Audio:/.test(stderr);
      if (!duration && !videoStream)
        return res.status(422).json({
          ok: false,
          error: "FFmpeg មិនអាចអានវីដេអូនេះបានទេ។",
          detail: stderr.slice(-2500),
        });
      res.json({
        ok: true,
        inspected: true,
        duration,
        videoCodec: videoStream?.[1]?.trim() || null,
        resolution: videoStream?.[2] || null,
        hasAudio: audioStream,
        ffmpegExitCode: code,
      });
    });
  });
});

app.post("/api/jobs", (req, res) => {
  videoUpload.single("video")(req, res, (error) => {
    if (error) {
      const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
      return res.status(tooLarge ? 413 : 400).json({
        ok: false,
        error: tooLarge
          ? `វីដេអូធំពេក។ ទំហំអតិបរមា ${MAX_VIDEO_MB} MB។`
          : error.message || "មិនអាចទទួលឯកសារបានទេ។",
      });
    }
    if (!req.file) return res.status(400).json({ ok: false, error: "សូមភ្ជាប់ឯកសារវីដេអូ។" });

    const useAiVoice1 = req.body.useAiVoice1 === "true";
    const useAiVoice2 = req.body.useAiVoice2 === "true";
    const useHumanVoice = req.body.useHumanVoice === "true";
    const enabledVoiceCount = [useAiVoice1, useAiVoice2, useHumanVoice].filter(Boolean).length;
    if (enabledVoiceCount !== 1) {
      safeUnlink(req.file.path);
      return res.status(400).json({ ok: false, error: "សូមបើកជម្រើសសំឡេងតែមួយប៉ុណ្ណោះ៖ AI Voice 1, AI Voice 2 ឬ Human Voice Clone។" });
    }
    if (useHumanVoice && req.body.voiceConsent !== "true") {
      safeUnlink(req.file.path);
      return res.status(403).json({ ok: false, error: "ត្រូវមានការយល់ព្រមពីម្ចាស់សំឡេងជាមុនសិន។" });
    }
    const requestedVoiceId = String(req.body.voiceId || "").trim();
    if (useHumanVoice && !requestedVoiceId) {
      safeUnlink(req.file.path);
      return res.status(400).json({ ok: false, error: "សូមបង្កើត Human Voice Clone ដោយផ្ទុកសំឡេងគំរូជាមុនសិន។" });
    }
    // AI Voice 2 is optional. If it has no dedicated voice ID yet, fall back
    // to the account's default/auto-selected voice instead of rejecting the upload.
    const aiVoice2Fallback = useAiVoice2 && !AI_VOICE_2_ID;
    const voiceMode = useHumanVoice ? "clone" : useAiVoice2 ? (aiVoice2Fallback ? "ai1_fallback" : "ai2") : "ai1";
    const selectedVoiceId = useHumanVoice
      ? requestedVoiceId
      : useAiVoice2 && !aiVoice2Fallback
        ? AI_VOICE_2_ID
        : ""; // AI Voice 1 auto-selects a male/female voice from the ElevenLabs account.
    const jobId = crypto.randomUUID();
    const job = {
      id: jobId,
      status: "queued",
      progress: 5,
      message: aiVoice2Fallback
        ? "បានទទួលវីដេអូ។ AI Voice 2 មិនទាន់កំណត់ ដូច្នេះកំពុងប្រើសំឡេង AI លំនាំដើមជំនួស។"
        : "បានទទួលវីដេអូ កំពុងចាប់ផ្ដើមដំណើរការ...",
      originalName: req.file.originalname,
      sizeBytes: req.file.size,
      sourceLanguage: req.body.sourceLanguage || "auto",
      targetLanguage: "km",
      voiceMode,
      voiceId: selectedVoiceId,
      useAiVoice1,
      useAiVoice2,
      useHumanVoice,
      voiceType: req.body.voiceType === "male" ? "male" : "female",
      voiceConsent: req.body.voiceConsent === "true",
      translateOnScreenText: req.body.translateOnScreenText === "true",
      replaceOriginalAudio: req.body.replaceOriginalAudio !== "false",
      translatedText: null,
      downloadUrl: null,
      error: null,
      createdAt: new Date().toISOString(),
    };
    jobs.set(jobId, job);

    // ចាប់ផ្ដើមដំណើរការនៅ background
    setImmediate(() => {
      processVideoJob(jobId, req.file.path);
    });

    res.status(202).json({
      ok: true,
      jobId,
      status: job.status,
      progress: job.progress,
      message: job.message,
    });
  });
});

app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "រកមិនឃើញការងារនេះទេ។" });
  const { outputPath, ...publicJob } = job;
  res.json({ ok: true, job: publicJob });
});

// Serve the finished MP4 inline so the in-app video player can play and seek it.
app.get("/api/jobs/:id/stream", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "រកមិនឃើញការងារនេះទេ។" });
  if (job.status !== "completed" || !job.outputPath || !fs.existsSync(job.outputPath)) {
    return res.status(409).json({ ok: false, error: "វីដេអូមិនទាន់រួចរាល់សម្រាប់ចាក់មើលទេ។" });
  }
  const safeName = path.basename(job.originalName || "video.mp4", path.extname(job.originalName || ".mp4"));
  res.type("mp4");
  res.setHeader("Content-Disposition", `inline; filename="${safeName}-khmer.mp4"`);
  res.sendFile(job.outputPath);
});

app.get("/api/jobs/:id/download", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "រកមិនឃើញការងារនេះទេ។" });
  if (job.status !== "completed" || !job.outputPath || !fs.existsSync(job.outputPath)) {
    return res.status(409).json({ ok: false, error: "វីដេអូមិនទាន់រួចរាល់សម្រាប់ទាញយកទេ។" });
  }
  const safeName = path.basename(job.originalName || "video.mp4", path.extname(job.originalName || ".mp4"));
  res.download(job.outputPath, `${safeName}-khmer.mp4`);
});

app.use((error, _req, res, _next) => {
  console.error("Unhandled server error:", error);
  res.status(500).json({ ok: false, error: "មានបញ្ហាផ្នែក Server។" });
});

app.listen(PORT, "0.0.0.0", () =>
  console.log(`AI VOICE CLONE KHMER PRO backend listening on port ${PORT}`)
);
