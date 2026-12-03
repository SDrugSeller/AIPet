// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { validateSkin } from '../src/main/skinRoots.js';
import { doorFrameAt } from '../src/shared/motion.js';
import { DOOR_PERCENT_MAX, DOOR_PERCENT_MIN, doorFactor, resolveDoor, validateDoor } from '../src/shared/skinDoor.js';

const goodDoor = () => ({ sheet: 'door.png', frames: 10, openFrames: 6, frameSize: { w: 128, h: 128 }, anchor: { x: 64, y: 124 }, scale: 1 });

test('기본 스킨의 door 정의가 맞고, door.png의 크기가 프레임 크기 × 프레임 수와 같다', () => {
  const skin = JSON.parse(fs.readFileSync(new URL('../skins/default/skin.json', import.meta.url), 'utf8'));
  assert.equal(validateDoor(skin.door), null);
  assert.equal(validateSkin(skin), null);
  const png = fs.readFileSync(new URL(`../skins/default/${skin.door.sheet}`, import.meta.url));
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), skin.door.frameSize.w * skin.door.frames, '시트 너비');
  assert.equal(png.readUInt32BE(20), skin.door.frameSize.h, '시트 높이');
});

test('validateDoor: door가 없으면 통과(선택), 올바른 값도 통과', () => {
  assert.equal(validateDoor(undefined), null);
  assert.equal(validateDoor(goodDoor()), null);
  const noOpen = goodDoor();
  delete (/** @type {any} */ (noOpen).openFrames);
  assert.equal(validateDoor(noOpen), null, 'openFrames는 선택');
});

/** @type {[string, (d: any) => void][]} */
const BAD = [
  ['sheet 상위 경로', (d) => (d.sheet = '../x.png')],
  ['sheet 절대 경로', (d) => (d.sheet = '/etc/x.png')],
  ['sheet URL', (d) => (d.sheet = 'http://a/b.png')],
  ['sheet PNG 아님', (d) => (d.sheet = 'door.svg')],
  ['sheet 없음', (d) => delete d.sheet],
  ['frames 소수', (d) => (d.frames = 2.5)],
  ['frames 너무 큼', (d) => (d.frames = 1000)],
  ['openFrames가 frames보다 큼', (d) => (d.openFrames = 11)],
  ['openFrames 0', (d) => (d.openFrames = 0)],
  ['holdFrames 0', (d) => (d.holdFrames = 0)],
  ['holdFrames 소수', (d) => (d.holdFrames = 1.5)],
  ['openFrames + holdFrames가 frames보다 큼', (d) => (d.holdFrames = 5)],
  ['holdFps 0', (d) => (d.holdFps = 0)],
  ['holdFps 너무 큼', (d) => (d.holdFps = 100)],
  ['frameSize 범위 밖', (d) => (d.frameSize.w = 100000)],
  ['frameSize 없음', (d) => delete d.frameSize],
  ['anchor 숫자 아님', (d) => (d.anchor.x = '64')],
  ['scale 0', (d) => (d.scale = 0)],
  ['opening이 left/right가 아님', (d) => (d.opening = 'up')],
  ['front 상위 경로', (d) => (d.front = '../f.png')],
  ['front PNG 아님', (d) => (d.front = 'f.svg')],
  ['front 문자열 아님', (d) => (d.front = 5)],
  ['enter 음수', (d) => (d.enter = -1)],
  ['enter 너무 큼', (d) => (d.enter = 5000)],
];
for (const [label, mutate] of BAD) {
  test(`validateDoor: 거부 - ${label}`, () => {
    const d = goodDoor();
    mutate(d);
    assert.ok(validateDoor(d), `${label}가 통과했어요`);
  });
}

test('validateDoor: 객체가 아닌 값은 거부한다', () => {
  for (const v of [null, 5, 'door.png', [], true]) assert.ok(validateDoor(v), String(v));
});

test('validateSkin: 사용자 스킨의 door가 잘못되면 그 스킨을 거부한다', () => {
  const base = JSON.parse(fs.readFileSync(new URL('../skins/default/skin.json', import.meta.url), 'utf8'));
  base.door = { ...goodDoor(), sheet: '../door.png' };
  assert.match(String(validateSkin(base)), /door/);
});

test('resolveDoor: 펫 크기에 맞춘 배율과 화면 크기, 문 그림을 가진 스킨 폴더를 돌려준다', () => {
  const r = resolveDoor({ door: goodDoor(), owner: 'default', factor: 1.5, pixelArt: false });
  assert.equal(r.skin, 'default');
  assert.equal(r.sheet, 'door.png');
  assert.equal(r.scale, 1.5);
  assert.deepEqual(r.display, { w: 192, h: 192 });
  assert.equal(r.openFrames, 6);
  const whole = goodDoor();
  delete (/** @type {any} */ (whole).openFrames);
  assert.equal(resolveDoor({ door: whole, owner: 'mine', factor: 1, pixelArt: true }).openFrames, 10, 'openFrames를 생략하면 전부 열리는 그림');
  assert.equal(resolveDoor({ door: { ...goodDoor(), scale: 2 }, owner: 'mine', factor: 0.5, pixelArt: true }).scale, 1, '스킨의 scale에 펫 크기 배율이 곱해진다');
});

test('프레임이 한 장뿐인 문(토관 같은 그림)도 열려 있는 동안 계속 그 한 장이다', () => {
  const door = { x: 0, y: 0, w: 30, h: 60, t0: 1000, dur: 2000 };
  const one = { ...goodDoor(), frames: 1 };
  delete (/** @type {any} */ (one).openFrames);
  assert.equal(validateDoor(one), null);
  const spec = { frames: 1 };
  assert.equal(doorFrameAt(door, 900, spec), null);
  for (const t of [1010, 1200, 2000, 2800, 2999]) assert.equal(doorFrameAt(door, t, spec), 0, `t=${t}`);
  assert.equal(doorFrameAt(door, 3000, spec), null);
});

test('door.holdFrames: 열려 있는 동안 그 장들을 holdFps로 돌리고, 닫힐 때는 그 뒤의 그림을 쓴다', () => {
  const spec = { ...goodDoor(), frames: 12, openFrames: 4, holdFrames: 5, holdFps: 10 };
  assert.equal(validateDoor(spec), null);
  const door = { x: 0, y: 0, w: 30, h: 60, t0: 1000, dur: 2000 };
  assert.equal(doorFrameAt(door, 1299, spec), 3, '열리는 그림의 마지막 장');
  assert.equal(doorFrameAt(door, 1300, spec), 4, '다 열리면 반복 구간의 첫 장');
  assert.equal(doorFrameAt(door, 1410, spec), 5, '0.1초마다 다음 장');
  assert.equal(doorFrameAt(door, 1800, spec), 4, '다섯 장을 돌고 처음으로');
  for (let t = 1300; t < 2700; t += 37) {
    const f = Number(doorFrameAt(door, t, spec));
    assert.ok(f >= 4 && f <= 8, `t=${t} f=${f}`);
  }
  assert.equal(doorFrameAt(door, 2701, spec), 9, '닫히기 시작은 반복 구간 뒤의 그림');
  assert.equal(doorFrameAt(door, 2999, spec), 11);
  assert.equal(doorFrameAt(door, 3000, spec), null);

  const r = resolveDoor({ door: spec, owner: 'a', factor: 1, pixelArt: false });
  assert.equal(r.holdFrames, 5);
  assert.equal(r.holdFps, 10);
  const still = resolveDoor({ door: goodDoor(), owner: 'a', factor: 1, pixelArt: false });
  assert.equal(still.holdFrames, 0, '생략하면 열린 동안 멈춘다');
  assert.equal(doorFrameAt(door, 2000, still), 5);
});

test('door.holdFrames: 닫히는 그림이 없으면 열리는 그림을 거꾸로 재생한다', () => {
  const spec = { frames: 9, openFrames: 4, holdFrames: 5 };
  const door = { x: 0, y: 0, w: 30, h: 60, t0: 1000, dur: 2000 };
  assert.equal(doorFrameAt(door, 2701, spec), 3);
  assert.equal(doorFrameAt(door, 2999, spec), 0);
});

test('door.opening: left/right는 통과하고 환산 결과에 그대로 담기며, 생략하면 null(뒤집지 않음)', () => {
  assert.equal(validateDoor({ ...goodDoor(), opening: 'left' }), null);
  assert.equal(validateDoor({ ...goodDoor(), opening: 'right' }), null);
  assert.equal(resolveDoor({ door: { ...goodDoor(), opening: 'left' }, owner: 'a', factor: 1, pixelArt: false }).opening, 'left');
  assert.equal(resolveDoor({ door: goodDoor(), owner: 'a', factor: 1, pixelArt: false }).opening, null);
});

test('door.front/enter: 통과하고 환산 결과에 담기며(enter는 화면 크기로), 생략하면 앞 레이어 없음', () => {
  const layered = { ...goodDoor(), front: 'door-front.png', enter: 56, scale: 0.5 };
  assert.equal(validateDoor(layered), null);
  const r = resolveDoor({ door: layered, owner: 'a', factor: 1, pixelArt: false });
  assert.equal(r.front, 'door-front.png');
  assert.equal(r.enter, 28);
  const plain = resolveDoor({ door: goodDoor(), owner: 'a', factor: 1, pixelArt: false });
  assert.equal(plain.front, null);
  assert.equal(plain.enter, 0);
});

test('genba 스킨의 토관: 뒤/앞 그림이 같은 크기의 PNG다 (스킨 폴더가 있을 때만)', () => {
  const dir = new URL('../skins/genba-cat/', import.meta.url);
  if (!fs.existsSync(new URL('skin.json', dir))) return; // 개인 스킨은 저장소에 없다
  const skin = JSON.parse(fs.readFileSync(new URL('skin.json', dir), 'utf8'));
  assert.equal(validateDoor(skin.door), null);
  const a = fs.readFileSync(new URL(skin.door.sheet, dir));
  const b = fs.readFileSync(new URL(skin.door.front, dir));
  assert.equal(a.readUInt32BE(16), b.readUInt32BE(16));
  assert.equal(a.readUInt32BE(20), b.readUInt32BE(20));
});

test('doorFactor: 펫 높이에 비례하고, 문 크기(%)가 문만 따로 키우고 줄인다', () => {
  assert.equal(doorFactor({ petDisplayH: 128, ownerPetDisplayH: 128 }), 1, '조정 없음');
  assert.equal(doorFactor({ petDisplayH: 128, ownerPetDisplayH: 128, percent: 100 }), 1);
  assert.equal(doorFactor({ petDisplayH: 128, ownerPetDisplayH: 128, percent: 150 }), 1.5);
  assert.equal(doorFactor({ petDisplayH: 128, ownerPetDisplayH: 128, percent: 50 }), 0.5);
  assert.equal(doorFactor({ petDisplayH: 192, ownerPetDisplayH: 128 }), 1.5, '펫을 1.5배로 키우면 문도 1.5배');
  assert.equal(doorFactor({ petDisplayH: 192, ownerPetDisplayH: 128, percent: 200 }), 3, '둘이 곱해진다');
  assert.ok(DOOR_PERCENT_MIN < 100 && DOOR_PERCENT_MAX > 100);
  // 화면 크기까지 이어서: 128px 펫, 128px 프레임 문, 150% → 192px
  const r = resolveDoor({ door: goodDoor(), owner: 'a', factor: doorFactor({ petDisplayH: 128, ownerPetDisplayH: 128, percent: 150 }), pixelArt: false });
  assert.deepEqual(r.display, { w: 192, h: 192 });
});
