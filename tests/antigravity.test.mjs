// @ts-check
// Antigravity(agy) 연결: 도구 승인 결정, 세션 이어 쓰기, 안전 설정, 설치. 가짜 프로세스로 시험한다.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { AGY_DEFAULT_MODEL, createAntigravityAdapter, decideAgyTool, friendlyAgyError, parseAgyUsage } from '../src/main/agent/antigravityAdapter.js';
import { parseAgyModels } from '../src/main/agent/modelList.js';
import { createAgyInstaller, isSignedByGoogle, parseAgyManifest } from '../src/main/tools/agyInstaller.js';
import { privateAgyBinary } from '../src/main/tools/toolPaths.js';
import { createToolSetup, isLoginUrl } from '../src/main/tools/toolSetup.js';

const MODELS = ['gemini-helium-high', 'gemini-helium-low', 'gemini-4-hydrogen-low'].map((modelId) => ({ modelId, name: modelId }));

/**
 * 가짜 `agy acp`. onPrompt가 답을 만든다: ask로 승인을 묻고 update로 진행을 알린다.
 * @param {(api: { text: string, prompt: any[], update: (u: any) => void, ask: (toolCall: any) => Promise<any>, cancelled: Promise<void>, exit: (code: number) => void }) => Promise<any>} onPrompt
 * @param {{ models?: any[], resume?: boolean, loggedOut?: boolean }} [o]
 */
function fakeAgy(onPrompt, { models = MODELS, resume = true, loggedOut = false } = {}) {
  /** @type {{ method: string, params: any }[]} */
  const calls = [];
  const spawned = /** @type {{ args: string[], opts: any }[]} */ ([]);
  let sessions = 0;
  const spawnFn = (/** @type {string} */ _bin, /** @type {string[]} */ args, /** @type {any} */ opts) => {
    spawned.push({ args, opts });
    const c = /** @type {any} */ (new EventEmitter());
    Object.assign(c, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, killed: false });
    const exit = (/** @type {number} */ code) => {
      if (c.exitCode !== null) return;
      c.exitCode = code;
      c.emit('close', code);
    };
    c.kill = () => exit(1);
    c.stdin.on('finish', () => setImmediate(() => exit(0)));
    const send = (/** @type {any} */ m) => c.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    /** @type {Map<number, (v: any) => void>} */
    const asks = new Map();
    let askId = 100;
    let cancel = () => {};
    let buf = '';
    c.stdin.setEncoding('utf8').on('data', async (/** @type {string} */ d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const m = JSON.parse(line);
        if (!m.method) {
          asks.get(m.id)?.(m.result);
          continue;
        }
        calls.push({ method: m.method, params: m.params });
        const ok = (/** @type {any} */ result) => send({ id: m.id, result });
        const bad = (/** @type {number} */ code, /** @type {string} */ message) => send({ id: m.id, error: { code, message } });
        if (m.method === 'initialize') ok({ protocolVersion: 1 });
        else if (m.method === 'session/new') {
          if (loggedOut) bad(-32000, 'Authentication required');
          else ok({ sessionId: `s${++sessions}`, models: { availableModels: models, currentModelId: models[0].modelId } });
        } else if (m.method === 'session/resume') {
          if (resume) ok({ sessionId: m.params.sessionId });
          else bad(-32603, 'Failed to read session');
        } else if (m.method === 'session/set_model') {
          if (models.some((x) => x.modelId === m.params.modelId)) ok({});
          else bad(-32602, `Unknown model ID: ${m.params.modelId}`);
        } else if (m.method === 'session/cancel') cancel();
        else if (m.method === 'session/prompt') {
          const sessionId = m.params.sessionId;
          const cancelled = /** @type {Promise<void>} */ (new Promise((r) => (cancel = () => r())));
          const update = (/** @type {any} */ u) => send({ method: 'session/update', params: { sessionId, update: u } });
          const ask = (/** @type {any} */ toolCall) =>
            new Promise((r) => {
              asks.set(++askId, r);
              send({ id: askId, method: 'session/request_permission', params: { sessionId, toolCall, options: [{ kind: 'allow_once', optionId: 'yes', name: 'Allow' }, { kind: 'reject_once', optionId: 'no', name: 'Deny' }] } });
            });
          void onPrompt({ text: m.params.prompt[0].text, prompt: m.params.prompt, update, ask, cancelled, exit }).then((r) => c.exitCode === null && ok(r ?? { stopReason: 'end_turn' }));
        }
      }
    });
    return c;
  };
  return { spawnFn: /** @type {any} */ (spawnFn), calls, spawned, count: (/** @type {string} */ method) => calls.filter((x) => x.method === method).length };
}

const say = (/** @type {string} */ text) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });

/** @param {import('node:test').TestContext} t */
function setup(t, /** @type {ReturnType<typeof fakeAgy>} */ agy, /** @type {any} */ over = {}, /** @type {any} */ opts = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipet-agy-'));
  const cfg = { path: '', model: '', workDir: path.join(root, 'work'), readRoots: [], persona: '고양이', web: false, ...over };
  fs.mkdirSync(cfg.workDir, { recursive: true });
  const adapter = createAntigravityAdapter({ getConfig: () => cfg, homeDir: path.join(root, 'home'), findBin: () => 'agy.exe', spawnFn: agy.spawnFn, ...opts });
  t.after(async () => {
    adapter.dispose?.();
    await new Promise((r) => setTimeout(r, 20));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const ask = async (/** @type {string} */ msg, /** @type {any} */ ctx = undefined) => {
    /** @type {any[]} */
    const events = [];
    for await (const e of adapter.send(msg, ctx)) events.push(e);
    return { events, text: events.filter((e) => e.type === 'text').map((e) => e.delta).join(''), last: events.at(-1) };
  };
  return { root, cfg, adapter, ask };
}

test('도구 승인: 작업 폴더와 첨부 폴더 읽기만 허용하고, 웹 검색은 설정을 따르고, 나머지는 모두 거절한다', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipet-agyperm-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cfg = { workDir: path.join(root, 'work'), readRoots: [path.join(root, 'attach')], web: false };
  const ok = (/** @type {any} */ call, over = {}) => decideAgyTool(call, { ...cfg, ...over }).allow;
  assert.equal(ok({ kind: 'read', rawInput: { Path: path.join(root, 'work', 'a.txt') } }), true);
  assert.equal(ok({ kind: 'read', rawInput: { Path: path.join(root, 'attach', 'a.txt') } }), true);
  assert.equal(ok({ kind: 'read', rawInput: { Path: path.join(root, 'secret.txt') } }), false, '작업 폴더 밖');
  assert.equal(ok({ kind: 'read', rawInput: { Path: path.join(root, 'work', '..', 'secret.txt') } }), false, '.. 로 빠져나가기');
  assert.equal(ok({ kind: 'read', rawInput: { Path: path.join(root, 'work-other', 'a.txt') } }), false, '이름이 비슷한 폴더');
  assert.equal(ok({ kind: 'read', rawInput: { Path: 'a.txt' } }), false, '상대 경로는 어디인지 확실하지 않다');
  assert.equal(ok({ kind: 'read', rawInput: { File: path.join(root, 'work', 'a.txt') } }), false, '모르는 모양의 요청');
  assert.equal(ok({ kind: 'search', rawInput: { query: 'x' } }), false);
  assert.equal(ok({ kind: 'search', rawInput: { query: 'x' } }, { web: true }), true);
  for (const kind of ['edit', 'delete', 'move', 'execute', 'fetch', 'other', undefined]) {
    assert.equal(ok({ kind, rawInput: { Path: path.join(root, 'work', 'a.txt'), query: 'x' } }, { web: true }), false, String(kind));
  }
  assert.equal(ok(undefined), false);
});

test('대화: 안전 설정을 쓰고 앱 전용 빈 폴더에서 띄우며, 절약 모델과 말투로 시작한다', async (t) => {
  const agy = fakeAgy(async ({ update }) => (update(say('안')), update(say('녕')), undefined));
  const { ask, root, cfg, adapter } = setup(t, agy);
  const r = await ask('안녕?');
  assert.equal(r.text, '안녕');
  assert.equal(r.last.type, 'done');
  const { args, opts } = agy.spawned[0];
  assert.deepEqual(args.slice(0, 3), ['acp', '--gemini-dir', path.join(root, 'home')]);
  assert.ok(!args.join(' ').includes('안녕'), '사용자 입력은 인자로 넘기지 않는다');
  assert.equal(opts.cwd, path.join(root, 'home', 'empty'), '작업 폴더에서 띄우면 그 안의 훅이 실행된다');
  assert.deepEqual(fs.readdirSync(opts.cwd), []);
  const settings = JSON.parse(fs.readFileSync(path.join(root, 'home', 'antigravity-cli', 'settings.json'), 'utf8'));
  assert.equal(settings.toolPermission, 'strict');
  for (const rule of ['write_file(*)', 'command(*)', 'execute_url(*)', 'mcp(*)']) assert.ok(settings.permissions.deny.includes(rule), rule);
  const hooks = JSON.parse(fs.readFileSync(path.join(root, 'home', 'config', 'hooks.json'), 'utf8'));
  assert.equal(hooks.aipet.PreToolUse[0].matcher, '*');
  assert.match(hooks.aipet.PreToolUse[0].hooks[0].command, /force_ask/);
  const system = agy.calls.find((c) => c.method === 'session/new')?.params._meta.antigravity.systemPrompt.append;
  assert.match(system, /고양이/);
  assert.ok(system.includes(cfg.workDir));
  assert.equal(agy.calls.find((c) => c.method === 'session/set_model')?.params.modelId, AGY_DEFAULT_MODEL);
  assert.equal(adapter.currentModel?.()?.name, AGY_DEFAULT_MODEL);
});

test('절약: 이어지는 질문은 같은 세션을 쓰고 앞선 대화를 다시 보내지 않는다', async (t) => {
  const agy = fakeAgy(async ({ update, text }) => (update(say(`답:${text}`)), undefined));
  const { ask } = setup(t, agy);
  await ask('하나');
  const r = await ask('둘');
  assert.equal(r.text, '답:둘');
  assert.equal(agy.spawned.length, 1);
  assert.equal(agy.count('session/new'), 1);
});

test('절약: 오래 쉬면 프로세스를 끄고, 다음 질문 때 같은 세션을 다시 연다', async (t) => {
  const agy = fakeAgy(async ({ update, text }) => (update(say(`답:${text}`)), undefined));
  const { ask } = setup(t, agy, {}, { idleMs: 30 });
  await ask('하나');
  await new Promise((r) => setTimeout(r, 120));
  const r = await ask('둘');
  assert.equal(r.text, '답:둘');
  assert.equal(agy.spawned.length, 2);
  assert.equal(agy.count('session/new'), 1);
  assert.equal(agy.calls.find((c) => c.method === 'session/resume')?.params.sessionId, 's1');
});

test('세션을 다시 열 수 없거나 말투가 바뀌면 새 세션에 앞선 대화를 넣고, 새 대화를 시작하면 넣지 않는다', async (t) => {
  const agy = fakeAgy(async ({ update, text }) => (update(say(`<${text}>`)), undefined), { resume: false });
  const { ask, cfg, adapter } = setup(t, agy, {}, { idleMs: 30 });
  await ask('하나');
  await new Promise((r) => setTimeout(r, 120));
  assert.match((await ask('둘')).text, /하나[\s\S]*둘/);
  cfg.persona = '강아지';
  assert.match((await ask('셋')).text, /둘[\s\S]*셋/);
  assert.equal(agy.count('session/new'), 3);
  adapter.reset?.();
  assert.equal((await ask('넷')).text, '<넷>');
});

test('승인: 허용한 읽기는 allow_once로, 막은 도구는 reject_once로 답하고 이유를 사용자에게 알린다', async (t) => {
  /** @type {any[]} */
  const answers = [];
  /** @type {any} */
  let call;
  const agy = fakeAgy(async ({ ask, update }) => {
    const a = await ask(call);
    answers.push(a.outcome.optionId);
    if (a.outcome.optionId === 'yes') update(say('읽었어'));
    return { stopReason: 'end_turn' };
  });
  const { ask, cfg } = setup(t, agy);
  call = { toolCallId: '1', kind: 'read', rawInput: { Path: path.join(cfg.workDir, 'a.txt') } };
  assert.equal((await ask('읽어')).text, '읽었어');
  call = { toolCallId: '2', kind: 'search', rawInput: { query: 'x' } };
  const r = await ask('검색해');
  assert.match(r.text, /웹 검색이 꺼져 있어서/);
  assert.equal(r.last.type, 'done');
  cfg.web = true;
  assert.equal((await ask('검색해')).text, '읽었어');
  assert.deepEqual(answers, ['yes', 'no', 'yes']);
});

test('안전: 승인 없이 쓰기나 명령이 끝났다는 신호가 오면 바로 멈춘다', async (t) => {
  const agy = fakeAgy(async ({ update }) => {
    update({ sessionUpdate: 'tool_call_update', toolCallId: '9', kind: 'edit', status: 'completed' });
    await new Promise(() => {});
  });
  const { ask } = setup(t, agy);
  const r = await ask('고쳐');
  assert.equal(r.last.type, 'error');
  assert.match(r.last.message, /허락 없이/);
  // 끝났다는 메시지에 종류가 빠져 있어도 처음 알려 준 종류로 알아챈다
  const noKind = fakeAgy(async ({ update }) => {
    update({ sessionUpdate: 'tool_call', toolCallId: '9', kind: 'execute', status: 'pending' });
    update({ sessionUpdate: 'tool_call_update', toolCallId: '9', status: 'completed' });
    await new Promise(() => {});
  });
  assert.match((await setup(t, noKind).ask('실행해')).last.message, /허락 없이/);
  // 거절돼서 실패한 것은 정상이다
  const fine = fakeAgy(async ({ update }) => (update({ sessionUpdate: 'tool_call_update', toolCallId: '9', kind: 'edit', status: 'failed' }), update(say('못 했어')), undefined));
  assert.equal((await setup(t, fine).ask('고쳐')).last.type, 'done');
});

test('중단: session/cancel을 보내고 세션은 이어 쓴다', async (t) => {
  let first = true;
  const agy = fakeAgy(async ({ update, cancelled }) => {
    if (!first) return void update(say('다시'));
    first = false;
    update(say('긴 글'));
    await cancelled;
    return { stopReason: 'cancelled' };
  });
  const { ask, adapter } = setup(t, agy);
  const p = ask('길게');
  await new Promise((r) => setTimeout(r, 60));
  adapter.abort();
  const r = await p;
  assert.ok(!r.events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(agy.count('session/cancel'), 1);
  assert.equal((await ask('다시')).text, '다시');
  assert.equal(agy.count('session/new'), 1);
});

test('오류: 로그인 필요, 없는 모델, 갑자기 꺼짐을 알아들을 수 있게 알리고 다음 질문에서 회복한다', async (t) => {
  const out = setup(t, fakeAgy(async () => undefined, { loggedOut: true }));
  assert.match((await out.ask('안녕')).last.message, /로그인/);
  const model = setup(t, fakeAgy(async ({ update }) => (update(say('ok')), undefined)), { model: 'nope' });
  assert.match((await model.ask('안녕')).last.message, /모델 'nope'/);
  model.cfg.model = '';
  assert.equal((await model.ask('안녕')).text, 'ok');
  let crash = true;
  const dead = setup(t, fakeAgy(async ({ exit, update }) => (crash ? ((crash = false), exit(3)) : update(say('살아남')), undefined)));
  assert.equal((await dead.ask('안녕')).last.type, 'error');
  assert.equal((await dead.ask('안녕')).text, '살아남');
  assert.match(friendlyAgyError('RESOURCE_EXHAUSTED: weekly'), /한도/);
});

test('첨부: 이미지는 직접 싣고, 다른 파일은 경로로 알려 준다', async (t) => {
  /** @type {any[]} */
  let got = [];
  const agy = fakeAgy(async ({ prompt, update }) => ((got = prompt), update(say('ok')), undefined));
  const { ask, root } = setup(t, agy);
  const img = path.join(root, 'a.png');
  fs.writeFileSync(img, 'PNG');
  await ask('봐', { attachments: [{ name: 'a.png', path: img, size: 3, kind: 'image' }, { name: 'b.txt', path: path.join(root, 'b.txt'), size: 1, kind: 'text' }] });
  assert.deepEqual(got[1], { type: 'image', mimeType: 'image/png', data: Buffer.from('PNG').toString('base64') });
  assert.match(got[0].text, /b\.txt/);
  assert.doesNotMatch(got[0].text, /a\.png/);
});

test('점검은 설치 → 로그인 순으로 보고, 사용량은 따로 읽는다 (점검을 늦추지 않는다)', async (t) => {
  /** @type {string[]} */
  const ran = [];
  let signedIn = false;
  const usage = JSON.stringify({ command: { data: { groups: [{ buckets: [{ window: 'weekly', remaining_fraction: 0.786, reset_time: '2026-12-29T05:49:47Z' }] }] } } });
  const runFn = async (/** @type {string} */ _b, /** @type {string[]} */ args) => {
    ran.push(args[0]);
    if (args[0] === 'login') return { code: signedIn ? 0 : 1, stdout: signedIn ? 'Signed in' : '', stderr: '' };
    return { code: 0, stdout: args[0] === 'usage' ? usage : '1.6.1\n', stderr: '' };
  };
  const { adapter } = setup(t, fakeAgy(async () => undefined), {}, { runFn });
  assert.equal((await adapter.detect()).problem, 'not-logged-in');
  signedIn = true;
  const d = await adapter.detect();
  assert.equal(d.ok, true);
  assert.equal(ran.includes('usage'), false);
  const row = (await adapter.quota?.())?.rows[0];
  assert.deepEqual([row?.label, row?.percent], ['1주', 21]);
  const none = setup(t, fakeAgy(async () => undefined), {}, { findBin: () => null });
  assert.equal((await none.adapter.detect()).problem, 'not-found');
});

test('한도와 모델 목록 읽기: 모르는 모양이면 지어내지 않는다', () => {
  assert.equal(parseAgyUsage('x'), null);
  assert.equal(parseAgyUsage('{}'), null);
  const two = { command: { data: { groups: [{ buckets: [{ remaining_fraction: 0.9 }, { remaining_fraction: 0.2 }] }] } } };
  assert.deepEqual(parseAgyUsage(JSON.stringify(two))?.map((l) => l.percent), [80], '같은 기간이면 가장 많이 쓴 것');
  assert.deepEqual(parseAgyModels('Fetching available models...\ngemini-helium-low\tGemini Helium (Low)\r\n'), [{ value: 'gemini-helium-low', label: 'Gemini Helium (Low)' }]);
});

// ---- 설치

const HASH = 'a'.repeat(128);
const manifest = (/** @type {any} */ over = {}) => JSON.stringify({ version: '1.6.1', url: 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.1-1/windows-x64/cli_windows_x64.exe', sha512: HASH, ...over });

test('설치 정보: 공식 저장소의 https 주소와 SHA-512가 있을 때만 받아들인다', () => {
  assert.equal(parseAgyManifest(manifest())?.version, '1.6.1');
  for (const over of [{ url: 'https://evil.example/agy.exe' }, { url: 'http://storage.googleapis.com/antigravity-public/antigravity-cli/x.exe' }, { url: 'https://storage.googleapis.com/antigravity-public/antigravity-cli/../../other/x.exe' }, { url: 'https://storage.googleapis.com/other/x.exe' }, { sha512: 'abc' }, { sha512: undefined }]) {
    assert.equal(parseAgyManifest(manifest(over)), null, JSON.stringify(over));
  }
  assert.equal(parseAgyManifest('<html>'), null);
});

test('서명: 유효한 Google LLC 서명만 통과한다', async () => {
  const check = (/** @type {string} */ stdout, code = 0) => isSignedByGoogle('x.exe', { runProc: async () => ({ code, stdout, stderr: '' }) });
  assert.equal(await check('Valid|CN=Google LLC, O=Google LLC, L=Mountain View, S=California, C=US\r\n'), true);
  assert.equal(await check('HashMismatch|CN=Google LLC, O=Google LLC, C=US'), false);
  assert.equal(await check('NotSigned|'), false);
  assert.equal(await check('Valid|CN=Evil, O=Not Google LLC, C=US'), false);
  assert.equal(await check('Valid|CN=Google LLC, O=Google LLC Evil, C=US'), false);
  assert.equal(await check('', 1), false);
});

test('설치: 확인을 모두 통과해야 바꾸고, 실패하거나 취소하면 앞의 것이 남고 찌꺼기는 지운다', { skip: process.platform !== 'win32' }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipet-agyinst-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const make = (/** @type {any} */ over = {}) =>
    createAgyInstaller({
      root,
      arch: 'x64',
      fetchText: async (/** @type {string} */ url) => (assert.match(url, /windows_amd64\.json$/), manifest()),
      download: async (/** @type {any} */ { dest }) => (fs.writeFileSync(dest, over.body ?? 'one'), HASH),
      verifySignature: async () => true,
      runProc: async () => ({ code: 0, stdout: '1.6.1\n', stderr: '' }),
      ...over,
    });
  const read = () => fs.readFileSync(/** @type {string} */ (privateAgyBinary(root)), 'utf8');
  let stopped = 0;
  const r = await make().installAgy({ beforeReplace: () => void stopped++ });
  assert.equal(r.ok, true);
  assert.equal(stopped, 1);
  assert.equal(read(), 'one');

  const badHash = await make({ download: async (/** @type {any} */ { dest }) => (fs.writeFileSync(dest, 'two'), 'b'.repeat(128)) }).installAgy({ beforeReplace: () => void stopped++ });
  assert.equal(badHash.ok, false);
  assert.match(/** @type {any} */ (badHash).reason, /해시/);
  assert.match(/** @type {any} */ (await make({ body: 'two', verifySignature: async () => false }).installAgy()).reason, /서명/);
  const ac = new AbortController();
  const cancelled = await make({ download: async (/** @type {any} */ { dest }) => (fs.writeFileSync(dest, 'two'), ac.abort(), HASH) }).installAgy({ signal: ac.signal });
  assert.equal(/** @type {any} */ (cancelled).cancelled, true);
  assert.equal(stopped, 1, '확인이 끝나기 전에는 쓰던 것을 끄지 않는다');
  assert.equal(read(), 'one');
  assert.deepEqual(fs.readdirSync(path.join(root, 'downloads')), []);
  assert.equal((await make({ body: 'two' }).installAgy()).ok, true);
  assert.equal(read(), 'two');
});

test('설치 버튼: Antigravity는 전용 설치기를 쓰고, 지우거나 로그아웃할 때 프로세스를 먼저 끝낸다', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipet-agytab-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'agy'));
  fs.mkdirSync(path.join(root, 'npm'));
  /** @type {string[]} */
  const log = [];
  /** @type {any[]} */
  const finished = [];
  const tools = createToolSetup({
    root,
    refresh: async () => {},
    findBin: () => 'agy.exe',
    kindOf: () => 'antigravity-cli',
    stopAgents: (tool) => void log.push(`stop:${tool}`),
    runFn: async (_b, args) => (log.push(args.join(' ')), { code: 0, stdout: '', stderr: '' }),
    installer: { installCodex: async () => assert.fail('Codex 설치기를 부르면 안 된다') },
    agyInstaller: { installAgy: async ({ beforeReplace } = {}) => (beforeReplace?.(), { ok: true, bin: 'x', version: '1.6.1' }) },
    login: async ({ onUrl }) => (onUrl?.('https://accounts.google.com/o/oauth2/auth?x=1'), { code: 0 }),
    onFinish: (r) => finished.push(r),
  });
  assert.equal(tools.startInstall('unknown'), false);
  assert.equal(tools.startInstall('antigravity-cli'), true);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.match(finished[0].message, /Antigravity 1\.6\.1/);
  assert.equal(tools.startLogin('c').ok, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(tools.state().login.phase, 'done');
  assert.equal((await tools.logoutAgy('agy.exe')).ok, true);
  assert.equal((await tools.remove('agy')).ok, true);
  assert.deepEqual(log, ['stop:antigravity-cli', 'stop:antigravity-cli', 'logout', 'stop:antigravity-cli']);
  assert.ok(!fs.existsSync(path.join(root, 'agy')));
  assert.ok(fs.existsSync(path.join(root, 'npm')), 'Codex는 건드리지 않는다');
  assert.equal(isLoginUrl('https://accounts.google.com/o/oauth2/auth?x=1'), true);
  assert.equal(isLoginUrl('https://accounts.google.com.evil.example/'), false);
  assert.equal(isLoginUrl('https://sites.google.com/x'), false);
});
