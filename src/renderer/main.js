// @ts-check
// 이 창은 한 모니터를 담당한다. 펫 좌표는 가상 데스크톱 기준(전역)이고,
// 그릴 때 이 창의 원점(bounds.x/y)을 빼서 로컬 좌표로 바꾼다.
// 펫은 연결 하나당 한 마리이고, 각 펫은 자기 모니터의 창에서만(isHome) 그려진다.
import { alphaAt, doorFrameAt, doorOpenness, positionAt } from '../shared/motion.js';
import { createChat, refocusActiveChat } from './chat.js';
import { createCursorGate, createStuckWatch } from '../shared/cursorFallback.js';

/** @type {any} */
const api = /** @type {any} */ (window).aipet;
const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('stage'));
const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
const layer = /** @type {HTMLElement} */ (document.getElementById('layer'));
const template = /** @type {HTMLTemplateElement} */ (document.getElementById('pet-ui'));

const { displayId, bounds: initialBounds, pets: initialPets, debug, logging: initialLogging } = await api.init();

let origin = { x: initialBounds.x, y: initialBounds.y };

/**
 * 펫 한 마리. state는 main이 보낸 상태로, 걷기/낙하 중 위치는 positionAt()으로 시간에서 계산한다.
 * @typedef {{
 *   id: string, name: string, skin: any, skinKey: string,
 *   sheets: Map<string, HTMLImageElement | null> | null,
 *   doorSheet: HTMLImageElement | null,
 *   doorFront: HTMLImageElement | null,
 *   state: any,
 *   chat: ReturnType<typeof createChat>,
 * }} Pet
 */
/** @type {Map<string, Pet>} */
const pets = new Map();
/** 그리는 순서(아래 → 위). 마지막으로 누른 펫이 맨 위로 온다. */
/** @type {string[]} */
let drawOrder = [];

let interactive = false;
/** 드래그 중인 펫의 id */
/** @type {string | null} */
let dragging = null;
/** 펫 위에서 버튼을 눌렀지만 아직 드래그인지 클릭인지 모르는 상태 (누른 펫과 위치) */
/** @type {{ petId: string, x: number, y: number } | null} */
let pressed = null;
const DRAG_THRESHOLD = 4;
/** @type {{ x: number, y: number } | null} 이 창 안의 마지막 포인터 위치 (펫이 움직일 때 호버 재판정용) */
let lastPointer = null;

// --- 스프라이트 시트 로딩 (없는 시트는 null → fallbacks로 대체). 같은 스킨은 한 번만 읽는다. ---

/** @type {Map<string, Promise<Map<string, HTMLImageElement | null>>>} */
const sheetCache = new Map();

/** @param {any} skin */
function loadSheets(skin) {
  let p = sheetCache.get(skin.name);
  if (!p) {
    p = (async () => {
      /** @type {Map<string, HTMLImageElement | null>} */
      const sheets = new Map();
      await Promise.all(
        Object.entries(skin.animations).map(
          ([name, anim]) =>
            new Promise((resolve) => {
              const img = new Image();
              img.onload = () => resolve(sheets.set(name, img));
              img.onerror = () => resolve(sheets.set(name, null));
              img.src = `aipet-skin://${skin.name}/${/** @type {any} */ (anim).sheet}`;
            }),
        ),
      );
      return sheets;
    })();
    sheetCache.set(skin.name, p);
  }
  return p;
}

/** 문 시트(스킨 폴더의 door). 같은 시트는 한 번만 읽는다. 없거나 못 읽으면 null → 코드로 그린 문 @type {Map<string, Promise<HTMLImageElement | null>>} */
const doorCache = new Map();

/** @param {{ skin: string, sheet: string } | null | undefined} door @param {string} [file] 시트 파일 (생략하면 door.sheet, 앞 레이어는 door.front) */
function loadDoorSheet(door, file) {
  if (!door) return Promise.resolve(null);
  const url = `aipet-skin://${door.skin}/${file ?? door.sheet}`;
  let p = doorCache.get(url);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
    doorCache.set(url, p);
  }
  return p;
}

/** skin.json에 폴백이 없을 때의 기본 대체 상태 */
const DEFAULT_FALLBACKS = /** @type {Record<string, string>} */ ({ fall: 'drag', jump: 'drag', sit: 'idle', nudge: 'talk', wake: 'attention' });

/** 상태 이름 → 실제로 그릴 수 있는 애니메이션 이름. 최종 폴백은 idle, 그것도 없으면 null. @param {Pet} p @param {string} name */
function resolveAnim(p, name) {
  const seen = new Set();
  /** @type {string | undefined} */
  let n = name;
  while (n && !seen.has(n)) {
    if (p.sheets?.get(n)) return n;
    seen.add(n);
    n = p.skin.fallbacks[n] ?? DEFAULT_FALLBACKS[n];
  }
  return p.sheets?.get('idle') ? 'idle' : null;
}

/** @param {Pet} p @param {string} name @param {number} elapsedMs */
function frameOf(p, name, elapsedMs) {
  const a = p.skin.animations[name];
  const f = Math.max(0, Math.floor((elapsedMs / 1000) * a.fps));
  return a.loop === false ? Math.min(a.frames - 1, f) : f % a.frames;
}

// --- 좌표 ---

/** @param {Pet} p */
const isHome = (p) => p.state.display === displayId;

/** 시트가 바라보는 방향과 펫의 진행 방향이 다르면 좌우 반전 @param {Pet} p */
const isFlipped = (p) => p.skin.flippable && p.state.facing !== p.skin.facing;

/** 이 창 로컬 좌표계에서 본 펫의 스프라이트/히트박스 영역 @param {Pet} p @param {{x:number,y:number}} pos */
function petRects(p, pos) {
  const { skin } = p;
  const s = skin.scale;
  const { w: fw, h: fh } = skin.frameSize;
  const flip = isFlipped(p);
  const ax = flip ? fw - skin.anchor.x : skin.anchor.x;
  const hx = flip ? fw - (skin.hitbox.x + skin.hitbox.w) : skin.hitbox.x;
  const left = pos.x - origin.x - ax * s;
  const top = pos.y - origin.y - skin.anchor.y * s;
  return {
    sprite: { x: left, y: top, w: fw * s, h: fh * s },
    hit: { x: left + hx * s, y: top + skin.hitbox.y * s, w: skin.hitbox.w * s, h: skin.hitbox.h * s },
  };
}

/** 이 좌표(이 창 로컬)에 있는 가장 위의 펫 @param {number} x @param {number} y @returns {Pet | null} */
function topPetAt(x, y) {
  const now = Date.now();
  for (let i = drawOrder.length - 1; i >= 0; i--) {
    const p = pets.get(drawOrder[i]);
    if (!p || !isHome(p) || alphaAt(p.state, now) < 0.3) continue; // 문으로 들어가거나 나오는 중이라 안 보이는 펫은 누를 수 없다
    const { hit } = petRects(p, positionAt(p.state, now));
    if (x >= hit.x && x <= hit.x + hit.w && y >= hit.y && y <= hit.y + hit.h) return p;
  }
  return null;
}

// --- 그리기 (바뀐 게 있을 때만, 이전에 그린 영역만 지우고 모든 펫을 다시 그린다) ---

/** @type {{ x: number, y: number, w: number, h: number }[]} */
let lastRects = [];
let lastKey = '';
/** 앞 레이어가 있는 문을 쓰는 펫을 오려서 그리는 작업용 캔버스 */
const scratch = document.createElement('canvas');
const scratchCtx = /** @type {CanvasRenderingContext2D} */ (scratch.getContext('2d'));

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  lastRects = [];
  lastKey = '';
}

/**
 * 모니터 사이를 오가는 문 하나를 그린다: 아치형 문틀과 안쪽의 따뜻한 빛, 경첩 쪽으로 접히며 열리는 문짝.
 * 스킨과 무관하게 코드로 그려서 어떤 스킨에서도 같은 문이 나온다.
 * @param {{ x: number, y: number, w: number, h: number }} d  바닥 가운데 기준 (전역 좌표)
 * @param {number} open  열린 정도 0~1
 * @returns {{ x: number, y: number, w: number, h: number }} 지울 영역
 */
function drawDoor(d, open) {
  const { w, h } = d;
  const grow = 0.85 + 0.15 * open; // 열리면서 살짝 커진다
  ctx.save();
  ctx.globalAlpha = Math.min(1, open * 1.6);
  ctx.translate(d.x - origin.x, d.y - origin.y);
  ctx.scale(grow, grow);
  ctx.translate(-w / 2, -h);
  const arch = [w / 2, w / 2, 3, 3];
  // 문틀
  ctx.fillStyle = '#7a4b2a';
  ctx.beginPath();
  ctx.roundRect(-5, -5, w + 10, h + 5, [w / 2 + 5, w / 2 + 5, 3, 3]);
  ctx.fill();
  // 안쪽 빛 + 문짝(왼쪽 경첩에서 열린 만큼 좁아진다)
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, arch);
  ctx.clip();
  ctx.fillStyle = '#ffe9a8';
  ctx.fillRect(0, 0, w, h);
  const leaf = w * (1 - 0.82 * open);
  ctx.fillStyle = '#b97a45';
  ctx.fillRect(0, 0, leaf, h);
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(leaf - 3, 0, 3, h);
  ctx.fillStyle = '#ffd54a';
  ctx.beginPath();
  ctx.arc(Math.max(4, leaf - 7), h * 0.55, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.restore();
  const pad = 8;
  return { x: d.x - origin.x - (w / 2 + 5) - pad, y: d.y - origin.y - h - 5 - pad, w: w + 10 + pad * 2, h: h + 5 + pad * 2 };
}

/**
 * 스킨의 문 시트에서 한 프레임을 그린다 (펫 그림과 별개로 이 자리에 겹쳐 그린다).
 * 프레임이 한 장뿐인 시트(토관처럼 열고 닫는 그림이 없는 문)는 갑자기 나타나고 사라지지 않게 서서히 보였다 사라진다.
 * @param {Pet} p @param {{ x: number, y: number }} door 문이 서 있는 자리(바닥 가운데, 전역 좌표) @param {number} frame @param {number} open 열린 정도 0~1
 * @param {HTMLImageElement} [sheet] 그릴 시트 (생략하면 펫 뒤에 그리는 문 시트, 앞 레이어는 doorFront를 넘긴다)
 * @param {CanvasRenderingContext2D} [c] 그릴 곳 (생략하면 화면)
 * @returns {{ x: number, y: number, w: number, h: number }} 지울 영역
 */
function drawDoorSprite(p, door, frame, open, sheet = /** @type {HTMLImageElement} */ (p.doorSheet), c = ctx) {
  const spec = p.skin.door;
  const { w: fw, h: fh } = spec.frameSize;
  const w = fw * spec.scale;
  const h = fh * spec.scale;
  // 방향이 있는 문(토관)은 입구가 다가오는 펫 쪽을 보도록 필요할 때 좌우로 뒤집는다. 뒤집으면 기준점도 좌우가 바뀐다.
  const flip = !!spec.opening && !!door.mouth && spec.opening !== door.mouth;
  const x = door.x - origin.x - (flip ? fw - spec.anchor.x : spec.anchor.x) * spec.scale;
  const y = door.y - origin.y - spec.anchor.y * spec.scale;
  c.save();
  if (spec.frames === 1) c.globalAlpha = Math.min(1, open * 1.6);
  c.imageSmoothingEnabled = !spec.pixelArt;
  c.imageSmoothingQuality = 'high';
  if (flip) {
    c.translate(x + w, y);
    c.scale(-1, 1);
    c.drawImage(sheet, frame * fw, 0, fw, fh, 0, 0, w, h);
  } else {
    c.drawImage(sheet, frame * fw, 0, fw, fh, x, y, w, h);
  }
  c.restore();
  return { x, y, w, h };
}

/** @param {number} now */
function render(now) {
  /** @type {{ p: Pet, pos: { x: number, y: number }, anim: string | null, frame: number, flip: boolean, alpha: number }[]} */
  const items = [];
  /** @type {{ p: Pet, door: any, open: number, frame: number | null }[]} */
  const doors = [];
  for (const id of drawOrder) {
    const p = pets.get(id);
    if (!p || !isHome(p)) continue;
    const pos = positionAt(p.state, now);
    const anim = resolveAnim(p, p.state.anim);
    const alpha = alphaAt(p.state, now);
    if (p.state.door) {
      const open = doorOpenness(p.state.door, now);
      // 스킨의 문 시트가 있으면 시트의 프레임을, 없으면 코드로 그린 문을 쓴다
      const frame = p.doorSheet && p.skin.door ? doorFrameAt(p.state.door, now, p.skin.door) : null;
      if (frame !== null || open > 0) doors.push({ p, door: p.state.door, open, frame });
    }
    if (alpha <= 0.01) continue; // 문 안에 있는 동안은 그리지 않는다
    items.push({ p, pos, anim, frame: anim ? frameOf(p, anim, now - p.state.t0) : 0, flip: isFlipped(p), alpha });
  }

  // 키는 절대 빈 문자열이 되면 안 된다. lastKey = ''는 "다시 그려야 함"이라는 뜻이라서, 펫이 다른 모니터로 가서
  // 이 창에 그릴 펫이 없을 때(키가 빈 문자열)에 지우기를 건너뛰어 이전 모습이 잔상으로 남는다.
  const key = 'k:' + items
    .map((i) => [i.p.id, i.anim, i.frame, i.flip, i.pos.x.toFixed(1), i.pos.y.toFixed(1), i.alpha.toFixed(2), !!i.p.sheets].join(','))
    .join('|') + doors.map((d) => `|d${d.door.x.toFixed(0)},${d.frame ?? d.open.toFixed(2)}`).join('') + (debug ? `|${interactive}` : '');
  if (key === lastKey) return;
  lastKey = key;

  // 이전 프레임에 그린 영역을 모두 지우고 다시 그린다 (펫끼리 겹쳐도 깨지지 않는다)
  for (const r of lastRects) ctx.clearRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4);
  lastRects = [];

  // 문은 펫 뒤에 그린다 (펫이 문 앞으로 걸어가 안으로 사라지고, 문 앞에 나타난다)
  for (const { p, door, open, frame } of doors) lastRects.push(frame !== null ? drawDoorSprite(p, door, frame, open) : drawDoor(door, open));

  // 앞 레이어가 있는 문(토관의 몸통 등)은 그 문을 쓰는 펫만 가린다. 앞 레이어는 모든 펫 아래에 문의 일부로 그려 두고,
  // 그 펫만 자기 문의 앞 레이어 모양으로 오려서 그린다 (다른 펫은 어느 문의 앞·뒤 레이어에도 가려지지 않는다).
  /** @type {Map<string, { door: any, frame: number, open: number }>} */
  const frontOf = new Map();
  for (const { p, door, frame, open } of doors) {
    if (frame === null || !p.doorFront) continue;
    frontOf.set(p.id, { door, frame, open });
    lastRects.push(drawDoorSprite(p, door, frame, open, p.doorFront));
  }

  for (const item of items) {
    const { p, pos, anim, frame, flip, alpha } = item;
    const { sprite: r, hit } = petRects(p, pos);
    lastRects.push(r);
    const front = frontOf.get(p.id);
    if (front && p.doorFront) {
      // 펫을 작업용 캔버스에 그리고 자기 문의 앞 레이어만큼 지운 뒤 화면에 올린다
      const dpr = window.devicePixelRatio || 1;
      const ox = Math.floor(r.x * dpr) / dpr - 1;
      const oy = Math.floor(r.y * dpr) / dpr - 1;
      const w = Math.ceil((r.w + 3) * dpr);
      const h = Math.ceil((r.h + 3) * dpr);
      if (scratch.width !== w || scratch.height !== h) {
        scratch.width = w;
        scratch.height = h;
      } else {
        scratchCtx.setTransform(1, 0, 0, 1, 0, 0);
        scratchCtx.clearRect(0, 0, w, h);
      }
      scratchCtx.setTransform(dpr, 0, 0, dpr, -ox * dpr, -oy * dpr);
      paintPet(scratchCtx, p, r, hit, anim, frame, flip, alpha);
      scratchCtx.globalCompositeOperation = 'destination-out';
      drawDoorSprite(p, front.door, front.frame, front.open, p.doorFront, scratchCtx);
      scratchCtx.globalCompositeOperation = 'source-over';
      ctx.drawImage(scratch, ox, oy, w / dpr, h / dpr);
    } else {
      paintPet(ctx, p, r, hit, anim, frame, flip, alpha);
    }
    if (debug) {
      ctx.strokeStyle = interactive ? '#00d26a' : '#ff3b30';
      ctx.strokeRect(hit.x, hit.y, hit.w, hit.h);
    }
  }
}

/** 펫 한 마리를 c에 그린다 @param {CanvasRenderingContext2D} c @param {Pet} p @param {{ x: number, y: number, w: number, h: number }} r 스프라이트 영역 @param {{ x: number, y: number, w: number, h: number }} hit @param {string | null} anim @param {number} frame @param {boolean} flip @param {number} alpha */
function paintPet(c, p, r, hit, anim, frame, flip, alpha) {
  c.globalAlpha = alpha;
  const sheet = anim ? p.sheets?.get(anim) : null;
  if (sheet) {
    const { w: fw, h: fh } = p.skin.frameSize;
    c.imageSmoothingEnabled = !p.skin.pixelArt; // 일러스트는 부드럽게, 도트는 선명하게
    c.imageSmoothingQuality = 'high';
    c.save();
    if (flip) {
      c.translate(r.x + r.w, r.y);
      c.scale(-1, 1);
      c.drawImage(sheet, frame * fw, 0, fw, fh, 0, 0, r.w, r.h);
    } else {
      c.drawImage(sheet, frame * fw, 0, fw, fh, r.x, r.y, r.w, r.h);
    }
    c.restore();
  } else if (p.sheets) {
    // 에셋이 전혀 없을 때의 임시 펫
    c.fillStyle = '#ffb585';
    c.beginPath();
    c.roundRect(hit.x, hit.y, hit.w, hit.h, hit.w / 2.5);
    c.fill();
  }
  c.globalAlpha = 1;
}

/** @param {boolean} value */
function setInteractive(value) {
  if (value === interactive) return;
  interactive = value;
  api.setInteractive(value);
}

/** 이 좌표에서 마우스를 받아야 하는가: 펫 위 또는 어느 말풍선 위 @param {number} x @param {number} y */
function wantsMouse(x, y) {
  if (topPetAt(x, y)) return true;
  for (const p of pets.values()) if (p.chat.contains(x, y)) return true;
  return false;
}

function loop() {
  const now = Date.now();
  watchStuck();
  // 펫이 걸어 다니므로 포인터가 가만히 있어도 호버 여부가 바뀔 수 있다.
  if (!dragging && !pressed && lastPointer) setInteractive(wantsMouse(lastPointer.x, lastPointer.y));
  render(now);
  // 말풍선은 각 펫의 히트박스 위에 놓는다. 펫이 다른 모니터에 있으면 숨긴다.
  for (const p of pets.values()) {
    p.chat.layout(isHome(p) ? petRects(p, positionAt(p.state, now)).hit : null, window.innerWidth, window.innerHeight);
  }
  requestAnimationFrame(loop);
}

// --- 입력: 펫/말풍선 위에서만 마우스를 받고, 그 외에는 클릭 통과 ---
// 펫을 누른 뒤 거의 움직이지 않고 떼면 "클릭"(대화창 토글), 일정 거리 이상 움직이면 "드래그".

// --- 동작 로그(진단) ---
/** 설정에서 도중에 켜고 끌 수 있다 */
let logging = initialLogging;
api.onLogging((/** @type {boolean} */ v) => (logging = v));
/** 드래그 수명 주기 기록 @param {...any} a */
const dlog = (...a) => logging && console.log('[drag:renderer]', ...a);
/** 클릭이 먹지 않는 상황을 알아보기 위한 기록 @param {...any} a */
const ilog = (...a) => logging && console.log('[input:renderer]', ...a);
let noButtonLogged = false;
/** 이번에 버튼을 누르는 것을 이 창이 받았는가 (누름 없이 떼기만 오는 일을 알아챈다) */
let sawDown = false;
window.addEventListener('pointerdown', () => (sawDown = true), true);
window.addEventListener('pointerup', () => (sawDown = false));
window.addEventListener('pointercancel', () => (sawDown = false));

/** main이 읽어 준 가장 최근 커서 위치(이 창 로컬). 창 밖이면 null @type {{ x: number, y: number } | null} */
let polled = null;
const stuck = createStuckWatch();
/** 커서가 펫(말풍선) 위에 있는데 클릭 통과 상태가 이어지면 남긴다: 이때의 클릭은 아래 창으로 넘어간다 */
function watchStuck() {
  const bad = !!logging && !interactive && !dragging && !pressed && !!polled && wantsMouse(polled.x, polled.y);
  if (!stuck(bad, performance.now()) || !polled) return;
  const known = lastPointer ? `${Math.round(lastPointer.x)},${Math.round(lastPointer.y)}` : '없음';
  const since = gate.sinceRealMove();
  ilog('커서가 펫 위인데 클릭 통과 상태', `커서=${Math.round(polled.x)},${Math.round(polled.y)}`, `앱이 아는 위치=${known}`, `마지막 이동 알림=${Number.isFinite(since) ? `${Math.round(since)}ms 전` : '없음'}`);
}

window.addEventListener('pointermove', (e) => {
  gate.realMove();
  lastPointer = { x: e.clientX, y: e.clientY };
  if ((pressed || dragging) && e.buttons === 0 && !noButtonLogged) {
    noButtonLogged = true;
    dlog('버튼이 이미 떼어졌는데 드래그/누름 상태가 남아 있음', e.type, `client=${e.clientX},${e.clientY}`, 'pressed=', !!pressed, 'dragging=', dragging);
  }
  if (pressed && !dragging && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > DRAG_THRESHOLD) {
    dragging = pressed.petId;
    api.setDragging(dragging, true); // 드래그 중 이동은 main이 커서 위치로 직접 처리한다.
  } else if (!pressed && !dragging) {
    setInteractive(wantsMouse(e.clientX, e.clientY));
  }
});

// 보조 경로: 클릭 통과 중에 마우스 이동 이벤트가 오지 않으면(Windows가 마우스 훅을 떼어 낸 경우) main이 읽어 준 커서 위치로
// 펫 위인지 판단한다. 이게 없으면 펫이 마우스가 올라온 줄 모르고 모든 클릭이 아래 창으로 새어 나간다.
// 정상 알림 직후에 읽어 준 위치는 잠시 보관했다가, 새 알림이 없으면 쓴다 (버리면 그 직후에 커서가 멈춘 자리를 모르게 된다).
const gate = createCursorGate({
  /** @param {{ x: number, y: number } | null} at 이 창 로컬 좌표 */
  apply(at) {
    if (!at) {
      if (lastPointer) {
        lastPointer = null;
        if (!dragging && !pressed) setInteractive(false);
      }
      return;
    }
    lastPointer = at;
    if (!dragging && !pressed) {
      const want = wantsMouse(at.x, at.y);
      if (logging && want !== interactive) console.log('[cursor-fallback]', want ? '펫 위: 마우스 받기' : '펫 밖: 클릭 통과');
      setInteractive(want);
    }
  },
});
api.onCursor((/** @type {{ x: number, y: number } | null} */ c) => {
  polled = c ? { x: c.x - origin.x, y: c.y - origin.y } : null;
  gate.cursor(polled);
});

window.addEventListener('blur', () => dlog('window blur', 'pressed=', !!pressed, 'dragging=', dragging));
window.addEventListener('focus', () => dlog('window focus'));

document.documentElement.addEventListener('pointerleave', () => {
  if (pressed || dragging) dlog('pointerleave while pressed/dragging', 'dragging=', dragging);
  lastPointer = null;
  if (!dragging && !pressed) setInteractive(false);
});

// 펫을 눌러도 대화창 입력칸의 포커스를 빼앗지 않는다 (누르는 동작의 기본 효과가 포커스 이동이다)
canvas.addEventListener('mousedown', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const p = topPetAt(e.clientX, e.clientY);
  if (!p) {
    ilog('눌렀지만 그 자리에 펫이 없음', `client=${e.clientX},${e.clientY}`);
    return;
  }
  noButtonLogged = false;
  dlog('pointerdown', p.id, `client=${e.clientX},${e.clientY}`, 'buttons=', e.buttons);
  pressed = { petId: p.id, x: e.clientX, y: e.clientY };
  // 누른 펫을 맨 위로 올린다
  drawOrder = [...drawOrder.filter((id) => id !== p.id), p.id];
  lastKey = '';
  // 드래그 중 포인터가 다른 모니터로 나가도 이 창이 계속 이벤트를 받는다.
  canvas.setPointerCapture(e.pointerId);
});

/** @param {PointerEvent} e @param {boolean} cancelled */
function release(e, cancelled) {
  if (e.type === 'pointerup' && e.button === 0 && !sawDown && !pressed && !dragging) {
    ilog('누름 없이 떼기만 도착', topPetAt(e.clientX, e.clientY)?.id ?? '펫 밖', `client=${e.clientX},${e.clientY}`);
  }
  if (pressed || dragging) dlog('release', e.type, 'cancelled=', cancelled, `client=${e.clientX},${e.clientY}`, 'buttons=', e.buttons, 'dragging=', dragging);
  const wasDragging = dragging;
  const clicked = pressed && !dragging && !cancelled ? pressed.petId : null;
  pressed = null;
  dragging = null;
  if (wasDragging) api.setDragging(wasDragging, false);
  if (clicked) api.petClick(clicked);
  lastPointer = { x: e.clientX, y: e.clientY };
  setInteractive(wantsMouse(e.clientX, e.clientY));
  if (wasDragging || clicked) refocusActiveChat(); // 끌거나 눌러서 풀린 입력칸 포커스를 되돌린다
}
canvas.addEventListener('pointerup', (e) => release(e, false));
canvas.addEventListener('pointercancel', (e) => release(e, true));
canvas.addEventListener('lostpointercapture', (e) => release(e, true)); // 타이머가 멈추지 않는 일이 없도록

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const p = topPetAt(e.clientX, e.clientY);
  if (p) api.showMenu(p.id);
});

// --- main → renderer ---

/** 펫을 새로 만들거나, 이미 있으면 이름/스킨/상태를 갱신한다. @param {any} d */
function upsertPet(d) {
  const skinKey = JSON.stringify(d.skin);
  let p = pets.get(d.id);
  if (!p) {
    p = { id: d.id, name: d.name, skin: d.skin, skinKey, sheets: null, doorSheet: null, doorFront: null, state: d.state, chat: createChat(api, d, layer, template) };
    pets.set(d.id, p);
    drawOrder.push(d.id);
    if (d.notice) p.chat.showNotice(d.notice); // 창이 열리기 전에 뜬 알림(설정 안내 등)도 보여 준다
  } else {
    p.name = d.name;
    p.chat.setName(d.name);
    p.state = d.state;
    if (p.skinKey !== skinKey) {
      p.skin = d.skin;
      p.skinKey = skinKey;
      p.sheets = null;
      p.doorSheet = null;
      p.doorFront = null;
    }
  }
  const target = p;
  if (!target.doorFront && d.skin.door?.front) {
    void loadDoorSheet(d.skin.door, d.skin.door.front).then((img) => {
      if (target.skinKey === skinKey) {
        target.doorFront = img;
        lastKey = '';
      }
    });
  }
  if (!target.doorSheet && d.skin.door) {
    void loadDoorSheet(d.skin.door).then((img) => {
      if (target.skinKey === skinKey) {
        target.doorSheet = img;
        lastKey = '';
      }
    });
  }
  if (!target.sheets) {
    void loadSheets(d.skin).then((s) => {
      if (target.skinKey === skinKey) {
        target.sheets = s;
        lastKey = '';
      }
    });
  }
  lastKey = '';
  return p;
}

api.onPetsSync((/** @type {any[]} */ list) => {
  const alive = new Set(list.map((d) => d.id));
  for (const d of list) upsertPet(d);
  for (const [id, p] of [...pets]) {
    if (alive.has(id)) continue;
    p.chat.dispose();
    pets.delete(id);
    if (dragging === id) dragging = null;
    if (pressed?.petId === id) pressed = null;
  }
  drawOrder = drawOrder.filter((id) => pets.has(id));
  lastKey = '';
});

api.onPetState((/** @type {any} */ s) => {
  const p = pets.get(s.id);
  if (!p) return;
  p.state = s;
  lastKey = '';
});

// 대화/권한/알림 이벤트는 petId로 해당 펫의 말풍선에 전달한다.
api.onChatState((/** @type {any} */ s) => pets.get(s.petId)?.chat.handleState(s));
api.onChatUser((/** @type {any} */ m) => pets.get(m.petId)?.chat.handleUser(m));
api.onAgentEvent((/** @type {any} */ ev) => pets.get(ev.petId)?.chat.handleAgent(ev));
api.onAttachState((/** @type {any} */ s) => pets.get(s.petId)?.chat.handleAttach(s.files));
api.onPermRequest((/** @type {any} */ r) => pets.get(r.petId)?.chat.handlePermRequest(r));
api.onPermResolved((/** @type {any} */ r) => pets.get(r.petId)?.chat.handlePermResolved(r));
api.onNoticeShow((/** @type {any} */ n) => pets.get(n.petId)?.chat.showNotice(n));
api.onNoticeHide((/** @type {any} */ n) => pets.get(n.petId)?.chat.hideNotice());

api.onBounds((/** @type {{x:number,y:number}} */ b) => {
  origin = { x: b.x, y: b.y };
  resize();
});

for (const d of initialPets) upsertPet(d);
await Promise.all([...pets.values()].map((p) => loadSheets(p.skin).then((s) => (p.sheets = s))));

window.addEventListener('resize', resize);
resize();
loop();
