import asyncio
import json
import shutil
import subprocess
from pathlib import Path
import edge_tts
import librosa
import numpy as np

# ពិនិត្យមើល ffmpeg និង ffprobe មុនពេលដំណើរការ
for tool in ("ffmpeg", "ffprobe"):
    if shutil.which(tool) is None:
        raise RuntimeError(f"រកមិនឃើញ {tool} ក្នុង PATH ទេ។ សូមដំឡើង FFmpeg ជាមុនសិន។")

VOICE_MALE = "km-KH-PisethNeural"
VOICE_FEMALE = "km-KH-SreymomNeural"


def run(cmd: list[str]) -> None:
    subprocess.run(cmd, check=True)


def get_duration(media_path: Path) -> float:
    out = subprocess.check_output([
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(media_path)
    ]).decode().strip()
    return float(out)


def get_video_size(video_path: Path) -> tuple[int, int]:
    out = subprocess.check_output([
        "ffprobe", "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height",
        "-of", "csv=p=0:s=x",
        str(video_path)
    ]).decode().strip()
    w, h = out.split("x")
    return int(w), int(h)


def extract_wav(video_path: Path, wav_path: Path) -> None:
    run([
        "ffmpeg", "-y",
        "-i", str(video_path),
        "-ac", "1", "-ar", "16000",
        "-vn", str(wav_path)
    ])


def detect_gender(wav_path: Path, start: float, end: float, text: str) -> str:
    t = text.strip()
    if any(t.endswith(k) for k in ("ចាស", "ចា៎", "ណា៎")):
        return "female"
    if t.endswith("បាទ"):
        return "male"

    y, sr = librosa.load(str(wav_path), sr=16000, mono=True)
    s_idx = max(0, int(start * sr))
    e_idx = min(len(y), int(end * sr))
    seg = y[s_idx:e_idx]
    if len(seg) < sr * 0.3:
        return "male"

    f0 = librosa.yin(seg, fmin=75, fmax=350, sr=sr)
    voiced = f0[(f0 > 80) & (f0 < 320)]
    if len(voiced) == 0:
        return "male"
    median_f0 = float(np.median(voiced))
    return "female" if median_f0 >= 175.0 else "male"


def transcribe_segments(wav_path: Path, model_size: str = "medium") -> list[dict]:
    from faster_whisper import WhisperModel

    model = WhisperModel(model_size, device="auto", compute_type="auto")
    segments_iter, _ = model.transcribe(str(wav_path), language="km", vad_filter=True)

    segments = []
    for seg in segments_iter:
        text = seg.text.strip()
        if not text:
            continue
        gender = detect_gender(wav_path, seg.start, seg.end, text)
        segments.append({
            "start": float(seg.start),
            "end": float(seg.end),
            "gender": gender,
            "text": text,
        })
    return segments


def format_ass_time(sec: float) -> str:
    sec = max(0.0, sec)
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = sec % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def build_ass(segments: list[dict], ass_path: Path, width: int, height: int) -> None:
    font_size = max(24, int(height * 0.052))
    margin_v = max(24, int(height * 0.06))
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Noto Sans Khmer,{font_size},&H00FFFFFF,&H00000000,&H88000000,-1,0,0,0,100,100,0,0,3,2,0,2,36,36,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = [header]
    for seg in segments:
        start = format_ass_time(seg["start"])
        end = format_ass_time(seg["end"])
        text = seg["text"].replace("\r\n", "\n").replace("\n", "\\N")
        lines.append(f"Dialogue: 0,{start},{end},Default,,0,0,0,,{text}")
    ass_path.write_text("\n".join(lines), encoding="utf-8")


async def synth_tts(text: str, gender: str, out_mp3: Path) -> None:
    voice = VOICE_FEMALE if gender == "female" else VOICE_MALE
    comm = edge_tts.Communicate(text=text, voice=voice)
    await comm.save(str(out_mp3))


def chain_atempo(tempo: float) -> str:
    filters = []
    t = tempo
    while t > 2.0:
        filters.append("atempo=2.0")
        t /= 2.0
    while t < 0.5:
        filters.append("atempo=0.5")
        t /= 0.5
    filters.append(f"atempo={t:.4f}")
    return ",".join(filters)


def build_dubbed_audio(segments: list[dict], total_duration: float, out_audio: Path, work_dir: Path) -> None:
    tts_dir = work_dir / "tts"
    tts_dir.mkdir(exist_ok=True)

    inputs = ["-f", "lavfi", "-t", f"{total_duration:.3f}", "-i", "anullsrc=r=44100:cl=stereo"]
    filter_parts = []
    valid_count = 0

    for i, seg in enumerate(segments):
        raw_mp3 = tts_dir / f"seg_{i:03d}.mp3"
        aligned_wav = tts_dir / f"seg_{i:03d}.wav"

        asyncio.run(synth_tts(seg["text"], seg.get("gender", "male"), raw_mp3))
        if not raw_mp3.exists() or raw_mp3.stat().st_size == 0:
            continue

        target_dur = max(0.35, seg["end"] - seg["start"])
        cur_dur = max(0.1, get_duration(raw_mp3))
        ratio = cur_dur / target_dur

        if ratio > 1.05:
            capped_ratio = min(ratio, 1.65)
            af = chain_atempo(capped_ratio) + ",aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo"
            run(["ffmpeg", "-y", "-i", str(raw_mp3), "-af", af, str(aligned_wav)])
        else:
            run([
                "ffmpeg", "-y", "-i", str(raw_mp3),
                "-af", "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo",
                str(aligned_wav)
            ])

        delay_ms = int(seg["start"] * 1000)
        in_idx = valid_count + 1
        inputs += ["-i", str(aligned_wav)]
        filter_parts.append(f"[{in_idx}:a]adelay={delay_ms}|{delay_ms}[a{valid_count}]")
        valid_count += 1

    if valid_count == 0:
        run(["ffmpeg", "-y", *inputs, "-c:a", "aac", "-b:a", "192k", str(out_audio)])
        return

    mix_in = "[0:a]" + "".join(f"[a{k}]" for k in range(valid_count))
    filter_complex = ";".join(filter_parts) + f";{mix_in}amix=inputs={valid_count + 1}:normalize=0[aout]"

    run([
        "ffmpeg", "-y", *inputs,
        "-filter_complex", filter_complex,
        "-map", "[aout]",
        "-c:a", "aac", "-b:a", "192k",
        str(out_audio)
    ])


def process_video(
    input_video: str,
    output_video: str,
    blur_height_ratio: float = 0.18,
    blur_top_ratio: float = 0.82,
    blur_sigma: int = 32,
    whisper_model: str = "medium",
    segments_override_json: str | None = None,
) -> None:
    work_dir = Path("work_1000091979")
    work_dir.mkdir(exist_ok=True)

    video_path = Path(input_video)
    wav_path = work_dir / "orig_16k.wav"
    segments_json = work_dir / "segments.json"
    dub_audio = work_dir / "khmer_dub.aac"
    ass_path = work_dir / "khmer_subs.ass"

    width, height = get_video_size(video_path)
    duration = get_duration(video_path)
    extract_wav(video_path, wav_path)

    if segments_override_json and Path(segments_override_json).exists():
        segments = json.loads(Path(segments_override_json).read_text(encoding="utf-8"))
    else:
        segments = transcribe_segments(wav_path, model_size=whisper_model)
        segments_json.write_text(json.dumps(segments, ensure_ascii=False, indent=2), encoding="utf-8")

    build_dubbed_audio(segments, duration, dub_audio, work_dir)
    build_ass(segments, ass_path, width, height)

    crop_h = height * blur_height_ratio
    crop_y = height * blur_top_ratio

    vf = (
        f"[0:v]split=2[vbase][vsub];"
        f"[vsub]crop=iw:{crop_h:.1f}:0:{crop_y:.1f},gblur=sigma={blur_sigma}[vblur];"
        f"[vbase][vblur]overlay=0:{crop_y:.1f},"
        f"ass={ass_path.as_posix()}"
    )

    run([
        "ffmpeg", "-y",
        "-i", str(video_path),
        "-i", str(dub_audio),
        "-filter_complex", vf,
        "-map", "1:a:0",
        "-c:v", "libx264", "-crf", "20", "-preset", "medium",
        "-c:a", "copy",
        "-movflags", "+faststart",
        output_video
    ])


if __name__ == "__main__":
    process_video(
        input_video="1000091979.mp4",
        output_video="1000091979_khmer_dub.mp4",
        blur_height_ratio=0.18,
        blur_top_ratio=0.82,
        blur_sigma=32,
        whisper_model="medium",
    )
