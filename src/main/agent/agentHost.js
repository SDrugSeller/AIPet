// @ts-check
// 에이전트 호스트: 어댑터 목록/선택, 한 번에 한 대화, AgentEvent → UI 중계 + 펫 모션 매핑 (DESIGN.md 5.3),
// 도구 권한 요청 처리 (정책으로 허용/거부/사용자에게 묻기, DESIGN.md 4.4).
import { decide, describeRequest } from './permissions.js';
import { USAGE_UNKNOWN } from './quota.js';

const MAX_LOG = 20;

/**
 * @typedef {{ role: 'user' | 'assistant' | 'error' | 'session' | 'trace', text: string }} LogEntry
 *   trace: 묻지 않고 자동 허용한 일의 흔적 (파일 수정, 명령 실행 등)
 *   session: 대화 맥락이 끊겼다는 표시 (세션 만료, 새 대화 시작 등)
 * @typedef {{ id: string, title: string, detail: string }} PendingPermission
 *
 * @param {{
 *   adapters: import('./adapter.js').AgentAdapter[],
 *   engine: {
 *     poke: () => void,
 *     setHold: (hold: boolean) => void,
 *     setAgentAnim: (name: string | null, opts?: { once?: boolean }) => void,
 *   },
 *   broadcast: (channel: string, payload: any) => void,
 *   onOpenChange?: (open: boolean, opts: { focus: boolean }) => void,
 *   isEnabled?: (adapterId: string) => boolean,
 *   getPolicy?: () => import('./permissions.js').Policy,
 *   notify?: () => void,
 *   onSelect?: (adapterId: string) => void,
 *   onTaskFinished?: (result: { ok: boolean, text: string }) => void,
 *   onTurnEnd?: () => void,
 *   onLog?: (message: string) => void,
 *   preferred?: string | null,
 * }} opts
 */
export function createAgentHost({
  adapters,
  engine,
  broadcast,
  onOpenChange,
  isEnabled = () => true,
  getPolicy = () => ({ autoAllowRead: true, workDir: process.cwd() }),
  notify,
  onSelect,
  onTaskFinished,
  onTurnEnd,
  onLog = () => {},
  preferred = null,
}) {
  // 동작 로그용 한 줄 요약. 대화 내용이나 도구 입력 본문은 남기지 않는다 (이름·결과·길이만).
  /** @param {string} m */
  const short = (m) => (m.length > 160 ? `${m.slice(0, 160)}…` : m).replace(/\s+/g, ' ');

  /** @type {Map<string, import('./adapter.js').DetectResult>} */
  const detected = new Map();
  /** 사용량 (설정 화면에 보여 준다). 점검보다 느려서 따로 읽는다 @type {Map<string, import('./quota.js').Usage | null>} */
  const quotas = new Map();
  let quotaRun = 0;
  /** 지금 쓰는 백엔드 */
  /** @type {string | null} */
  let selected = null;
  /** 사용자가 고른 백엔드. 쓸 수 있으면 항상 이것을 쓴다. */
  /** @type {string | null} */
  let wanted = preferred;
  let open = false;
  let busy = false;
  /** @type {LogEntry[]} */
  const log = [];
  /** 사용자의 승인을 기다리는 요청 */
  /** @type {Map<string, PendingPermission>} */
  const pending = new Map();
  /** @type {import('./adapter.js').AgentAdapter | null} */
  let running = null;
  /** 이번 대화의 결과 (끝났을 때 대화창이 닫혀 있으면 알려 주기 위해) */
  const turn = { ok: /** @type {boolean | null} */ (null), text: '', aborted: false };

  /** @param {string} id */
  const byId = (id) => adapters.find((a) => a.id === id) ?? null;
  /** @param {string} id */
  const usable = (id) => isEnabled(id) && !!detected.get(id)?.ok;

  function backends() {
    return adapters.map((a) => ({
      id: a.id,
      label: a.label,
      enabled: isEnabled(a.id),
      /** 아직 한 번도 점검하지 않았으면 false */
      checked: detected.has(a.id),
      available: usable(a.id),
      reason: isEnabled(a.id) ? (detected.get(a.id)?.reason ?? '') : '사용 안 함',
      problem: isEnabled(a.id) ? (detected.get(a.id)?.problem ?? '') : '',
      info: detected.get(a.id)?.info ?? '',
      /** 지금 쓰는 모델: 대화에서 CLI가 알려 준 실제 모델이 있으면 그것, 없으면 점검 때 알아낸 값 */
      model: a.currentModel?.() ?? detected.get(a.id)?.model ?? null,
      quota: usable(a.id) ? (quotas.get(a.id) ?? null) : null,
      selected: a.id === selected,
    }));
  }

  function snapshot() {
    const cur = selected ? byId(selected) : null;
    return {
      open,
      busy,
      backend: cur ? { id: cur.id, label: cur.label } : null,
      log: log.map((e) => ({ ...e })),
      pending: [...pending.values()],
    };
  }

  function emitState() {
    broadcast('chat:state', snapshot());
  }

  /** @param {LogEntry} entry */
  function pushLog(entry) {
    log.push(entry);
    if (log.length > MAX_LOG) log.shift();
  }

  /** 대화 맥락이 끊겼다는 표시를 기록하고 대화창에도 알린다. @param {string} text */
  function markSession(text) {
    pushLog({ role: 'session', text });
    broadcast('agent:event', { type: 'session', text });
  }

  /** 이미 오간 대화가 있는데 AI 연결이 바뀌었다면, 새 연결은 앞선 대화를 모르므로 표시를 남긴다. @param {string | null} before */
  function noteBackendChange(before) {
    if (!before || !selected || before === selected || !log.some((e) => e.role === 'user')) return;
    markSession(`AI 연결이 ${byId(selected)?.label ?? selected}(으)로 바뀌어 새 대화로 시작해요`);
  }

  function autoSelect() {
    const before = selected;
    if (wanted && usable(wanted)) selected = wanted;
    else if (!(selected && usable(selected))) selected = adapters.map((a) => a.id).find(usable) ?? null;
    noteBackendChange(before);
  }

  async function refresh() {
    await Promise.all(
      adapters.map(async (a) => {
        if (!isEnabled(a.id)) {
          detected.set(a.id, { ok: false, reason: '사용 안 함' });
          return;
        }
        try {
          detected.set(a.id, await a.detect());
        } catch (e) {
          detected.set(a.id, { ok: false, reason: String(/** @type {Error} */ (e).message ?? e) });
        }
      }),
    );
    autoSelect();
    onLog(`연결 점검: ${adapters.map((a) => { const d = detected.get(a.id); return `${a.id}=${d?.ok ? 'ok' : `불가(${short(String(d?.reason ?? ''))})`}`; }).join(', ')} / 사용=${selected ?? '없음'}`);
    emitState();
  }

  /** 쓸 수 있는 연결의 사용량을 다시 읽는다. 겹쳐 부르면 마지막 것만 반영한다. */
  async function refreshQuota() {
    const mine = ++quotaRun;
    await Promise.all(
      adapters.map(async (a) => {
        if (!a.quota || !usable(a.id)) return;
        const usage = await a.quota().catch(() => USAGE_UNKNOWN);
        if (mine === quotaRun) quotas.set(a.id, usage);
      }),
    );
  }

  /** 사용 가능한 백엔드가 없을 때 사용자에게 보여 줄 안내 */
  function noBackendMessage() {
    const lines = adapters.map((a) => `· ${a.label}: ${backends().find((b) => b.id === a.id)?.reason || '사용할 수 없어요'}`);
    return `사용할 수 있는 AI 연결이 없어요.\n${lines.join('\n')}`;
  }

  // --- 펫 모션 매핑 (think/work/talk/attention/done/error) ---

  let anim = '';
  /** @param {string | null} name */
  function setAnim(name) {
    if (name && name === anim) return;
    anim = name ?? '';
    engine.setAgentAnim(name);
  }

  // --- 권한 요청 ---

  /** @param {boolean} value @param {{ focus?: boolean }} [opts] */
  function setOpen(value, { focus = true } = {}) {
    if (open === value) return;
    open = value;
    engine.setHold(open);
    engine.poke();
    onOpenChange?.(open, { focus: value && focus });
    emitState();
  }

  /** 자동 허용한 일의 흔적을 기록하고 대화창에 알린다. @param {string} name @param {any} input */
  function markTrace(name, input) {
    const { title, detail } = describeRequest(name, input);
    const first = detail.split('\n')[0].trim();
    const text = `자동 허용 · ${title}${first ? `: ${first.length > 140 ? `${first.slice(0, 140)}…` : first}` : ''}`;
    pushLog({ role: 'trace', text });
    broadcast('agent:event', { type: 'trace', text });
  }

  /** 정책으로 바로 정할 수 있으면 응답하고, 아니면 사용자에게 묻는다. @param {Extract<import('./adapter.js').AgentEvent, { type: 'tool_request' }>} ev */
  function onToolRequest(ev) {
    const adapter = running;
    if (!adapter) return;
    const d = decide({ name: ev.name, input: ev.input }, getPolicy());
    onLog(`도구 요청 ${ev.name} → ${d.action === 'ask' ? '사용자에게 물음' : d.action === 'allow' ? (d.auto ? '자동 허용' : '허용') : `거부${d.reason ? ` (${short(d.reason)})` : ''}`}`);
    if (d.action !== 'ask') {
      // 설정으로 묻지 않고 허용한 일은 사용자가 알 수 있게 대화창에 한 줄 남긴다 (모르는 사이에 실행되지 않도록)
      if (d.action === 'allow' && d.auto) markTrace(ev.name, ev.input);
      adapter.respondPermission(ev.id, d.action === 'allow', d.reason);
      return;
    }
    const view = { id: ev.id, ...describeRequest(ev.name, ev.input) };
    pending.set(ev.id, view);
    broadcast('perm:request', view);
    setAnim('attention');
    // 사용자가 다른 앱을 쓰는 중일 수 있으니 포커스는 가져오지 않고 말풍선만 띄운다.
    if (!open) setOpen(true, { focus: false });
    notify?.();
    emitState();
  }

  /** 대기 중인 요청을 모두 정리한다 (대화가 끝났거나 중단됨). */
  function clearPending() {
    for (const id of pending.keys()) broadcast('perm:resolved', { id, allow: false, auto: true });
    pending.clear();
  }

  // --- 대화 ---

  /** @param {import('./adapter.js').AgentEvent} ev */
  function handle(ev) {
    if (ev.type === 'tool_request') return onToolRequest(ev);
    broadcast('agent:event', ev);
    switch (ev.type) {
      case 'status':
        if (pending.size) break; // 승인 대기 중에는 attention 유지
        if (ev.state === 'thinking') setAnim('think');
        else if (ev.state === 'working') setAnim('work');
        break;
      case 'text': {
        turn.text += ev.delta;
        const last = log[log.length - 1];
        if (last?.role === 'assistant') last.text += ev.delta;
        else pushLog({ role: 'assistant', text: ev.delta });
        setAnim('talk');
        break;
      }
      case 'session':
        onLog(`대화 구분선: ${short(ev.text)}`);
        pushLog({ role: 'session', text: ev.text }); // 이미 broadcast됨
        break;
      case 'trace':
        pushLog({ role: 'trace', text: ev.text }); // 어댑터가 알린 자동 실행의 흔적 (이미 broadcast됨)
        break;
      case 'done':
        onLog(ev.aborted ? '응답 중단됨' : '응답 끝');
        turn.ok = true;
        anim = '';
        engine.setAgentAnim('done', { once: true });
        break;
      case 'error':
        onLog(`오류: ${short(ev.message)}`);
        turn.ok = false;
        turn.text = ev.message;
        pushLog({ role: 'error', text: ev.message });
        anim = '';
        engine.setAgentAnim('error', { once: true });
        break;
    }
  }

  /**
   * @param {string} text
   * @param {{ attachments?: { name: string, path: string, size: number, kind: string }[] }} [opts] 이 메시지에 첨부한 파일들
   */
  async function send(text, { attachments = [] } = {}) {
    text = String(text ?? '').trim().slice(0, 8000);
    if (!text && attachments.length) text = '첨부한 파일을 봐 주세요.';
    if (!text || busy) return;
    // 대화창에는 첨부한 파일 이름도 함께 보여 준다 (AI에게는 파일을 따로 전달한다)
    const shown = attachments.length ? `${text}\n📎 ${attachments.map((f) => f.name).join(', ')}` : text;
    busy = true;
    turn.ok = null;
    turn.text = '';
    turn.aborted = false;
    pushLog({ role: 'user', text: shown });
    broadcast('chat:user', { text: shown });
    emitState();
    engine.poke();
    setAnim('think');

    let finished = false;
    try {
      let adapter = selected ? byId(selected) : null;
      if (!adapter || !usable(adapter.id)) {
        await refresh(); // 그 사이에 CLI를 로그인했거나 Ollama를 켰을 수 있다
        adapter = selected ? byId(selected) : null;
      }
      if (!adapter || !usable(adapter.id)) {
        handle({ type: 'error', message: noBackendMessage() });
        finished = true;
        return;
      }

      running = adapter;
      onLog(`질문 보냄 (${adapter.id}, ${text.length}자)`);
      for await (const ev of adapter.send(text, { attachments })) {
        if (ev.type === 'done' || ev.type === 'error') finished = true;
        handle(ev);
      }
      if (!finished) {
        // 중단 등으로 끝 이벤트 없이 종료됨
        broadcast('agent:event', { type: 'done', aborted: true });
        setAnim(null);
      }
    } catch (e) {
      handle({ type: 'error', message: String(/** @type {Error} */ (e).message ?? e) });
    } finally {
      clearPending();
      running = null;
      busy = false;
      emitState();
      onTurnEnd?.(); // 대화에서 알게 된 실제 모델을 설정 화면에도 반영한다
      // 대화창을 닫아 둔 사이에 끝났다면 사용자는 결과를 못 봤으니 알린다. (중단한 경우는 제외)
      if (!open && !turn.aborted && turn.ok !== null) onTaskFinished?.({ ok: turn.ok, text: turn.text });
    }
  }

  autoSelect();

  return {
    refresh,
    refreshQuota,
    backends,
    /** 이 연결의 "모델" 칸에 보여 줄, 고를 수 있는 모델 목록 (알아낼 수 없으면 빈 목록) @returns {Promise<import('./modelList.js').ModelOption[]>} */
    async listModels() {
      try {
        return (await adapters[0]?.listModels?.()) ?? [];
      } catch {
        return [];
      }
    },
    snapshot,
    send,

    get isOpen() {
      return open;
    },
    setOpen,

    /** 승인 카드에서 사용자가 누른 응답 @param {string} id @param {boolean} allow */
    respondPermission(id, allow) {
      if (!pending.has(id)) return;
      pending.delete(id);
      onLog(`사용자 응답: ${allow ? '허용' : '거부'}`);
      running?.respondPermission(id, allow, allow ? undefined : '사용자가 거부했어요. 다른 방법으로 우회하지 말아 주세요.');
      broadcast('perm:resolved', { id, allow });
      setAnim(pending.size ? 'attention' : 'work');
      emitState();
    },

    abort() {
      onLog('사용자가 중단');
      turn.aborted = true;
      running?.abort();
      clearPending();
    },

    /**
     * 사용자가 새 대화를 시작한다: 어댑터의 대화 맥락(Claude Code 세션, 앱이 붙여 보내던 대화 기록)을 비우고,
     * 대화창에는 이전 대화를 그대로 두고 구분선만 남긴다. 응답 중이거나, 마지막 구분선 뒤에 오간 대화가 없으면 아무것도 하지 않는다.
     * @returns {boolean} 새 대화를 시작했는가
     */
    newSession() {
      if (busy) return false;
      const lastMark = log.map((e) => e.role).lastIndexOf('session');
      if (!log.slice(lastMark + 1).some((e) => e.role === 'user')) return false;
      onLog('새 대화');
      for (const a of adapters) a.reset?.();
      markSession('새 대화를 시작했어요 (이전 대화 내용은 기억하지 않아요)');
      emitState();
      return true;
    },

    /** 사용자가 고른 AI 연결 @param {string} id */
    select(id) {
      if (!byId(id) || id === selected) return;
      const before = selected;
      wanted = id;
      selected = id;
      for (const a of adapters) a.reset?.();
      noteBackendChange(before);
      onSelect?.(id);
      emitState();
    },

    /** 어댑터가 띄워 둔 프로세스를 끝낸다 (실행 파일을 바꾸거나 지우기 전). 다음 질문 때 다시 뜬다 */
    release() {
      for (const a of adapters) a.dispose?.();
    },

    dispose() {
      running?.abort();
      for (const a of adapters) a.dispose?.();
    },
  };
}
