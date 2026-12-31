import express from "express";
import cors from "cors";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";

const app = express();
const PORT = Number(process.env.PORT || 10000);
const MAX_VIDEO_MB = Math.max(1, Number(process.env.MAX_VIDEO_MB || 500));
const UPLOAD_DIR = process.env.UPLOAD_DIR || "/tmp/ai-voice-clone-khmer-pro/uploads";

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(cors({
  origin: process.env.ALLOWED_ORIGIN ? process.env.ALLOWED_ORIGIN.split(",").map((v) => v.trim()) : true
}));
app.use(express.json({ limit: "1mb" }));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase().slice(0, 10);
    cb(null, crypto.randomUUID() + ext);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_VIDEO_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith("video/")) return cb(null, true);
    cb(new Error("សូមជ្រើសរើសឯកសារវីដេអូ។"));
  }
});

const jobs = new Map();

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    app: "AI-VOICE-CLONE-KHMER-PRO",
    service: "independent-backend",
    uploadLimitMB: MAX_VIDEO_MB,
    processingReady: false
  });
});

app.post("/api/jobs", (req, res) => {
  upload.single("video")(req, res, (error) => {
    if (error) {
      const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
      return res.status(tooLarge ? 413 : 400).json({
        ok: false,
        error: tooLarge
          ? `វីដេអូធំពេក។ ទំហំអតិបរមា ${MAX_VIDEO_MB} MB។`
          : error.message || "មិនអាចទទួលឯកសារបានទេ។"
      });
    }

    if (!req.file) {
      return res.status(400).json({ ok: false, error: "សូមភ្ជាប់ឯកសារវីដេអូ។" });
    }

    const voiceMode = req.body.voiceMode === "clone" ? "clone" : "ai";
    if (voiceMode === "clone" && req.body.voiceConsent !== "true") {
      fs.unlink(req.file.path, () => {});
      return res.status(403).json({
        ok: false,
        error: "ត្រូវមានការយល់ព្រមពីម្ចាស់សំឡេងជាមុនសិន។"
      });
    }

    const jobId = crypto.randomUUID();
    const job = {
      id: jobId,
      status: "uploaded",
      progress: 0,
      originalName: req.file.originalname,
      sizeBytes: req.file.size,
      sourceLanguage: req.body.sourceLanguage || "auto",
      targetLanguage: "km",
      voiceMode,
      voiceType: req.body.voiceType === "male" ? "male" : "female",
      translateOnScreenText: req.body.translateOnScreenText === "true",
      replaceOriginalAudio: req.body.replaceOriginalAudio !== "false",
      createdAt: new Date().toISOString()
    };

    jobs.set(jobId, job);
    return res.status(202).json({
      ok: true,
      jobId,
      status: job.status,
      message: "Backend បានទទួលវីដេអូរួចរាល់។ ប្រព័ន្ធ AI processing មិនទាន់បានភ្ជាប់ទេ។"
    });
  });
});

app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "រកមិនឃើញការងារនេះទេ។" });
  res.json({ ok: true, job });
});

app.use((error, _req, res, _next) => {
  console.error("Unhandled server error:", error);
  res.status(500).json({ ok: false, error: "មានបញ្ហាផ្នែក Server។" });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`AI VOICE CLONE KHMER PRO backend listening on port ${PORT}`);
});
