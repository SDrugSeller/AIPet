// @ts-check
// 마우스 이동 알림의 보조 경로를 쓰는 때, 클릭을 못 받는 상태를 알아채기
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCursorGate, createStuckWatch, CURSOR_GUARD_MS } from '../src/shared/cursorFallback.js';

/** 가짜 시계로 문을 만든다 */
function setup() {
  let t = 1000;
  /** @type {{ at: number, fn: () => void } | null} */
  let timer = null;
  /** @type {unknown[]} */
  const applied = [];
  const gate = createCursorGate({
    apply: (v) => applied.push(v),
    now: () => t,
    setTimer: (fn, ms) => (timer = { at: t + ms, fn }),
    clearTimer: (id) => {
      if (timer === id) timer = null;
    },
  });
  const tick = (/** @type {number} */ ms) => {
    t += ms;
    if (timer && timer.at <= t) {
      const { fn } = timer;
      timer = null;
      fn();
    }
  };
  return { gate, applied, tick };
}

test('정상 알림이 없으면 읽어 준 커서 위치를 바로 쓴다', () => {
  const { gate, applied } = setup();
  gate.cursor('a');
  assert.deepEqual(applied, ['a']);
});

test('정상 알림 직후에 읽어 준 위치는 버리지 않고, 그 시간이 지난 뒤에 쓴다 (커서가 그대로 멈춰 있어도)', () => {
  const { gate, applied, tick } = setup();
  gate.realMove();
  tick(50);
  gate.cursor('pet');
  assert.deepEqual(applied, [], '아직은 정상 경로를 믿는다');
  tick(CURSOR_GUARD_MS - 50);
  assert.deepEqual(applied, ['pet']);
});

test('보관 중에 더 새로운 값이 오면 마지막 값만, 정상 알림이 오면 아무것도 쓰지 않는다', () => {
  const a = setup();
  a.gate.realMove();
  a.tick(20);
  a.gate.cursor('one');
  a.tick(40);
  a.gate.cursor('two');
  a.tick(CURSOR_GUARD_MS);
  assert.deepEqual(a.applied, ['two']);

  const b = setup();
  b.gate.realMove();
  b.tick(20);
  b.gate.cursor('old');
  b.tick(40);
  b.gate.realMove();
  b.tick(CURSOR_GUARD_MS * 2);
  assert.deepEqual(b.applied, []);
});

test('이상 상태가 이어지면 한 번만 알리고, 풀렸다가 다시 이어지면 다시 알린다', () => {
  const watch = createStuckWatch(700);
  assert.equal(watch(true, 0), false);
  assert.equal(watch(true, 699), false);
  assert.equal(watch(true, 700), true);
  assert.equal(watch(true, 2000), false);
  assert.equal(watch(false, 2100), false);
  assert.equal(watch(true, 2200), false);
  assert.equal(watch(true, 2900), true);
});
