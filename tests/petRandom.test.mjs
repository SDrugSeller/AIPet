// @ts-check
// 가끔 하는 동작(randomActions), 잠들기 직전의 하품, 클릭 반응
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { mock } from 'node:test';
import { createPetEngine } from '../src/main/petEngine.js';
import { pickRandomAction, resolveRandomActions } from '../src/shared/randomActions.js';

const SEC = 1000;
const base = {
  facing: 'left',
  anchor: { x: 80, y: 156 },
  scale: 1,
  hitbox: { x: 45, y: 24, w: 74, h: 132 },
  frameSize: { w: 160, h: 160 },
};
const animations = {
  walk: { frames: 8, fps: 10, moveSpeed: 60 },
  drop: { frames: 4, fps: 10 },
  yawn: { frames: 12, fps: 8 }, // 1.5초
  groom: { frames: 20, fps: 10 }, // 2초
  react: { frames: 12, fps: 10 }, // 1.2초
};
const area = () => ({ left: 80, right: 1840, ground: 1000 });

/** 가짜 시계/타이머와 고정 난수(0.1)로 엔진을 돌리며, 바뀐 애니메이션을 순서대로 모은다 */
function setup({ skin = /** @type {any} */ ({}), sleepAfterMs = /** @type {number | (() => number)} */ (Infinity), sleepSpot = /** @type {(() => number | null) | undefined} */ (undefined) } = {}) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  mock.method(Math, 'random', () => 0.1);
  /** @type {{ anim: string, at: number }[]} */
  const seen = [];
  /** @type {ReturnType<typeof createPetEngine>} */
  let engine;
  engine = createPetEngine({
    skin: { ...base, animations, ...skin },
    area,
    sleepAfterMs,
    sleepSpot,
    emit: () => {
      const anim = engine?.pet.anim;
      if (anim && seen.at(-1)?.anim !== anim) seen.push({ anim, at: Date.now() });
    },
  });
  engine.start(1, 960);
  const tick = (/** @type {number} */ ms) => {
    for (let t = 0; t < ms; t += 50) mock.timers.tick(Math.min(50, ms - t));
  };
  /** 그 애니메이션이 될 때까지 시간을 보낸다 */
  const until = (/** @type {string} */ anim, limit = 300 * SEC) => {
    for (let t = 0; t < limit; t += 50) {
      if (engine.pet.anim === anim) return;
      mock.timers.tick(50);
    }
    assert.fail(`${anim} 상태가 되지 않았어요 (지금 ${engine.pet.anim})`);
  };
  const cleanup = () => {
    engine.dispose();
    mock.timers.reset();
    mock.restoreAll();
  };
  return { engine, seen, tick, until, cleanup };
}

test('randomActions: 쓸 수 없는 항목은 버리고 빠진 값은 기본값으로 채운다', () => {
  const list = [{ anim: 'yawn' }, { anim: 'groom', weight: 3, cooldownSec: 0 }, { anim: '없음' }, { anim: 'yawn', weight: 0 }, { anim: 'yawn', cooldownSec: -1 }, null, 'yawn', { anim: 'toString' }];
  assert.deepEqual(resolveRandomActions(list, animations), [
    { anim: 'yawn', weight: 1, cooldownSec: 60 },
    { anim: 'groom', weight: 3, cooldownSec: 0 },
  ]);
  assert.deepEqual(resolveRandomActions(undefined, animations), []);
  assert.deepEqual(resolveRandomActions({ anim: 'yawn' }, animations), []);
});

test('randomActions: 가중치로 고르고, 쿨다운 중인 것과 확률에서 빠진 차례는 고르지 않는다', () => {
  const actions = resolveRandomActions([{ anim: 'yawn', weight: 1 }, { anim: 'groom', weight: 3 }], animations);
  const pick = (/** @type {number[]} */ rolls, lastPlayed = new Map()) => pickRandomAction(actions, { now: 100_000, lastPlayed, chance: 0.3, random: () => /** @type {number} */ (rolls.shift()) });
  assert.equal(pick([0.5]), null, '이번 차례는 하지 않는다');
  assert.equal(pick([0, 0.2]), 'yawn');
  assert.equal(pick([0, 0.3]), 'groom');
  assert.equal(pick([0, 0.2], new Map([['yawn', 99_000]])), 'groom', '방금 한 것은 빼고 고른다');
  assert.equal(pick([], new Map([['yawn', 99_000], ['groom', 99_000]])), null, '후보가 없으면 난수도 쓰지 않는다');
});

test('쉬는 동안 가끔 랜덤 동작을 한 번 하고 idle로 돌아온다. 쿨다운 전에는 되풀이하지 않는다', () => {
  const { engine, seen, tick, until, cleanup } = setup({ skin: { randomActions: [{ anim: 'groom', weight: 1, cooldownSec: 60 }] } });
  try {
    until('groom', 10 * SEC);
    tick(1.9 * SEC);
    assert.equal(engine.pet.anim, 'groom', '한 번 재생하는 동안은 그대로');
    tick(0.2 * SEC);
    assert.equal(engine.pet.anim, 'idle');
    tick(180 * SEC);
    const times = seen.filter((s) => s.anim === 'groom').map((s) => s.at);
    assert.ok(times.length >= 2, '쿨다운이 지나면 다시 한다');
    for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 60 * SEC);
  } finally {
    cleanup();
  }
});

test('창 위에서 랜덤 동작을 하면 끝난 뒤 다시 걸터앉는다', () => {
  const { engine, until, tick, cleanup } = setup({ skin: { randomActions: [{ anim: 'groom', weight: 1, cooldownSec: 600 }] } });
  try {
    until('groom', 10 * SEC); // 올라가기 전에 한 번 (쿨다운이 길어 다시 나오지 않는다)
    engine.setTarget({ id: 'w', display: 1, left: 400, right: 1400, top: 500 });
    tick(50 * SEC);
    until('sit', 120 * SEC);
    assert.equal(engine.perchedOn, 'w');
    assert.equal(engine.react(), true);
    tick(1.3 * SEC);
    assert.equal(engine.pet.anim, 'sit');
    assert.equal(engine.pet.y, 500);
  } finally {
    cleanup();
  }
});

test('잠들기 직전에 하품을 하고 잠든다', () => {
  const { engine, seen, until, tick, cleanup } = setup({ sleepAfterMs: 60 * SEC });
  try {
    until('yawn');
    assert.equal(engine.sleeping, false);
    assert.equal(engine.sleepX, engine.pet.x, '하품 중에도 그 자리는 맡아 둔 것으로 본다');
    assert.equal(engine.canVisit, false);
    tick(1.6 * SEC);
    assert.equal(engine.sleeping, true);
    assert.deepEqual(seen.slice(-2).map((s) => s.anim), ['yawn', 'sleep']);
  } finally {
    cleanup();
  }
});

test('잠자는 자리까지 걸어간 뒤에 하품을 하고 잠든다', () => {
  const { engine, seen, until, tick, cleanup } = setup({ sleepAfterMs: 60 * SEC, sleepSpot: () => 1800 });
  try {
    until('yawn');
    assert.equal(engine.pet.x, 1800);
    assert.equal(seen.at(-2)?.anim, 'walk');
    tick(1.6 * SEC);
    assert.equal(engine.sleeping, true);
  } finally {
    cleanup();
  }
});

test('하품하는 도중 건드리거나 집어 올리면 자지 않는다', () => {
  for (const interrupt of [
    (/** @type {ReturnType<typeof createPetEngine>} */ e) => e.poke(),
    (/** @type {ReturnType<typeof createPetEngine>} */ e) => {
      e.startDrag();
      e.endDrag();
    },
  ]) {
    const { engine, until, tick, cleanup } = setup({ sleepAfterMs: 60 * SEC });
    try {
      until('yawn');
      interrupt(engine);
      assert.equal(engine.sleepX, null);
      tick(30 * SEC);
      assert.equal(engine.sleeping, false);
    } finally {
      cleanup();
    }
  }
});

test('하품하는 사이 "잠들지 않기"로 바뀌면 잠들지 않는다', () => {
  let sleepAfter = 60 * SEC;
  const { engine, until, tick, cleanup } = setup({ sleepAfterMs: () => sleepAfter });
  try {
    until('yawn');
    sleepAfter = Infinity;
    tick(1.6 * SEC);
    assert.equal(engine.pet.anim, 'idle');
  } finally {
    cleanup();
  }
});

test('클릭 반응: 자는 펫을 클릭해 대화창을 열면 깨어 반응하고, 대화창이 열린 동안 제자리에 있는다', () => {
  const { engine, until, tick, cleanup } = setup({ sleepAfterMs: 60 * SEC });
  try {
    until('sleep');
    // 오버레이에서 클릭했을 때의 순서 (windows.js의 pet:click)
    engine.poke();
    engine.setHold(true);
    engine.poke();
    assert.equal(engine.react(), true);
    assert.equal(engine.pet.anim, 'react');
    tick(1.3 * SEC);
    assert.equal(engine.pet.anim, 'idle');
    tick(300 * SEC);
    assert.equal(engine.pet.anim, 'idle', '대화창이 열린 동안에는 돌아다니거나 자지 않는다');
  } finally {
    cleanup();
  }
});

test('클릭 반응: 에이전트 작업, 드래그, 낙하 중이거나 그림이 없으면 하지 않는다', () => {
  const a = setup();
  try {
    a.engine.setAgentAnim('work');
    assert.equal(a.engine.react(), false);
    assert.equal(a.engine.pet.anim, 'work');
    a.engine.setAgentAnim(null);
    a.engine.startDrag();
    assert.equal(a.engine.react(), false);
    a.engine.endDrag();
    assert.equal(a.engine.react(), false, '착지하는 중');
  } finally {
    a.cleanup();
  }
  const b = setup({ skin: { animations: { walk: animations.walk } } });
  try {
    assert.equal(b.engine.react(), false);
    assert.equal(b.engine.pet.anim, 'idle');
  } finally {
    b.cleanup();
  }
});

test('반응하는 도중 에이전트가 일을 시작하면 바로 그 모션으로 바뀐다', () => {
  const { engine, tick, cleanup } = setup();
  try {
    engine.react();
    engine.setAgentAnim('think');
    tick(5 * SEC);
    assert.equal(engine.pet.anim, 'think');
  } finally {
    cleanup();
  }
});

test('기본 스킨의 랜덤 동작은 모두 그림이 있고, 클릭 반응과 하품도 있다', () => {
  const skin = JSON.parse(fs.readFileSync(new URL('../skins/default/skin.json', import.meta.url), 'utf8'));
  const list = resolveRandomActions(skin.randomActions, skin.animations);
  assert.deepEqual(list.map((a) => a.anim), ['look_around', 'groom', 'yawn']);
  for (const name of [...list.map((a) => a.anim), 'react']) assert.ok(fs.existsSync(new URL(`../skins/default/${skin.animations[name].sheet}`, import.meta.url)), name);
});
