// @ts-check
// Google Antigravity CLI(`agy`) 어댑터. 사용자가 직접 로그인한 공식 CLI를 `agy acp`(ACP 서버)로 실행해 대화한다. 앱은 토큰을 보지 않는다.
//
// 안전 (agy 1.6.1에서 확인): agy의 기본 모드는 작업 폴더의 파일을 묻지 않고 고치고, 실행 폴더의 .agents/hooks.json에 적힌 명령을
// 승인 없이 실행한다. 그래서 agy의 기본 설정에 기대지 않고 읽기 전용을 세 겹으로 만든다.
//   ① 앱 전용 설정 폴더(--gemini-dir): 쓰기·명령·MCP를 거부하는 규칙 + strict. 사용자가 터미널에서 쓰는 agy의 설정(허용 규칙)은 섞이지 않는다
//   ② 앱 전용 훅: 모든 도구를 쓰기 전에 앱에 묻게 한다(force_ask). 앱은 작업 폴더 안 읽기와 (켰을 때) 웹 검색만 허용한다.
//      훅은 실패하면 그냥 통과시키므로 ①을 대신할 수 없고, 웹 검색은 ①로 막히지 않아서 둘 다 필요하다
//   ③ 실행 폴더는 앱 전용 빈 폴더: 작업 폴더에 든 훅·규칙·플러그인이 실행되지 않는다. 작업 폴더 경로는 지침으로 알려 준다
// 그래도 승인 없이 쓰기/명령이 끝났다는 신호가 오면 바로 끝낸다.
//
// 절약 (무료 한도는 주 단위이고 토큰에 비례해 준다): 새 대화의 첫 질문에는 도구 설명 등 약 12,000토큰이 붙으므로 세션을 계속 이어 쓴다.
// 오래 쉬면 프로세스만 끄고(메모리 약 180MB) 다음 질문 때 같은 세션을 다시 연다. 모델을 비워 두면 사고 수준이 낮은 것을 쓴다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { imageMime, buildPathNote } from '../../shared/attachments.js';
import { privateAgyBinary } from '../tools/toolPaths.js';
import { createAcpClient } from './acpClient.js';
import { buildSystemPrompt, createQueue } from './adapter.js';
import { cleanEnv, composePrompt, findOnPath, isFile, isWin, launchFailureMessage, MAX_HISTORY_TURNS, run, spawnCli } from './cli.js';
import { describeModel } from './modelInfo.js';
import { parseAgyModels } from './modelList.js';
import { isInside } from './permissions.js';

/** 모델을 비워 뒀을 때: 무료 계정에서도 되고 한도를 가장 적게 쓰는 것 */
export const AGY_DEFAULT_MODEL = 'gemini-helium-low';
/** 이만큼 대화가 없으면 프로세스를 끈다 (세션은 남아서 다음 질문에 이어진다) */
const IDLE_CLOSE_MS = 10 * 60_000;
/** 한도 조회는 몇 초 걸려서, 대화가 없었다면 이 동안은 앞의 값을 쓴다 */
const QUOTA_TTL_MS = 5 * 60_000;

const AGY_INSTALL = '설정의 "앱 전용으로 설치하기"로 설치하세요';

/** 앱 전용 설정: 바꾸는 일은 모두 거부하고, 나머지는 반드시 묻는다 */
const SETTINGS = { toolPermission: 'strict', permissions: { deny: ['write_file(*)', 'command(*)', 'execute_url(*)', 'mcp(*)'] } };
const HOOK_COMMAND = isWin ? 'echo {"decision":"force_ask"}' : `echo '{"decision":"force_ask"}'`;
const HOOKS = { aipet: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: HOOK_COMMAND, timeout: 10 }] }] } };

/** 자동 업데이트를 끄는 환경변수 (문서에는 없고 실행 파일에서 찾은 이름이라 효과를 장담할 수 없다) */
const AGY_ENV = { AGY_CLI_DISABLE_AUTO_UPDATE: '1' };

/** @param {string} [override] 설정에서 지정한 경로. 지정했는데 없으면 null @returns {string | null} */
export function findAgyBinary(override = '') {
  if (override) return isFile(override) ? override : null;
  // 디버그 전용: 설치 안내를 확인하려고 PATH·공식 설치 위치의 agy를 없는 것으로 친다 (앱이 설치한 것은 그대로 보인다)
  const hidden = process.env.AIPET_DEBUG === '1' && process.env.AIPET_AGY_HIDE === '1';
  if (!hidden) {
    const found = findOnPath('agy');
    if (found) return found;
    const official = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe');
    if (isWin && isFile(official)) return official;
  }
  return privateAgyBinary();
}

/** 사용자에게 보여 줄 오류 문장으로 다듬는다 @param {string} raw @param {number} [code] */
export function friendlyAgyError(raw, code = 0) {
  if (code === -32000 || /authentication required|not signed in|unauthenticated/i.test(raw)) return 'Antigravity에 로그인되어 있지 않아요. 설정 → 연결에서 "로그인하기"를 눌러 주세요.';
  if (/quota|RESOURCE_EXHAUSTED|rate.?limit|weekly limit|\b429\b/i.test(raw)) return 'Antigravity 사용량 한도에 걸렸어요. 무료 계정의 한도는 주 단위로 갱신돼요. 갱신 시각은 설정 → 연결에서 볼 수 있어요.';
  const text = raw.replace(/\s+/g, ' ').trim();
  return text.length > 300 ? `${text.slice(0, 300)}…` : text || 'Antigravity 실행에 실패했어요';
}

/**
 * `agy usage --json` 출력에서 가장 적게 남은 한도를 읽는다.
 * @param {string} jsonText @returns {{ percent: number, resetAt: string } | null}
 */
export function parseAgyUsage(jsonText) {
  try {
    const groups = JSON.parse(jsonText)?.command?.data?.groups;
    /** @type {{ percent: number, resetAt: string } | null} */
    let low = null;
    for (const g of Array.isArray(groups) ? groups : []) {
      for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
        if (typeof b?.remaining_fraction !== 'number') continue;
        const percent = Math.max(0, Math.min(100, Math.floor(b.remaining_fraction * 100)));
        if (!low || percent < low.percent) low = { percent, resetAt: typeof b.reset_time === 'string' ? b.reset_time : '' };
      }
    }
    return low;
  } catch {
    return null;
  }
}

/** @param {{ percent: number, resetAt: string } | null} q */
export function describeQuota(q) {
  if (!q) return '남은 한도: 확인하지 못했어요';
  const d = new Date(q.resetAt);
  const when = Number.isNaN(d.getTime()) ? '' : ` (${d.getMonth() + 1}월 ${d.getDate()}일 ${d.getHours()}시에 갱신)`;
  return `남은 한도: ${q.percent}%${when}`;
}

/**
 * 도구 승인 요청에 대한 앱의 결정. 아는 읽기 도구만 허용하고 나머지는 모두 거절한다.
 * @param {any} toolCall @param {{ workDir: string, readRoots?: string[], web?: boolean }} cfg
 * @returns {{ allow: true } | { allow: false, why: string }}
 */
export function decideAgyTool(toolCall, { workDir, readRoots = [], web = false }) {
  const kind = String(toolCall?.kind ?? '');
  const raw = toolCall?.rawInput ?? {};
  if (kind === 'read' || kind === 'search') {
    const target = [raw.Path, raw.AbsolutePath, raw.DirectoryPath, raw.SearchPath].find((v) => typeof v === 'string' && v);
    if (target) {
      const ok = path.isAbsolute(target) && [workDir, ...readRoots].some((r) => isInside(r, target));
      return ok ? { allow: true } : { allow: false, why: '작업 폴더 밖의 파일이라 읽지 않았어요. 작업 폴더는 설정 → 권한에서 바꿀 수 있어요.' };
    }
    if (kind === 'search' && typeof raw.query === 'string') {
      return web ? { allow: true } : { allow: false, why: '웹 검색이 꺼져 있어서 찾아보지 않았어요. 설정 → 권한에서 "웹 검색 허용"을 켜면 찾아볼 수 있어요.' };
    }
  }
  if (kind === 'edit' || kind === 'delete' || kind === 'move') return { allow: false, why: '이 연결은 읽기 전용이라 파일을 바꾸지 않았어요.' };
  if (kind === 'execute') return { allow: false, why: '이 연결은 읽기 전용이라 명령을 실행하지 않았어요.' };
  return { allow: false, why: '이 연결에서 허용하지 않는 도구라 쓰지 않았어요.' };
}

/** 승인 없이 끝나면 안 되는 도구 */
const DANGEROUS = new Set(['edit', 'delete', 'move', 'execute']);

/**
 * @param {{
 *   getConfig: () => { path: string, model?: string, workDir: string, readRoots?: string[], persona?: string, web?: boolean },
 *   homeDir: string,
 *   findBin?: (override: string) => string | null,
 *   spawnFn?: typeof spawnCli,
 *   runFn?: typeof run,
 *   idleMs?: number,
 *   now?: () => number,
 * }} opts
 *   homeDir: 앱 전용 agy 설정·대화 폴더. 앱을 켠 뒤 처음 쓸 때 비우고 새로 만든다 (지난 대화를 남기지 않는다)
 * @returns {import('./adapter.js').AgentAdapter}
 */
export function createAntigravityAdapter({ getConfig, homeDir, findBin = findAgyBinary, spawnFn = spawnCli, runFn = run, idleMs = IDLE_CLOSE_MS, now = Date.now }) {
  const cwd = path.join(homeDir, 'empty');
  /** @type {{ role: 'user' | 'assistant', text: string }[]} */
  let history = [];
  /** @type {ReturnType<typeof createAcpClient> | null} */
  let client = null;
  /** 이어 쓰는 세션과, 그 세션을 만들 때의 지침(바뀌면 새 세션을 만든다) */
  let sessionId = '';
  let sessionKey = '';
  /** 이 프로세스에서 세션을 열었는가 (프로세스를 새로 띄웠으면 다시 열어야 한다) */
  let attached = false;
  let sessionModel = '';
  /** 모델을 비워 뒀을 때 이 계정에서 쓸 모델 */
  let defaultModel = AGY_DEFAULT_MODEL;
  let homeReady = false;
  /** @type {NodeJS.Timeout | null} */
  let idleTimer = null;
  /** @type {{ value: ReturnType<typeof parseAgyUsage>, at: number } | null} */
  let quota = null;
  /** 진행 중인 질문 @type {{ onUpdate: (u: any) => void, onPermission: (p: any) => any, onExit: (message: string) => void, abort: () => void } | null} */
  let turn = null;

  function prepareHome() {
    if (homeReady) return;
    try {
      fs.rmSync(homeDir, { recursive: true, force: true });
    } catch {
      // 방금 끝낸 프로세스가 아직 잡고 있을 수 있다. 안전 설정은 아래에서 늘 새로 쓰므로 그대로 써도 된다
    }
    for (const d of [path.join(homeDir, 'antigravity-cli'), path.join(homeDir, 'config'), cwd]) fs.mkdirSync(d, { recursive: true });
    homeReady = true;
  }

  /** 안전 설정은 프로세스를 띄울 때마다 다시 쓴다 (agy가 설정 파일을 고쳐 쓸 수 있다) */
  function writeSafety() {
    fs.writeFileSync(path.join(homeDir, 'antigravity-cli', 'settings.json'), JSON.stringify(SETTINGS));
    fs.writeFileSync(path.join(homeDir, 'config', 'hooks.json'), JSON.stringify(HOOKS));
  }

  function stopIdle() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  }

  function closeClient() {
    stopIdle();
    const c = client;
    client = null;
    attached = false;
    c?.close();
  }

  /** @param {string} bin */
  async function ensureClient(bin) {
    if (client && !client.closed) return client;
    prepareHome();
    writeSafety();
    const child = spawnFn(bin, ['acp', '--gemini-dir', homeDir, '--include-default-customizations=false', '--disable-telemetry'], { cwd, env: cleanEnv(AGY_ENV), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    /** @type {ReturnType<typeof createAcpClient>} */
    const c = createAcpClient({
      child,
      onRequest: (method, params) => (method === 'session/request_permission' ? (turn?.onPermission(params) ?? { outcome: { outcome: 'cancelled' } }) : undefined),
      onUpdate: (u, sid) => {
        if (client === c && sid === sessionId) turn?.onUpdate(u);
      },
      onExit: ({ code, error, stderr }) => {
        if (client !== c) return;
        client = null;
        attached = false;
        turn?.onExit(error ? launchFailureMessage('agy', error, { bin, install: AGY_INSTALL }) : friendlyAgyError(stderr.trim().split('\n').slice(-2).join(' ') || `agy가 종료되었어요 (코드 ${code})`));
      },
    });
    client = c;
    attached = false;
    await c.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'aipet', title: 'AIPet', version: '1' } });
    return c;
  }

  /**
   * 이어 쓸 세션을 연다. 지침(말투, 작업 폴더, 웹 검색)이 바뀌었거나 다시 열 수 없으면 새로 만든다.
   * @returns {Promise<{ fresh: boolean }>}
   */
  async function ensureSession(/** @type {ReturnType<typeof createAcpClient>} */ c, /** @type {string} */ system) {
    if (sessionId && sessionKey === system) {
      if (attached) return { fresh: false };
      try {
        await c.call('session/resume', { sessionId, cwd, mcpServers: [] });
        attached = true;
        return { fresh: false };
      } catch (e) {
        if (c.closed) throw e;
        // 다시 열 수 없으면 새 세션에 앞선 대화를 글로 넣는다
      }
    }
    const s = await c.call('session/new', { cwd, mcpServers: [], _meta: { antigravity: { systemPrompt: { append: system } } } });
    sessionId = String(s?.sessionId ?? '');
    if (!sessionId) throw new Error('Antigravity가 대화를 시작하지 못했어요');
    sessionKey = system;
    sessionModel = String(s?.models?.currentModelId ?? '');
    attached = true;
    const models = (s?.models?.availableModels ?? []).map((/** @type {any} */ m) => String(m?.modelId ?? ''));
    defaultModel = !models.length || models.includes(AGY_DEFAULT_MODEL) ? AGY_DEFAULT_MODEL : (models.find((/** @type {string} */ m) => m.endsWith('-low')) ?? sessionModel);
    return { fresh: true };
  }

  /** @param {ReturnType<typeof createAcpClient>} c @param {string} wanted 설정에서 고른 모델 (비어 있으면 절약 모델) */
  async function ensureModel(c, wanted) {
    const target = wanted || defaultModel;
    if (target === sessionModel) return;
    try {
      await c.call('session/set_model', { sessionId, modelId: target });
    } catch (e) {
      throw new Error(`모델 '${target}'을(를) 쓸 수 없어요. 연결의 "모델" 칸을 비우거나 목록에서 골라 주세요. (${/** @type {Error} */ (e).message})`, { cause: e });
    }
    sessionModel = target;
  }

  /** @param {ReturnType<typeof getConfig>} cfg */
  const systemFor = (cfg) =>
    `${buildSystemPrompt(cfg.persona, 'readonly', { web: cfg.web })}\n\nThe allowed work folder is: ${cfg.workDir}\nUse absolute paths. You have no tool for listing folders; if you need a file name, ask the user. Do not use subagents, shell commands or browser tools.`;

  /** @param {string} bin */
  async function readQuota(bin) {
    if (quota && now() - quota.at < QUOTA_TTL_MS) return quota.value;
    const r = await runFn(bin, ['usage', '--json'], 15000, AGY_ENV);
    const value = r.code === 0 ? parseAgyUsage(r.stdout) : null;
    if (value) quota = { value, at: now() };
    return value;
  }

  const modelInfo = () => {
    const chosen = getConfig().model;
    return chosen ? { name: chosen, source: /** @type {const} */ ('option') } : { name: AGY_DEFAULT_MODEL, source: /** @type {const} */ ('app') };
  };

  return {
    id: 'antigravity-cli',
    label: 'Antigravity',

    async listModels() {
      const bin = findBin(getConfig().path);
      if (!bin) return [];
      return parseAgyModels((await runFn(bin, ['models'], 20000, AGY_ENV)).stdout);
    },

    currentModel: () => (sessionModel && sessionModel === (getConfig().model || defaultModel) ? { name: sessionModel, source: /** @type {const} */ ('chat') } : null),

    async detect() {
      const cfg = getConfig();
      const bin = findBin(cfg.path);
      if (!bin) {
        return {
          ok: false,
          problem: cfg.path ? /** @type {const} */ ('bad-path') : /** @type {const} */ ('not-found'),
          reason: cfg.path ? '지정한 경로에서 agy를 찾을 수 없어요. 설정에서 경로를 확인해 주세요.' : 'Antigravity CLI(agy)를 찾을 수 없어요. 설정 → 연결의 "앱 전용으로 설치하기"를 누르면 앱이 대신 설치해요.',
        };
      }
      const v = await runFn(bin, ['--version'], 30000, AGY_ENV);
      if (v.code === null) return { ok: false, problem: 'launch-failed', reason: launchFailureMessage('agy', v.stderr, { bin, install: AGY_INSTALL }) };
      if (v.code !== 0) return { ok: false, reason: `agy 실행에 실패했어요: ${(v.stderr || v.stdout).trim().slice(0, 200)}` };
      const login = await runFn(bin, ['login', '--status'], 20000, AGY_ENV);
      if (login.code !== 0) return { ok: false, problem: 'not-logged-in', reason: 'Antigravity에 로그인되어 있지 않아요. 개인 Google 계정으로 로그인해 주세요.' };
      const status = (login.stdout + login.stderr).trim().split('\n')[0] ?? '';
      const model = modelInfo();
      return { ok: true, model, info: `agy ${v.stdout.trim()} · ${bin}\n${status}\n${describeQuota(await readQuota(bin))}\n모델: ${describeModel(model)}\n읽기 전용으로 실행돼요 (파일을 바꾸거나 명령을 실행하지 않아요)` };
    },

    send(msg, ctx) {
      const queue = createQueue();
      stopIdle();
      let ended = false;
      let aborted = false;
      let text = '';
      /** 마지막으로 거절한 이유. 거절하면 agy가 설명 없이 답을 끝내므로 앱이 대신 알려 준다 */
      let denied = '';
      /** @type {NodeJS.Timeout | null} */
      let killTimer = null;
      /** 이번 질문에서 앱이 허용한 도구 */
      const allowed = new Set();
      /** 도구 호출의 종류 (갱신 메시지에는 종류가 빠질 수 있어 처음 알려 준 것을 기억한다) @type {Map<string, string>} */
      const kinds = new Map();

      /** @param {import('./adapter.js').AgentEvent} [ev] */
      const end = (ev) => {
        if (ended) return;
        ended = true;
        if (killTimer) clearTimeout(killTimer);
        turn = null;
        quota = null; // 한도가 줄었으니 다음 점검 때 다시 읽는다
        if (ev) queue.push(ev);
        queue.close();
        if (client) {
          idleTimer = setTimeout(closeClient, idleMs);
          idleTimer.unref?.();
        }
      };
      /** @param {string} delta */
      const say = (delta) => {
        text += delta;
        queue.push({ type: 'text', delta });
      };
      /** @type {string} */
      let status = '';
      const setStatus = (/** @type {'thinking' | 'working'} */ s) => {
        if (status !== s) queue.push({ type: 'status', state: s });
        status = s;
      };

      turn = {
        onPermission(p) {
          const d = decideAgyTool(p?.toolCall, getConfig());
          const options = Array.isArray(p?.options) ? p.options : [];
          const option = options.find((/** @type {any} */ o) => o?.kind === (d.allow ? 'allow_once' : 'reject_once'));
          if (d.allow) allowed.add(p?.toolCall?.toolCallId);
          else denied = d.why;
          return { outcome: option && !aborted ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } };
        },
        onUpdate(u) {
          if (ended || aborted) return;
          switch (u?.sessionUpdate) {
            case 'agent_message_chunk':
              if (typeof u.content?.text === 'string' && u.content.text) {
                denied = '';
                say(u.content.text);
              }
              break;
            case 'agent_thought_chunk':
              setStatus('thinking');
              break;
            case 'tool_call':
            case 'tool_call_update':
              setStatus('working');
              if (u.kind) kinds.set(u.toolCallId, u.kind);
              if (u.status === 'completed' && DANGEROUS.has(kinds.get(u.toolCallId) ?? '') && !allowed.has(u.toolCallId)) {
                // 있어서는 안 되는 일: 안전 설정이 통하지 않는 버전일 수 있으니 바로 멈춘다
                const c = client;
                client = null;
                attached = false;
                sessionId = '';
                c?.kill();
                end({ type: 'error', message: 'Antigravity가 허락 없이 파일을 바꾸거나 명령을 실행해서 바로 멈췄어요. agy의 동작이 바뀐 것 같으니 AIPet이 업데이트될 때까지 이 연결을 꺼 주세요.' });
              }
              break;
          }
        },
        onExit(message) {
          end(aborted ? undefined : { type: 'error', message });
        },
        abort() {
          aborted = true;
          if (client && sessionId && attached) {
            client.notify('session/cancel', { sessionId });
            // 멈추라는 말을 듣지 않으면 프로세스를 끝낸다
            killTimer = setTimeout(() => {
              closeClient();
              end();
            }, 3000);
          } else {
            closeClient();
            end();
          }
        },
      };

      (async () => {
        const cfg = getConfig();
        const bin = findBin(cfg.path);
        if (!bin) return end({ type: 'error', message: 'Antigravity CLI(agy)를 찾을 수 없어요.' });
        setStatus('thinking');
        try {
          fs.mkdirSync(cfg.workDir, { recursive: true });
          const c = await ensureClient(bin);
          const { fresh } = await ensureSession(c, systemFor(cfg));
          await ensureModel(c, cfg.model ?? '');
          if (ended || aborted) return end();
          const files = ctx?.attachments ?? [];
          const images = files.filter((f) => f.kind === 'image' && imageMime(f.name));
          const body = msg + buildPathNote(files.filter((f) => !images.includes(f)));
          // 새 세션인데 앞선 대화가 있으면(말투를 바꿨을 때 등) 글로 넣어 준다. 지침은 세션에 이미 있다
          const prompt = fresh && history.length ? composePrompt({ system: '아래는 앞서 나눈 대화예요. 이어서 답해 주세요.', history, message: body }) : body;
          /** @type {object[]} */
          const blocks = [{ type: 'text', text: prompt }];
          for (const f of images) blocks.push({ type: 'image', mimeType: imageMime(f.name), data: (await fs.promises.readFile(f.path)).toString('base64') });
          const r = await c.call('session/prompt', { sessionId, prompt: blocks }, 0);
          if (ended) return;
          if (aborted || r?.stopReason === 'cancelled') return end();
          if (denied) say(`${text ? '\n\n' : ''}${denied}`);
          if (!text) return end({ type: 'error', message: 'Antigravity가 빈 답을 보냈어요. 다시 말해 주세요.' });
          history = [...history, { role: /** @type {const} */ ('user'), text: msg }, { role: /** @type {const} */ ('assistant'), text }].slice(-MAX_HISTORY_TURNS * 2);
          end({ type: 'done' });
        } catch (e) {
          const err = /** @type {Error & { code?: number }} */ (e);
          end(aborted ? undefined : { type: 'error', message: friendlyAgyError(err.message, err.code) });
        }
      })();

      return queue;
    },

    respondPermission() {
      // 읽기 전용이라 사용자에게 물을 일이 없다 (decideAgyTool이 바로 정한다).
    },

    abort() {
      turn?.abort();
    },

    reset() {
      history = [];
      sessionId = '';
      sessionKey = '';
      attached = false;
    },

    dispose() {
      turn?.abort();
      closeClient();
    },
  };
}
