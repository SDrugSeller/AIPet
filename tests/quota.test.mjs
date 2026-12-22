// @ts-check
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createAgentHost } from '../src/main/agent/agentHost.js';
import { claudeHasUsage, parseClaudeLimits, parseCodexLimits, readClaudeQuota, readCodexLimits, toUsage, USAGE_UNKNOWN } from '../src/main/agent/quota.js';

const NOW = new Date(2026, 11, 22, 15, 0).getTime();
const at = (/** @type {number} */ d, /** @type {number} */ h, m = 0) => new Date(2026, 11, d, h, m).getTime();

test('화면에 보여 줄 값: 쓴 비율과 갱신 시각, 모르면 지어내지 않는다', () => {
  assert.deepEqual(toUsage([{ label: '5시간', percent: 47, resetAt: at(22, 16, 10) }, { label: '1주', percent: 79, resetAt: at(28, 7) }], NOW), {
    rows: [{ label: '5시간', percent: 47, reset: '오늘 16시 10분에 갱신' }, { label: '1주', percent: 79, reset: '12월 28일 7시에 갱신' }],
    note: '',
  });
  assert.deepEqual(toUsage([{ label: '', percent: 78, resetAt: NaN }], NOW).rows, [{ label: '한도', percent: 78, reset: '' }]);
  assert.equal(toUsage(null), USAGE_UNKNOWN);
  assert.equal(toUsage([]), USAGE_UNKNOWN);
});

const CODEX = { rateLimits: { primary: { usedPercent: 23, windowDurationMins: 300, resetsAt: 1799194554 }, secondary: { usedPercent: 60.5, windowDurationMins: 10080, resetsAt: null } } };

test('Codex: 쓴 비율을 읽고 기간 이름을 붙인다', () => {
  assert.deepEqual(parseCodexLimits(CODEX), [{ label: '5시간', percent: 23, resetAt: 1799194554000 }, { label: '1주', percent: 61, resetAt: NaN }]);
  assert.equal(parseCodexLimits({ rateLimits: { primary: { usedPercent: 120, windowDurationMins: 43200 }, secondary: null } })?.[0].percent, 100);
  assert.equal(parseCodexLimits({ rateLimits: { primary: { usedPercent: 1, windowDurationMins: 43200 } } })?.[0].label, '30일');
  assert.equal(parseCodexLimits({}), null);
  assert.equal(parseCodexLimits(null), null);
});

/** app-server를 흉내 낸다 @param {(method: string) => any} answer undefined면 오류로 답한다 */
function fakeServer(answer) {
  const seen = /** @type {string[]} */ ([]);
  const c = /** @type {any} */ (new EventEmitter());
  Object.assign(c, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, killed: false, kill() {} });
  c.stdin.on('finish', () => setImmediate(() => { c.exitCode = 0; c.emit('close', 0); }));
  c.stdin.setEncoding('utf8').on('data', (/** @type {string} */ d) => {
    for (const line of d.split('\n').filter(Boolean)) {
      const m = JSON.parse(line);
      seen.push(m.method);
      if (m.id === undefined) continue;
      const result = answer(m.method);
      c.stdout.write(`${JSON.stringify(result === undefined ? { id: m.id, error: { code: -32601, message: 'x' } } : { id: m.id, result })}\n`);
    }
  });
  return { spawnFn: /** @type {any} */ (() => c), seen, child: c };
}

test('Codex: app-server에 물어본 뒤 프로세스를 끝낸다. 지원하지 않는 버전이면 null', async () => {
  const ok = fakeServer((m) => (m === 'initialize' ? {} : CODEX));
  assert.equal((await readCodexLimits('codex', { spawnFn: ok.spawnFn }))?.length, 2);
  assert.deepEqual(ok.seen, ['initialize', 'initialized', 'account/rateLimits/read']);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ok.child.exitCode, 0);
  const old = fakeServer((m) => (m === 'initialize' ? {} : undefined));
  assert.equal(await readCodexLimits('codex', { spawnFn: old.spawnFn }), null);
});

const REPORT = [
  JSON.stringify({ type: 'system', subtype: 'init' }),
  JSON.stringify({ type: 'assistant', usage_report: { rate_limits: { limits: [
    { kind: 'session', group: 'session', percent: 53, resets_at: '2026-12-22T07:10:00+00:00' },
    { kind: 'weekly_all', group: 'weekly', percent: 21, resets_at: '2026-12-27T22:00:00+00:00' },
    { kind: 'weekly_scoped', group: 'weekly', percent: 100, resets_at: null, scope: { model: { display_name: 'Opus' } } },
  ] } } }),
].join('\n');

test('Claude Code: usage_report에서 기간별 한도를 읽는다', () => {
  assert.deepEqual(parseClaudeLimits(REPORT), [
    { label: '5시간', percent: 53, resetAt: Date.parse('2026-12-22T07:10:00Z') },
    { label: '1주', percent: 21, resetAt: Date.parse('2026-12-27T22:00:00Z') },
    { label: '1주(Opus)', percent: 100, resetAt: NaN },
  ]);
  assert.equal(parseClaudeLimits(JSON.stringify({ usage_report: { rate_limits: null } })), null);
  assert.equal(parseClaudeLimits('"usage_report" 깨진 줄'), null);
  assert.equal(parseClaudeLimits(''), null);
});

test('Claude Code: 구독이 아니거나 옛 버전이면 /usage를 부르지 않는다', async () => {
  assert.deepEqual(['2.1.273 (Claude Code)', '2.1.272', '2.2.0', '3.0.0', '1.9.999', 'x'].map(claudeHasUsage), [true, false, true, true, false, false]);
  const make = (/** @type {string} */ version, /** @type {string} */ auth) => {
    const ran = /** @type {string[][]} */ ([]);
    return { ran, run: async (/** @type {string} */ _b, /** @type {string[]} */ args) => (ran.push(args), { code: 0, stderr: '', stdout: args[0] === '--version' ? version : args[0] === 'auth' ? JSON.stringify({ authMethod: auth }) : REPORT }) };
  };
  const asked = (/** @type {string[][]} */ ran) => ran.some((a) => a.includes('/usage'));
  const ok = make('2.1.354', 'claude.ai');
  assert.deepEqual((await readClaudeQuota('claude', {}, ok.run))?.rows.map((r) => `${r.label} ${r.percent}`), ['5시간 53', '1주 21', '1주(Opus) 100']);
  assert.equal(asked(ok.ran), true);
  const key = make('2.1.354', 'api_key');
  assert.equal(await readClaudeQuota('claude', {}, key.run), null);
  const old = make('2.1.100', 'claude.ai');
  assert.match((await readClaudeQuota('claude', {}, old.run))?.note ?? '', /업데이트하면/);
  assert.equal(asked(key.ran) || asked(old.ran), false);
});

const HALF = { rows: [{ label: '1주', percent: 50, reset: '' }], note: '' };

test('호스트: 점검은 한도를 기다리지 않고, 읽은 한도는 쓸 수 있는 연결에만 보인다', async () => {
  let ok = true;
  /** @type {any} */
  const adapter = { id: 'a', label: 'a', detect: async () => ({ ok }), quota: async () => HALF, send: async function* () {}, respondPermission() {}, abort() {} };
  const host = createAgentHost({ adapters: [adapter], engine: { poke() {}, setHold() {}, setAgentAnim() {} }, broadcast() {} });
  await host.refresh();
  assert.equal(host.backends()[0].quota, null);
  await host.refreshQuota();
  assert.equal(host.backends()[0].quota, HALF);
  adapter.quota = async () => { throw new Error('x'); };
  await host.refreshQuota();
  assert.equal(host.backends()[0].quota, USAGE_UNKNOWN);
  ok = false;
  await host.refresh();
  assert.equal(host.backends()[0].quota, null);
});
