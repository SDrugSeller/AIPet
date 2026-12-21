// @ts-check
// 커서에 다가가 장난치기: 마우스가 펫 근처에 한동안 멈춰 있으면 가장 가까운 펫이 커서 옆으로 와서 톡톡 친다.
// 오는 중에 사용자가 마우스나 키보드를 쓰면 그만두고, 다 친 뒤 잠깐 안에 마우스를 펫 쪽으로 가져오면 반응(react)한다.
// 여러 펫을 함께 보고 하나만 보내야 해서 개별 엔진이 아니라 여기서 조정한다. 시계와 입력은 주입받아 테스트할 수 있다.

/** 커서가 펫 몸(히트박스)에서 가로로 이 거리(px, DIP) 안에 있어야 다가간다 */
export const NEAR_PX = 250;
/** 세로 범위(펫 몸 높이의 배수): 발에서 위로 1.5배까지, 발 아래(작업 표시줄 등)로 0.5배까지 */
export const HEIGHT_ABOVE = 1.5;
export const HEIGHT_BELOW = 0.5;
/** 키보드·마우스 입력 없이 이만큼(초) 지나야 다가간다 */
export const STILL_SEC = 3;
/** 커서가 멈춘 때 근처에 있던 펫은, 기다리는 사이 걸어가 조금 멀어져도 이 거리까지는 다시 온다 */
export const NOTICED_PX = NEAR_PX * 2;
/** 같은 펫은 이 시간 안에 다시 하지 않는다 */
export const PET_COOLDOWN_MS = 120_000;
/** 톡톡 친 뒤 이 시간 안에 커서를 펫에게 가져오면 반응한다 */
export const REACT_WINDOW_MS = 8_000;
/** 반응 판정: 몸 둘레로 이만큼 넓힌 곳에 커서가 들어오면 "펫 쪽으로 왔다"로 본다 */
const REACT_MARGIN = 16;
/** 반응 판정: 톡톡 친 때의 커서 자리에서 이만큼은 움직여야 한다 (원래 펫 위에 있던 커서의 작은 떨림은 빼고) */
const REACT_MOVE_PX = 20;

/**
 * @typedef {{ left: number, right: number, top: number, bottom: number, display: number }} Box
 * @typedef {{ canPlay: boolean, box: Box, playWithCursor: (o: { x: number, y: number, onEnd?: (r: 'done' | 'skipped' | 'cancelled') => void }) => boolean, cancelPlay: () => boolean, react: () => boolean }} Engine
 * @typedef {{ x: number, y: number, display: number }} Cursor
 */

/** 점에서 사각형까지의 거리 (안이면 0) @param {Box} b @param {number} x @param {number} y */
export function distToBox(b, x, y) {
  const dx = Math.max(b.left - x, 0, x - b.right);
  const dy = Math.max(b.top - y, 0, y - b.bottom);
  return Math.hypot(dx, dy);
}

/** 커서 높이 y가 펫의 세로 범위 안인가 @param {Box} b @param {number} y */
export function inHeight(b, y) {
  const h = b.bottom - b.top;
  return y >= b.bottom - h * HEIGHT_ABOVE && y <= b.bottom + h * HEIGHT_BELOW;
}

/**
 * @param {{
 *   getPets: () => { id: string, engine: Engine, free: boolean }[],
 *   cursor: () => Cursor,
 *   idleSeconds: () => number,
 *   enabled: () => boolean,
 *   stillSec?: number,
 *   now?: () => number,
 *   log?: (...args: unknown[]) => void,
 * }} deps free: 대화창이 닫혀 있고 답하는 중이 아니며 알림 말풍선이 없다
 */
export function createCursorPlay({ getPets, cursor, idleSeconds, enabled, stillSec = STILL_SEC, now = Date.now, log = () => {} }) {
  /** @type {Map<string, number>} 펫 id → 마지막으로 다가간 시각 */
  const last = new Map();
  /** 지난번에 다가간 뒤 사용자가 키보드·마우스를 쓴 적이 있다 (자리를 비운 사이 2분마다 되풀이하지 않게) */
  let armed = true;
  /** 톡톡 치고 나서 반응을 기다리는 펫 @type {{ id: string, until: number, x: number, y: number } | null} */
  let awaiting = null;
  /** 커서가 멈춘 때(입력이 1초 끊긴 때) 근처에 있던 펫 id. 다시 입력하면 잊는다. @type {string | null} */
  let noticed = null;
  /** 지금 다가오거나 톡톡 치는 중인 펫 id @type {string | null} */
  let playing = null;

  /** 오는 중이거나 치는 중이면 그만두게 한다 @param {string} why */
  function cancel(why) {
    if (!playing) return;
    const id = playing;
    playing = null;
    if (getPets().find((p) => p.id === id)?.engine.cancelPlay()) log(id, '다가가다 그만둠', why);
  }

  function tick() {
    if (!enabled()) {
      awaiting = null;
      cancel('방해 금지/전체화면/숨김/설정 끔');
      return;
    }
    const c = cursor();
    const idle = idleSeconds();
    const pets = getPets();
    if (idle < 1) cancel('마우스/키보드 사용');

    if (awaiting) {
      const w = awaiting;
      const p = pets.find((x) => x.id === w.id);
      if (!p || !p.free || now() > w.until) awaiting = null;
      else if (idle < 1 && c.display === p.engine.box.display && distToBox(p.engine.box, c.x, c.y) <= REACT_MARGIN && Math.hypot(c.x - w.x, c.y - w.y) >= REACT_MOVE_PX) {
        awaiting = null;
        if (p.engine.react()) log(p.id, '커서가 다가와서 반응');
      }
    }

    /** 다가갈 수 있는 펫과 커서까지의 가로 거리 (세로 범위 밖이거나 갈 수 없으면 null) @param {{ id: string, engine: Engine, free: boolean }} p */
    const reach = (p) => {
      if (!p.free || now() - (last.get(p.id) ?? -Infinity) < PET_COOLDOWN_MS) return null;
      const b = p.engine.box;
      return b.display === c.display && inHeight(b, c.y) ? Math.max(b.left - c.x, 0, c.x - b.right) : null;
    };
    const nearest = () => {
      let best = /** @type {{ id: string, engine: Engine, d: number } | null} */ (null);
      for (const p of pets) {
        const d = reach(p);
        if (d !== null && d <= NEAR_PX && (!best || d < best.d)) best = { id: p.id, engine: p.engine, d };
      }
      return best;
    };

    if (idle < 1) {
      armed = true;
      noticed = null;
      return;
    }
    if (!armed || awaiting) return;
    // 커서가 막 멈췄다: 그때 근처에 있던 펫을 기억한다 (기다리는 사이 그 펫이 걸어가도 다시 오도록)
    noticed ??= nearest()?.id ?? null;
    if (idle < stillSec) return;

    const mine = pets.find((p) => p.id === noticed);
    const dMine = mine ? reach(mine) : null;
    const best = mine && dMine !== null && dMine <= NOTICED_PX ? { id: mine.id, engine: mine.engine, d: dMine } : nearest();
    // 다른 동작(두리번 등)을 하는 중이면 끝날 때까지 기다린다
    if (!best || !best.engine.canPlay) return;
    const { id } = best;
    playing = id; // 걷지 않는 경우에는 아래 호출 안에서 바로 끝날 수 있어 먼저 적어 둔다
    const started = best.engine.playWithCursor({
      x: c.x,
      y: c.y,
      onEnd: (reason) => {
        if (playing === id) playing = null;
        if (reason === 'done') awaiting = { id, until: now() + REACT_WINDOW_MS, x: c.x, y: c.y };
      },
    });
    if (!started) {
      playing = null;
      return;
    }
    last.set(id, now());
    armed = false;
    noticed = null;
    log(id, '커서에 다가감', `거리 ${Math.round(best.d)}px`);
  }

  return { tick };
}
