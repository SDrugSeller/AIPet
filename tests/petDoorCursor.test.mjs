// @ts-check
// 모니터 사이를 건너갈 때의 문은 마우스 커서 근처를 피해 연다
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { createPetEngine, DOOR_CURSOR_CLEAR } from '../src/main/petEngine.js';

const skin = {
  facing: 'left',
  anchor: { x: 80, y: 156 },
  scale: 1,
  hitbox: { x: 45, y: 24, w: 74, h: 132 },
  frameSize: { w: 160, h: 160 },
  animations: { walk: { frames: 8, fps: 10, moveSpeed: 60 }, drop: { frames: 4, fps: 10 } },
};
const AREAS = /** @type {Record<number, any>} */ ({
  1: { left: 80, right: 1840, ground: 1000, top: 0 },
  2: { left: 2000, right: 3600, ground: 900, top: 100 },
});
const EXIT_Y = 900 - 20; // 나오는 문의 높이 (바닥 가까이)
const PREFER_X = 2000 + 1600 * 0.3; // 난수 0.1일 때 나오는 문의 원래 자리

/** @param {{ x: number, y: number, display: number } | null} cursor @param {Record<number, any>} [areas] */
function setup(cursor, areas = AREAS) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  mock.method(Math, 'random', () => 0.1);
  const engine = createPetEngine({ skin, area: (d) => areas[d] ?? null, emit: () => {}, sleepAfterMs: 60 * 60_000, cursor: () => cursor });
  engine.start(1, 960);
  engine.travel(2, () => {});
  const entry = /** @type {any} */ (engine.pet.door);
  const exit = () => {
    for (let i = 0; i < 1000 && engine.pet.display !== 2; i++) mock.timers.tick(50);
    return /** @type {any} */ (engine.pet.door);
  };
  const cleanup = () => {
    engine.dispose();
    mock.timers.reset();
    mock.restoreAll();
  };
  return { engine, entry, exit, cleanup };
}

/** 문 사각형과 커서의 거리 */
const gap = (/** @type {any} */ d, /** @type {{ x: number, y: number }} */ c) =>
  Math.hypot(Math.max(d.x - d.w / 2 - c.x, 0, c.x - (d.x + d.w / 2)), Math.max(d.y - d.h - c.y, 0, c.y - d.y));

test('커서를 알 수 없거나 다른 모니터에 있으면 원래 자리에 연다', () => {
  for (const c of [null, { x: 970, y: 950, display: 3 }]) {
    const { entry, exit, cleanup } = setup(c);
    try {
      assert.ok(entry.x < 960, '펫이 정중앙이면 왼쪽');
      const d = exit();
      assert.deepEqual([d.x, d.y], [PREFER_X, EXIT_Y]);
    } finally {
      cleanup();
    }
  }
});

/** 펫 몸(발 x, 바닥 1000)과 커서의 거리 */
const petGap = (/** @type {number} */ x, /** @type {{ x: number, y: number }} */ c) =>
  Math.hypot(Math.max(x - 35 - c.x, 0, c.x - (x + 39)), Math.max(1000 - 132 - c.y, 0, c.y - 1000));

test('커서가 펫 근처면 문을 열지 않고 먼저 범위 밖으로 걸어간 뒤, 바로 옆에 연다', () => {
  const c = { x: 770, y: 950, display: 1 };
  const { engine, entry, cleanup } = setup(c);
  try {
    assert.equal(entry, null, '아직 문이 없다');
    assert.equal(engine.pet.anim, 'walk');
    let door = null;
    let waited = 0;
    while (!(door = /** @type {any} */ (engine.pet.door)) && waited < 20_000) {
      mock.timers.tick(50);
      waited += 50;
    }
    assert.ok(door, '문이 열렸다');
    assert.ok(petGap(engine.pet.x, c) >= DOOR_CURSOR_CLEAR, `펫 거리 ${petGap(engine.pet.x, c)}`);
    assert.ok(gap(door, c) >= DOOR_CURSOR_CLEAR, `문 거리 ${gap(door, c)}`);
    assert.ok(Math.abs(door.x - engine.pet.x) <= 80, '문은 펫 바로 옆');
    assert.ok(door.dur < 4000, `문이 떠 있는 시간 ${door.dur}ms`);
    assert.equal(engine.pet.display, 1);
  } finally {
    cleanup();
  }
});

test('펫은 멀고 문 자리만 가까우면 걷지 않고 반대쪽에 연다', () => {
  // 펫 몸(925~999)에서는 300px 넘게, 왼쪽 문 자리에서는 가깝게
  const c = { x: 600, y: 950, display: 1 };
  const { entry, cleanup } = setup(c);
  try {
    assert.ok(entry, '바로 연다');
    assert.ok(entry.x > 960, '반대쪽');
    assert.ok(gap(entry, c) >= DOOR_CURSOR_CLEAR);
  } finally {
    cleanup();
  }
});

test('벗어날 곳이 없는 좁은 화면이면 기다리지 않고 바로 연다', () => {
  const areas = { ...AREAS, 1: { left: 900, right: 1100, ground: 1000, top: 0 } };
  const { entry, cleanup } = setup({ x: 1000, y: 950, display: 1 }, areas);
  try {
    assert.ok(entry);
  } finally {
    cleanup();
  }
});

test('나오는 문 자리에 커서가 있으면 옆으로 옮긴다', () => {
  const c = { x: PREFER_X, y: EXIT_Y - 50, display: 2 };
  const { exit, cleanup } = setup(c);
  try {
    const d = exit();
    assert.ok(gap(d, c) >= DOOR_CURSOR_CLEAR, `거리 ${gap(d, c)}`);
    assert.equal(d.y, EXIT_Y, '높이는 그대로 두고 옆으로');
    assert.ok(d.x >= 2000 && d.x <= 3600);
  } finally {
    cleanup();
  }
});

test('어디에도 충분히 떨어진 곳이 없으면 가장 먼 곳에 열고 이동은 끝까지 한다', () => {
  const areas = { ...AREAS, 2: { left: 2000, right: 2200, ground: 400, top: 100 } };
  const c = { x: 2010, y: 250, display: 2 };
  const { engine, exit, cleanup } = setup(c, areas);
  try {
    const d = exit();
    assert.equal(d.x, 2200, '커서 반대쪽 끝');
    for (let i = 0; i < 200; i++) mock.timers.tick(50);
    assert.equal(engine.pet.y, 400);
    assert.equal(engine.traveling, false);
  } finally {
    cleanup();
  }
});

test('커서를 피해 걸어가는 중에 집어 올리면 이동이 취소되고 문은 열리지 않는다', () => {
  const { engine, cleanup } = setup({ x: 770, y: 950, display: 1 });
  try {
    mock.timers.tick(500);
    engine.startDrag();
    for (let i = 0; i < 400; i++) mock.timers.tick(50);
    assert.equal(engine.traveling, false);
    assert.equal(engine.pet.door, null);
    assert.equal(engine.pet.display, 1);
    assert.equal(engine.pet.anim, 'drag');
  } finally {
    cleanup();
  }
});

test('커서를 피해 걸어가는 중에 대화창을 열면 건너가지 않고 멈춘다', () => {
  const { engine, cleanup } = setup({ x: 770, y: 950, display: 1 });
  try {
    mock.timers.tick(500);
    engine.setHold(true);
    assert.equal(engine.pet.anim, 'idle');
    for (let i = 0; i < 400; i++) mock.timers.tick(50);
    assert.equal(engine.traveling, false);
    assert.equal(engine.pet.door, null);
    assert.equal(engine.pet.display, 1);
  } finally {
    cleanup();
  }
});
