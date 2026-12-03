// 기본 스킨(AiP 고양이) 생성기. Electron의 캔버스를 이용하므로 electron으로 실행한다:
//   npx electron tools/aipcat/build.cjs
// skins/default의 시트(*.png), 포털 문(door.png), skin.json을 만든다. (그리기: rig.js·anims.js·portal.js)
// AIPCAT_PREVIEW_DIR를 주면 모든 프레임을 모아 놓은 확인용 그림(sheet-*.png)과 움직여 보는 preview.html도 만든다.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const FRAME = 128;
const skinDir = path.resolve(__dirname, '../../skins/default');
const previewDir = process.env.AIPCAT_PREVIEW_DIR;

/** 브라우저에서 실행: 시트를 4배 크기로 그린 뒤 두 번에 나눠 줄여 가장자리를 부드럽게 한다 */
const PAGE = `
function strip(frames, draw) {
  const out = document.createElement('canvas');
  out.width = ${FRAME} * frames;
  out.height = ${FRAME};
  const o = out.getContext('2d');
  o.imageSmoothingQuality = 'high';
  for (let i = 0; i < frames; i++) {
    const big = document.createElement('canvas');
    big.width = big.height = ${FRAME} * 4;
    const b = big.getContext('2d');
    b.scale(4, 4);
    draw(b, i);
    const half = document.createElement('canvas');
    half.width = half.height = ${FRAME} * 2;
    const h = half.getContext('2d');
    h.imageSmoothingQuality = 'high';
    h.drawImage(big, 0, 0, half.width, half.height);
    o.drawImage(half, i * ${FRAME}, 0, ${FRAME}, ${FRAME});
  }
  return out.toDataURL('image/png');
}
function build() {
  const sheets = {};
  const animations = {};
  for (const [name, a] of Object.entries(Anims.list)) {
    sheets[name] = strip(a.frames, (c, i) => Anims.drawFrame(c, name, i));
    animations[name] = { sheet: name + '.png', frames: a.frames, fps: a.fps, loop: a.loop, ...(a.next ? { next: a.next } : {}), ...(a.moveSpeed ? { moveSpeed: a.moveSpeed } : {}) };
  }
  sheets.door = strip(Portal.frames, Portal.drawFrame);
  return { sheets, animations, door: { frames: Portal.frames, openFrames: Portal.openFrames, holdFrames: Portal.holdFrames, holdFps: Portal.holdFps }, stride: Anims.STRIDE };
}
/** 확인용: 한 동작의 프레임들을 확대해 줄바꿈하며 늘어놓는다 */
async function contact(url, frames, bg) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const cols = Math.min(6, frames);
  const rows = Math.ceil(frames / cols);
  const S = 2;
  const c = document.createElement('canvas');
  c.width = cols * ${FRAME} * S;
  c.height = rows * ${FRAME} * S;
  const x = c.getContext('2d');
  x.fillStyle = bg;
  x.fillRect(0, 0, c.width, c.height);
  x.font = '14px sans-serif';
  for (let i = 0; i < frames; i++) {
    const px = (i % cols) * ${FRAME} * S;
    const py = Math.floor(i / cols) * ${FRAME} * S;
    x.strokeStyle = '#B8C0C8';
    x.strokeRect(px, py, ${FRAME} * S, ${FRAME} * S);
    x.beginPath();
    x.moveTo(px, py + 124 * S);
    x.lineTo(px + ${FRAME} * S, py + 124 * S);
    x.stroke();
    x.drawImage(img, i * ${FRAME}, 0, ${FRAME}, ${FRAME}, px, py, ${FRAME} * S, ${FRAME} * S);
    x.fillStyle = '#667';
    x.fillText(String(i), px + 6, py + 18);
  }
  return c.toDataURL('image/png');
}
`;

const ORDER = ['idle', 'walk', 'drag', 'fall', 'drop', 'jump', 'sit', 'sleep', 'wake', 'think', 'work', 'talk', 'done', 'attention', 'error', 'react', 'yawn', 'look_around', 'groom', 'nudge'];

function skinJson(animations, door) {
  const ordered = Object.fromEntries(ORDER.map((n) => [n, animations[n]]));
  const lines = (o) => Object.entries(o).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
  return `{
  "$schema": "../skin.schema.json",
  "schemaVersion": 1,
  "name": "AiP 고양이",
  "author": "AIPet",
  "license": "TBD",
  "frameSize": { "w": ${FRAME}, "h": ${FRAME} },
  "scale": 1,
  "facing": "left",
  "flippable": true,
  "anchor": { "x": 64, "y": 124 },
  "hitbox": { "x": 14, "y": 26, "w": 102, "h": 98 },
  "animations": {
${lines(ordered)}
  },
  "fallbacks": { "run": "walk", "climb": "walk", "hang": "drag", "sit_on_window": "sit", "enter": "walk", "exit": "walk" },
  "randomActions": [
    { "anim": "look_around", "weight": 4, "cooldownSec": 60 },
    { "anim": "groom", "weight": 3, "cooldownSec": 90 },
    { "anim": "yawn", "weight": 2, "cooldownSec": 120 }
  ],
  "door": { "sheet": "door.png", "frames": ${door.frames}, "openFrames": ${door.openFrames}, "holdFrames": ${door.holdFrames}, "holdFps": ${door.holdFps}, "frameSize": { "w": ${FRAME}, "h": ${FRAME} }, "anchor": { "x": 64, "y": 124 }, "scale": 1 }
}
`;
}

/** 시트를 CSS 없이 캔버스로 재생하는 확인용 페이지 */
function previewHtml(sheets, animations, door) {
  const items = [...ORDER.map((n) => ({ name: n, url: sheets[n], ...animations[n] })), { name: 'door (포털)', url: sheets.door, frames: door.frames, door }];
  return `<!doctype html><meta charset="utf-8"><title>AiP 고양이 동작 미리보기</title>
<style>body{margin:16px;font:14px "Malgun Gothic",sans-serif;background:#e9edf0;color:#0d1b24}body.dark{background:#1b1d22;color:#e9edf0}
.grid{display:flex;flex-wrap:wrap;gap:12px}figure{margin:0;text-align:center;border:1px solid #8884;border-radius:8px;padding:6px}
label{margin-right:16px}</style>
<p><label><input type="checkbox" id="dark"> 어두운 배경</label><label><input type="checkbox" id="big"> 2배로 보기</label></p>
<h3>걷기 (실제 속도로 이동)</h3><canvas id="road" width="900" height="132"></canvas><h3>모든 동작</h3><div class="grid" id="grid"></div>
<script>
const items = ${JSON.stringify(items)};
const grid = document.getElementById('grid');
const views = items.map((a) => {
  const img = new Image(); img.src = a.url;
  const f = document.createElement('figure'); const c = document.createElement('canvas'); c.width = c.height = 128;
  const cap = document.createElement('figcaption'); cap.textContent = a.name; f.append(c, cap); grid.append(f);
  return { a, img, c };
});
const road = document.getElementById('road').getContext('2d');
const walk = views.find((v) => v.a.name === 'walk');
document.getElementById('dark').onchange = (e) => document.body.classList.toggle('dark', e.target.checked);
document.getElementById('big').onchange = (e) => views.forEach((v) => { v.c.style.width = e.target.checked ? '256px' : ''; });
// 문: 열림 0.3초 → 한 바퀴 도는 동안 열려 있음 → 닫힘 0.3초 → 잠깐 쉼
function doorFrame(d, ms) {
  const hold = (d.holdFrames / d.holdFps) * 1000, e = ms % (hold + 1200);
  if (e < 300) return Math.floor((e / 300) * d.openFrames);
  if (e < 300 + hold) return d.openFrames + (Math.floor(((e - 300) / 1000) * d.holdFps) % d.holdFrames);
  const closeN = d.frames - d.openFrames - d.holdFrames;
  return e < 600 + hold ? d.openFrames + d.holdFrames + Math.floor(((e - 300 - hold) / 300) * closeN) : -1;
}
function loop(t) {
  for (const { a, img, c } of views) {
    const total = a.frames + (a.loop === false ? Math.round(a.fps) : 0);
    const i = a.door ? doorFrame(a.door, t) : Math.min(a.frames - 1, Math.floor((t / 1000) * a.fps) % total);
    const x = c.getContext('2d'); x.clearRect(0, 0, 128, 128); x.drawImage(img, i * 128, 0, 128, 128, 0, 0, 128, 128);
  }
  road.clearRect(0, 0, 900, 132);
  const px = 800 - ((t / 1000) * walk.a.moveSpeed) % 830;
  road.drawImage(walk.img, (Math.floor((t / 1000) * walk.a.fps) % walk.a.frames) * 128, 0, 128, 128, px - 30, 2, 128, 128);
  road.fillStyle = '#8888'; road.fillRect(0, 126, 900, 1);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
</script>`;
}

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true } });
    await win.loadURL('data:text/html,<meta charset=utf-8><body></body>');
    const run = (code) => win.webContents.executeJavaScript(code);
    for (const file of ['rig.js', 'anims.js', 'portal.js']) {
      // const 선언을 전역에 남기려면 <script>처럼 최상위에서 실행해야 한다
      await run(`${fs.readFileSync(path.join(__dirname, file), 'utf8')}\n;0`);
    }
    await run(`${PAGE}\n;0`);
    const { sheets, animations, door, stride } = await run('build()');

    fs.mkdirSync(skinDir, { recursive: true });
    const save = (file, url) => fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
    for (const [name, url] of Object.entries(sheets)) save(path.join(skinDir, `${name}.png`), url);
    fs.writeFileSync(path.join(skinDir, 'skin.json'), skinJson(animations, door));
    console.log(`동작 ${Object.keys(animations).length}개 + 문 → ${skinDir} (보폭 ${stride.toFixed(1)}px)`);

    if (previewDir) {
      fs.mkdirSync(previewDir, { recursive: true });
      for (const [name, url] of Object.entries(sheets)) {
        const frames = name === 'door' ? door.frames : animations[name].frames;
        const bg = name === 'door' ? '#2A2D35' : '#E9EDF0';
        save(path.join(previewDir, `sheet-${name}.png`), await run(`contact(${JSON.stringify(url)}, ${frames}, ${JSON.stringify(bg)})`));
      }
      fs.writeFileSync(path.join(previewDir, 'preview.html'), previewHtml(sheets, animations, door));
      console.log(`확인용 그림 → ${previewDir}`);
    }
    app.exit(0);
  } catch (e) {
    console.error('실패:', e);
    app.exit(1);
  }
});
