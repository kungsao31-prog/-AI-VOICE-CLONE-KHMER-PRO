# AI VOICE CLONE KHMER PRO

Independent Khmer video dubbing app with AI voice generation and consent-based human voice cloning.

## Current backend API foundation
- `GET /health`: backend/provider configuration health (never returns secret values).
- `POST /api/translate`: JSON `{ "text": "..." }`; translates supplied text into Khmer using Gemini.
- `POST /api/speech`: JSON `{ "text": "...", "voiceId": "..." }`; returns generated MP3 audio using ElevenLabs.
- `POST /api/voices/clone`: multipart fields `sample` (audio file), `name`, and `voiceConsent=true`; requests an authorized voice clone.
- `POST /api/jobs`: accepts a video upload and creates an upload record.
- `GET /api/jobs/:id`: returns the current in-memory job record.

## Render environment variables
Set these in the Render service environment (never commit secret values):
- `GEMINI_API_KEY` — required for translation.
- `GEMINI_MODEL` — optional; defaults to `gemini-2.5-flash`.
- `ELEVENLABS_API_KEY` — required for speech and voice cloning.
- `ELEVENLABS_MODEL` — optional; defaults to `eleven_multilingual_v2`.
- `ELEVENLABS_DEFAULT_VOICE_ID` — optional default voice ID for speech.
- `MAX_VIDEO_MB` — upload limit, defaults to 500.
- `ALLOWED_ORIGIN` — optional comma-separated frontend origins.

## Important implementation status
The Gemini text-translation and ElevenLabs speech/voice-clone API adapters are integrated. Full video processing is **not yet implemented**: speech extraction/transcription from uploaded video, background job queue, OCR detection and Khmer text overlay, FFmpeg audio replacement/mixing, final MP4 export, durable storage and frontend job polling remain outstanding. `/api/jobs` currently records uploads in memory and does not process them. Do not treat upload success as completed video conversion.

The current Render free service uses ephemeral local storage; uploaded files can be lost on restart/redeploy. Do not use it for production long-video jobs until persistent/object storage and a worker queue are added.

## Run locally
- Frontend: `npm install && npm run dev`
- Backend: `cd backend && npm install && npm start`

Keep provider keys on the backend only. Never put API keys in frontend code or the Android APK.

## Voice consent
Only create or use a cloned voice when the voice owner has explicitly authorized the recording, cloning, and intended use. Respect provider policies and applicable law.
