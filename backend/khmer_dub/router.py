import os
import re
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Dict

from fastapi import APIRouter, BackgroundTasks, File, HTTPException, UploadFile
from fastapi.responses import FileResponse

router = APIRouter(prefix="/api/khmer-dub", tags=["khmer-dub"])

BASE_DIR = Path(__file__).resolve().parent
SCRIPT_PATH = BASE_DIR / "auto_khmer_dub.py"
WORK_DIR = BASE_DIR / "jobs"
WORK_DIR.mkdir(parents=True, exist_ok=True)

JOBS: Dict[str, dict] = {}
JOB_ID_RE = re.compile(r"^[a-f0-9]{12}$")


def _run_dub_job(job_id: str, input_path: Path, output_path: Path) -> None:
    JOBS[job_id]["status"] = "processing"
    try:
        env = os.environ.copy()
        env["KHMER_DUB_INPUT"] = str(input_path)
        env["KHMER_DUB_OUTPUT"] = str(output_path)

        proc = subprocess.run(
            [sys.executable, str(SCRIPT_PATH)],
            cwd=str(BASE_DIR),
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            JOBS[job_id]["status"] = "failed"
            JOBS[job_id]["error"] = (proc.stderr or proc.stdout or "Dubbing failed")[-1000:]
            return

        if not output_path.exists():
            JOBS[job_id]["status"] = "failed"
            JOBS[job_id]["error"] = "Output video was not generated."
            return

        JOBS[job_id]["status"] = "completed"
        JOBS[job_id]["download_url"] = f"/api/khmer-dub/jobs/{job_id}/download"
    except Exception as exc:
        JOBS[job_id]["status"] = "failed"
        JOBS[job_id]["error"] = str(exc)


@router.post("/jobs")
async def create_dub_job(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
):
    filename = Path(file.filename or "input.mp4").name
    if not filename.lower().endswith((".mp4", ".mov", ".mkv", ".webm")):
        raise HTTPException(status_code=400, detail="Unsupported video format.")

    job_id = uuid.uuid4().hex[:12]
    job_dir = WORK_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    input_path = job_dir / filename
    output_path = job_dir / f"khmer_{input_path.stem}.mp4"

    content = await file.read()
    input_path.write_bytes(content)

    JOBS[job_id] = {"job_id": job_id, "status": "queued"}
    background_tasks.add_task(_run_dub_job, job_id, input_path, output_path)
    return JOBS[job_id]


@router.get("/jobs/{job_id}")
def get_dub_job(job_id: str):
    if not JOB_ID_RE.match(job_id) or job_id not in JOBS:
        raise HTTPException(status_code=404, detail="Job not found.")
    return JOBS[job_id]


@router.get("/jobs/{job_id}/download")
def download_dub_result(job_id: str):
    if not JOB_ID_RE.match(job_id) or job_id not in JOBS:
        raise HTTPException(status_code=404, detail="Job not found.")

    job = JOBS[job_id]
    if job.get("status") != "completed":
        raise HTTPException(status_code=409, detail="Job is not completed yet.")

    job_dir = WORK_DIR / job_id
    outputs = [p for p in job_dir.glob("khmer_*.mp4") if p.is_file()]
    if not outputs:
        raise HTTPException(status_code=404, detail="Output file missing.")

    return FileResponse(outputs[0], media_type="video/mp4", filename=outputs[0].name)
