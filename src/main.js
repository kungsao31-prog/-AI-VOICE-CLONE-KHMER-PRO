import "./style.css";

const app = document.querySelector("#app");

app.innerHTML = `
  <main class="shell">
    <header class="topbar">
      <div class="brand-mark">AK</div>
      <div><div class="brand">AI VOICE CLONE</div><div class="brand-sub">KHMER PRO</div></div>
      <span class="status"><i></i> NEW PROJECT</span>
    </header>

    <section class="hero">
      <p class="eyebrow">KHMER VIDEO STUDIO</p>
      <h1>បម្លែងវីដេអូ<br><span>ជាសំឡេងខ្មែរ</span></h1>
      <p class="intro">បង្កើតសំឡេងខ្មែរសម្រាប់វីដេអូរបស់អ្នក។ ការក្លូនសំឡេងមនុស្ស ត្រូវមានការអនុញ្ញាតពីម្ចាស់សំឡេងជាមុន។</p>
    </section>

    <section class="panel">
      <div class="section-head"><div><span class="step">01</span><h2>ជ្រើសរើសវីដេអូ</h2></div><span class="muted">MP4 · MOV · MKV</span></div>
      <label class="dropzone" for="video">
        <span class="upload-icon">↑</span>
        <strong id="file-label">ចុចទីនេះដើម្បីជ្រើសរើសវីដេអូ</strong>
        <small id="file-meta">ឯកសារវីដេអូពីទូរស័ព្ទរបស់អ្នក</small>
        <input id="video" type="file" multiple accept="video/*,.mp4,.m4v,.mov,.mkv,.webm,.3gp" aria-label="ជ្រើសរើសវីដេអូច្រើនពីទូរស័ព្ទ" />
      </label>
      <div id="batch-file-list" class="batch-file-list hidden" aria-live="polite"></div>
      <div id="video-preview-wrap" class="video-preview-wrap player-panel">
        <div id="video-empty" class="video-empty"><span>▶</span><b>ផ្ទាំងចាក់វីដេអូ</b><small>ជ្រើសរើសវីដេអូខាងលើ ដើម្បីបង្ហាញ និងចាក់មើលនៅទីនេះ</small></div>
        <video id="video-preview" class="hidden" controls playsinline webkit-playsinline preload="metadata"></video>
        <div class="preview-caption"><span>វីដេអូដើមដែលបានជ្រើសរើស</span><button id="clear-video" type="button">ដកចេញ</button></div>
        <a id="download-original" class="download-link" href="#" download>ទាញយកវីដេអូដើម ↓</a>
      </div>
      <div class="field-row">
        <label for="source">ភាសាដើម</label>
        <select id="source"><option value="auto">រកឃើញស្វ័យប្រវត្តិ</option><option value="zh">ចិន</option><option value="en">អង់គ្លេស</option><option value="th">ថៃ</option><option value="vi">វៀតណាម</option><option value="ja">ជប៉ុន</option><option value="ko">កូរ៉េ</option><option value="other">ផ្សេងៗ</option></select>
      </div>
      <div class="field-row">
        <label>ភាសាលទ្ធផល</label><div class="fixed-value">ខ្មែរ · Khmer</div>
      </div>
    </section>

    <section class="panel">
      <div class="section-head"><div><span class="step">02</span><h2>របៀបសំឡេង</h2></div></div>
      <div class="voice-switches">
        <label class="voice-switch"><span><b>✦ AI Voice 1</b><small>សំឡេង AI ទី១</small></span><input id="ai-voice-1" type="checkbox" checked /></label>
        <label class="voice-switch"><span><b>✧ AI Voice 2</b><small>សំឡេង AI ទី២</small></span><input id="ai-voice-2" type="checkbox" /></label>
        <label class="voice-switch"><span><b>♫ Human Voice Clone</b><small>សំឡេងមនុស្សពិតដែលមានការអនុញ្ញាត</small></span><input id="human-voice" type="checkbox" /></label>
      </div>
      <div id="consent-wrap" class="consent hidden">
        <label><input id="consent" type="checkbox" /> ខ្ញុំបញ្ជាក់ថាមានការអនុញ្ញាតច្បាស់លាស់ពីម្ចាស់សំឡេង ដើម្បីក្លូន និងប្រើប្រាស់សំឡេងនេះ។</label>
        <p>កុំប្រើសំឡេងអ្នកដទៃដោយគ្មានការយល់ព្រម។</p>
        <label class="field-label" for="voice-sample">ឯកសារសំឡេងគំរូរបស់ម្ចាស់សំឡេង</label>
        <input id="voice-sample" class="text-input" type="file" accept="audio/*" />
        <p class="hint">ផ្ទុកសំឡេងដែលអ្នកមានសិទ្ធិប្រើ ឬថតសំឡេងម្ចាស់សំឡេងផ្ទាល់ ដើម្បីបង្កើត Voice Clone។</p>
        <div class="voice-recorder">
          <b>ថតសំឡេងម្ចាស់សំឡេង</b>
          <p class="hint">សូមឱ្យម្ចាស់សំឡេងអានអត្ថបទធម្មតា ក្នុងកន្លែងស្ងាត់ និងនិយាយច្បាស់ៗ។</p>
          <div class="record-actions">
            <button id="record-start" type="button" class="record-button">● ចាប់ផ្តើមថត</button>
            <button id="record-stop" type="button" class="record-button stop" disabled>■ បញ្ឈប់ការថត</button>
          </div>
          <p id="record-status" class="hint" aria-live="polite">មិនទាន់មានការថតសំឡេងទេ។</p>
          <audio id="record-preview" class="record-preview hidden" controls></audio>
          <button id="record-clear" type="button" class="record-clear hidden">លុបសំឡេងដែលបានថត</button>
        </div>
      </div>
      <div class="field-row">
        <label for="voice">ប្រភេទសំឡេងខ្មែរ</label>
        <select id="voice"><option value="auto" selected>ស្វ័យប្រវត្តិ · តាមសំឡេងតួអង្គ</option><option value="female">ស្រី</option><option value="male">ប្រុស</option></select>
      </div>
      <label class="toggle-row"><span><b>បកប្រែអក្សរលើវីដេអូ</b><small>មុខងារ OCR នឹងត្រូវភ្ជាប់នៅ Backend</small></span><input id="ocr" type="checkbox" checked /></label>
      <label class="toggle-row"><span><b>ជំនួសសំឡេងដើម</b><small>ប្រើសំឡេងខ្មែរជំនួសសំឡេងដើម</small></span><input id="replace-audio" type="checkbox" checked /></label>
    </section>

    <section class="panel">
      <div class="section-head"><div><span class="step">03</span><h2>ដំណើរការ</h2></div></div>
      <label class="field-label" for="backend">Backend URL</label>
      <input id="backend" class="text-input" type="url" value="https://ai-voice-clone-khmer-pro-api.onrender.com" placeholder="https://your-new-backend.onrender.com" />
      <p class="hint">បញ្ចូល URL Backend ថ្មីរបស់កម្មវិធីនេះ។ កុំប្រើ URL របស់កម្មវិធីចាស់។</p>
      <button id="start" class="primary" disabled>ចាប់ផ្តើមដំណើរការ <span>→</span></button>
      <div id="progress-wrap" class="progress-wrap hidden">
        <div class="progress-line"><b id="progress-label">កំពុងផ្ញើវីដេអូ…</b><strong id="progress-percent">0%</strong></div>
        <div class="progress-track"><div id="progress-bar"></div></div>
        <p id="result-message" class="hint">សូមកុំបិទកម្មវិធីក្នុងពេលផ្ញើឯកសារ។</p>
      </div>
      <div id="batch-results-wrap" class="batch-results-wrap hidden"><h3>លទ្ធផលវីដេអូដែលបានបញ្ចប់</h3><div id="batch-results"></div></div>
      <div id="output-wrap" class="video-preview-wrap hidden">
        <video id="output-preview" controls playsinline preload="metadata"></video>
        <div class="preview-caption"><span>វីដេអូសំឡេងខ្មែរ (MP4)</span></div>
        <p id="translated-text" class="hint"></p>
        <a id="download-output" class="download-link" href="#" download="khmer-video.mp4">ទាញយកវីដេអូ MP4 ↓</a>
      </div>
      <div id="error" class="error hidden" role="alert"></div>
    </section>
    <footer>AI VOICE CLONE KHMER PRO <span>•</span> Independent project</footer>
  </main>
`;

const videoInput = document.querySelector("#video");
const startButton = document.querySelector("#start");
const fileLabel = document.querySelector("#file-label");
const fileMeta = document.querySelector("#file-meta");
const previewWrap = document.querySelector("#video-preview-wrap");
const videoPreview = document.querySelector("#video-preview");
const videoEmpty = document.querySelector("#video-empty");
const clearVideoButton = document.querySelector("#clear-video");
const downloadOriginal = document.querySelector("#download-original");
let previewUrl = null;
let pollTimer = null;
const aiVoice1 = document.querySelector("#ai-voice-1");
const aiVoice2 = document.querySelector("#ai-voice-2");
const humanVoice = document.querySelector("#human-voice");
const consentWrap = document.querySelector("#consent-wrap");
const consentInput = document.querySelector("#consent");
const voiceSampleInput = document.querySelector("#voice-sample");
const recordStartButton = document.querySelector("#record-start");
const recordStopButton = document.querySelector("#record-stop");
const recordStatus = document.querySelector("#record-status");
const recordPreview = document.querySelector("#record-preview");
const recordClearButton = document.querySelector("#record-clear");
let recordedVoiceBlob = null;
let recordedVoiceUrl = null;
let voiceRecorder = null;
let voiceRecordChunks = [];
let authorizedVoiceId = "";
const errorBox = document.querySelector("#error");
const progressWrap = document.querySelector("#progress-wrap");
const progressBar = document.querySelector("#progress-bar");
const progressPercent = document.querySelector("#progress-percent");
const progressLabel = document.querySelector("#progress-label");
const resultMessage = document.querySelector("#result-message");
const outputWrap = document.querySelector("#output-wrap");
const outputPreview = document.querySelector("#output-preview");
const translatedTextEl = document.querySelector("#translated-text");
const downloadOutput = document.querySelector("#download-output");

let selectedFiles = [];

function stopPolling() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function humanEnabled() { return humanVoice.checked; }
function anyVoiceEnabled() { return aiVoice1.checked || aiVoice2.checked || humanVoice.checked; }
function updateReady() {
  consentWrap.classList.toggle("hidden", !humanEnabled());
  startButton.disabled = selectedFiles.length === 0 || !anyVoiceEnabled() || (humanEnabled() && !consentInput.checked);
}
function showError(message) {
  errorBox.textContent = message;
  errorBox.classList.remove("hidden");
}
function hideError() {
  errorBox.textContent = "";
  errorBox.classList.add("hidden");
}
function setProgress(percent, label) {
  const safe = Math.max(0, Math.min(100, Math.round(percent)));
  progressBar.style.width = safe + "%";
  progressPercent.textContent = safe + "%";
  progressLabel.textContent = label;
}

function resetOutput() {
  outputWrap.classList.add("hidden");
  outputPreview.pause();
  outputPreview.removeAttribute("src");
  outputPreview.load();
  translatedTextEl.textContent = "";
  downloadOutput.removeAttribute("href");
}

function clearSelectedVideo() {
  stopPolling();
  selectedFiles = [];
  document.querySelector("#batch-file-list").classList.add("hidden");
  document.querySelector("#batch-file-list").innerHTML = "";
  videoInput.value = "";
  videoPreview.pause();
  videoPreview.removeAttribute("src");
  videoPreview.load();
  previewWrap.classList.remove("hidden");
  videoPreview.classList.add("hidden");
  videoEmpty.classList.remove("hidden");
  downloadOriginal.removeAttribute("href");
  downloadOriginal.removeAttribute("download");
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  fileLabel.textContent = "ចុចទីនេះដើម្បីជ្រើសរើសវីដេអូ";
  fileMeta.textContent = "ឯកសារវីដេអូពីទូរស័ព្ទរបស់អ្នក";
  updateReady();
}
function isSupportedVideoFile(file) {
  return file.type.startsWith("video/") || /\.(mp4|m4v|mov|mkv|webm|3gp)$/i.test(file.name || "");
}
function showPreviewMessage(message) {
  if (selectedFiles.length) fileMeta.textContent = (selectedFiles[0].size / 1048576).toFixed(1) + " MB · " + message;
}
function renderSelectedFiles() {
  const list = document.querySelector("#batch-file-list");
  list.innerHTML = "";
  list.classList.toggle("hidden", selectedFiles.length === 0);
  selectedFiles.forEach((file, index) => {
    const row = document.createElement("div");
    row.className = "batch-file-row";
    const info = document.createElement("div");
    info.className = "batch-file-info";
    const name = document.createElement("strong");
    name.textContent = (index + 1) + ". " + file.name;
    const meta = document.createElement("small");
    meta.textContent = (file.size / 1048576).toFixed(1) + " MB";
    info.append(name, meta);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "ដកចេញ";
    remove.disabled = processingBatch;
    remove.addEventListener("click", () => {
      selectedFiles.splice(index, 1);
      if (selectedFiles.length) showFirstPreview();
      else clearSelectedVideo();
      renderSelectedFiles();
      updateReady();
    });
    row.append(info, remove);
    list.append(row);
  });
  const summary = document.createElement("p");
  summary.className = "batch-summary";
  summary.textContent = "បានជ្រើសរើស " + selectedFiles.length + "/20 វីដេអូ · ដំណើរការម្តងមួយៗតាមលំដាប់";
  list.append(summary);
}
let processingBatch = false;
function showFirstPreview() {
  const file = selectedFiles[0];
  if (!file) return;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  previewWrap.classList.remove("hidden");
  videoEmpty.classList.add("hidden");
  videoPreview.classList.remove("hidden");
  fileLabel.textContent = file.name || "វីដេអូដែលបានជ្រើសរើស";
  fileMeta.textContent = selectedFiles.length + " វីដេអូ · វីដេអូទី១: " + (file.size / 1048576).toFixed(1) + " MB";
  videoPreview.pause();
  videoPreview.removeAttribute("src");
  videoPreview.load();
  videoPreview.src = previewUrl;
  videoPreview.load();
  downloadOriginal.href = previewUrl;
  downloadOriginal.download = file.name || "original-video";
}
function handleVideoSelection() {
  const incoming = Array.from(videoInput.files || []);
  if (!incoming.length) return;
  const invalid = incoming.find(file => !isSupportedVideoFile(file));
  if (invalid) {
    showError("ឯកសារមិនត្រឹមត្រូវ៖ " + invalid.name + "។ សូមជ្រើសរើស MP4, MOV, MKV ឬ WebM។");
    videoInput.value = "";
    return;
  }
  if (selectedFiles.length + incoming.length > 20) {
    showError("អាចជ្រើសរើសបានអតិបរមា 20 វីដេអូប៉ុណ្ណោះ។");
    videoInput.value = "";
    return;
  }
  hideError();
  stopPolling();
  resetOutput();
  const existing = new Set(selectedFiles.map(file => file.name + ":" + file.size + ":" + file.lastModified));
  incoming.forEach(file => {
    const key = file.name + ":" + file.size + ":" + file.lastModified;
    if (!existing.has(key)) selectedFiles.push(file);
  });
  showFirstPreview();
  renderSelectedFiles();
  videoInput.value = "";
  updateReady();
}
videoInput.addEventListener("change", handleVideoSelection);
videoInput.addEventListener("input", handleVideoSelection);
clearVideoButton.addEventListener("click", clearSelectedVideo);
videoPreview.addEventListener("loadedmetadata", () => {
  if (selectedFiles.length) showPreviewMessage("បានបើកវីដេអូ · ចុច Play ដើម្បីចាក់មើល");
});
videoPreview.addEventListener("error", () => {
  if (selectedFiles.length) showPreviewMessage("មិនគាំទ្រកូដិកនេះទេ។ សាក MP4 (H.264 + AAC)។");
});
[aiVoice1, aiVoice2, humanVoice].forEach((input) => input.addEventListener("change", () => {
  if (input.checked) {
    [aiVoice1, aiVoice2, humanVoice].filter((other) => other !== input).forEach((other) => { other.checked = false; });
  }
  updateReady();
}));
consentInput.addEventListener("change", updateReady);

// Record an authorized voice sample. Android WebView requires RECORD_AUDIO permission.
recordStartButton.addEventListener("click", async () => {
  let stream;
  try {
    if (!window.isSecureContext) {
      throw new Error("ការថតសំឡេងត្រូវការការតភ្ជាប់ HTTPS ឬកម្មវិធី Android ដែលមានសិទ្ធិ Microphone។");
    }
    const getMedia = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
    if (!getMedia || !window.MediaRecorder) {
      throw new Error("ឧបករណ៍នេះមិនគាំទ្រការថតសំឡេងក្នុងកម្មវិធីទេ។ សូមធ្វើបច្ចុប្បន្នភាពកម្មវិធី ឬផ្ទុកឯកសារសំឡេងជំនួស។");
    }
    recordStatus.textContent = "កំពុងស្នើសុំសិទ្ធិប្រើ Microphone…";
    stream = await getMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find(type => {
      try { return MediaRecorder.isTypeSupported(type); } catch { return false; }
    });
    voiceRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    voiceRecordChunks = [];
    voiceRecorder.ondataavailable = event => {
      if (event.data && event.data.size > 0) voiceRecordChunks.push(event.data);
    };
    voiceRecorder.onerror = event => {
      stream?.getTracks().forEach(track => track.stop());
      recordStartButton.disabled = false;
      recordStopButton.disabled = true;
      recordStatus.textContent = "មានបញ្ហាក្នុងការថតសំឡេង។ សូមពិនិត្យសិទ្ធិ Microphone ហើយសាកល្បងម្ដងទៀត។";
      showError(event.error?.message || "ការថតសំឡេងបានជួបបញ្ហា។");
    };
    voiceRecorder.onstop = () => {
      stream?.getTracks().forEach(track => track.stop());
      recordStartButton.disabled = false;
      recordStopButton.disabled = true;
      recordedVoiceBlob = new Blob(voiceRecordChunks, { type: voiceRecorder.mimeType || "audio/webm" });
      if (!recordedVoiceBlob.size) {
        recordStatus.textContent = "មិនទទួលបានទិន្នន័យសំឡេងទេ។ សូមថតម្ដងទៀត។";
        return;
      }
      if (recordedVoiceUrl) URL.revokeObjectURL(recordedVoiceUrl);
      recordedVoiceUrl = URL.createObjectURL(recordedVoiceBlob);
      recordPreview.src = recordedVoiceUrl;
      recordPreview.classList.remove("hidden");
      recordClearButton.classList.remove("hidden");
      recordStatus.textContent = "បានថតរួចរាល់ · " + (recordedVoiceBlob.size / 1024).toFixed(0) + " KB។ អ្នកអាចចាក់ស្តាប់មុនប្រើបាន។";
      voiceSampleInput.value = "";
      updateReady();
    };
    voiceRecorder.start(500);
    recordStartButton.disabled = true;
    recordStopButton.disabled = false;
    recordStatus.textContent = "កំពុងថតសំឡេង… សូមនិយាយឱ្យច្បាស់ និងកុំឱ្យមានសំឡេងរំខាន។";
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    recordStartButton.disabled = false;
    recordStopButton.disabled = true;
    const message = error.name === "NotAllowedError" || error.name === "PermissionDeniedError"
      ? "សូមអនុញ្ញាត Microphone ក្នុងការកំណត់កម្មវិធី Android រួចចុចថតម្ដងទៀត។"
      : error.name === "NotFoundError"
        ? "រកមិនឃើញ Microphone នៅលើឧបករណ៍នេះទេ។"
        : (error.message || "មិនអាចចាប់ផ្តើមថតសំឡេងបានទេ។");
    recordStatus.textContent = message;
    showError(message);
  }
});
recordStopButton.addEventListener("click", () => {
  if (voiceRecorder && voiceRecorder.state !== "inactive") voiceRecorder.stop();
});
recordClearButton.addEventListener("click", () => {
  recordedVoiceBlob = null;
  if (recordedVoiceUrl) URL.revokeObjectURL(recordedVoiceUrl);
  recordedVoiceUrl = null;
  recordPreview.pause();
  recordPreview.removeAttribute("src");
  recordPreview.classList.add("hidden");
  recordClearButton.classList.add("hidden");
  recordStatus.textContent = "បានលុបសំឡេងដែលបានថត។";
  updateReady();
});
voiceSampleInput.addEventListener("change", () => {
  if (voiceSampleInput.files?.[0]) {
    recordedVoiceBlob = null;
    if (recordedVoiceUrl) URL.revokeObjectURL(recordedVoiceUrl);
    recordedVoiceUrl = null;
    recordPreview.classList.add("hidden");
    recordClearButton.classList.add("hidden");
    recordStatus.textContent = "បានជ្រើសរើសឯកសារសំឡេង: " + voiceSampleInput.files[0].name;
  }
});

function uploadOneVideo(backend, file, settings, index, total, voiceIdForJob) {
  return new Promise((resolve, reject) => {
    const data = new FormData();
    data.append("video", file);
    if (voiceIdForJob) data.append("voiceId", voiceIdForJob);
    Object.entries(settings).forEach(([key, value]) => data.append(key, String(value)));
    const xhr = new XMLHttpRequest();
    xhr.open("POST", backend + "/api/jobs");
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) {
        const pct = Math.round((event.loaded / event.total) * 12);
        setProgress(((index / total) * 100) + (pct / total), "វីដេអូ " + (index + 1) + "/" + total + " · កំពុងផ្ញើ…");
        resultMessage.textContent = "កំពុងផ្ញើ " + file.name + " · " + (event.loaded / 1048576).toFixed(1) + " MB";
      }
    };
    xhr.onload = async () => {
      let response = {};
      try { response = JSON.parse(xhr.responseText || "{}"); } catch {}
      if (xhr.status < 200 || xhr.status >= 300 || !response.jobId) {
        reject(new Error(response.error || "Backend មិនអាចទទួល " + file.name + " បានទេ (" + xhr.status + ")."));
        return;
      }
      try {
        const job = await waitForJob(backend, response.jobId, file, index, total);
        resolve({ file, job, backend, jobId: response.jobId });
      } catch (error) { reject(error); }
    };
    xhr.onerror = () => reject(new Error("បាត់ការតភ្ជាប់ Backend ពេលផ្ញើ " + file.name));
    xhr.onabort = () => reject(new Error("ការផ្ញើ " + file.name + " ត្រូវបានបោះបង់។"));
    xhr.send(data);
  });
}
function waitForJob(backend, jobId, file, index, total) {
  return new Promise((resolve, reject) => {
    const poll = async () => {
      try {
        const res = await fetch(backend + "/api/jobs/" + encodeURIComponent(jobId));
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.job) throw new Error(data.error || "មិនអាចពិនិត្យការងារ " + file.name + " បានទេ។");
        const job = data.job;
        const overall = ((index + Math.min(99, Number(job.progress) || 0) / 100) / total) * 100;
        setProgress(overall, "វីដេអូ " + (index + 1) + "/" + total + " · " + (job.message || job.status));
        resultMessage.textContent = file.name + " · " + (job.message || job.status);
        if (job.status === "completed") return resolve(job);
        if (job.status === "failed") return reject(new Error(job.error || job.message || "ការបំលែង " + file.name + " បរាជ័យ។"));
        pollTimer = setTimeout(poll, 2500);
      } catch (error) { reject(error); }
    };
    poll();
  });
}
function addCompletedResult(result, index) {
  const list = document.querySelector("#batch-results");
  const row = document.createElement("div");
  row.className = "batch-result-row";
  const label = document.createElement("span");
  label.textContent = "✓ " + (index + 1) + ". " + result.file.name + " · បានបកប្រែរួច";
  const player = document.createElement("video");
  player.controls = true;
  player.playsInline = true;
  player.preload = "metadata";
  player.src = result.backend + "/api/jobs/" + encodeURIComponent(result.jobId) + "/stream";
  player.className = "batch-result-player";
  const link = document.createElement("a");
  link.href = result.backend + (result.job.downloadUrl || ("/api/jobs/" + encodeURIComponent(result.jobId) + "/download"));
  link.download = result.file.name.replace(/\\.[^.]+$/, "") + "-khmer.mp4";
  link.textContent = "ទាញយក MP4 ↓";
  row.append(label, player, link);
  list.append(row);
}
startButton.addEventListener("click", async () => {
  if (!selectedFiles.length || processingBatch) return;
  const backend = document.querySelector("#backend").value.trim().replace(/\/$/, "");
  if (!backend) {
    showError("សូមបញ្ចូល Backend URL ជាមុនសិន។");
    document.querySelector("#backend").focus();
    return;
  }
  if (!anyVoiceEnabled()) return showError("សូមបើកសំឡេងយ៉ាងហោចណាស់មួយ។");
  if (humanEnabled() && !consentInput.checked) return showError("សូមបញ្ជាក់ការអនុញ្ញាតពីម្ចាស់សំឡេងជាមុន។");
  if (humanEnabled() && !voiceSampleInput.files?.[0] && !recordedVoiceBlob && !authorizedVoiceId) {
    return showError("សូមផ្ទុកឯកសារសំឡេង ឬថតសំឡេងម្ចាស់សំឡេងដែលមានការអនុញ្ញាតជាមុនសិន។");
  }
  processingBatch = true;
  const queue = [...selectedFiles];
  const total = queue.length;
  const results = document.querySelector("#batch-results");
  results.innerHTML = "";
  document.querySelector("#batch-results-wrap").classList.remove("hidden");
  stopPolling();
  resetOutput();
  hideError();
  progressWrap.classList.remove("hidden");
  startButton.disabled = true;
  setProgress(0, "ត្រៀមដំណើរការវីដេអូ " + total + "…");
  let voiceIdForJob = authorizedVoiceId;
  try {
    if (humanEnabled() && !voiceIdForJob) {
      setProgress(1, "កំពុងបង្កើត Human Voice Clone…");
      const cloneData = new FormData();
      const sampleFile = voiceSampleInput.files?.[0] || new File([recordedVoiceBlob], "authorized-voice-recording.webm", { type: recordedVoiceBlob.type || "audio/webm" });
      cloneData.append("sample", sampleFile);
      cloneData.append("name", "Authorized Khmer Voice");
      cloneData.append("voiceConsent", "true");
      const cloneResponse = await fetch(backend + "/api/voices/clone", { method: "POST", body: cloneData });
      const cloneResult = await cloneResponse.json().catch(() => ({}));
      if (!cloneResponse.ok || !cloneResult.voiceId) throw new Error(cloneResult.error || "មិនអាចបង្កើត Human Voice Clone បានទេ។");
      voiceIdForJob = cloneResult.voiceId;
      authorizedVoiceId = voiceIdForJob;
    }
    const settings = {
      sourceLanguage: document.querySelector("#source").value,
      targetLanguage: "km",
      voiceMode: humanEnabled() ? "clone" : "ai",
      useAiVoice1: aiVoice1.checked,
      useAiVoice2: aiVoice2.checked,
      useHumanVoice: humanVoice.checked,
      voiceType: document.querySelector("#voice").value,
      voiceConsent: consentInput.checked,
      translateOnScreenText: document.querySelector("#ocr").checked,
      replaceOriginalAudio: document.querySelector("#replace-audio").checked
    };
    let completed = 0;
    const failed = [];
    for (let i = 0; i < queue.length; i++) {
      const currentFile = queue[i];
      resultMessage.textContent = "ចាប់ផ្តើមវីដេអូ " + (i + 1) + "/" + total + " · " + currentFile.name;
      try {
        const result = await uploadOneVideo(backend, currentFile, settings, i, total, voiceIdForJob);
        completed++;
        addCompletedResult(result, i);
        const finishedIndex = selectedFiles.findIndex(file => file.name === currentFile.name && file.size === currentFile.size && file.lastModified === currentFile.lastModified);
        if (finishedIndex >= 0) selectedFiles.splice(finishedIndex, 1);
        renderSelectedFiles();
        if (selectedFiles.length) showFirstPreview();
        else {
          videoPreview.pause();
          videoPreview.classList.add("hidden");
          videoEmpty.classList.remove("hidden");
          fileLabel.textContent = "បានបកប្រែវីដេអូទាំងអស់រួចរាល់";
          fileMeta.textContent = "មិនមានវីដេអូរង់ចាំទៀតទេ។";
          downloadOriginal.removeAttribute("href");
        }
        const streamUrl = backend + "/api/jobs/" + encodeURIComponent(result.jobId) + "/stream";
        outputPreview.src = streamUrl;
        outputPreview.load();
        downloadOutput.href = backend + (result.job.downloadUrl || ("/api/jobs/" + encodeURIComponent(result.jobId) + "/download"));
        outputWrap.classList.remove("hidden");
        if (result.job.translatedText) translatedTextEl.textContent = "អត្ថបទបកប្រែខ្មែរ៖ " + result.job.translatedText;
      } catch (error) {
        failed.push(currentFile);
        const failedRow = document.createElement("div");
        failedRow.className = "batch-result-row batch-result-failed";
        failedRow.textContent = "⚠ " + currentFile.name + " · " + (error.message || "បរាជ័យ");
        document.querySelector("#batch-results").append(failedRow);
      }
      setProgress(((i + 1) / total) * 100, "ដំណើរការវីដេអូ " + (i + 1) + "/" + total + " · បានជោគជ័យ " + completed);
    }
    if (failed.length) {
      resultMessage.textContent = "បានបញ្ចប់ " + completed + "/" + total + " វីដេអូ។ " + failed.length + " វីដេអូបរាជ័យនៅក្នុងបញ្ជីរង់ចាំ ដើម្បីសាកល្បងម្ដងទៀត។";
      setProgress((completed / total) * 100, "បានបញ្ចប់ " + completed + " · បរាជ័យ " + failed.length);
    } else {
      resultMessage.textContent = "ជោគជ័យ! បានបញ្ចប់វីដេអូទាំង " + completed + "។";
      setProgress(100, "រួចរាល់ទាំងអស់!");
    }
  } catch (error) {
    showError(error.message || "មានបញ្ហាក្នុងការដំណើរការវីដេអូ។");
    resultMessage.textContent = "ដំណើរការបាន " + document.querySelectorAll("#batch-results .batch-result-row").length + "/" + total + " វីដេអូ។ អ្នកអាចទាញយកលទ្ធផលដែលបានបញ្ចប់រួច។";
  } finally {
    processingBatch = false;
    startButton.disabled = false;
    renderSelectedFiles();
    updateReady();
  }
});

updateReady();
