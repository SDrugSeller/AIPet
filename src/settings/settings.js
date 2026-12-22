// @ts-check
// 설정 창. 값이 바뀔 때마다 자동 저장한다. 화면에 표시되는 문자열은 모두 textContent/value로만 넣는다.

import { KIND_IDS, KINDS, MAX_CONNECTIONS } from '../shared/connections.js';
import { DOOR_PERCENT_DEFAULT, DOOR_PERCENT_MAX, DOOR_PERCENT_MIN, DOOR_PERCENT_SLIDER_MAX, doorFactor } from '../shared/skinDoor.js';
import { applyTuning, checkSheets, detectFrameSize } from '../shared/skinTuning.js';
import { SLEEP_AFTER_DEFAULT_SEC, wakeAwakeMs } from '../shared/sleep.js';

/** @type {any} */
const api = /** @type {any} */ (window).aipetSettings;

/** @type {any} */
let state = await api.get();

const $ = (/** @type {string} */ sel, /** @type {ParentNode} */ root = document) => /** @type {HTMLElement} */ (root.querySelector(sel));
const savedEl = $('#saved');
/** @type {NodeJS.Timeout | undefined} */
let savedTimer;

function flashSaved(/** @type {string} */ text = '저장됨') {
  savedEl.textContent = text;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => (savedEl.textContent = ''), 2400);
}

/** "a.b-c.d" 경로의 값을 읽는다 @param {any} obj @param {string} path */
const getPath = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);

/** "a.b.c" 경로와 값으로 중첩 패치 객체를 만든다 @param {string} path @param {any} value */
function toPatch(path, value) {
  const keys = path.split('.');
  /** @type {any} */
  const root = {};
  let cur = root;
  keys.forEach((k, i) => {
    cur[k] = i === keys.length - 1 ? value : {};
    cur = cur[k];
  });
  return root;
}

/** @param {any} patch */
async function save(patch) {
  const next = await api.set(patch);
  if (next) {
    state = next;
    render();
    flashSaved();
  }
}

/** 새 상태를 받아 화면을 갱신한다 @param {any} next */
function apply(next) {
  if (!next) return;
  state = next;
  render();
}

/** 이름 목록에서 쓸 옵션 요소 @param {string} value @param {string} text */
function option(value, text) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = text;
  return o;
}

// ---------------------------------------------------------------- 연결(캐릭터) 카드

/** 종류별 입력칸. type: bool 체크박스 / text 글 / dir 글+폴더 선택 / key API 키 */
const FIELDS = /** @type {Record<string, { key: string, type: 'bool' | 'text' | 'dir' | 'key', label: string, hint?: string, placeholder?: string }[]>} */ ({
  'claude-code': [
    { key: 'tools', type: 'bool', label: '파일·명령 도구 사용', hint: '(위험한 동작은 매번 허용 여부를 물어요)' },
    { key: 'model', type: 'text', label: '모델', hint: '(비우면 계정에 맞춰 Claude Code가 정해요. 목록에서 고르거나 직접 입력해요)', placeholder: '예: sonnet' },
    { key: 'path', type: 'text', label: 'claude 실행 파일 경로', hint: '(비우면 자동 탐지)', placeholder: '자동 탐지' },
    { key: 'configDir', type: 'dir', label: '계정 설정 폴더', hint: '(여러 계정을 쓰려면 캐릭터마다 다른 폴더를 정해요. 비우면 기본 로그인 계정)' },
  ],
  'codex-cli': [
    { key: 'path', type: 'text', label: 'codex 실행 파일 경로', hint: '(비우면 자동 탐지)', placeholder: '자동 탐지' },
    { key: 'model', type: 'text', label: '모델', hint: '(비우면 Codex 기본값. 목록에서 고르거나 직접 입력해요)', placeholder: '예: gpt-5-codex' },
  ],
  'antigravity-cli': [
    { key: 'path', type: 'text', label: 'agy 실행 파일 경로', hint: '(비우면 자동 탐지)', placeholder: '자동 탐지' },
    { key: 'model', type: 'text', label: '모델', hint: '(비우면 한도를 가장 적게 쓰는 모델. 목록에서 고르거나 직접 입력해요. High·XHigh는 한도가 더 빨리 줄어요)', placeholder: '예: gemini-helium-low' },
  ],
  'gemini-cli': [
    { key: 'path', type: 'text', label: 'gemini 실행 파일 경로', hint: '(비우면 자동 탐지)', placeholder: '자동 탐지' },
    { key: 'model', type: 'text', label: '모델', hint: '(비우면 Gemini 기본값. 자주 쓰는 모델을 고르거나 직접 입력해요)', placeholder: '예: gemini-2.5-pro' },
  ],
  'anthropic-api': [
    { key: 'model', type: 'text', label: '모델', hint: '(키가 확인되면 쓸 수 있는 모델이 목록에 나와요. 더 저렴한 모델: claude-sonnet-5-5, claude-haiku-5-5)', placeholder: 'claude-opus-5-5' },
    { key: 'key', type: 'key', label: 'API 키', hint: '(OS 보안 저장소에 암호화해 저장돼요)' },
    { key: 'baseUrl', type: 'text', label: 'API 주소', hint: '(프록시를 쓸 때만. 비우면 기본값)', placeholder: 'https://api.anthropic.com' },
  ],
  'openai-compat': [
    { key: 'baseUrl', type: 'text', label: '서버 주소', placeholder: 'http://127.0.0.1:11434/v1' },
    { key: 'model', type: 'text', label: '모델', hint: '(비우면 서버의 첫 모델. 서버에 있는 모델이 목록에 나와요)', placeholder: '예: llama3.2' },
    { key: 'key', type: 'key', label: 'API 키', hint: '(선택, OS 보안 저장소에 암호화해 저장돼요)' },
  ],
});

/** 종류별 안내 한 줄 */
const KIND_NOTE = /** @type {Record<string, string>} */ ({
  'claude-code': '파일 읽기/쓰기와 명령 실행까지 할 수 있어요 (쓰기·실행은 기본으로 말풍선에서 허용해야 해요. "권한" 탭에서 묻지 않고 허용하도록 바꿀 수 있어요).',
  'codex-cli': '기본은 읽기 전용이에요 (파일을 바꾸지 않아요). "권한" 탭에서 작업 폴더 안의 파일 수정·명령 실행을 허용할 수 있어요. 터미널에서 codex login으로 로그인해 두세요.',
  'antigravity-cli': '개인 Google 계정으로 Gemini를 써요. 무료 계정도 되지만 한도가 주 단위로 정해져 있어요. 읽기 전용이라 파일을 바꾸지 않아요. 대화 내용은 Google의 제품 개선과 학습에 쓰일 수 있고 사람이 볼 수도 있으니, 민감한 내용이나 회사 자료는 넣지 마세요.',
  'gemini-cli': '개인 Google 계정으로는 쓸 수 없어요(2026-06-18 종료). 개인 계정이라면 "Antigravity" 연결을 추가해 주세요. 유료 Gemini API 키(GEMINI_API_KEY)나 기업 라이선스가 있을 때만 쓰고, 읽기 전용(plan 모드)으로 실행돼요.',
  'anthropic-api': '대화만 해요 (도구 없음). 키를 확인하는 요청은 토큰을 쓰지 않아요.',
  'openai-compat': '대화만 해요 (도구 없음). Ollama, LM Studio, OpenRouter 등 OpenAI 호환 서버를 쓸 수 있어요.',
});

/**
 * 카드 하나가 가진 요소들. 구조(연결 목록/종류/스킨·말투 목록)가 같으면 카드를 다시 만들지 않고 값만 갱신해서,
 * 입력 중인 칸이 사라지지 않게 한다.
 * @typedef {{ root: HTMLElement, update: (conn: any) => void }} Card
 * @type {Map<string, Card>}
 */
const cards = new Map();
let cardsSig = '';

/** 연결 하나의 값을 바꿔 저장한다 @param {string} id @param {(c: any) => void} mutate */
function patchConnection(id, mutate) {
  const next = state.settings.connections.map((/** @type {any} */ c) => {
    if (c.id !== id) return c;
    const copy = structuredClone(c);
    mutate(copy);
    return copy;
  });
  return save({ connections: next });
}

/** 입력이 멈추면 저장하는 입력칸 @param {HTMLInputElement} input @param {(value: string) => void} onCommit */
function debounced(input, onCommit) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const commit = () => {
    clearTimeout(timer);
    onCommit(input.value.trim());
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(commit, 700);
  });
  input.addEventListener('change', commit);
}

/** @param {string} tag @param {string} [cls] @param {string} [text] */
function el(tag, cls = '', text = '') {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** 구독 계정의 사용량: 기간마다 "이름 · 가로 게이지 · % · 갱신 시각" 한 줄 @param {HTMLElement} root @param {{ rows: { label: string, percent: number, reset: string }[], note: string } | null} usage */
function renderUsage(root, usage) {
  if (!usage) return root.replaceChildren();
  const title = el('p', 'usage-title', usage.rows.length ? '사용량' : `사용량: ${usage.note}`);
  root.replaceChildren(
    title,
    ...usage.rows.map((r) => {
      const row = el('div', 'usage-row');
      const bar = el('div', `usage-bar${r.percent >= 90 ? ' full' : r.percent >= 80 ? ' high' : ''}`);
      for (const [k, v] of Object.entries({ role: 'meter', 'aria-label': `${r.label} 사용량`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(r.percent) })) bar.setAttribute(k, v);
      const fill = el('span');
      fill.style.width = `${r.percent}%`;
      bar.append(fill);
      row.append(el('span', 'usage-label', r.label), bar, el('span', 'usage-pct', `${r.percent}%`), el('span', 'usage-reset', r.reset));
      return row;
    }),
  );
}

/**
 * 원인 진단 결과를 보여 주는 상자. 결론 한 줄, 권장 행동 버튼, 자세한 내용(복사 가능).
 * @param {string} id 진단할 연결 id (탭에서는 고른 연결로 바뀐다)
 */
function buildDiagView(id) {
  const root = el('div', 'diag-box');
  root.hidden = true;
  const head = el('p', 'diag-head');
  const advice = el('p', 'muted');
  const actions = el('div', 'inline');
  const details = /** @type {HTMLDetailsElement} */ (el('details', 'diag-details'));
  details.append(el('summary', '', '자세한 내용 (복사해서 보낼 수 있어요)'));
  const pre = el('pre', 'info');
  const copy = el('button', '', '복사');
  copy.type = 'button';
  details.append(pre, copy);
  root.append(head, advice, actions, details);
  let text = '';
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      flashSaved('진단 내용을 복사했어요');
    } catch {
      flashSaved('복사하지 못했어요. 자세한 내용을 직접 선택해서 복사해 주세요');
    }
  });

  /** @param {string} label @param {() => void | Promise<void>} fn */
  const action = (label, fn) => {
    const b = el('button', 'primary', label);
    b.type = 'button';
    b.addEventListener('click', fn);
    actions.append(b);
  };

  return {
    root,
    /** 진단을 실행하고 결과를 보여 준다 @param {HTMLButtonElement} [btn] 실행 중에 잠글 버튼 @param {string} [connId] */
    async run(btn, connId = id) {
      if (btn) btn.disabled = true;
      flashSaved('진단하는 중… (인터넷 접속까지 확인해서 몇 초 걸려요)');
      const r = await api.diagnose(connId);
      if (btn) btn.disabled = false;
      if (!r) return flashSaved('이 연결은 진단할 외부 프로그램이 없어요');
      flashSaved('진단했어요');
      root.hidden = false;
      root.className = `diag-box diag-${r.level}`;
      head.textContent = r.headline;
      advice.textContent = r.advice;
      text = r.text;
      pre.textContent = r.text;
      actions.replaceChildren();
      if (r.recommend === 'install') {
        action('앱 전용으로 설치하기', async () => {
          const kind = state.settings.connections.find((/** @type {any} */ c) => c.id === connId)?.kind;
          const s = await api.toolsInstall(kind);
          if (s) apply(s.state);
        });
      } else if (r.recommend === 'login') {
        action('로그인하기', async () => {
          const s = await api.toolsLogin(connId);
          if (s?.state) apply(s.state);
          if (s && !s.ok) flashSaved(s.reason ?? '로그인을 시작하지 못했어요');
        });
      } else if (r.recommend === 'clear-path') {
        action('실행 파일 경로 비우기', async () => {
          await patchConnection(connId, (c) => (c.options.path = ''));
          apply(await api.recheck(connId));
        });
      }
    },
  };
}

// ---------------------------------------------------------------- "도구 설치" 탭

/** 마지막으로 읽은 앱 전용 설치본 정보 @type {any} */
let toolsInfo = null;
/** 설치 진행 상태가 바뀌었는지 보려는 표시 (끝났을 때 정보를 다시 읽는다) */
let toolsPhaseSig = '';

async function refreshToolsInfo() {
  toolsInfo = await api.toolsInfo();
  renderToolsTab();
}

/**
 * 앱이 대신 설치해 주는 도구의 카드 하나.
 * @param {{ tool: string, name: string, info: 'codex' | 'agy', scope: 'codex' | 'agy', removeText: string, note: string, extra: (row: HTMLElement) => HTMLElement }} spec
 *   extra: 이 도구에만 있는 버튼을 만들어 돌려준다
 */
function buildToolCard(spec) {
  const box = $('#toolsBox');
  const card = el('article', 'card');
  const title = el('header');
  title.append(el('strong', '', spec.name));
  const badge = el('span', 'badge');
  title.append(badge);
  const lines = el('pre', 'info');
  const note = el('p', 'muted');
  const bar = /** @type {HTMLProgressElement} */ (el('progress'));
  bar.max = 100;
  const status = el('p', 'muted setup-status');
  const row = el('div', 'inline');
  const installBtn = el('button', 'primary', '설치하기');
  installBtn.type = 'button';
  const cancelBtn = el('button', '', '취소');
  cancelBtn.type = 'button';
  const removeBtn = el('button', '', `${spec.name} 삭제`);
  removeBtn.type = 'button';
  row.append(installBtn, cancelBtn, removeBtn);
  const extraBtn = spec.extra(row);
  card.append(title, lines, bar, status, row, note);
  box.append(card);

  installBtn.addEventListener('click', async () => {
    const installed = !!toolsInfo?.[spec.info]?.installed;
    if (installed && !window.confirm(`앱 전용 ${spec.name}를 지우고 새로 설치할까요? (로그인 정보는 그대로예요)`)) return;
    const r = installed ? await api.toolsReinstall(spec.tool) : await api.toolsInstall(spec.tool);
    if (r) apply(r.state);
    if (r && !r.started) flashSaved('지금은 다른 작업을 하는 중이에요');
  });
  cancelBtn.addEventListener('click', () => api.toolsCancel());
  removeBtn.addEventListener('click', () => removeTool(spec.scope, spec.removeText));
  note.textContent = spec.note;

  /** 상태를 화면에 반영한다 @param {string[]} infoLines @param {boolean} extraShown */
  function update(infoLines, extraShown) {
    const t = state.tools ?? { install: { phase: 'idle' }, login: { phase: 'idle' } };
    const mine = t.install.tool === spec.tool;
    const busy = t.install.phase === 'running';
    const installing = busy && mine;
    const it = toolsInfo?.[spec.info];
    badge.textContent = installing ? '설치 중…' : !toolsInfo ? '확인 중…' : it?.installed ? (it.runnable ? '설치됨' : '설치됨(실행 안 됨)') : '설치 안 됨';
    badge.className = `badge ${installing || !toolsInfo ? '' : it?.installed && it.runnable ? 'ok' : it?.installed ? 'bad' : ''}`;
    lines.textContent = infoLines.join('\n');
    bar.hidden = !installing;
    if (installing && t.install.percent !== null) bar.value = t.install.percent;
    else bar.removeAttribute('value');
    status.textContent = installing ? t.install.message : mine && t.install.phase === 'error' ? `설치하지 못했어요: ${t.install.reason}` : mine && t.install.phase === 'done' ? t.install.message : '';
    installBtn.hidden = busy;
    installBtn.textContent = it?.installed ? '새로 설치 (지우고 다시 설치)' : '설치하기';
    cancelBtn.hidden = !installing;
    removeBtn.hidden = busy || !it?.installed;
    extraBtn.hidden = busy || !extraShown;
  }
  return { update };
}

/** 물어본 뒤 앱 전용 설치본을 지운다 @param {'codex' | 'all' | 'agy'} scope @param {string} msg */
async function removeTool(scope, msg) {
  if (!window.confirm(msg)) return;
  const r = await api.toolsRemove(scope);
  if (!r) return;
  apply(r.state);
  flashSaved(r.result.ok ? '지웠어요' : r.result.reason);
  await refreshToolsInfo();
}

const codexToolCard = buildToolCard({
  tool: 'codex-cli',
  name: 'Codex',
  info: 'codex',
  scope: 'codex',
  removeText: '앱 전용으로 설치한 Codex를 삭제할까요?\n(전용 Node.js와 로그인 정보는 그대로 남아요)',
  note: '공식 사이트(nodejs.org)에서 받은 Node.js로 앱 전용 폴더에 설치해요. 관리자 권한이 필요 없고, 지워도 로그인 정보는 남아요. 앱 전용 설치본은 터미널의 codex 명령과는 별개예요.',
  extra(row) {
    const b = el('button', '', '전용 Node.js까지 모두 지우기');
    b.type = 'button';
    b.addEventListener('click', () => removeTool('all', '앱 전용 폴더의 Codex와 전용 Node.js를 모두 지울까요?\n(로그인 정보는 지우지 않아요. 나중에 다시 설치할 수 있어요)'));
    row.append(b);
    return b;
  },
});

const agyToolCard = buildToolCard({
  tool: 'antigravity-cli',
  name: 'Antigravity',
  info: 'agy',
  scope: 'agy',
  removeText: '앱 전용으로 설치한 Antigravity를 삭제할까요?\n(로그인은 Windows에 저장돼 있어서 그대로 남아요. 로그인까지 지우려면 먼저 "로그아웃"을 눌러 주세요)',
  note: 'Google의 공식 저장소에서 실행 파일 하나(약 310MB)를 받아 해시와 Google 서명을 확인하고 앱 전용 폴더에 둬요. 관리자 권한이 필요 없고 PATH도 바꾸지 않아요. 새 버전은 "새로 설치"로 받아요.',
  extra(row) {
    const b = el('button', '', '로그아웃');
    b.type = 'button';
    b.addEventListener('click', async () => {
      if (!window.confirm('이 PC의 Antigravity에서 로그아웃할까요?\n터미널에서 쓰는 agy도 같은 로그인을 써서 함께 로그아웃돼요.')) return;
      const r = await api.toolsLogout();
      if (!r) return;
      apply(r.state);
      flashSaved(r.result.ok ? '로그아웃했어요' : r.result.reason);
    });
    row.append(b);
    return b;
  },
});

const toolsDiag = buildDiagView('');

function renderToolsTab() {
  const t = state.tools ?? { install: { phase: 'idle' }, login: { phase: 'idle' } };
  const installing = t.install.phase === 'running';
  const info = toolsInfo;
  const mb = (/** @type {number} */ n) => `${n.toLocaleString('en-US')}MB`;
  const line = (/** @type {string} */ name, /** @type {any} */ x) => (x.installed ? `${name}: ${x.version || '실행하지 못했어요'} · ${mb(x.sizeMb)}` : `${name}: 앱 전용으로 설치된 것이 없어요`);
  codexToolCard.update(
    info ? [line('Codex', info.codex), `전용 Node.js: ${info.node.installed ? `${info.node.version || '?'} · ${mb(info.node.sizeMb)}` : '없음'}`, `설치 위치: ${info.dir} (합계 ${mb(info.totalMb)})`] : [],
    !!(info?.node?.installed || info?.codex?.installed),
  );
  // 로그아웃은 로그인된 연결이 있을 때 보여 준다 (앱 전용이 아니라 따로 설치한 agy일 수도 있다)
  const signedIn = state.settings.connections.some((/** @type {any} */ c) => c.kind === 'antigravity-cli' && state.statuses[c.id]?.available);
  agyToolCard.update(info ? [line('Antigravity', info.agy)] : [], signedIn);

  // 진단할 연결 목록
  const sel = /** @type {HTMLSelectElement} */ ($('#toolsDiagConn'));
  const cliConns = state.settings.connections.filter((/** @type {any} */ c) => ['codex-cli', 'claude-code', 'antigravity-cli', 'gemini-cli'].includes(c.kind));
  const sig = cliConns.map((/** @type {any} */ c) => c.id).join('|');
  if (sel.dataset.sig !== sig) {
    sel.dataset.sig = sig;
    sel.replaceChildren(...cliConns.map((/** @type {any} */ c) => option(c.id, `${c.name} (${KINDS[/** @type {keyof typeof KINDS} */ (c.kind)].label})`)));
  }
  $('#toolsDiagBtn').toggleAttribute('disabled', !cliConns.length);

  // 설치/삭제가 끝났으면 정보를 다시 읽는다
  const phase = `${t.install.phase}:${t.install.tool}`;
  if (phase !== toolsPhaseSig) {
    const was = toolsPhaseSig;
    toolsPhaseSig = phase;
    if (was && !installing) void refreshToolsInfo();
  }
}

$('#toolsDiagOut').append(toolsDiag.root);
$('#toolsDiagBtn').addEventListener('click', () => {
  const sel = /** @type {HTMLSelectElement} */ ($('#toolsDiagConn'));
  if (sel.value) void toolsDiag.run(/** @type {HTMLButtonElement} */ ($('#toolsDiagBtn')), sel.value);
});

/** 연결 카드에서 앱이 설치와 로그인을 도와 주는 종류 */
const SETUP = /** @type {Record<string, { name: string, items: string[], login: string }>} */ ({
  'codex-cli': {
    name: 'Codex',
    items: [
      '공식 사이트(nodejs.org)에서 Node.js를 받아(약 40MB, 공식 해시로 확인) 아래 폴더에 풀어요.',
      '그 안에서 Codex(npm 패키지 @openai/codex, 약 500MB)를 설치해요.',
      '로그인은 Codex 데스크톱 앱과 같은 계정 정보를 써서, 이미 로그인했다면 다시 할 필요가 없어요.',
    ],
    login: 'Codex에 로그인이 필요해요. 버튼을 누르면 브라우저가 열려요.',
  },
  'antigravity-cli': {
    name: 'Antigravity',
    items: [
      'Google의 공식 저장소에서 실행 파일 하나(agy.exe, 약 310MB)를 받아 아래 폴더에 둬요. 공식 해시와 Google 서명을 확인해요.',
      '로그인 정보는 Antigravity가 Windows에 직접 저장하고, AIPet은 보지 않아요.',
    ],
    login: 'Antigravity에 로그인이 필요해요. 버튼을 누르면 브라우저가 열려요. 개인 Google 계정으로 로그인해 주세요(회사·학교 계정은 무료로 쓸 수 없어요).',
  },
});

/**
 * 연결 카드의 "설치하기 / 로그인하기" 상자. 상태에 따라 필요한 것만 보여 준다.
 *  - 프로그램을 못 찾았다/실행하지 못했다 → 앱 전용으로 설치하기 (무엇을 어디에 설치하는지 펼쳐 볼 수 있다)
 *  - 설치 중 → 진행 상황과 취소
 *  - 로그인이 필요하다 → 로그인하기 (공식 CLI가 브라우저를 연다. 앱은 토큰을 보지 않는다)
 * @param {string} id 연결 id @param {string} tool 연결 종류
 */
function buildSetupBox(id, tool) {
  const spec = SETUP[tool];
  const root = el('div', 'setup-box');
  root.hidden = true;
  const title = el('p', 'setup-title');
  const details = /** @type {HTMLDetailsElement} */ (el('details', 'setup-details'));
  details.append(el('summary', '', '무엇을 설치하나요?'));
  const list = el('ul');
  const where = el('li');
  list.append(
    ...spec.items.map((x) => el('li', '', x)),
    where,
    el('li', '', '관리자 권한이 필요 없고 이 PC의 설정(PATH 등)은 바꾸지 않아요. 지우려면 "도구 설치" 탭에서 삭제하면 돼요.'),
  );
  details.append(list);
  const bar = /** @type {HTMLProgressElement} */ (el('progress'));
  bar.max = 100;
  const status = el('p', 'muted setup-status');
  const buttons = el('div', 'inline');
  const installBtn = el('button', 'primary', '앱 전용으로 설치하기');
  installBtn.type = 'button';
  installBtn.addEventListener('click', async () => {
    const r = await api.toolsInstall(tool);
    if (r) apply(r.state);
    if (r && !r.started) flashSaved('지금은 다른 작업을 하는 중이에요');
  });
  const cancelBtn = el('button', '', '취소');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', () => api.toolsCancel());
  const loginBtn = el('button', 'primary', '로그인하기');
  loginBtn.type = 'button';
  loginBtn.addEventListener('click', async () => {
    const r = await api.toolsLogin(id);
    if (r?.state) apply(r.state);
    if (r && !r.ok) flashSaved(r.reason ?? '로그인을 시작하지 못했어요');
  });
  const cancelLoginBtn = el('button', '', '로그인 취소');
  cancelLoginBtn.type = 'button';
  cancelLoginBtn.addEventListener('click', () => api.toolsCancelLogin());
  const urlBtn = el('button', '', '브라우저가 안 열렸다면 여기를 눌러요');
  urlBtn.type = 'button';
  urlBtn.addEventListener('click', () => state.tools?.login?.url && api.toolsOpenLoginUrl(state.tools.login.url));
  buttons.append(installBtn, cancelBtn, loginBtn, cancelLoginBtn, urlBtn);
  root.append(title, details, bar, status, buttons);

  /** @param {any} c */
  function update(c) {
    const st = state.statuses[c.id];
    const t = state.tools ?? { install: { phase: 'idle' }, login: { phase: 'idle' } };
    const installing = t.install.phase === 'running' && t.install.tool === tool;
    const loggingIn = t.login.phase === 'running' && t.login.connId === id;
    const unavailable = c.enabled && !!st?.checked && !st.available;
    const missing = unavailable && (st.problem === 'not-found' || st.problem === 'launch-failed' || st.problem === 'bad-path');
    // 실행 파일 경로를 직접 적어 둔 채로 막혔거나 없다면, 설치할 때 그 경로를 비워 새로 설치한 것을 쓰게 한다
    const clearsPath = missing && !!c.options?.path && st.problem !== 'not-found';
    const needLogin = unavailable && st.problem === 'not-logged-in';
    const installFailed = t.install.phase === 'error' && t.install.tool === tool;
    const loginFailed = t.login.phase === 'error' && t.login.connId === id;
    const show = installing || loggingIn || missing || needLogin || installFailed || loginFailed;
    root.hidden = !show;
    if (!show) return;

    where.textContent = `설치 위치: ${state.defaults.toolsDir}`;
    title.textContent = installing
      ? '설치하는 중이에요. 이 창을 닫아도 계속돼요.'
      : loggingIn
        ? '브라우저에서 로그인해 주세요.'
        : installFailed
          ? '설치하지 못했어요.'
          : loginFailed
            ? '로그인하지 못했어요.'
            : needLogin
              ? spec.login
              : st.problem === 'launch-failed'
                ? `${spec.name}를 실행하지 못했어요. Windows가 막은 것 같아요. 앱 전용 폴더에 새로 설치해 볼까요?`
                : st.problem === 'bad-path'
                  ? `지정한 경로에서 ${spec.name}를 찾지 못했어요. 경로를 비우고 앱이 대신 설치해 드릴까요?`
                  : `${spec.name}를 찾지 못했어요. 앱이 대신 설치해 드릴까요?`;
    bar.hidden = !installing;
    if (installing && t.install.percent !== null) bar.value = t.install.percent;
    else bar.removeAttribute('value'); // 진행률을 모를 때는 계속 움직이는 막대
    status.textContent = installing ? t.install.message : loggingIn ? t.login.message : installFailed ? t.install.reason : loginFailed ? t.login.message : '';
    details.hidden = installing || loggingIn || needLogin;
    installBtn.hidden = installing || loggingIn || needLogin || (!missing && !installFailed);
    installBtn.textContent = installFailed ? '다시 시도' : clearsPath ? '경로를 비우고 앱 전용으로 설치하기' : '앱 전용으로 설치하기';
    cancelBtn.hidden = !installing;
    loginBtn.hidden = loggingIn || installing || !(needLogin || loginFailed);
    cancelLoginBtn.hidden = !loggingIn;
    urlBtn.hidden = !(loggingIn && t.login.url);
  }

  return { root, update };
}

/** @param {any} conn 처음 보는 연결 @returns {Card} */
function buildCard(conn) {
  const id = conn.id;
  const kind = KINDS[/** @type {keyof typeof KINDS} */ (conn.kind)];
  const root = el('article', 'card');
  root.dataset.conn = id;

  // 머리: 이름, 종류, 상태, 켜기/삭제
  const head = el('header');
  const nameInput = /** @type {HTMLInputElement} */ (el('input', 'conn-name'));
  nameInput.type = 'text';
  nameInput.maxLength = 40;
  nameInput.setAttribute('aria-label', '캐릭터 이름');
  debounced(nameInput, (v) => v && patchConnection(id, (c) => (c.name = v)));
  const kindLabel = el('span', 'kind', kind.label);
  const badge = el('span', 'badge');
  head.append(nameInput, kindLabel, badge);
  root.append(head);

  const info = el('pre', 'info');
  const modelLine = el('p', 'model-line');
  const reason = el('p', 'reason');
  const usage = el('div', 'usage');
  root.append(info, modelLine, usage, reason);
  // 못 찾았을 때 앱이 대신 설치해 주고, 로그인도 도와 주는 상자 (Codex, Antigravity)
  const setup = conn.kind in SETUP ? buildSetupBox(id, conn.kind) : null;
  if (setup) root.append(setup.root);

  // 켜기 + 삭제
  const row = el('div', 'inline spread');
  const enabledLabel = el('label', 'row');
  const enabled = /** @type {HTMLInputElement} */ (el('input'));
  enabled.type = 'checkbox';
  enabled.addEventListener('change', () => patchConnection(id, (c) => (c.enabled = enabled.checked)));
  enabledLabel.append(enabled, document.createTextNode(' 캐릭터로 화면에 띄우기'));
  const removeBtn = el('button', '', '삭제');
  removeBtn.type = 'button';
  removeBtn.addEventListener('click', async () => {
    if (!window.confirm(`'${conn.name}' 연결을 삭제할까요? 저장된 API 키도 함께 지워져요.`)) return;
    apply(await api.removeConnection(id));
    flashSaved('삭제했어요');
  });
  row.append(enabledLabel, removeBtn);
  root.append(row);

  // 스킨 + 말투
  const pair = el('div', 'grid2');
  const skinLabel = el('label', 'field', '스킨');
  const skinSel = /** @type {HTMLSelectElement} */ (el('select'));
  skinSel.addEventListener('change', () => patchConnection(id, (c) => (c.skin = skinSel.value)));
  skinLabel.append(skinSel);
  const personaLabel = el('label', 'field', '말투');
  const personaSel = /** @type {HTMLSelectElement} */ (el('select'));
  personaSel.addEventListener('change', () => patchConnection(id, (c) => (c.persona = personaSel.value)));
  personaLabel.append(personaSel);
  pair.append(skinLabel, personaLabel);
  root.append(pair);

  // 종류별 입력칸
  /** @type {Record<string, HTMLInputElement>} */
  const inputs = {};
  let keyStatus = /** @type {HTMLElement | null} */ (null);
  /** "모델" 칸의 콤보박스 목록 (고를 수 있는 모델) */
  let modelDatalist = /** @type {HTMLDataListElement | null} */ (null);
  let modelsKey = '';
  for (const f of FIELDS[conn.kind] ?? []) {
    if (f.type === 'bool') {
      const lab = el('label', 'row');
      const cb = /** @type {HTMLInputElement} */ (el('input'));
      cb.type = 'checkbox';
      cb.addEventListener('change', () => patchConnection(id, (c) => (c.options[f.key] = cb.checked)));
      lab.append(cb, document.createTextNode(` ${f.label} `));
      if (f.hint) lab.append(el('span', 'muted', f.hint));
      root.append(lab);
      inputs[f.key] = cb;
    } else if (f.type === 'key') {
      const box = el('div', 'field', `${f.label} `);
      if (f.hint) box.append(el('span', 'muted', f.hint));
      const inline = el('div', 'inline');
      const key = /** @type {HTMLInputElement} */ (el('input'));
      key.type = 'password';
      key.placeholder = '입력 후 저장';
      key.autocomplete = 'off';
      key.spellcheck = false;
      const save1 = el('button', '', '저장');
      save1.type = 'button';
      save1.addEventListener('click', async () => {
        if (!key.value) return;
        const r = await api.setSecret(id, key.value);
        key.value = '';
        if (r) {
          apply(r.state);
          flashSaved(r.result.ok ? '키를 저장했어요' : r.result.reason);
        }
      });
      const del1 = el('button', '', '삭제');
      del1.type = 'button';
      del1.addEventListener('click', async () => {
        const r = await api.setSecret(id, null);
        if (r) {
          apply(r.state);
          flashSaved('키를 삭제했어요');
        }
      });
      inline.append(key, save1, del1);
      keyStatus = el('span', 'muted');
      box.append(inline, keyStatus);
      root.append(box);
    } else {
      const lab = el('label', 'field', `${f.label} `);
      if (f.hint) lab.append(el('span', 'muted', f.hint));
      const input = /** @type {HTMLInputElement} */ (el('input'));
      input.type = 'text';
      input.spellcheck = false;
      if (f.placeholder) input.placeholder = f.placeholder;
      debounced(input, (v) => patchConnection(id, (c) => (c.options[f.key] = v)));
      inputs[f.key] = input;
      if (f.key === 'model') {
        // 직접 입력도 되고, 아래로 펼치면 고를 수 있는 모델이 나오는 콤보박스
        modelDatalist = /** @type {HTMLDataListElement} */ (el('datalist'));
        modelDatalist.id = `models-${id}`;
        input.setAttribute('list', modelDatalist.id);
        input.autocomplete = 'off';
        lab.append(modelDatalist);
      }
      if (f.type === 'dir') {
        const inline = el('div', 'inline');
        inline.append(input);
        const pick = el('button', '', '선택…');
        pick.type = 'button';
        pick.addEventListener('click', async () => {
          const dir = await api.pickDir();
          if (dir) patchConnection(id, (c) => (c.options[f.key] = dir));
        });
        const auto = el('button', '', '자동 지정');
        auto.type = 'button';
        auto.title = '이 캐릭터 전용 폴더를 앱 데이터 아래에 정해요';
        auto.addEventListener('click', () => {
          const sep = state.defaults.accountDir.includes('\\') ? '\\' : '/';
          patchConnection(id, (c) => (c.options[f.key] = `${state.defaults.accountDir}${sep}${id}`));
        });
        inline.append(pick, auto);
        lab.append(inline);
      } else {
        lab.append(input);
      }
      root.append(lab);
    }
  }

  // Claude Code: 계정 로그인 도움 + 다시 확인
  const tools = el('div', 'inline');
  if (conn.kind === 'claude-code') {
    const login = el('button', '', '로그인 명령 복사');
    login.type = 'button';
    login.title = '이 캐릭터의 계정 설정 폴더로 claude를 실행하는 PowerShell 명령을 복사해요';
    login.addEventListener('click', async () => {
      const r = await api.loginCommand(id);
      if (!r?.ok) return flashSaved(r?.reason ?? '명령을 만들지 못했어요');
      try {
        await navigator.clipboard.writeText(r.command);
        flashSaved('복사했어요. PowerShell에 붙여 넣어 로그인한 뒤 "다시 확인"을 눌러 주세요');
      } catch {
        flashSaved(`복사하지 못했어요. 직접 입력해 주세요: ${r.command}`);
      }
    });
    tools.append(login);
  }
  const diag = ['codex-cli', 'claude-code', 'antigravity-cli', 'gemini-cli'].includes(conn.kind) ? buildDiagView(id) : null;
  if (diag) {
    const diagBtn = el('button', '', '원인 진단');
    diagBtn.type = 'button';
    diagBtn.title = '어디서 막히는지 실제로 실행해 보고 인터넷 접속까지 확인해요';
    diagBtn.addEventListener('click', () => diag.run(diagBtn));
    tools.append(diagBtn);
  }
  const recheck = el('button', '', '다시 확인');
  recheck.type = 'button';
  recheck.addEventListener('click', async () => {
    flashSaved('확인 중…');
    apply(await api.recheck(id));
    flashSaved('확인했어요');
  });
  tools.append(recheck);
  root.append(tools);
  if (diag) root.append(diag.root);
  root.append(el('p', 'muted', KIND_NOTE[conn.kind] ?? ''));

  /** 현재 값을 화면에 반영 (입력 중인 칸은 건드리지 않는다) @param {any} c */
  function update(c) {
    const active = document.activeElement;
    if (active !== nameInput) nameInput.value = c.name;
    enabled.checked = c.enabled;
    for (const [key, input] of Object.entries(inputs)) {
      if (input.type === 'checkbox') input.checked = c.options[key] !== false;
      else if (active !== input) input.value = String(c.options[key] ?? '');
    }
    // 스킨/말투 목록
    fillSelect(skinSel, state.skins.map(skinOption), c.skin);
    fillSelect(personaSel, state.personas.items.map((/** @type {any} */ p) => [p.id, p.name]), c.persona);

    setup?.update(c);

    // 상태 배지
    const st = state.statuses[c.id];
    const checking = c.enabled && !!st && !st.checked;
    badge.textContent = !c.enabled ? '꺼짐' : !st ? '시작 중…' : checking ? '확인 중…' : st.available ? '사용 가능' : '사용 불가';
    badge.className = `badge ${!c.enabled || !st || checking ? '' : st.available ? 'ok' : 'bad'}`;
    // "모델:" 줄은 대화를 하면 바뀔 수 있어서 따로(아래 modelLine) 보여 준다
    info.textContent = c.enabled && st?.available ? st.info.split('\n').filter((/** @type {string} */ l) => !l.startsWith('모델')).join('\n') : '';
    modelLine.textContent = c.enabled && st?.available && st.modelText ? `사용 모델: ${st.modelText}` : '';
    renderUsage(usage, c.enabled && st?.available ? st.quota : null);
    reason.textContent = c.enabled && st?.checked && !st.available ? st.reason : '';

    // 연결이 되면 고를 수 있는 모델 목록을 한 번 읽어 와서 콤보박스에 채운다 (경로나 주소가 바뀌면 다시)
    if (modelDatalist && c.enabled && st?.available) {
      const key = `${c.id}|${c.options.path ?? ''}|${c.options.baseUrl ?? ''}`;
      if (key !== modelsKey) {
        modelsKey = key;
        const list = modelDatalist;
        void api.models(c.id).then((/** @type {{ value: string, label: string }[] | null} */ items) => {
          if (!items) return;
          list.replaceChildren(
            ...items.map((m) => {
              const o = document.createElement('option');
              o.value = m.value;
              if (m.label && m.label !== m.value) o.label = m.label;
              return o;
            }),
          );
        });
      }
    }

    if (keyStatus) {
      const envKey = c.kind === 'anthropic-api' ? state.keyFromEnv.anthropic : state.keyFromEnv.openai;
      keyStatus.textContent = state.hasKey[c.id] ? '저장된 키가 있어요' : envKey ? '환경변수의 키를 쓰는 중이에요' : '저장된 키 없음';
    }
    for (const [key, input] of Object.entries(inputs)) {
      if (key === 'baseUrl' && c.kind === 'openai-compat') input.placeholder = state.defaults.openaiBaseUrl;
      // 모델 칸을 비워 두면 CLI가 고르는데, 지금 실제로 쓰는(또는 쓸 것으로 보이는) 모델을 칸 안에 보여 준다
      if (key === 'model') {
        const original = FIELDS[c.kind]?.find((f) => f.key === 'model')?.placeholder ?? '';
        const cur = st?.model?.name;
        input.placeholder = cur && !c.options.model ? `현재: ${cur}` : original;
      }
    }
  }

  return { root, update };
}

/** 선택 목록을 채운다. 내용이 같으면 다시 만들지 않는다 (열어 둔 드롭다운이 닫히지 않게). @param {HTMLSelectElement} sel @param {string[][]} pairs @param {string} value */
function fillSelect(sel, pairs, value) {
  const sig = pairs.map((p) => p[0]).join('|');
  if (sel.dataset.sig !== sig) {
    sel.dataset.sig = sig;
    sel.replaceChildren(...pairs.map(([v, t]) => option(v, t)));
  }
  if (pairs.some((p) => p[0] === value)) sel.value = value;
  else sel.value = '';
}

function renderConnections() {
  const list = state.settings.connections;
  const box = $('#connections');
  const sig = JSON.stringify(list.map((/** @type {any} */ c) => [c.id, c.kind]));
  if (sig !== cardsSig) {
    cardsSig = sig;
    cards.clear();
    box.replaceChildren();
    if (!list.length) box.append(el('p', 'muted', '아직 연결이 없어요. 아래에서 추가해 보세요.'));
    for (const c of list) {
      const card = buildCard(c);
      cards.set(c.id, card);
      box.append(card.root);
    }
  }
  for (const c of list) cards.get(c.id)?.update(c);

  // 추가 안내
  const full = list.length >= MAX_CONNECTIONS;
  /** @type {HTMLButtonElement} */ ($('#addConnection')).disabled = full;
  $('#addNote').textContent = full
    ? `연결은 최대 ${MAX_CONNECTIONS}개까지 만들 수 있어요.`
    : `켜 둔 연결 하나마다 캐릭터가 한 마리씩 나타나요 (${list.filter((/** @type {any} */ c) => c.enabled).length}마리).`;
}

{
  const kindSel = /** @type {HTMLSelectElement} */ ($('#addKind'));
  kindSel.replaceChildren(...KIND_IDS.map((k) => option(k, KINDS[k].label)));
  $('#addConnection').addEventListener('click', async () => {
    const r = await api.addConnection(kindSel.value);
    if (!r) return;
    apply(r.state);
    flashSaved(r.error ?? '연결을 추가했어요. 설정을 채우고 상태를 확인해 보세요');
  });
}

$('#recheck').addEventListener('click', async () => {
  flashSaved('모든 연결을 확인하는 중…');
  apply(await api.recheck());
  flashSaved('확인했어요');
});

// ---------------------------------------------------------------- 말투 편집

/** 지금 편집 중인 말투 파일 */
let editingPersona = '';
/** 편집창에 내용을 불러온 말투 (같은 파일을 반복해서 다시 읽지 않게) */
let loadedPersona = '';

function renderPersona() {
  const items = state.personas.items;
  const sel = /** @type {HTMLSelectElement} */ ($('#persona'));
  fillSelect(sel, items.map((/** @type {any} */ p) => [p.id, p.name]), editingPersona);
  if (!items.some((/** @type {any} */ p) => p.id === editingPersona)) {
    editingPersona = items[0]?.id ?? '';
    sel.value = editingPersona;
  }
  const ta = /** @type {HTMLTextAreaElement} */ ($('#personaText'));
  ta.dataset.id = editingPersona;
  if (editingPersona && loadedPersona !== editingPersona) {
    loadedPersona = editingPersona;
    const id = editingPersona;
    api.personaRead(id).then((/** @type {string | null} */ text) => {
      if (editingPersona === id && document.activeElement !== ta) ta.value = text ?? '';
    });
  }
  /** @type {HTMLButtonElement} */ ($('#personaDelete')).disabled = items.length <= 1;
  $('#personaDir').textContent = `저장 위치: ${state.personas.dir}`;
  const users = state.settings.connections.filter((/** @type {any} */ c) => c.persona === editingPersona).map((/** @type {any} */ c) => c.name);
  $('#personaUsers').textContent = users.length ? `이 말투를 쓰는 캐릭터: ${users.join(', ')}` : '이 말투를 쓰는 캐릭터가 아직 없어요.';
}

$('#persona').addEventListener('change', (e) => {
  editingPersona = /** @type {HTMLSelectElement} */ (e.target).value;
  loadedPersona = '';
  renderPersona();
});

{
  const ta = /** @type {HTMLTextAreaElement} */ ($('#personaText'));
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const commit = async () => {
    clearTimeout(timer);
    const id = ta.dataset.id;
    if (id && (await api.personaSave(id, ta.value))) flashSaved();
  };
  ta.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(commit, 700);
  });
  ta.addEventListener('blur', commit);
}

$('#personaCreate').addEventListener('click', async () => {
  const nameEl = /** @type {HTMLInputElement} */ ($('#personaNewName'));
  const r = await api.personaCreate(nameEl.value, /** @type {HTMLTextAreaElement} */ ($('#personaText')).value);
  if (!r) return;
  if (r.result.ok) {
    nameEl.value = '';
    editingPersona = r.result.id;
    loadedPersona = '';
  }
  apply(r.state);
  flashSaved(r.result.ok ? '새 말투를 만들었어요' : r.result.reason);
});

$('#personaDelete').addEventListener('click', async () => {
  const id = editingPersona;
  if (!id || !window.confirm(`'${id.replace(/\.txt$/, '')}' 말투를 삭제할까요? 이 말투를 쓰던 캐릭터는 다른 말투로 바뀌어요.`)) return;
  const r = await api.personaDelete(id);
  if (!r) return;
  loadedPersona = '';
  apply(r.state);
  flashSaved(r.result.ok ? '삭제했어요' : r.result.reason);
});

$('#personaFolder').addEventListener('click', () => api.personaOpenFolder());

// ---------------------------------------------------------------- 스킨 추가

/** 스킨 선택 목록의 [값, 표시 이름]. 사용자가 추가한 스킨은 표시한다. @param {any} k */
function skinOption(k) {
  const base = k.name === k.id ? k.id : `${k.name} (${k.id})`;
  return [k.id, k.source === 'user' ? `${base} · 내가 추가` : base];
}

function renderSkinAdd() {
  $('#skinsDir').textContent = state.skinsDir ? `저장 위치: ${state.skinsDir}` : '';
  const mine = state.skins.filter((/** @type {any} */ k) => k.source === 'user');
  $('#skinsUserList').textContent = mine.length
    ? `추가한 스킨 ${mine.length}개: ${mine.map((/** @type {any} */ k) => k.id).join(', ')}`
    : '추가한 스킨이 아직 없어요.';
}

$('#skinsOpenFolder').addEventListener('click', () => api.skinsOpenFolder());
$('#skinsRefresh').addEventListener('click', async () => {
  apply(await api.skinsRefresh());
  flashSaved('목록을 새로고침했어요');
});

// ---------------------------------------------------------------- 스킨 크기

/** 크기를 조정 중인 스킨의 정보 { id, authored, sheets, current } @type {any} */
let tuneData = null;
/** 조정할 스킨으로 고른 것 */
let tuneSkinId = '';

const tuneFields = () => ({
  fw: /** @type {HTMLInputElement} */ ($('#tuneFW')),
  fh: /** @type {HTMLInputElement} */ ($('#tuneFH')),
  dh: /** @type {HTMLInputElement} */ ($('#tuneDH')),
});

/** 입력칸의 값을 숫자로 읽는다 (비었거나 숫자가 아니면 undefined) @param {HTMLInputElement} el */
const numOf = (el) => (el.value !== '' && Number.isFinite(Number(el.value)) ? Math.round(Number(el.value)) : undefined);

const doorRange = () => /** @type {HTMLInputElement} */ ($('#tuneDoorRange'));
const doorPct = () => /** @type {HTMLInputElement} */ ($('#tuneDoorPct'));

/** 문 크기(%)를 범위 안으로 맞춘다. 숫자가 아니면 기본값 @param {number | undefined} v */
const clampDoorPct = (v) => (v === undefined ? DOOR_PERCENT_DEFAULT : Math.min(DOOR_PERCENT_MAX, Math.max(DOOR_PERCENT_MIN, v)));

/** 문 크기가 화면에서 몇 픽셀이 되는지 보여 준다 (펫 크기 입력과 문 크기(%)를 함께 반영) */
function previewDoor() {
  const info = tuneData;
  const door = info?.door;
  const enabled = !!door;
  doorRange().disabled = !enabled;
  doorPct().disabled = !enabled;
  if (!info || !door) {
    $('#tuneDoorInfo').textContent = info ? '이 스킨과 기본 스킨 모두 문 그림이 없어서(코드로 그린 문을 써요) 크기를 조절할 수 없어요.' : '';
    return;
  }
  const { fw, fh, dh } = tuneFields();
  const pet = applyTuning(info.authored, { frameW: numOf(fw), frameH: numOf(fh), displayH: numOf(dh) });
  const pct = clampDoorPct(numOf(doorPct()));
  const f = doorFactor({ petDisplayH: pet.displaySize.h, ownerPetDisplayH: door.ownerPetDisplayH, percent: pct });
  const w = Math.round(door.frameSize.w * door.scale * f);
  const h = Math.round(door.frameSize.h * door.scale * f);
  $('#tuneDoorInfo').textContent =
    `문 그림 크기: 화면에 ${w}×${h}px (펫 높이 ${Math.round(pet.displaySize.h)}px 기준)` +
    (door.own ? '' : ' · 이 스킨에는 문 그림이 없어서 기본 스킨의 문을 써요');
}

/** 슬라이더와 숫자칸을 맞춘다. source: 방금 바뀐 쪽 @param {'range' | 'number'} source */
function syncDoorInputs(source) {
  if (source === 'range') {
    doorPct().value = doorRange().value;
  } else {
    const v = numOf(doorPct());
    if (v !== undefined) doorRange().value = String(Math.min(DOOR_PERCENT_SLIDER_MAX, clampDoorPct(v)));
  }
  previewDoor();
}

/** 입력한 값으로 환산 결과와 시트 문제를 보여 준다 */
function previewTuning() {
  const info = tuneData;
  if (!info) return;
  const { fw, fh, dh } = tuneFields();
  const r = applyTuning(info.authored, { frameW: numOf(fw), frameH: numOf(fh), displayH: numOf(dh) });
  $('#tuneResult').textContent =
    `결과: 화면에 ${r.displaySize.w}×${r.displaySize.h}px로 보여요 (배율 ${r.scale}) · 발 위치 (${r.anchor.x}, ${r.anchor.y}) · ` +
    `클릭 영역 x${r.hitbox.x} y${r.hitbox.y} ${r.hitbox.w}×${r.hitbox.h}`;
  const problems = checkSheets(r.frameSize, info.sheets);
  $('#tuneProblems').textContent = problems.length
    ? `시트 크기가 입력한 프레임 크기와 맞지 않아요:\n${problems.slice(0, 6).join('\n')}${problems.length > 6 ? `\n… 외 ${problems.length - 6}건` : ''}`
    : '';
  previewDoor(); // 펫 높이를 바꾸면 문도 같이 따라가므로 문 크기 미리보기도 갱신한다
}

/** 입력칸을 현재 저장된 값(없으면 원본 값)으로 채운다 */
function fillTuning() {
  const info = tuneData;
  if (!info) return;
  const a = info.authored;
  const cur = info.current ?? {};
  $('#tuneInfo').textContent =
    `원본 설정: 프레임 ${a.frameSize.w}×${a.frameSize.h}px, 화면 높이 ${Math.round(a.frameSize.h * a.scale)}px${info.current ? ' (조정됨)' : ''}`;
  const { fw, fh, dh } = tuneFields();
  fw.value = String(cur.frameW ?? a.frameSize.w);
  fh.value = String(cur.frameH ?? a.frameSize.h);
  dh.value = String(cur.displayH ?? Math.round(a.frameSize.h * a.scale));
  const pct = cur.doorPercent ?? DOOR_PERCENT_DEFAULT;
  doorPct().value = String(pct);
  doorRange().value = String(Math.min(DOOR_PERCENT_SLIDER_MAX, pct));
  previewTuning();
}

/** 고른 스킨의 정보를 읽어 온다 @param {string} id */
async function loadTuning(id) {
  tuneSkinId = id;
  tuneData = id ? await api.skinInfo(id) : null;
  $('#tuneInfo').textContent = tuneData ? '' : '이 스킨의 정보를 읽지 못했어요.';
  fillTuning();
  /** @type {HTMLButtonElement} */ ($('#tuneApply')).disabled = !tuneData;
}

function renderTuning() {
  const skins = state.skins.map(skinOption);
  const sel = /** @type {HTMLSelectElement} */ ($('#tuneSkin'));
  fillSelect(sel, skins, tuneSkinId);
  // 처음에는 첫 캐릭터의 스킨을 보여 준다
  if (!tuneSkinId && skins.length) {
    const first = state.settings.connections[0]?.skin;
    const id = skins.some((/** @type {string[]} */ p) => p[0] === first) ? first : skins[0][0];
    sel.value = id;
    void loadTuning(id);
  }
}

$('#tuneSkin').addEventListener('change', (e) => void loadTuning(/** @type {HTMLSelectElement} */ (e.target).value));
for (const el of Object.values(tuneFields())) el.addEventListener('input', previewTuning);
doorRange().addEventListener('input', () => syncDoorInputs('range'));
doorPct().addEventListener('input', () => syncDoorInputs('number'));

$('#tuneDetect').addEventListener('click', () => {
  const info = tuneData;
  if (!info) return;
  // idle 시트를 우선하고, 없으면 있는 시트 중 첫 번째로 감지한다.
  const sheet = info.sheets.find((/** @type {any} */ s) => s.anim === 'idle') ?? info.sheets[0];
  const found = sheet && detectFrameSize(sheet);
  if (!found) {
    flashSaved('시트에서 프레임 크기를 알아내지 못했어요 (너비가 프레임 수로 나누어떨어지지 않아요)');
    return;
  }
  const { fw, fh, dh } = tuneFields();
  // 표시 높이는 건드리지 않는다. 해상도만 다르면 화면 크기는 그대로 유지된다.
  fw.value = String(found.w);
  fh.value = String(found.h);
  if (numOf(dh) === undefined) dh.value = String(Math.round(info.authored.frameSize.h * info.authored.scale));
  previewTuning();
  flashSaved(`${sheet.anim}.png에서 프레임 ${found.w}×${found.h}px를 감지했어요. 적용을 눌러 반영하세요`);
});

$('#tuneApply').addEventListener('click', async () => {
  const info = tuneData;
  if (!info) return;
  const { fw, fh, dh } = tuneFields();
  const t = /** @type {{ frameW?: number, frameH?: number, displayH?: number, doorPercent?: number }} */ ({ frameW: numOf(fw), frameH: numOf(fh), displayH: numOf(dh) });
  if (t.frameW === undefined || t.frameH === undefined || t.displayH === undefined) {
    flashSaved('프레임 너비·높이와 표시 높이 세 칸을 모두 숫자로 입력해 주세요');
    return;
  }
  // 문 크기는 기본(100%)이 아닐 때만 저장한다. 범위를 벗어난 값은 범위 안으로 맞춘다.
  const pct = clampDoorPct(numOf(doorPct()));
  if (pct !== DOOR_PERCENT_DEFAULT) t.doorPercent = pct;
  if (checkSheets({ w: t.frameW, h: t.frameH }, info.sheets).length && !window.confirm('시트 크기와 맞지 않아 그림이 깨져 보일 수 있어요. 그래도 적용할까요?')) return;
  await save({ skinTuning: { ...state.settings.skinTuning, [info.id]: t } });
  await loadTuning(info.id); // 이 스킨을 쓰는 펫은 바로 새 크기로 다시 나타난다
});

$('#tuneReset').addEventListener('click', async () => {
  const info = tuneData;
  if (!info || !info.current) return;
  const next = { ...state.settings.skinTuning };
  delete next[info.id];
  await save({ skinTuning: next });
  await loadTuning(info.id);
});

// ---------------------------------------------------------------- 정해진 시각 알림

/** 화면의 알림 줄들에서 현재 값을 모은다 */
function collectReminders() {
  return [...document.querySelectorAll('#reminders .reminder')]
    .map((row) => ({
      time: /** @type {HTMLInputElement} */ (row.querySelector('input[type="time"]')).value,
      text: /** @type {HTMLInputElement} */ (row.querySelector('input[type="text"]')).value.trim(),
      enabled: /** @type {HTMLInputElement} */ (row.querySelector('input[type="checkbox"]')).checked,
    }))
    .filter((r) => /^\d\d:\d\d$/.test(r.time)); // 시각이 비어 있는 줄은 저장하지 않는다
}

/** @type {NodeJS.Timeout | undefined} */
let reminderTimer;
function saveReminders() {
  clearTimeout(reminderTimer);
  save(toPatch('spontaneous.reminders', collectReminders()));
}

function renderReminders() {
  const box = $('#reminders');
  const list = state.settings.spontaneous.reminders;
  const sig = JSON.stringify(list);
  if (box.dataset.sig === sig || box.contains(document.activeElement)) return; // 바뀐 게 없거나 입력 중
  box.dataset.sig = sig;
  box.replaceChildren(
    ...list.map((/** @type {any} */ r) => {
      const row = document.createElement('div');
      row.className = 'reminder';

      const time = document.createElement('input');
      time.type = 'time';
      time.value = r.time;

      const text = document.createElement('input');
      text.type = 'text';
      text.value = r.text;
      text.maxLength = 200;
      text.placeholder = '알릴 말';

      const on = document.createElement('input');
      on.type = 'checkbox';
      on.checked = r.enabled;
      on.title = '사용';

      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '삭제';
      del.addEventListener('click', () => {
        row.remove();
        saveReminders();
      });

      time.addEventListener('change', saveReminders);
      on.addEventListener('change', saveReminders);
      text.addEventListener('input', () => {
        clearTimeout(reminderTimer);
        reminderTimer = setTimeout(saveReminders, 700);
      });
      text.addEventListener('change', saveReminders);

      row.append(time, text, on, del);
      for (const e of row.querySelectorAll('input, button')) /** @type {HTMLInputElement} */ (e).disabled = !state.settings.spontaneous.enabled;
      return row;
    }),
  );
}

$('#addReminder').addEventListener('click', () => {
  const next = [...collectReminders(), { time: '12:00', text: '점심 먹을 시간이에요!', enabled: true }];
  if (next.length <= 20) save(toPatch('spontaneous.reminders', next));
});

// ---------------------------------------------------------------- 나머지 설정 입력 (data-path)

for (const e of document.querySelectorAll('[data-path]')) {
  const input = /** @type {HTMLInputElement} */ (e);
  const path = input.dataset.path ?? '';
  if (input.type === 'checkbox') {
    input.addEventListener('change', () => {
      // 위험한 옵션은 켜기 전에 한 번 확인한다 (취소하면 꺼 둔 채로 저장하지 않는다)
      const warning = input.dataset.confirm;
      if (input.checked && warning && !window.confirm(warning)) {
        input.checked = false;
        return;
      }
      save(toPatch(path, input.checked));
    });
  } else {
    // 글자를 칠 때마다 저장하지 않고, 입력이 멈추거나 칸을 벗어날 때 저장한다.
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    const commit = () => {
      clearTimeout(timer);
      if (input.type === 'number') {
        if (input.value !== '' && Number.isFinite(Number(input.value))) save(toPatch(path, Number(input.value)));
        return;
      }
      save(toPatch(path, input.value.trim()));
    };
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(commit, 700);
    });
    input.addEventListener('change', commit);
  }
}

$('#pickDir').addEventListener('click', async () => {
  const dir = await api.pickDir();
  if (dir) save(toPatch('permissions.workDir', dir));
});

$('#resetDir').addEventListener('click', () => save(toPatch('permissions.workDir', '')));

// ---------------------------------------------------------------- 업데이트 (일반 탭)

$('#updCheck').addEventListener('click', () => api.updateCheck());
$('#updInstall').addEventListener('click', () => api.updateInstall());
$('#updNotes').addEventListener('click', () => api.updateNotes());
// 받는 동안의 진행률처럼 자주 바뀌는 상태: 업데이트 구역만 다시 그린다
api.onUpdate((/** @type {any} */ update) => {
  state.update = update;
  renderUpdate();
});

function renderUpdate() {
  const u = state.update;
  const status = /** @type {Record<string, string>} */ ({
    checking: '확인하는 중이에요…',
    latest: '최신 버전이에요.',
    available: `새 버전이 있어요: ${u.version}`,
    downloading: `받는 중이에요: ${u.version} (${u.percent}%)`,
    ready: `다 받았어요: ${u.version}`,
    installing: '설치하는 중이에요. 잠시 뒤 다시 시작해요.',
  });
  const working = ['checking', 'downloading', 'installing'].includes(u.phase);
  $('#updCurrent').textContent = u.current;
  $('#updChecked').textContent = u.checkedAt ? `· 마지막 확인 ${new Date(u.checkedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}` : '';
  $('#updStatus').textContent = u.supported ? (status[u.phase] ?? '') : u.reason;
  const progress = /** @type {HTMLProgressElement} */ ($('#updProgress'));
  progress.hidden = u.phase !== 'downloading';
  progress.value = u.percent;
  /** @type {HTMLButtonElement} */ ($('#updCheck')).disabled = !u.supported || working;
  const install = /** @type {HTMLButtonElement} */ ($('#updInstall'));
  install.hidden = u.phase !== 'available' && u.phase !== 'ready';
  install.textContent = u.phase === 'ready' ? '설치하고 다시 시작' : '업데이트';
  $('#updError').textContent = u.error;
  /** @type {HTMLInputElement} */ ($('#updAuto')).disabled = !u.supported;
  renderUpdateNotes(u);
}

/** 업데이트 내역 목록을 그린다 (글자로만 넣는다). 같은 내역이면 다시 그리지 않는다. */
let updNotesKey = '';
/** @param {any} u */
function renderUpdateNotes(u) {
  const box = $('#updChanges');
  const notes = (u.phase === 'available' || u.phase === 'ready' || u.phase === 'downloading') && Array.isArray(u.notes) ? u.notes : [];
  const key = JSON.stringify(notes);
  if (key === updNotesKey) return;
  updNotesKey = key;
  box.hidden = notes.length === 0;
  box.replaceChildren(
    el('h3', '', notes.length > 1 ? `바뀌는 내용 (${notes.length}개 버전)` : '바뀌는 내용'),
    ...notes.map((/** @type {any} */ n) => {
      const sec = el('section', 'updVersion');
      sec.append(el('h4', '', n.title ? `${n.version} — ${n.title}` : n.version));
      const ul = document.createElement('ul');
      for (const it of n.items) {
        const li = el('li', `lv${it.level}`, it.text);
        ul.append(li);
      }
      sec.append(ul);
      return sec;
    }),
  );
}

// ---------------------------------------------------------------- 동작 로그 (일반 탭)

$('#logDirPick').addEventListener('click', async () => {
  const dir = await api.pickDir();
  if (dir) save(toPatch('diagnostics.logDir', dir));
});
$('#logDirReset').addEventListener('click', () => save(toPatch('diagnostics.logDir', '')));
$('#logOpen').addEventListener('click', () => api.logsOpenFolder());

function renderLogs() {
  const l = state.logs;
  const on = /** @type {HTMLInputElement} */ ($('#logOn'));
  // 디버그판은 설정과 상관없이 남긴다
  on.checked = l.enabled;
  on.disabled = l.forced;
  $('#logNote').textContent = l.forced ? '(디버그판은 항상 남겨요)' : '';
  $('#logDir').textContent = l.custom ? l.dir : `${l.dir}  (기본)`;
  /** @type {HTMLButtonElement} */ ($('#logDirReset')).disabled = !state.settings.diagnostics.logDir;
  $('#logProblem').textContent = l.problem;
}

// ---------------------------------------------------------------- 권한 탭: 에이전트를 고르면 그 에이전트의 옵션만 보여 준다

/** 권한 옵션이 같은 종류끼리 하나의 화면(.permPanel[data-perm])을 쓴다 */
const PERM_PANEL = /** @type {Record<string, string>} */ ({
  'claude-code': 'claude-code',
  'codex-cli': 'codex-cli',
  'antigravity-cli': 'antigravity-cli',
  'gemini-cli': 'gemini-cli',
  'anthropic-api': 'chat-only',
  'openai-compat': 'chat-only',
});

/** 지금 고른 에이전트 종류. 다음에 설정 창을 열 때도 기억한다. */
let permAgent = '';
try {
  permAgent = localStorage.getItem('aipet.settings.permAgent') ?? '';
} catch {
  // 저장소를 못 써도 선택에는 문제없다
}
/** 선택 칩 목록이 달라졌는지 알아보는 키 (같으면 칩을 다시 만들지 않아 키보드 포커스를 지킨다) */
let permChipsKey = '';

function renderPerm() {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const c of state.settings.connections) counts.set(c.kind, (counts.get(c.kind) ?? 0) + 1);
  // 사용자가 실제로 추가한 연결의 종류만 고르게 한다
  const kinds = KIND_IDS.filter((k) => counts.has(k));
  if (!kinds.includes(/** @type {any} */ (permAgent))) permAgent = kinds[0] ?? '';

  const key = kinds.map((k) => `${k}:${counts.get(k)}`).join(',');
  const box = $('#permAgents');
  if (key !== permChipsKey) {
    permChipsKey = key;
    box.replaceChildren(
      ...kinds.map((k) => {
        const n = counts.get(k) ?? 0;
        const label = el('label', 'chip');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'permAgent';
        radio.value = k;
        radio.addEventListener('change', () => {
          permAgent = k;
          try {
            localStorage.setItem('aipet.settings.permAgent', k);
          } catch {
            // 무시
          }
          renderPerm();
        });
        label.append(radio, el('span', '', n > 1 ? `${KINDS[k].label} ×${n}` : KINDS[k].label));
        return label;
      }),
    );
  }
  for (const r of box.querySelectorAll('input')) /** @type {HTMLInputElement} */ (r).checked = /** @type {HTMLInputElement} */ (r).value === permAgent;

  const panel = PERM_PANEL[permAgent] ?? '';
  for (const p of document.querySelectorAll('.permPanel')) /** @type {HTMLElement} */ (p).hidden = /** @type {HTMLElement} */ (p).dataset.perm !== panel;
  /** @type {HTMLElement} */ ($('#permEmpty')).hidden = kinds.length > 0;
}

// ---------------------------------------------------------------- 화면 그리기

function render() {
  const s = state.settings;

  for (const e of document.querySelectorAll('[data-path]')) {
    const input = /** @type {HTMLInputElement} */ (e);
    const value = getPath(s, input.dataset.path ?? '');
    if (input.type === 'checkbox') input.checked = !!value;
    else if (document.activeElement !== input) input.value = value ?? '';
  }

  renderConnections();
  renderToolsTab();
  renderPerm();
  renderPersona();
  renderSkinAdd();
  renderTuning();
  renderReminders();
  renderUpdate();
  renderLogs();

  // 먼저 말 걸기를 끄면 하위 항목을 회색으로 비활성화한다
  const spOn = !!s.spontaneous.enabled;
  const spBox = $('#spontaneousOptions');
  spBox.style.opacity = spOn ? '1' : '0.5';
  for (const e of spBox.querySelectorAll('input, button')) /** @type {HTMLInputElement} */ (e).disabled = !spOn;

  // 잠들기: 잠들지 않기를 켜면 시간 칸을 회색으로, 아니면 깨워진 펫이 깨어 있는 시간을 보여 준다
  const never = !!s.behavior.neverSleep;
  /** @type {HTMLInputElement} */ ($('#sleepAfterSec')).disabled = never;
  const sec = Number.isInteger(s.behavior.sleepAfterSec) ? s.behavior.sleepAfterSec : SLEEP_AFTER_DEFAULT_SEC;
  $('#sleepNote').textContent = never ? '펫이 잠들지 않아요.' : `다른 펫이 깨운 펫은 ${Math.round(wakeAwakeMs(sec * 1000) / 1000)}초 뒤 다시 잠들어요.`;

  /** @type {HTMLInputElement} */ ($('#workDir')).value = s.permissions.workDir || `${state.defaults.workDir}  (기본)`;
  $('#loginNote').textContent = state.packaged ? '' : '(설치본에서만 적용돼요)';
}

// 다른 곳(트레이 메뉴, 점검 결과 도착 등)에서 상태가 바뀌었을 때
api.onState((/** @type {any} */ next) => apply(next));

// ---------------------------------------------------------------- 탭

const tabButtons = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[role="tab"]')]);

/** @param {string} id 탭 id ("ai", "persona", ...) */
function selectTab(id) {
  if (!tabButtons.some((t) => t.id === `tab-${id}`)) return;
  for (const t of tabButtons) {
    const on = t.id === `tab-${id}`;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    const panel = document.getElementById(/** @type {string} */ (t.getAttribute('aria-controls')));
    if (panel) panel.hidden = !on;
  }
  if (id === 'tools') void refreshToolsInfo(); // 이 탭을 열 때마다 설치 상태를 새로 읽는다
  window.scrollTo({ top: 0 });
  try {
    localStorage.setItem('aipet.settings.tab', id);
  } catch {
    // 저장소를 못 써도 탭 전환에는 문제없다
  }
}

for (const t of tabButtons) {
  t.addEventListener('click', () => selectTab(t.id.replace('tab-', '')));
  // 화살표 키로 탭 이동 (접근성)
  t.addEventListener('keydown', (e) => {
    const i = tabButtons.indexOf(t);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabButtons.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    const target = tabButtons[(next + tabButtons.length) % tabButtons.length];
    target.focus();
    selectTab(target.id.replace('tab-', ''));
  });
}

api.onTab((/** @type {string} */ tab) => selectTab(tab));

{
  let last = state.initialTab || null;
  if (!last) {
    try {
      last = localStorage.getItem('aipet.settings.tab');
    } catch {
      // 무시
    }
  }
  if (last) selectTab(last);
}

render();
