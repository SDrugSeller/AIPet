// @ts-check
// 동작 로그를 설정으로 켜고 끄고 폴더를 바꾸기
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createLogControl } from '../src/main/logControl.js';
import { createStore } from '../src/main/store.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aipet-logctl-'));
const read = (/** @type {string} */ dir) => (fs.existsSync(path.join(dir, 'aipet.log')) ? fs.readFileSync(path.join(dir, 'aipet.log'), 'utf8') : null);

function setup({ forced = false } = {}) {
  const root = tmp();
  const defaultDir = path.join(root, 'logs');
  const settings = { logging: false, logDir: '' };
  const logs = createLogControl({ defaultDir, forced, settings: () => ({ ...settings }), onOpen: (log) => log('start', '머리말'), mirror: false });
  return { root, defaultDir, settings, logs, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('일반판은 켜기 전에는 파일을 만들지 않고, 켜면 바로 남기기 시작해 끄면 멈춘다', () => {
  const { defaultDir, settings, logs, cleanup } = setup();
  try {
    logs.log('pet', '꺼진 동안');
    assert.equal(logs.enabled(), false);
    assert.equal(fs.existsSync(defaultDir), false);

    settings.logging = true;
    assert.equal(logs.sync(), true);
    logs.log('click', '켠 뒤');
    assert.match(read(defaultDir) ?? '', /\[start\] 머리말[\s\S]*\[click\] 켠 뒤/);
    assert.doesNotMatch(read(defaultDir) ?? '', /꺼진 동안/);
    assert.equal(logs.sync(), false, '바뀐 것이 없으면 false');

    settings.logging = false;
    assert.equal(logs.sync(), true);
    logs.log('click', '끈 뒤');
    assert.doesNotMatch(read(defaultDir) ?? '', /끈 뒤/);
  } finally {
    cleanup();
  }
});

test('저장 폴더를 바꾸면 새 폴더에 이어서 남기고, 비우면 기본 폴더로 돌아온다', () => {
  const { root, defaultDir, settings, logs, cleanup } = setup();
  try {
    const mine = path.join(root, '내 로그');
    settings.logging = true;
    logs.sync();
    settings.logDir = mine;
    assert.equal(logs.sync(), true);
    logs.log('click', '새 위치');
    assert.match(read(mine) ?? '', /새 위치/);
    assert.match(read(defaultDir) ?? '', /로그 위치를 옮깁니다/);
    assert.deepEqual({ dir: logs.state().dir, custom: logs.state().custom, problem: logs.state().problem }, { dir: mine, custom: true, problem: '' });

    settings.logDir = '';
    logs.sync();
    assert.equal(logs.state().dir, defaultDir);
    assert.equal(logs.state().custom, false);
  } finally {
    cleanup();
  }
});

test('쓸 수 없는 폴더(파일 아래)나 상대 경로를 고르면 기본 폴더를 쓰고 사유를 알린다', () => {
  const { root, defaultDir, settings, logs, cleanup } = setup();
  try {
    const blocker = path.join(root, 'file');
    fs.writeFileSync(blocker, '');
    settings.logging = true;
    for (const bad of [path.join(blocker, 'sub'), '상대/경로']) {
      settings.logDir = bad;
      logs.sync();
      assert.equal(logs.state().dir, defaultDir, bad);
      assert.notEqual(logs.state().problem, '', bad);
      logs.log('click', `기록 ${bad}`);
      assert.match(read(defaultDir) ?? '', /기록/);
    }
  } finally {
    cleanup();
  }
});

test('디버그판은 설정이 꺼져 있어도 남기고, 폴더는 바꿀 수 있다', () => {
  const { root, defaultDir, settings, logs, cleanup } = setup({ forced: true });
  try {
    assert.equal(logs.enabled(), true);
    assert.equal(logs.state().forced, true);
    assert.ok(read(defaultDir));
    settings.logDir = path.join(root, 'other');
    logs.sync();
    logs.log('click', '옮긴 뒤');
    assert.match(read(settings.logDir) ?? '', /옮긴 뒤/);
  } finally {
    cleanup();
  }
});

test('설정 저장소: 동작 로그는 기본 꺼짐이고, 형식에 맞는 값만 저장한다', () => {
  const root = tmp();
  try {
    const file = path.join(root, 'settings.json');
    const safeStorage = { isEncryptionAvailable: () => false, encryptString: () => Buffer.from(''), decryptString: () => '' };
    const store = createStore({ file, safeStorage });
    assert.deepEqual(store.get().diagnostics, { logging: false, logDir: '' });
    store.update({ diagnostics: { logging: 'yes', logDir: 5 } });
    assert.deepEqual(store.get().diagnostics, { logging: false, logDir: '' });
    store.update({ diagnostics: { logging: true, logDir: root } });
    assert.deepEqual(createStore({ file, safeStorage }).get().diagnostics, { logging: true, logDir: root });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
