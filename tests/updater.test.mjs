// @ts-check
// 앱 안에서 업데이트하기: 확인 버튼, 받기/설치, 자동 확인, 배포 전 빌드 확인
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createStore } from '../src/main/store.js';
import { ANONYMOUS_HEADERS, CHECK_EVERY_MS, createUpdater, describeError, FIRST_CHECK_MS, releaseUrl, updateMenuItem } from '../src/main/updater.js';
import { checkBuild } from '../tools/release.mjs';

/** electron-updater의 autoUpdater를 흉내 낸다 */
function fakeEngine() {
  const e = Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowDowngrade: true,
    allowPrerelease: true,
    requestHeaders: /** @type {any} */ (null),
    logger: /** @type {any} */ (null),
    /** 다음 확인 결과: 버전 문자열이면 새 버전, null이면 최신, Error면 실패 */
    next: /** @type {string | null | Error} */ (null),
    downloadError: /** @type {Error | null} */ (null),
    checks: 0,
    downloads: 0,
    installs: /** @type {unknown[][]} */ ([]),
    async checkForUpdates() {
      e.checks++;
      if (e.next instanceof Error) {
        e.emit('error', e.next);
        throw e.next;
      }
      return { isUpdateAvailable: !!e.next, updateInfo: { version: e.next ?? '0.3.0' } };
    },
    async downloadUpdate() {
      e.downloads++;
      e.emit('download-progress', { percent: 41.7 });
      if (e.downloadError) throw e.downloadError;
    },
    quitAndInstall(/** @type {unknown[]} */ ...args) {
      e.installs.push(args);
    },
  });
  return e;
}

/** @param {Partial<Parameters<typeof createUpdater>[0]>} [over] */
function setup(over = {}) {
  const engine = fakeEngine();
  /** @type {{ version: string, manual: boolean }[]} */
  const available = [];
  /** @type {import('../src/main/updater.js').UpdateState[]} */
  const states = [];
  const flags = { auto: true, working: false, confirm: false, asked: 0 };
  /** @type {{ ms: number, fn: () => void }[]} */
  let timers = [];
  const updater = createUpdater({
    currentVersion: '0.3.0',
    loadEngine: () => engine,
    autoCheck: () => flags.auto,
    isWorking: () => flags.working,
    confirmWhileWorking: async () => {
      flags.asked++;
      return flags.confirm;
    },
    onAvailable: (version, { manual }) => available.push({ version, manual }),
    now: () => 1234,
    setTimer: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => (timers = timers.filter((x) => x !== t)),
    ...over,
  });
  updater.subscribe((s) => states.push(s));
  return { updater, engine, available, states, flags, timers: () => timers };
}

test('업데이트 확인 버튼: 최신이면 최신, 새 버전이면 버전을 알려 주고, 받지는 않는다', async () => {
  const { updater, engine, available } = setup();
  assert.equal((await updater.check({ manual: true })).phase, 'latest');
  engine.next = '0.3.1';
  const s = await updater.check({ manual: true });
  assert.deepEqual([s.phase, s.version, s.checkedAt, s.error], ['available', '0.3.1', 1234, '']);
  assert.deepEqual(available, [{ version: '0.3.1', manual: true }]);
  assert.equal(engine.downloads, 0);
  assert.deepEqual([engine.autoDownload, engine.autoInstallOnAppQuit, engine.allowDowngrade, engine.allowPrerelease], [false, false, false, false]);
  assert.deepEqual(engine.requestHeaders, ANONYMOUS_HEADERS, 'PC를 구별하는 식별자를 보내지 않는다');
});

test('확인 중에 또 누르면 한 번만 확인하고, 자동 확인 중에 직접 누르면 실패를 보여 준다', async () => {
  const { updater, engine } = setup();
  engine.next = new Error('net::ERR_INTERNET_DISCONNECTED');
  const auto = updater.check();
  const manual = updater.check({ manual: true });
  const s = await manual;
  await auto;
  assert.equal(engine.checks, 1);
  assert.equal(s.phase, 'error');
  assert.match(s.error, /확인하지 못했어요.*인터넷 연결/);
});

test('자동 확인의 실패는 보여 주지 않고, 이미 알고 있던 새 버전은 잊지 않는다', async () => {
  const { updater, engine } = setup();
  engine.next = new Error('boom');
  assert.deepEqual([(await updater.check()).phase, updater.state().error], ['idle', '']);
  engine.next = '0.3.1';
  await updater.check();
  engine.next = new Error('boom');
  assert.deepEqual([(await updater.check()).phase, updater.state().version, updater.state().error], ['available', '0.3.1', '']);
  const s = await updater.check({ manual: true });
  assert.equal(s.phase, 'available');
  assert.notEqual(s.error, '');
});

test('업데이트를 누르면 받아서 조용히 설치하고 다시 실행한다. 두 번 눌러도 한 번만 한다', async () => {
  const { updater, engine, states } = setup();
  await updater.install();
  assert.equal(engine.downloads, 0, '새 버전을 알기 전에는 아무것도 하지 않는다');
  engine.next = '0.3.1';
  await updater.check();
  await Promise.all([updater.install(), updater.install()]);
  assert.equal(engine.downloads, 1);
  assert.deepEqual(engine.installs, [[true, true]]);
  assert.equal(updater.state().phase, 'installing');
  assert.ok(states.some((s) => s.phase === 'downloading' && s.percent === 41));
  assert.equal((await updater.check({ manual: true })).phase, 'installing', '설치 중에는 확인하지 않는다');
});

test('받기에 실패하면 사유를 보여 주고 다시 누를 수 있다', async () => {
  const { updater, engine } = setup();
  engine.next = '0.3.1';
  await updater.check();
  engine.downloadError = new Error('sha512 checksum mismatch');
  const s = await updater.install();
  assert.deepEqual([s.phase, s.version], ['available', '0.3.1']);
  assert.match(s.error, /받지 못했어요.*손상/);
  engine.downloadError = null;
  await updater.install();
  assert.equal(engine.installs.length, 1);
});

test('펫이 작업 중이면 설치 전에 묻고, "나중에"면 받아 둔 채로 남아 다시 받지 않는다', async () => {
  const { updater, engine, flags } = setup();
  engine.next = '0.3.1';
  await updater.check();
  flags.working = true;
  assert.equal((await updater.install()).phase, 'ready');
  assert.equal(engine.installs.length, 0);
  assert.equal((await updater.check()).phase, 'ready', '같은 버전을 다시 확인해도 받아 둔 상태');
  flags.confirm = true;
  await updater.install();
  assert.deepEqual([flags.asked, engine.downloads, engine.installs.length], [2, 1, 1]);
});

test('설치를 시작하지 못하면 받아 둔 상태로 돌아와 사유를 보여 준다', async () => {
  const { updater, engine } = setup();
  engine.next = '0.3.1';
  await updater.check();
  engine.quitAndInstall = () => engine.emit('error', new Error('spawn EPERM'));
  const s = await updater.install();
  assert.equal(s.phase, 'ready');
  assert.match(s.error, /설치하지 못했어요.*EPERM/);
});

test('자동 확인: 시작 뒤 한 번, 그다음 6시간마다. 설정에서 끄면 멈추고 확인 버튼은 동작한다', async () => {
  const { updater, engine, flags, timers } = setup();
  updater.sync();
  updater.sync();
  assert.deepEqual(timers().map((t) => t.ms), [FIRST_CHECK_MS]);
  const first = timers()[0];
  first.fn();
  assert.equal(timers().at(-1)?.ms, CHECK_EVERY_MS);
  await updater.check();
  assert.equal(engine.checks, 1);
  timers().splice(timers().indexOf(first), 1); // 이미 울린 타이머
  flags.auto = false;
  updater.sync();
  assert.equal(timers().length, 0);
  engine.next = '0.3.1';
  assert.equal((await updater.check({ manual: true })).phase, 'available');
});

test('디버그판/개발 실행에서는 엔진을 불러오지 않고 이유를 보여 준다', async () => {
  const { updater, timers } = setup({ unsupported: '디버그판은 앱 안에서 업데이트하지 않아요.', loadEngine: () => assert.fail('불러오면 안 된다') });
  updater.sync();
  await updater.check({ manual: true });
  await updater.install();
  assert.equal(timers().length, 0);
  assert.deepEqual([updater.state().supported, updater.state().reason], [false, '디버그판은 앱 안에서 업데이트하지 않아요.']);
});

test('메뉴 항목: 확인 → 새 버전으로 업데이트 → 받는 중(비활성) → 설치하고 다시 시작', () => {
  const base = { supported: true, reason: '', current: '0.3.0', version: '0.3.1', percent: 42, error: '', checkedAt: null };
  /** @type {string[]} */
  const called = [];
  const actions = { check: () => called.push('check'), install: () => called.push('install') };
  const item = (/** @type {import('../src/main/updater.js').Phase} */ phase) => updateMenuItem({ ...base, phase }, actions);
  for (const phase of /** @type {const} */ (['idle', 'latest', 'error'])) assert.equal(item(phase).label, '업데이트 확인');
  assert.equal(item('available').label, '새 버전 0.3.1로 업데이트');
  assert.equal(updateMenuItem({ ...base, phase: 'available', version: '0.4.0' }, actions).label, '새 버전 0.4.0으로 업데이트');
  assert.equal(item('ready').label, '0.3.1 설치하고 다시 시작');
  assert.deepEqual([item('downloading').label, item('downloading').enabled], ['업데이트 받는 중 42%', false]);
  assert.equal(item('checking').enabled, false);
  assert.equal(item('installing').enabled, false);
  item('idle').click?.();
  item('available').click?.();
  assert.deepEqual(called, ['check', 'install']);
});

test('변경 내용 주소는 저장소의 릴리스 페이지만 만든다', () => {
  assert.equal(releaseUrl('0.3.1'), 'https://github.com/SDrugSeller/AIPet/releases/tag/v0.3.1');
  for (const bad of ['', '../../x', '1.2.3/../..', 'latest?x=1']) assert.equal(releaseUrl(bad), 'https://github.com/SDrugSeller/AIPet/releases/latest');
  assert.match(describeError('업데이트를 확인하지', new Error('Cannot find latest.yml: HttpError 404\nstack')), /업데이트 정보 파일이 없어요/);
});

test('설정 저장소: 자동 확인은 기본 켜짐이고, 형식에 맞는 값만 저장한다', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipet-upd-'));
  try {
    const file = path.join(root, 'settings.json');
    const safeStorage = { isEncryptionAvailable: () => false, encryptString: () => Buffer.from(''), decryptString: () => '' };
    const store = createStore({ file, safeStorage });
    assert.deepEqual(store.get().updates, { autoCheck: true, notifiedVersion: '' });
    store.update({ updates: { autoCheck: 'no', notifiedVersion: 3 } });
    assert.deepEqual(store.get().updates, { autoCheck: true, notifiedVersion: '' });
    store.update({ updates: { autoCheck: false, notifiedVersion: '0.3.1' } });
    assert.deepEqual(createStore({ file, safeStorage }).get().updates, { autoCheck: false, notifiedVersion: '0.3.1' });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('배포 전 확인: latest.yml이 설치 파일과 맞아야 올린다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipet-rel-'));
  try {
    const exe = 'AIPet-Setup-0.3.1.exe';
    const data = Buffer.from('installer');
    const sha = createHash('sha512').update(data).digest('base64');
    const yml = (/** @type {string} */ hash) => `version: 0.3.1\nfiles:\n  - url: ${exe}\n    sha512: ${hash}\n    size: ${data.length}\npath: ${exe}\nsha512: ${hash}\n`;
    assert.throws(() => checkBuild(dir, '0.3.1'), /빌드 결과가 없어요/);
    fs.writeFileSync(path.join(dir, exe), data);
    fs.writeFileSync(path.join(dir, `${exe}.blockmap`), 'map');
    fs.writeFileSync(path.join(dir, 'latest.yml'), yml(sha));
    assert.deepEqual(checkBuild(dir, '0.3.1').map((f) => f.name), [exe, `${exe}.blockmap`, 'latest.yml']);
    fs.writeFileSync(path.join(dir, 'latest.yml'), yml('AAAA'));
    assert.throws(() => checkBuild(dir, '0.3.1'), /해시가 설치 파일과 달라요/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
