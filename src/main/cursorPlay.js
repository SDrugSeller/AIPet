// @ts-check
// 커서에 다가가 장난치기: 마우스가 펫 근처에 한동안 멈춰 있으면 가장 가까운 펫이 커서 옆으로 와서 톡톡 친다.
// 그 뒤 잠깐 안에 사용자가 마우스를 펫 쪽으로 가져오면 반응(react)한다.
// 여러 펫을 함께 보고 하나만 보내야 해서 개별 엔진이 아니라 여기서 조정한다. 시계와 입력은 주입받아 테스트할 수 있다.

/** 커서가 펫 몸(히트박스)에서 이 거리(px, DIP) 안에 있어야 다가간다 */
export const NEAR_PX = 250;
/** 키보드·마우스 입력 없이 이만큼(초) 지나야 다가간다 */
export const STILL_SEC = 8;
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
 * @typedef {{ canPlay: boolean, box: Box, playWithCursor: (o: { x: number, y: number, onEnd?: (r: 'done' | 'skipped' | 'cancelled') => void }) => boolean, react: () => boolean }} Engine
 * @typedef {{ x: number, y: number, display: number }} Cursor
 */

/** 점에서 사각형까지의 거리 (안이면 0) @param {Box} b @param {number} x @param {number} y */
export function distToBox(b, x, y) {
  const dx = Math.max(b.left - x, 0, x - b.right);
  const dy = Math.max(b.top - y, 0, y - b.bottom);
  return Math.hypot(dx, dy);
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

  function tick() {
    if (!enabled()) {
      awaiting = null;
      return;
    }
    const c = cursor();
    const idle = idleSeconds();
    const pets = getPets();

    if (awaiting) {
      const w = awaiting;
      const p = pets.find((x) => x.id === w.id);
      if (!p || !p.free || now() > w.until) awaiting = null;
      else if (idle < 1 && c.display === p.engine.box.display && distToBox(p.engine.box, c.x, c.y) <= REACT_MARGIN && Math.hypot(c.x - w.x, c.y - w.y) >= REACT_MOVE_PX) {
        awaiting = null;
        if (p.engine.react()) log(p.id, '커서가 다가와서 반응');
      }
    }

    if (idle < stillSec) {
      armed = true;
      return;
    }
    if (!armed || awaiting) return;

    let best = /** @type {{ id: string, engine: Engine, d: number } | null} */ (null);
    for (const p of pets) {
      if (!p.free || !p.engine.canPlay || now() - (last.get(p.id) ?? -Infinity) < PET_COOLDOWN_MS) continue;
      const b = p.engine.box;
      if (b.display !== c.display) continue;
      const d = distToBox(b, c.x, c.y);
      if (d <= NEAR_PX && (!best || d < best.d)) best = { id: p.id, engine: p.engine, d };
    }
    if (!best) return;
    const { id } = best;
    const started = best.engine.playWithCursor({
      x: c.x,
      y: c.y,
      onEnd: (reason) => {
        if (reason === 'done') awaiting = { id, until: now() + REACT_WINDOW_MS, x: c.x, y: c.y };
      },
    });
    if (!started) return;
    last.set(id, now());
    armed = false;
    log(id, '커서에 다가감', `거리 ${Math.round(best.d)}px`);
  }

  return { tick };
}
