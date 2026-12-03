// @ts-check
// 마우스 이동 알림의 보조 경로(main이 읽어 준 커서 위치)를 언제 쓸지 정하는 부분과, 클릭을 못 받는 상태를 알아채는 부분.

/** 정상적인 이동 알림이 마지막으로 온 뒤 이 시간 안에는 읽어 준 커서 위치를 바로 쓰지 않는다 */
export const CURSOR_GUARD_MS = 200;
/** 커서가 펫 위에 있는데 클릭 통과인 상태가 이만큼 이어지면 진단 기록을 남긴다 */
export const STUCK_MS = 700;

/**
 * 읽어 준 커서 위치를 거르는 문. 정상 알림 직후에 온 값은 버리지 않고 보관했다가, 그 시간이 지날 때까지 새 알림이 없으면 쓴다.
 * main은 커서가 움직일 때만 위치를 보내므로, 버리면 그 직후에 커서가 멈춘 자리를 영영 모르게 된다.
 * @template T
 * @param {{ apply: (value: T) => void, guardMs?: number, now?: () => number, setTimer?: (fn: () => void, ms: number) => any, clearTimer?: (id: any) => void }} opts
 */
export function createCursorGate({ apply, guardMs = CURSOR_GUARD_MS, now = () => performance.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id) }) {
  let lastReal = -Infinity;
  /** @type {any} */
  let timer = null;
  const drop = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  return {
    /** 정상적인 이동 알림이 왔다 (보관 중인 값보다 새롭다) */
    realMove() {
      lastReal = now();
      drop();
    },
    /** main이 읽어 준 커서 위치가 왔다 @param {T} value */
    cursor(value) {
      drop();
      const wait = lastReal + guardMs - now();
      if (wait <= 0) return apply(value);
      timer = setTimer(() => {
        timer = null;
        apply(value);
      }, wait);
    },
    /** 마지막 정상 알림 뒤 지난 시간(ms). 온 적이 없으면 Infinity */
    sinceRealMove: () => now() - lastReal,
  };
}

/**
 * 어떤 이상 상태가 thresholdMs 넘게 이어지면 한 번만 true. 풀렸다가 다시 이어지면 다시 알린다.
 * @param {number} [thresholdMs]
 */
export function createStuckWatch(thresholdMs = STUCK_MS) {
  /** @type {number | null} */
  let since = null;
  let told = false;
  return (/** @type {boolean} */ stuck, /** @type {number} */ now) => {
    if (!stuck) {
      since = null;
      told = false;
      return false;
    }
    since ??= now;
    if (told || now - since < thresholdMs) return false;
    told = true;
    return true;
  };
}
