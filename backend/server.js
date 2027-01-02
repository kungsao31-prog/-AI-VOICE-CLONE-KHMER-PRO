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

function runFfmpeg(args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    if (!ffmpegAvailable) {
      return reject(new Error("FFmpeg មិនទាន់អាចប្រើបាននៅលើ Server នេះទេ។"));
    }
    const child = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("FFmpeg ដំណើរការលើសពេលកំណត់ (Timeout)។"));
    }, timeoutMs);

    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-20000);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(stderr);
      reject(new Error(`FFmpeg error (code ${code}): ${stderr.slice(-1000)}`));
    });
  });
}

async function callGeminiJson(contents, label) {
  let data = {};
  let response;
  for (let attempt = 0; attempt < 4; attempt++) {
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
    const retryable = [429, 500, 502, 503, 504].includes(response.status);
    if (!retryable || attempt === 3) throw new Error(data.error?.message || `Gemini ${label} failed (HTTP ${response.status}).`);
    const delay = [3000, 8000, 16000][attempt];
    console.warn(`Gemini ${label} unavailable (${response.status}); retry ${attempt + 1}/3 after ${delay}ms`);
    await wait(delay);
  }
  const candidate = data.candidates?.[0];
  const raw = candidate?.content?.parts?.map(p => p.text || "").join("").trim() || "";
  const cleaned = raw.replace(/^\\s*```(?:json)?\\s*/i, "").replace(/\\s*```\\s*$/, "").trim();
  try { return JSON.parse(cleaned); }
  catch {
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");
    if (first >= 0 && last > first) { try { return JSON.parse(cleaned.slice(first, last + 1)); } catch {} }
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
  const CHUNK_SECONDS = 45;
  const allSegments = [];
  const langHint = sourceLanguage && sourceLanguage !== "auto"
    ? "The source language is " + sourceLanguage + "."
    : "Detect the spoken language automatically.";

  for (let offset = 0, chunkIndex = 0; offset < duration; offset += CHUNK_SECONDS, chunkIndex++) {
    const chunkPath = path.join(OUTPUT_DIR, crypto.randomUUID() + "-transcribe-chunk.mp3");
    try {
      await runFfmpeg([
        "-y", "-hide_banner", "-ss", String(offset), "-t", String(CHUNK_SECONDS),
        "-i", audioPath, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "64k", chunkPath
      ], 60000);
      const audioBuffer = await fs.promises.readFile(chunkPath);
      if (!audioBuffer.length) continue;

      const transcript = await callGeminiJson([{
        parts: [
          { text: `Listen carefully to this audio. ${langHint}
Transcribe spoken dialogue in its ORIGINAL language, not Khmer. Identify speakers and approximate timestamps relative to the beginning of this audio chunk.
Return only JSON:
{"segments":[{"start":0.0,"end":2.5,"speaker":"speaker_1","gender":"female","sourceText":"exact words spoken"}]}
Rules:
- Keep sourceText in the language actually spoken. Never invent or translate words.
- Keep speaker IDs consistent within this chunk. gender must be male, female, or unknown.
- Split at speaker changes and sentence boundaries.
- Exclude music and sound effects. Do not summarize.
- Return an empty array only when there is no speech.` },
          { inlineData: { mimeType: "audio/mp3", data: audioBuffer.toString("base64") } }
        ]
      }], "audio transcription chunk " + (chunkIndex + 1));

      if (!Array.isArray(transcript.segments)) {
        throw new Error("Gemini មិនបានផ្តល់បញ្ជីសំឡេងត្រឹមត្រូវនៅផ្នែកទី " + (chunkIndex + 1) + " ទេ។");
      }
      const sourceSegments = transcript.segments.map((item, i) => ({
        start: offset + Math.max(0, Number(item.start) || 0),
        end: offset + Math.max(0, Number(item.end) || 0),
        speaker: "chunk" + chunkIndex + "_" + String(item.speaker || ("speaker_" + (i + 1))),
        gender: ["male", "female"].includes(String(item.gender).toLowerCase()) ? String(item.gender).toLowerCase() : "unknown",
        sourceText: String(item.sourceText || item.text || "").trim()
      })).filter(item => item.sourceText && item.end > item.start);
      if (!sourceSegments.length) continue;

      const translated = await callGeminiJson([{
        parts: [{ text: `Translate each sourceText value into natural, faithful spoken Khmer.
Return only JSON with the same number of segments and preserve start, end, speaker and gender exactly:
{"segments":[{"start":0.0,"end":2.5,"speaker":"speaker_1","gender":"female","text":"អត្ថបទខ្មែរ"}]}
Do not transliterate the source language. Do not output explanations or summaries. Every text value must be written in Khmer script. Preserve names and meaning.
Input:
${JSON.stringify({ segments: sourceSegments })}` }]
      }], "Khmer text translation chunk " + (chunkIndex + 1));

      const rows = Array.isArray(translated.segments) ? translated.segments : [];
      const segments = sourceSegments.map((source, i) => ({
        start: source.start,
        end: source.end,
        speaker: source.speaker,
        gender: source.gender,
        text: String(rows[i]?.text || "").trim()
      }));
      for (let i = 0; i < segments.length; i++) {
        if (isValidKhmerText(segments[i].text)) continue;
        const repaired = await callGeminiJson([{
          parts: [{ text: `Translate this dialogue into natural spoken Khmer. Return JSON only: {"text":"Khmer translation"}. Keep personal names naturally; do not output explanations.
Source dialogue: ${sourceSegments[i].sourceText}` }]
        }], "single-segment Khmer repair");
        const candidateText = String(repaired.text || "").trim();
        if (isValidKhmerText(candidateText)) segments[i].text = candidateText;
        else throw new Error("Gemini មិនអាចបកប្រែឃ្លាមួយនៅផ្នែកទី " + (chunkIndex + 1) + " ជាភាសាខ្មែរបានទេ។");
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
const EDGE_TTS_MIN_INTERVAL_MS = 2200;
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function synthesizeKhmerSpeech(text, voiceId, voiceType = "female") {
  const cleanText = String(text || "").trim().slice(0, 4500);
  if (!cleanText || !isValidKhmerText(cleanText)) {
    throw new Error("អត្ថបទសម្រាប់បង្កើតសំឡេងមិនមែនជាភាសាខ្មែរត្រឹមត្រូវទេ។");
  }
  // Use the selected ElevenLabs Voice ID for an authorized clone or configured AI voice.
  if (voiceId && process.env.ELEVENLABS_API_KEY) {
    const response = await fetch("https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(voiceId) + "?output_format=mp3_44100_128", {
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

async function processVideoJob(jobId, inputVideoPath) {
  const job = jobs.get(jobId);
  if (!job) return;

  const extractedAudioPath = path.join(OUTPUT_DIR, `${jobId}-source.mp3`);
  const dubbedAudioPath = path.join(OUTPUT_DIR, `${jobId}-khmer.mp3`);
  const outputVideoPath = path.join(OUTPUT_DIR, `${jobId}-dubbed.mp4`);

  let segmentAudioPaths = [];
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

    // 3. បង្កើតសំឡេងខ្មែរដាច់ដោយឡែកសម្រាប់អ្នកនិយាយនីមួយៗ
    job.status = "generating_speech";
    segmentAudioPaths = [];
    const filterParts = [];
    const mixInputs = [];
    const scheduledStarts = [];
    let previousSpeechEnd = 0;
    for (let i = 0; i < speakerSegments.length; i++) {
      const segment = speakerSegments[i];
      const gender = segment.gender === "unknown" ? (job.voiceType === "male" ? "male" : "female") : segment.gender;
      // Generate each turn serially and schedule it after the previous TTS finishes.
      const audioBuffer = await synthesizeKhmerSpeech(segment.text, job.voiceId || null, gender);
      const segmentPath = path.join(OUTPUT_DIR, jobId + "-segment-" + i + ".mp3");
      await fs.promises.writeFile(segmentPath, audioBuffer);
      segmentAudioPaths.push(segmentPath);
      const actualDuration = await getAudioDurationSeconds(segmentPath);
      const scheduledStart = Math.max(Number(segment.start) || 0, previousSpeechEnd);
      scheduledStarts.push(scheduledStart);
      previousSpeechEnd = scheduledStart + actualDuration;
      job.progress = Math.min(78, 42 + Math.round(((i + 1) / speakerSegments.length) * 34));
      job.message = "កំពុងបង្កើតសំឡេងតួអង្គ " + (i + 1) + "/" + speakerSegments.length + " · " + (gender === "male" ? "ប្រុស" : "ស្រី") + " (មិនឱ្យសំឡេងជាន់គ្នា)...";
    }
    const audioMixArgs = ["-y", "-hide_banner"];
    for (const segmentPath of segmentAudioPaths) audioMixArgs.push("-i", segmentPath);
    speakerSegments.forEach((segment, i) => {
      const delay = Math.max(0, Math.round(scheduledStarts[i] * 1000));
      filterParts.push("[" + i + ":a]adelay=" + delay + ":all=1,volume=1.0[a" + i + "]");
      mixInputs.push("[a" + i + "]");
    });
    filterParts.push(`${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=longest:dropout_transition=0,alimiter=limit=0.95[outa]`);
    audioMixArgs.push("-filter_complex", filterParts.join(";"), "-map", "[outa]", "-c:a", "libmp3lame", "-b:a", "128k", dubbedAudioPath);
    await runFfmpeg(audioMixArgs, 10 * 60 * 1000);

    // 4. បញ្ចូលសំឡេងខ្មែរត្រឡប់ចូលវីដេអូ MP4
    job.status = "rendering_mp4";
    job.progress = 85;
    job.message = "កំពុងផលិតវីដេអូ MP4...";

    if (job.replaceOriginalAudio) {
      const renderArgs = [
        "-y", "-hide_banner",
        "-i", inputVideoPath,
        "-i", dubbedAudioPath,
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "128k",
        "-af", "apad",
        "-movflags", "+faststart",
      ];
      if (sourceDuration) renderArgs.push("-t", sourceDuration);
      renderArgs.push(outputVideoPath);
      await runFfmpeg(renderArgs, 10 * 60 * 1000);
    } else {
      const renderArgs = [
        "-y", "-hide_banner",
        "-i", inputVideoPath,
        "-i", dubbedAudioPath,
        ...(sourceHasAudio
          ? [
              "-filter_complex",
              "[0:a]volume=0.25[a0];[1:a]apad,volume=1.0[a1];[a0][a1]amix=inputs=2:duration=first:dropout_transition=2[aout]",
              "-map", "0:v:0",
              "-map", "[aout]",
            ]
          : ["-map", "0:v:0", "-map", "1:a:0"]),
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "128k",
        "-movflags", "+faststart",
      ];
      if (sourceDuration) renderArgs.push("-t", sourceDuration);
      renderArgs.push(outputVideoPath);
      await runFfmpeg(renderArgs, 10 * 60 * 1000);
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
    try {
      if (!process.env.ELEVENLABS_API_KEY)
        return res
          .status(503)
          .json({ ok: false, error: "សូមកំណត់ ELEVENLABS_API_KEY នៅ Render ជាមុនសិន។" });
      if (req.body?.voiceConsent !== "true")
        return res
          .status(403)
          .json({ ok: false, error: "ត្រូវមានការយល់ព្រមច្បាស់លាស់ពីម្ចាស់សំឡេងជាមុនសិន។" });
      if (!req.file)
        return res.status(400).json({ ok: false, error: "សូមផ្ទុកឯកសារសំឡេងគំរូ។" });

      const name = String(req.body?.name || "Khmer Authorized Voice").trim().slice(0, 80);
      const form = new FormData();
      form.append("name", name);
      form.append(
        "description",
        "Voice clone created with explicit owner consent in AI VOICE CLONE KHMER PRO."
      );
      form.append(
        "files",
        new Blob([req.file.buffer], { type: req.file.mimetype }),
        req.file.originalname || "voice-sample.mp3"
      );
      const upstream = await fetch("https://api.elevenlabs.io/v1/voices/add", {
        method: "POST",
        headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY },
        body: form,
      });
      const data = await upstream.json();
      if (!upstream.ok)
        return res.status(upstream.status).json({
          ok: false,
          error: data.detail?.message || data.detail || "ElevenLabs មិនអាចបង្កើត Voice Clone បានទេ។",
        });
      res.status(201).json({
        ok: true,
        voiceId: data.voice_id,
        requiresVerification: Boolean(data.requires_verification),
        message: "បានបង្កើត Voice Clone។ សូមគោរពការអនុញ្ញាត និងលក្ខខណ្ឌសេវា។",
      });
    } catch (e) {
      console.error("Voice clone error:", e);
      res.status(500).json({ ok: false, error: "មានបញ្ហាក្នុងការបង្កើត Voice Clone។" });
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
        : DEFAULT_VOICE_ID;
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
