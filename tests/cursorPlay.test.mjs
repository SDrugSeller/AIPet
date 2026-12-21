// @ts-check
// 커서에 다가가 장난치기: 엔진의 다가가기(커서 밑으로는 가지 않음)와, 여러 펫 중 누구를 언제 보낼지
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { createCursorPlay, distToBox, NEAR_PX, PET_COOLDOWN_MS, REACT_WINDOW_MS, STILL_SEC } from '../src/main/cursorPlay.js';
import { createPetEngine } from '../src/main/petEngine.js';

// --- 엔진 ---

const base = { facing: 'left', anchor: { x: 80, y: 156 }, scale: 1, hitbox: { x: 45, y: 24, w: 74, h: 132 }, frameSize: { w: 160, h: 160 } };
// 몸: 발 x에서 왼쪽 35, 오른쪽 39, 위로 132
const animations = { walk: { frames: 8, fps: 10, moveSpeed: 60 }, drop: { frames: 4, fps: 10 }, nudge: { frames: 10, fps: 10 }, look_around: { frames: 15, fps: 10 } };

/** @param {{ anims?: any, x?: number }} [o] */
function engineSetup({ anims = animations, x = 960 } = {}) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  mock.method(Math, 'random', () => 0.99); // 쉬는 동안 다른 행동을 고르지 않게
  /** @type {string[]} */
  const seen = [];
  /** @type {ReturnType<typeof createPetEngine>} */
  let engine;
  engine = createPetEngine({
    skin: { ...base, animations: anims },
    area: () => ({ left: 80, right: 1840, ground: 1000 }),
    sleepAfterMs: Infinity,
    emit: () => {
      const a = engine?.pet.anim;
      if (a && seen.at(-1) !== a) seen.push(a);
    },
  });
  engine.start(1, x);
  const tick = (/** @type {number} */ ms) => {
    for (let t = 0; t < ms; t += 50) mock.timers.tick(Math.min(50, ms - t));
  };
  const cleanup = () => {
    engine.dispose();
    mock.timers.reset();
    mock.restoreAll();
  };
  return { engine, seen, tick, cleanup };
}

test('커서 옆까지 걸어가 커서 쪽을 보고 톡톡 친다. 몸은 커서를 덮지 않는다', () => {
  const { engine, seen, tick, cleanup } = engineSetup();
  try {
    /** @type {string[]} */
    const ends = [];
    assert.equal(engine.playWithCursor({ x: 1200, y: 950, onEnd: (r) => ends.push(r) }), true);
    assert.equal(engine.canPlay, false, '하는 동안에는 또 하지 않는다');
    tick(6000);
    assert.deepEqual(seen.slice(-3), ['walk', 'nudge', 'idle']);
    assert.equal(engine.pet.facing, 'right');
    const b = engine.box;
    assert.ok(b.right < 1200 && 1200 - b.right <= 20, `몸 오른쪽 끝 ${b.right}`);
    assert.deepEqual(ends, ['done']);
    assert.equal(engine.canPlay, true);
  } finally {
    cleanup();
  }
});

test('커서가 이미 몸 위(또는 바로 위쪽)에 있으면 걷지 않고 제자리에서 한다', () => {
  const { engine, seen, tick, cleanup } = engineSetup();
  try {
    engine.playWithCursor({ x: 970, y: 700 });
    tick(3000);
    assert.equal(engine.pet.x, 960);
    assert.ok(!seen.includes('walk'));
    assert.ok(seen.includes('nudge'));
  } finally {
    cleanup();
  }
});

test('톡톡 그림이 없으면 두리번, 그것도 없으면 다가가서 바라보기만 한다', () => {
  const a = engineSetup({ anims: { walk: animations.walk, drop: animations.drop, look_around: animations.look_around } });
  try {
    a.engine.playWithCursor({ x: 700, y: 950 });
    a.tick(8000);
    assert.deepEqual(a.seen.slice(-3), ['walk', 'look_around', 'idle']);
    assert.equal(a.engine.pet.facing, 'left');
  } finally {
    a.cleanup();
  }
  const b = engineSetup({ anims: { walk: animations.walk, drop: animations.drop } });
  try {
    /** @type {string[]} */
    const ends = [];
    b.engine.playWithCursor({ x: 700, y: 950, onEnd: (r) => ends.push(r) });
    b.tick(8000);
    assert.deepEqual(b.seen.slice(-2), ['walk', 'idle']);
    assert.deepEqual(ends, ['done']);
  } finally {
    b.cleanup();
  }
});

test('대화 중·드래그 중이면 하지 않고, 도중에 집어 올리면 취소된다', () => {
  const { engine, tick, cleanup } = engineSetup();
  try {
    engine.setHold(true);
    assert.equal(engine.canPlay, false);
    assert.equal(engine.playWithCursor({ x: 1200, y: 950 }), false);
    engine.setHold(false);
    /** @type {string[]} */
    const ends = [];
    engine.playWithCursor({ x: 1200, y: 950, onEnd: (r) => ends.push(r) });
    tick(500);
    engine.startDrag();
    assert.deepEqual(ends, ['cancelled']);
  } finally {
    cleanup();
  }
});

// --- 누구를 언제 보낼지 ---

/** @param {string} id @param {number} left */
function fakePet(id, left, display = 1) {
  const p = {
    id,
    free: true,
    plays: /** @type {{ x: number, y: number }[]} */ ([]),
    reacts: 0,
    cancels: 0,
    /** @type {((r: 'done' | 'skipped' | 'cancelled') => void) | undefined} */
    onEnd: undefined,
    engine: {
      canPlay: true,
      box: { left, right: left + 70, top: 860, bottom: 1000, display },
      playWithCursor: (/** @type {any} */ o) => {
        p.plays.push({ x: o.x, y: o.y });
        p.onEnd = o.onEnd;
        return true;
      },
      cancelPlay: () => {
        p.cancels++;
        p.onEnd?.('cancelled');
        return true;
      },
      react: () => {
        p.reacts++;
        return true;
      },
    },
  };
  return p;
}

function controllerSetup(pets = [fakePet('a', 900), fakePet('b', 300)]) {
  const env = { t: 0, idle: 0, cursor: { x: 1100, y: 900, display: 1 }, on: true };
  const ctl = createCursorPlay({ getPets: () => pets, cursor: () => env.cursor, idleSeconds: () => env.idle, enabled: () => env.on, now: () => env.t });
  return { ctl, env, pets };
}

test('커서가 근처에 멈춘 채 입력이 없으면 가장 가까운 펫 하나만 다가간다', () => {
  const { ctl, env, pets } = controllerSetup();
  env.idle = STILL_SEC - 1;
  ctl.tick();
  assert.equal(pets[0].plays.length, 0, '아직 시간이 덜 됐다');
  env.idle = STILL_SEC;
  ctl.tick();
  ctl.tick();
  assert.deepEqual([pets[0].plays.length, pets[1].plays.length], [1, 0]);
  assert.equal(distToBox(pets[0].engine.box, 1100, 900), 130);
});

test('멀리 있거나, 다른 모니터이거나, 한가하지 않은 펫, 꺼진 설정이면 다가가지 않는다', () => {
  const far = controllerSetup([fakePet('a', 1100 + NEAR_PX + 10)]);
  far.env.idle = STILL_SEC;
  far.ctl.tick();
  assert.equal(far.pets[0].plays.length, 0);

  const other = controllerSetup([fakePet('a', 1000, 2)]);
  other.env.idle = STILL_SEC;
  other.ctl.tick();
  assert.equal(other.pets[0].plays.length, 0);

  const busy = controllerSetup([fakePet('a', 1000)]);
  busy.pets[0].free = false;
  busy.env.idle = STILL_SEC;
  busy.ctl.tick();
  busy.pets[0].free = true;
  busy.pets[0].engine.canPlay = false;
  busy.ctl.tick();
  busy.env.on = false;
  busy.pets[0].engine.canPlay = true;
  busy.ctl.tick();
  assert.equal(busy.pets[0].plays.length, 0);
});

test('같은 펫은 2분 뒤에 다시 하고, 그 사이 사용자가 입력한 적이 있어야 한다. 그동안 다른 펫은 할 수 있다', () => {
  const { ctl, env, pets } = controllerSetup([fakePet('a', 1000), fakePet('b', 1180)]);
  env.idle = STILL_SEC;
  ctl.tick();
  pets[0].onEnd?.('done');
  assert.equal(pets[0].plays.length + pets[1].plays.length, 1);
  const first = pets[0].plays.length ? pets[0] : pets[1];
  const second = first === pets[0] ? pets[1] : pets[0];

  env.t = REACT_WINDOW_MS + 1;
  ctl.tick();
  assert.equal(second.plays.length, 0, '자리를 비운 사이에는 되풀이하지 않는다');
  env.idle = 0; // 마우스를 움직였다
  ctl.tick();
  env.idle = STILL_SEC;
  ctl.tick();
  assert.equal(second.plays.length, 1, '다른 펫은 바로 할 수 있다');

  second.engine.canPlay = false;
  env.idle = 0;
  ctl.tick();
  env.idle = STILL_SEC;
  env.t = PET_COOLDOWN_MS - 1;
  ctl.tick();
  assert.equal(first.plays.length, 1, '2분이 안 됐다');
  env.t = PET_COOLDOWN_MS;
  ctl.tick();
  assert.equal(first.plays.length, 2);
});

test('톡톡 친 뒤 커서를 펫 쪽으로 가져오면 반응하고, 가만히 있거나 늦으면 반응하지 않는다', () => {
  const { ctl, env, pets } = controllerSetup([fakePet('a', 1000)]);
  env.idle = STILL_SEC;
  ctl.tick();
  pets[0].onEnd?.('done');
  ctl.tick();
  assert.equal(pets[0].reacts, 0, '커서가 그대로면 반응하지 않는다');
  env.idle = 0;
  env.cursor = { x: 1040, y: 920, display: 1 };
  ctl.tick();
  assert.equal(pets[0].reacts, 1);

  const late = controllerSetup([fakePet('a', 1000)]);
  late.env.idle = STILL_SEC;
  late.ctl.tick();
  late.pets[0].onEnd?.('done');
  late.env.t = REACT_WINDOW_MS + 1;
  late.env.idle = 0;
  late.env.cursor = { x: 1040, y: 920, display: 1 };
  late.ctl.tick();
  assert.equal(late.pets[0].reacts, 0);
});

test('커서가 멈출 때 근처에 있던 펫은, 기다리는 사이 조금 멀어져도 오고, 다른 동작 중이면 끝난 뒤에 온다', () => {
  const { ctl, env, pets } = controllerSetup([fakePet('a', 1000)]);
  env.idle = 1;
  ctl.tick(); // 커서가 멈췄다: 근처의 a를 기억
  pets[0].engine.box = { ...pets[0].engine.box, left: 1100 + 400, right: 1100 + 470 }; // 기다리는 사이 걸어가 400px 멀어졌다
  pets[0].engine.canPlay = false; // 두리번 중
  env.idle = STILL_SEC;
  ctl.tick();
  assert.equal(pets[0].plays.length, 0);
  pets[0].engine.canPlay = true;
  ctl.tick();
  assert.equal(pets[0].plays.length, 1);

  // 처음부터 멀리 있던 펫은 오지 않는다
  const far = controllerSetup([fakePet('a', 1100 + 400)]);
  far.env.idle = 1;
  far.ctl.tick();
  far.env.idle = STILL_SEC;
  far.ctl.tick();
  assert.equal(far.pets[0].plays.length, 0);
});

test('세로로는 발에서 위로 펫 키의 1.5배, 아래로 0.5배 안일 때만 다가간다', () => {
  // 펫: 발 1000, 머리 860 (키 140) → 790 ~ 1070
  for (const [y, expected] of [[789, 0], [790, 1], [1070, 1], [1071, 0], [500, 0]]) {
    const { ctl, env, pets } = controllerSetup([fakePet('a', 1000)]);
    env.cursor = { x: 1100, y, display: 1 };
    env.idle = STILL_SEC;
    ctl.tick();
    assert.equal(pets[0].plays.length, expected, `y=${y}`);
  }
});

test('오는 중에 마우스나 키보드를 쓰면 그만두게 하고, 반응도 기다리지 않는다', () => {
  const { ctl, env, pets } = controllerSetup([fakePet('a', 1000)]);
  env.idle = STILL_SEC;
  ctl.tick();
  env.idle = STILL_SEC + 1;
  ctl.tick();
  assert.equal(pets[0].cancels, 0, '가만히 있으면 계속 온다');
  env.idle = 0;
  env.cursor = { x: 1040, y: 920, display: 1 };
  ctl.tick();
  ctl.tick();
  assert.deepEqual([pets[0].cancels, pets[0].reacts], [1, 0]);

  // 다 친 뒤의 입력은 취소가 아니다
  const done = controllerSetup([fakePet('a', 1000)]);
  done.env.idle = STILL_SEC;
  done.ctl.tick();
  done.pets[0].onEnd?.('done');
  done.env.idle = 0;
  done.ctl.tick();
  assert.equal(done.pets[0].cancels, 0);
});

test('엔진: 다가오는 중에 그만두면 그 자리에 멈추고, 다가가는 중이 아니면 아무것도 하지 않는다', () => {
  const { engine, seen, tick, cleanup } = engineSetup();
  try {
    assert.equal(engine.cancelPlay(), false);
    /** @type {string[]} */
    const ends = [];
    engine.playWithCursor({ x: 1400, y: 950, onEnd: (r) => ends.push(r) });
    tick(2000);
    assert.equal(engine.cancelPlay(), true);
    const stopped = engine.box.left;
    tick(10_000);
    assert.equal(engine.pet.anim, 'idle');
    assert.equal(engine.box.left, stopped, '멈춘 자리에 있다');
    assert.ok(stopped < 1200, `목적지까지 가지 않았다 (${stopped})`);
    assert.ok(!seen.includes('nudge'));
    assert.deepEqual(ends, ['cancelled']);
    assert.equal(engine.canPlay, true);
  } finally {
    cleanup();
  }
});
