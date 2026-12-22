// @ts-check
// 구독 계정의 사용량(한도 중 쓴 비율)을 각 공식 CLI에 물어보고, 설정 화면이 게이지로 보여 줄 값으로 만든다.
// 모델을 부르지 않는 조회라서 한도를 쓰지 않고, 앱은 로그인 토큰을 보지 않는다.
import { createAcpClient } from './acpClient.js';
import { cleanEnv, run, spawnCli } from './cli.js';

/** @typedef {{ label: string, percent: number, resetAt: number }} Limit  label: 기간("5시간" 등, 없으면 빈 문자열) / percent: 쓴 비율(0~100) / resetAt: 갱신 시각(ms, 모르면 NaN) */

/**
 * 설정 화면에 보여 줄 사용량. rows가 있으면 기간마다 게이지를 그리고, 없으면 note(이유)만 보여 준다.
 * @typedef {{ rows: { label: string, percent: number, reset: string }[], note: string }} Usage
 */

/** @type {Usage} */
export const USAGE_UNKNOWN = { rows: [], note: '확인하지 못했어요' };

/** @param {number} used */
const clamp = (used) => Math.max(0, Math.min(100, Math.round(used)));

/** @param {number} at @param {number} now */
function when(at, now) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const day = d.toDateString() === new Date(now).toDateString() ? '오늘' : `${d.getMonth() + 1}월 ${d.getDate()}일`;
  const min = d.getMinutes() ? ` ${d.getMinutes()}분` : '';
  return `${day} ${d.getHours()}시${min}에 갱신`;
}

/** @param {Limit[] | null} limits null이거나 비어 있으면 확인하지 못한 것 @param {number} [now] @returns {Usage} */
export function toUsage(limits, now = Date.now()) {
  if (!limits?.length) return USAGE_UNKNOWN;
  return { rows: limits.map((l) => ({ label: l.label || '한도', percent: l.percent, reset: when(l.resetAt, now) })), note: '' };
}

// ---- Codex: 공식 app-server의 account/rateLimits/read

/** @param {unknown} mins */
function windowLabel(mins) {
  if (typeof mins !== 'number' || !(mins > 0)) return '';
  if (mins === 10080) return '1주';
  if (mins < 60) return `${mins}분`;
  return mins < 1440 ? `${Math.round(mins / 60)}시간` : `${Math.round(mins / 1440)}일`;
}

/** @param {any} result account/rateLimits/read의 결과 @returns {Limit[] | null} */
export function parseCodexLimits(result) {
  const r = result?.rateLimits;
  const out = [r?.primary, r?.secondary]
    .filter((w) => typeof w?.usedPercent === 'number')
    .map((w) => ({ label: windowLabel(w.windowDurationMins), percent: clamp(w.usedPercent), resetAt: typeof w.resetsAt === 'number' ? w.resetsAt * 1000 : NaN }));
  return out.length ? out : null;
}

/** @param {string} bin @param {{ spawnFn?: typeof spawnCli, timeoutMs?: number }} [opts] @returns {Promise<Limit[] | null>} */
export async function readCodexLimits(bin, { spawnFn = spawnCli, timeoutMs = 15_000 } = {}) {
  const child = spawnFn(bin, ['app-server'], { env: cleanEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const c = createAcpClient({ child, onRequest: () => undefined, onUpdate: () => {}, onExit: () => {} });
  try {
    await c.call('initialize', { clientInfo: { name: 'aipet', title: 'AIPet', version: '1' } }, timeoutMs);
    c.notify('initialized', {});
    return parseCodexLimits(await c.call('account/rateLimits/read', {}, timeoutMs));
  } catch {
    return null; // 옛 버전이거나 인터넷이 안 된다
  } finally {
    c.close();
  }
}

// ---- Claude Code: /usage 명령의 구조화된 결과(usage_report). CLI 안에서 처리되어 모델을 부르지 않는다

/** /usage 결과에 usage_report가 붙기 시작한 버전 (Agent SDK 0.3.273) */
const CLAUDE_USAGE_SINCE = [2, 1, 273];

/** @param {string} text `claude --version`의 출력 */
export function claudeHasUsage(text) {
  const v = text.match(/(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
  if (!v) return false;
  const i = v.findIndex((n, k) => n !== CLAUDE_USAGE_SINCE[k]);
  return i < 0 || v[i] > CLAUDE_USAGE_SINCE[i];
}

/** @param {string} stdout stream-json 출력 @returns {Limit[] | null} */
export function parseClaudeLimits(stdout) {
  for (const line of stdout.split('\n')) {
    if (!line.includes('"usage_report"')) continue;
    /** @type {any} */
    let rows;
    try {
      rows = JSON.parse(line)?.usage_report?.rate_limits?.limits;
    } catch {
      continue;
    }
    if (!Array.isArray(rows)) continue;
    const out = rows
      .filter((r) => typeof r?.percent === 'number')
      .map((r) => {
        const model = r.scope?.model?.display_name;
        const label = r.kind === 'session' ? '5시간' : r.kind === 'weekly_all' ? '1주' : r.group === 'weekly' ? `1주(${typeof model === 'string' && model ? model : '일부 모델'})` : '';
        return { label, percent: clamp(r.percent), resetAt: Date.parse(r.resets_at ?? '') };
      });
    if (out.length) return out;
  }
  return null;
}

/** @param {string} bin @param {Record<string, string>} env @param {typeof run} [runFn] @returns {Promise<Usage | null>} 구독 계정이 아니면 null */
export async function readClaudeQuota(bin, env, runFn = run) {
  const [v, a] = await Promise.all([runFn(bin, ['--version'], 15_000, env), runFn(bin, ['auth', 'status'], 15_000, env)]);
  try {
    if (JSON.parse(a.stdout).authMethod !== 'claude.ai') return null; // API 키 등: 구독 한도가 없다
  } catch {
    return USAGE_UNKNOWN;
  }
  // 옛 버전은 /usage를 평범한 질문으로 보고 한도를 쓸 수 있으니 부르지 않는다
  if (!claudeHasUsage(v.stdout)) return { rows: [], note: `Claude Code를 ${CLAUDE_USAGE_SINCE.join('.')} 이상으로 업데이트하면 보여요` };
  const r = await runFn(bin, ['-p', '--output-format', 'stream-json', '--verbose', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '/usage'], 20_000, env);
  return toUsage(parseClaudeLimits(r.stdout));
}
