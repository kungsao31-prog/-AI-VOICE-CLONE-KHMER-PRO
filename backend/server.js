import express from "express";
import cors from "cors";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";

const app = express();
const PORT = Number(process.env.PORT || 10000);
const MAX_VIDEO_MB = Math.max(1, Number(process.env.MAX_VIDEO_MB || 500));
const UPLOAD_DIR = process.env.UPLOAD_DIR || "/tmp/ai-voice-clone-khmer-pro/uploads";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const ELEVENLABS_MODEL = process.env.ELEVENLABS_MODEL || "eleven_multilingual_v2";
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(cors({ origin: process.env.ALLOWED_ORIGIN ? process.env.ALLOWED_ORIGIN.split(",").map(v => v.trim()) : true }));
app.use(express.json({ limit: "2mb" }));

const videoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname || "").toLowerCase().slice(0, 10))
  }),
  limits: { fileSize: MAX_VIDEO_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const allowed = file.mimetype?.startsWith("video/") || [".mp4", ".m4v", ".mov", ".mkv", ".webm", ".3gp"].includes(ext);
    cb(allowed ? null : new Error("សូមជ្រើសរើសឯកសារវីដេអូ។"), allowed);
  }
});
const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => /^audio\//.test(file.mimetype) ? cb(null, true) : cb(new Error("សូមជ្រើសរើសឯកសារសំឡេង MP3, WAV ឬ M4A។"))
});
const jobs = new Map();
const ffmpegAvailable = Boolean(ffmpegPath && fs.existsSync(ffmpegPath));

app.get("/", (_req, res) => res.json({
  ok: true,
  app: "AI-VOICE-CLONE-KHMER-PRO",
  message: "Backend is running. Use /health for diagnostics.",
  health: "/health"
}));

app.get("/health", (_req, res) => res.json({
  ok: true,
  app: "AI-VOICE-CLONE-KHMER-PRO",
  service: "independent-backend",
  uploadLimitMB: MAX_VIDEO_MB,
  geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
  elevenLabsConfigured: Boolean(process.env.ELEVENLABS_API_KEY),
  ffmpegConfigured: ffmpegAvailable,
  processingReady: false,
  note: "FFmpeg is bundled for media inspection; automated transcription, OCR replacement, dubbing and MP4 rendering are not yet enabled."
}));

app.post("/api/translate", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) return res.status(503).json({ ok:false, error:"សូមកំណត់ GEMINI_API_KEY នៅ Render ជាមុនសិន។" });
    const text = String(req.body?.text || "").trim();
    if (!text) return res.status(400).json({ ok:false, error:"សូមបញ្ចូលអត្ថបទសម្រាប់បកប្រែ។" });
    if (text.length > 30000) return res.status(413).json({ ok:false, error:"អត្ថបទវែងពេក។ សូមបំបែកជាផ្នែកតូចៗ។" });
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`, {
      method:"POST",
      headers:{ "Content-Type":"application/json", "x-goog-api-key":process.env.GEMINI_API_KEY },
      body:JSON.stringify({ contents:[{ parts:[{ text:`Translate the following spoken transcript into natural, faithful Khmer. Preserve meaning, names, numbers and speaker intent. Return only the Khmer translation, without explanation.\n\n${text}` }] }] })
    });
    const data = await response.json();
    if (!response.ok) return res.status(response.status).json({ ok:false, error:data.error?.message || "Gemini មិនអាចបកប្រែបានទេ។" });
    const translatedText = data.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("").trim();
    if (!translatedText) return res.status(502).json({ ok:false, error:"Gemini មិនបានត្រឡប់អត្ថបទបកប្រែទេ។" });
    res.json({ ok:true, model:GEMINI_MODEL, translatedText });
  } catch (error) {
    console.error("Gemini translation error:", error);
    res.status(500).json({ ok:false, error:"មានបញ្ហាក្នុងការភ្ជាប់ Gemini។" });
  }
});

app.post("/api/voices/clone", (req, res) => {
  audioUpload.single("sample")(req, res, async error => {
    if (error) return res.status(400).json({ ok:false, error:error.message });
    try {
      if (!process.env.ELEVENLABS_API_KEY) return res.status(503).json({ ok:false, error:"សូមកំណត់ ELEVENLABS_API_KEY នៅ Render ជាមុនសិន។" });
      if (req.body?.voiceConsent !== "true") return res.status(403).json({ ok:false, error:"ត្រូវមានការយល់ព្រមច្បាស់លាស់ពីម្ចាស់សំឡេងជាមុនសិន។" });
      if (!req.file) return res.status(400).json({ ok:false, error:"សូមផ្ទុកឯកសារសំឡេងគំរូ។" });
      const name = String(req.body?.name || "Khmer Authorized Voice").trim().slice(0,80);
      const form = new FormData();
      form.append("name", name);
      form.append("description", "Voice clone created with explicit owner consent in AI VOICE CLONE KHMER PRO.");
      form.append("files", new Blob([req.file.buffer], { type:req.file.mimetype }), req.file.originalname || "voice-sample.mp3");
      const upstream = await fetch("https://api.elevenlabs.io/v1/voices/add", {
        method:"POST",
        headers:{ "xi-api-key":process.env.ELEVENLABS_API_KEY },
        body:form
      });
      const data = await upstream.json();
      if (!upstream.ok) return res.status(upstream.status).json({ ok:false, error:data.detail?.message || data.detail || "ElevenLabs មិនអាចបង្កើត Voice Clone បានទេ។" });
      res.status(201).json({ ok:true, voiceId:data.voice_id, requiresVerification:Boolean(data.requires_verification), message:"បានបង្កើត Voice Clone។ សូមគោរពការអនុញ្ញាត និងលក្ខខណ្ឌសេវា។" });
    } catch (e) {
      console.error("Voice clone error:",e);
      res.status(500).json({ ok:false, error:"មានបញ្ហាក្នុងការបង្កើត Voice Clone។" });
    }
  });
});

app.post("/api/speech", async (req, res) => {
  try {
    if (!process.env.ELEVENLABS_API_KEY) return res.status(503).json({ ok:false, error:"សូមកំណត់ ELEVENLABS_API_KEY នៅ Render ជាមុនសិន។" });
    const text = String(req.body?.text || "").trim();
    const voiceId = String(req.body?.voiceId || process.env.ELEVENLABS_DEFAULT_VOICE_ID || "").trim();
    if (!text || text.length > 5000) return res.status(400).json({ ok:false, error:"អត្ថបទត្រូវមានពី 1 ដល់ 5000 តួអក្សរ។" });
    if (!voiceId) return res.status(400).json({ ok:false, error:"សូមផ្តល់ voiceId ឬកំណត់ ELEVENLABS_DEFAULT_VOICE_ID។" });
    const upstream = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method:"POST",
      headers:{ "xi-api-key":process.env.ELEVENLABS_API_KEY, "Content-Type":"application/json", "Accept":"audio/mpeg" },
      body:JSON.stringify({ text, model_id:ELEVENLABS_MODEL, language_code:"km", voice_settings:{ stability:0.5, similarity_boost:0.75 } })
    });
    if (!upstream.ok) {
      const detail = await upstream.text();
      return res.status(upstream.status).json({ ok:false, error:detail.slice(0,1000) || "ElevenLabs TTS failed." });
    }
    const audio = Buffer.from(await upstream.arrayBuffer());
    res.setHeader("Content-Type","audio/mpeg");
    res.setHeader("Content-Disposition",'attachment; filename="khmer-voice.mp3"');
    res.setHeader("Content-Length",audio.length);
    res.send(audio);
  } catch (e) {
    console.error("Speech generation error:",e);
    res.status(500).json({ ok:false, error:"មានបញ្ហាក្នុងការបង្កើតសំឡេង។" });
  }
});


app.post("/api/media/probe", (req, res) => {
  videoUpload.single("video")(req, res, error => {
    if (error) {
      const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
      return res.status(tooLarge ? 413 : 400).json({ ok:false, error:tooLarge ? `វីដេអូធំពេក។ ទំហំអតិបរមា ${MAX_VIDEO_MB} MB។` : error.message || "មិនអាចទទួលឯកសារបានទេ។" });
    }
    if (!req.file) return res.status(400).json({ ok:false, error:"សូមភ្ជាប់ឯកសារវីដេអូ។" });
    if (!ffmpegAvailable) {
      fs.unlink(req.file.path, () => {});
      return res.status(503).json({ ok:false, error:"FFmpeg មិនទាន់អាចប្រើបាននៅលើ Server នេះទេ។" });
    }
    const child = spawn(ffmpegPath, ["-hide_banner", "-i", req.file.path, "-map", "0:v:0", "-frames:v", "1", "-f", "null", "-"], { stdio:["ignore","ignore","pipe"] });
    let stderr = "";
    const timeout = setTimeout(() => child.kill("SIGKILL"), 30000);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-20000); });
    child.on("error", err => {
      clearTimeout(timeout);
      fs.unlink(req.file.path, () => {});
      res.status(500).json({ ok:false, error:"មិនអាចចាប់ផ្តើម FFmpeg បានទេ។", detail:err.message });
    });
    child.on("close", code => {
      clearTimeout(timeout);
      fs.unlink(req.file.path, () => {});
      const duration = stderr.match(/Duration:\\s*(\\d{2}:\\d{2}:\\d{2}\\.\\d+)/)?.[1] || null;
      const videoStream = stderr.match(/Stream #\\d+:\\d+[^\\n]*Video:([^,\\n]+)[^\\n]*?(\\d{2,5}x\\d{2,5})/);
      const audioStream = /Stream #\\d+:\\d+[^\\n]*Audio:/.test(stderr);
      if (!duration && !videoStream) return res.status(422).json({ ok:false, error:"FFmpeg មិនអាចអានវីដេអូនេះបានទេ។", detail:stderr.slice(-2500) });
      res.json({ ok:true, inspected:true, duration, videoCodec:videoStream?.[1]?.trim() || null, resolution:videoStream?.[2] || null, hasAudio:audioStream, ffmpegExitCode:code });
    });
  });
});

app.post("/api/jobs", (req, res) => {
  videoUpload.single("video")(req, res, error => {
    if (error) {
      const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
      return res.status(tooLarge ? 413 : 400).json({ ok:false, error:tooLarge ? `វីដេអូធំពេក។ ទំហំអតិបរមា ${MAX_VIDEO_MB} MB។` : error.message || "មិនអាចទទួលឯកសារបានទេ។" });
    }
    if (!req.file) return res.status(400).json({ ok:false, error:"សូមភ្ជាប់ឯកសារវីដេអូ។" });
    const voiceMode = req.body.voiceMode === "clone" ? "clone" : "ai";
    if (voiceMode === "clone" && req.body.voiceConsent !== "true") {
      fs.unlink(req.file.path, () => {});
      return res.status(403).json({ ok:false, error:"ត្រូវមានការយល់ព្រមពីម្ចាស់សំឡេងជាមុនសិន។" });
    }
    const jobId = crypto.randomUUID();
    const job = {
      id:jobId, status:"uploaded", progress:0, originalName:req.file.originalname,
      sizeBytes:req.file.size, sourceLanguage:req.body.sourceLanguage || "auto",
      targetLanguage:"km", voiceMode, voiceType:req.body.voiceType === "male" ? "male" : "female",
      voiceConsent:req.body.voiceConsent === "true",
      translateOnScreenText:req.body.translateOnScreenText === "true",
      replaceOriginalAudio:req.body.replaceOriginalAudio !== "false",
      createdAt:new Date().toISOString()
    };
    jobs.set(jobId, job);
    res.status(202).json({ ok:true, jobId, status:job.status, progress:0,
      message:"បានទទួលវីដេអូ។ API បកប្រែ Gemini និង API សំឡេង ElevenLabs ត្រូវបានរៀបចំរួច; ដំណើរការ FFmpeg/OCR និង MP4 export នៅមិនទាន់ភ្ជាប់។" });
  });
});

app.get("/api/jobs/:id", (req,res) => {
  const job=jobs.get(req.params.id);
  if (!job) return res.status(404).json({ok:false,error:"រកមិនឃើញការងារនេះទេ។"});
  res.json({ok:true,job});
});

app.use((error,_req,res,_next) => {
  console.error("Unhandled server error:",error);
  res.status(500).json({ok:false,error:"មានបញ្ហាផ្នែក Server។"});
});
app.listen(PORT,"0.0.0.0",() => console.log(`AI VOICE CLONE KHMER PRO backend listening on port ${PORT}`));
