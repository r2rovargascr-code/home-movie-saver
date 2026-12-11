import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg';

const $ = (id) => document.getElementById(id);
const screens = ['screen-select', 'screen-loading', 'screen-done', 'screen-error'];
const show = (id) => screens.forEach((s) => $(s).classList.toggle('on', s === id));

let ffmpeg = null;
let cancelled = false;
let titles = [];
let discName = 'Home Movie';
let lastLog = [];
let duration = 0;
let currentLabel = '';
let lastJob = [];

async function getEngine() {
  if (ffmpeg) return ffmpeg;
  const f = new FFmpeg();
  f.on('log', ({ message }) => {
    lastLog.push(message);
    if (lastLog.length > 200) lastLog.shift();
    const m = message.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (m) duration = +m[1] * 3600 + +m[2] * 60 + +m[3];
  });
  f.on('progress', ({ progress, time }) => {
    const secs = time / 1e6;
    let pct = 0;
    if (duration > 0 && secs > 0) pct = secs / duration;
    else if (progress > 0 && progress <= 1) pct = progress;
    setProgress(Math.min(pct, 0.99), secs);
  });
  await f.load({
    coreURL: new URL('/ffmpeg/ffmpeg-core.js', location.href).href,
    wasmURL: new URL('/ffmpeg/ffmpeg-core.wasm', location.href).href,
  });
  ffmpeg = f;
  return f;
}

function setProgress(fraction, secs) {
  $('lineFill').style.width = `${Math.round(fraction * 100)}%`;
  const done = secs ? `${fmtTime(secs)} of ${duration ? fmtTime(duration) : '?'} processed` : '';
  $('loadingSub').textContent = [currentLabel, done].filter(Boolean).join(' · ');
}
const fmtTime = (s) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};
const fmtSize = (b) => (b > 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`);

// DVD-Video: VIDEO_TS/VTS_XX_N.VOB (N=0 is the menu; N>=1 are the parts, in order).
// DVD-VR (camcorder / DVD recorder discs): DVD_RTAV/VR_MOVIE.VRO.
function groupTitles(files) {
  const groups = new Map();
  const loose = [];
  for (const file of files) {
    const vts = file.name.match(/^VTS_(\d{2})_(\d)\.VOB$/i);
    if (vts) {
      if (vts[2] === '0') continue;
      if (!groups.has(vts[1])) groups.set(vts[1], []);
      groups.get(vts[1]).push({ part: +vts[2], file });
    } else if (/\.(vob|vro)$/i.test(file.name) && !/^VIDEO_TS\.VOB$/i.test(file.name)) {
      loose.push(file);
    }
  }
  const out = [];
  [...groups.keys()].sort().forEach((k) => out.push({ files: groups.get(k).sort((a, b) => a.part - b.part).map((p) => p.file) }));
  loose.sort((a, b) => a.name.localeCompare(b.name)).forEach((f) => out.push({ files: [f] }));
  out.forEach((t, i) => {
    t.label = `Recording ${i + 1}`;
    t.size = t.files.reduce((n, f) => n + f.size, 0);
    t.selected = true;
  });
  return out;
}

function handleFiles(fileList, name) {
  const files = [...fileList];
  const top = files[0]?.webkitRelativePath?.split('/')[0];
  discName = name || (top && !/^(VIDEO_TS|DVD_RTAV)$/i.test(top) ? top : 'Home Movie');
  titles = groupTitles(files);
  if (!titles.length) {
    lastJob = [];
    return fail('No home-video files were found. Choose the VIDEO_TS folder on the disc (DVD_RTAV on some camcorder discs), or pick the .VOB files directly.');
  }
  const total = titles.reduce((n, t) => n + t.size, 0);
  $('sourceTitle').textContent = name || (top ? top : `${files.length} files`);
  $('sourceSub').textContent = `${titles.length} recording${titles.length > 1 ? 's' : ''} · ${fmtSize(total)}`;
  renderTitles();
}

function renderTitles() {
  const list = $('title-list');
  list.innerHTML = '';
  titles.forEach((t) => {
    const card = document.createElement('label');
    card.className = 'card';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'check';
    box.checked = t.selected;
    box.onchange = () => { t.selected = box.checked; updateStart(); };
    const text = document.createElement('div');
    text.className = 'card-text';
    text.innerHTML = `<div class="card-title">${t.label}</div><div class="card-sub">${fmtSize(t.size)} · ${t.files.length} file${t.files.length > 1 ? 's' : ''}</div>`;
    card.append(box, text);
    list.append(card);
  });
  $('recordings').classList.remove('hidden');
  updateStart();
  show('screen-select');
}

function updateStart() {
  const n = titles.filter((t) => t.selected).length;
  $('startBtn').disabled = n === 0;
  $('startBtn').textContent = n > 1 ? `Save ${n} Recordings as MP4` : 'Save as MP4';
}

const PROTECTED_MSG = 'This disc is copy-protected, so it cannot be converted. Home Movie Saver only works with home recordings that have no copy protection, such as camcorder discs and DVDs you burned yourself.';

// DVD video is stored in 2048-byte packs. On copy-protected (CSS) discs, the
// PES header in each pack has its "scrambling control" bits set. Home
// recordings never set them, so finding them means the disc is protected.
function packIsScrambled(u8, off) {
  if (u8[off] !== 0 || u8[off + 1] !== 0 || u8[off + 2] !== 1 || u8[off + 3] !== 0xba) return false;
  let p = off + 14 + (u8[off + 13] & 7);
  const end = off + 2048;
  while (p + 7 < end && u8[p] === 0 && u8[p + 1] === 0 && u8[p + 2] === 1) {
    const id = u8[p + 3];
    const len = (u8[p + 4] << 8) | u8[p + 5];
    const isMedia = (id >= 0xe0 && id <= 0xef) || (id >= 0xc0 && id <= 0xdf) || id === 0xbd;
    if (isMedia && (u8[p + 6] & 0xc0) === 0x80) return (u8[p + 6] & 0x30) !== 0;
    if (!len) return false;
    p += 6 + len;
  }
  return false;
}

async function checkNotProtected(files) {
  const SAMPLE = 4 * 1024 * 1024;
  for (const file of files) {
    const starts = [0, Math.max(0, Math.floor(file.size / 2 / 2048) * 2048)];
    for (const start of starts) {
      let buf;
      try {
        buf = new Uint8Array(await file.slice(start, Math.min(file.size, start + SAMPLE)).arrayBuffer());
      } catch (e) {
        throw new Error('The disc could not be read. It may be copy-protected, scratched or dirty. Home Movie Saver only works with home recordings that have no copy protection.');
      }
      for (let off = 0; off + 2048 <= buf.length; off += 2048) {
        if (packIsScrambled(buf, off)) throw new Error(PROTECTED_MSG);
      }
    }
  }
}

async function convert(list) {
  lastJob = list;
  cancelled = false;
  show('screen-loading');
  $('lineFill').style.width = '0%';
  $('loadingSub').textContent = '';
  $('loadingTitle').textContent = 'Preparing the video engine…';
  const results = [];
  try {
    const f = await getEngine();
    const deint = $('deinterlace').checked;
    for (let i = 0; i < list.length; i++) {
      if (cancelled) return;
      const t = list[i];
      currentLabel = list.length > 1 ? `${t.label} (${i + 1} of ${list.length})` : t.label;
      $('loadingTitle').textContent = 'Saving your video… keep this tab open';
      duration = 0;
      lastLog = [];
      setProgress(0);
      $('loadingTitle').textContent = 'Checking the disc…';
      await checkNotProtected(t.files);
      $('loadingTitle').textContent = 'Saving your video… keep this tab open';
      await f.createDir('/in').catch(() => {});
      await f.mount(FFFSType.WORKERFS, { files: t.files }, '/in');
      const input = t.files.length > 1 ? `concat:${t.files.map((x) => '/in/' + x.name).join('|')}` : `/in/${t.files[0].name}`;
      const out = `out${i}.mp4`;
      const code = await f.exec(['-hide_banner', '-fflags', '+genpts', '-i', input,
        '-map', '0:v:0', '-map', '0:a:0?',
        ...(deint ? ['-vf', 'yadif'] : []),
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
        '-movflags', '+faststart', out]);
      await f.unmount('/in').catch(() => {});
      if (cancelled) return;
      if (code !== 0) throw new Error(friendlyError());
      const data = await f.readFile(out);
      await f.deleteFile(out).catch(() => {});
      if (!data || data.length < 1000) throw new Error(friendlyError());
      results.push({ label: t.label, blob: new Blob([data.buffer], { type: 'video/mp4' }), name: `${discName} - ${t.label}.mp4` });
    }
    setProgress(1);
    renderResults(results);
  } catch (e) {
    if (cancelled) return;
    console.error(e, lastLog.slice(-20).join('\n'));
    fail(e?.message || 'The conversion stopped unexpectedly.');
  }
}

function friendlyError() {
  const log = lastLog.join('\n');
  if (/Invalid data found|could not find codec|no streams|matches no streams/i.test(log)) return 'These files could not be read as video. The disc may be damaged, copy-protected, or not a video disc.';
  if (/memory|OOM|Aborted/i.test(log)) return 'This recording is too large for your browser to process in one piece. Close other tabs and try again, or use a computer with more memory.';
  return 'The conversion stopped unexpectedly. The disc may be damaged or copy-protected.';
}

function renderResults(results) {
  const box = $('results');
  box.innerHTML = '';
  $('doneSub').textContent = results.length > 1 ? `${results.length} videos saved as MP4.` : 'Your video is ready as an MP4.';
  for (const r of results) {
    const url = URL.createObjectURL(r.blob);
    const div = document.createElement('div');
    div.className = 'result';
    div.innerHTML = `<div class="result-head"><strong>${r.label}</strong><span>${fmtSize(r.blob.size)}</span></div>`;
    const v = document.createElement('video');
    v.controls = true;
    v.playsInline = true;
    v.src = url;
    const a = document.createElement('a');
    a.className = 'primary';
    a.href = url;
    a.download = r.name;
    a.textContent = 'Download MP4';
    div.append(v, a);
    box.append(div);
  }
  show('screen-done');
}

function fail(msg) {
  $('errorSub').textContent = msg;
  $('retryBtn').classList.toggle('hidden', !lastJob.length);
  show('screen-error');
}

function reset() {
  titles = [];
  lastJob = [];
  $('pick-folder').value = '';
  $('pick-files').value = '';
  $('sourceTitle').textContent = 'No disc selected';
  $('sourceSub').textContent = 'Choose the VIDEO_TS folder on your DVD';
  $('recordings').classList.add('hidden');
  $('startBtn').disabled = true;
  $('startBtn').textContent = 'Start';
  show('screen-select');
}

async function loadSample() {
  const btn = $('try-sample');
  btn.disabled = true;
  btn.textContent = 'Loading sample disc…';
  try {
    const names = ['VTS_01_1.VOB', 'VTS_01_2.VOB'];
    const files = await Promise.all(names.map(async (n) => {
      const res = await fetch(`/sample/VIDEO_TS/${n}`);
      if (!res.ok) throw new Error('The sample disc could not be loaded.');
      return new File([await res.blob()], n, { type: 'video/mpeg' });
    }));
    handleFiles(files, 'Sample Disc');
  } catch (e) {
    fail(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'No disc handy? Try a sample disc';
  }
}

$('pick-folder').addEventListener('change', (e) => e.target.files.length && handleFiles(e.target.files));
$('pick-files').addEventListener('change', (e) => e.target.files.length && handleFiles(e.target.files));
$('try-sample').addEventListener('click', loadSample);
$('startBtn').addEventListener('click', () => convert(titles.filter((t) => t.selected)));
$('cancelBtn').addEventListener('click', () => {
  cancelled = true;
  if (ffmpeg) { ffmpeg.terminate(); ffmpeg = null; }
  show('screen-select');
});
$('againBtn').addEventListener('click', reset);
$('errorMenuBtn').addEventListener('click', reset);
$('retryBtn').addEventListener('click', () => convert(lastJob));

