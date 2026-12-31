# AI VOICE CLONE KHMER PRO

Independent Khmer video dubbing and authorized voice-cloning app.

## Initial foundation
- Mobile-first Vite frontend
- Separate Express backend
- Video upload with progress and configurable size limit
- Render Blueprint
- Android debug APK workflow

## Planned processing features
AI transcription/translation, Khmer AI voice, authorized human voice cloning, OCR text detection/replacement, FFmpeg audio/video rendering, long-video chunking and MP4 export are not yet connected. They must be integrated and tested before being advertised as available.

## Run locally
- Frontend: `npm install && npm run dev`
- Backend: `cd backend && npm install && npm start`

Set the backend URL in the app. Keep all provider keys in backend environment variables, never in frontend code or the APK.

Only clone a voice with its owner's explicit permission.
