// @ts-check
// 앱 안에서 업데이트하기: 새 버전을 확인하고, 사용자가 누르면 받아서 설치하고 다시 실행한다.
// Electron을 직접 부르지 않고 업데이트 엔진(electron-updater의 autoUpdater)을 받아 써서 시험할 수 있게 한다.
import { notesBetween } from '../shared/releaseNotes.js';

/** 릴리스 페이지. "변경 내용 보기"는 이 주소 아래만 연다. */
export const RELEASES_URL = 'https://github.com/SDrugSeller/AIPet/releases';
/** 시작 뒤 첫 자동 확인까지, 그 뒤 자동 확인 간격 */
export const FIRST_CHECK_MS = 15_000;
export const CHECK_EVERY_MS = 6 * 60 * 60_000;

/**
 * 라이브러리는 단계적 배포용으로 PC마다 만든 임의 식별자를 확인 요청에 실어 보낸다.
 * 단계적 배포를 쓰지 않으므로 모두 같은 값을 보내 PC를 구별할 수 없게 한다.
 */
export const ANONYMOUS_HEADERS = Object.freeze({ 'x-user-staging-id': '00000000-0000-0000-0000-000000000000' });

const VERSION_RE = /^\d{1,5}\.\d{1,5}\.\d{1,5}(-[0-9A-Za-z.-]{1,40})?$/;

/** @param {string} version 그 버전의 릴리스 페이지. 버전을 모르면 최신 릴리스 */
export const releaseUrl = (version) => (VERSION_RE.test(version) ? `${RELEASES_URL}/tag/v${version}` : `${RELEASES_URL}/latest`);

/**
 * @typedef {'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'installing' | 'error'} Phase
 * @typedef {{
 *   supported: boolean, reason: string, phase: Phase, current: string,
 *   version: string, percent: number, error: string, checkedAt: number | null,
 *   notes: ReturnType<typeof notesBetween>,
 * }} UpdateState
 *   notes: 지금 버전 뒤부터 새 버전까지의 업데이트 내역 (최신순). 업데이트 정보에 내역이 없으면 빈 배열
 * @typedef {{
 *   autoDownload: boolean, autoInstallOnAppQuit: boolean, allowDowngrade: boolean, allowPrerelease: boolean,
 *   disableWebInstaller: boolean, requestHeaders: any, logger: any,
 *   on: (event: any, cb: (...args: any[]) => void) => unknown,
 *   checkForUpdates: () => Promise<any>,
 *   downloadUpdate: () => Promise<unknown>,
 *   quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => void,
 * }} Engine
 */

/** 사용자에게 보여 줄 실패 사유 @param {string} what @param {unknown} e */
export function describeError(what, e) {
  const raw = String((e instanceof Error ? e.message : e) ?? '');
  const first = raw.split('\n')[0].trim().slice(0, 160);
  let hint = '';
  if (/ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ERR_CONNECTION|ERR_NETWORK|ERR_TIMED_OUT/i.test(raw)) hint = '인터넷 연결을 확인해 주세요.';
  else if (/latest\.yml/i.test(raw) && /404|cannot find/i.test(raw)) hint = '최신 릴리스에 업데이트 정보 파일이 없어요.';
  else if (/sha512|checksum/i.test(raw)) hint = '받은 파일이 손상됐어요. 다시 시도해 주세요.';
  return [`${what} 못했어요.`, hint, first ? `(${first})` : ''].filter(Boolean).join(' ');
}

/**
 * @param {{
 *   currentVersion: string,
 *   unsupported?: string,
 *   loadEngine: () => Engine | Promise<Engine>,
 *   autoCheck: () => boolean,
 *   isWorking?: () => boolean,
 *   confirmWhileWorking?: () => Promise<boolean>,
 *   onAvailable?: (version: string, info: { manual: boolean }) => void,
 *   log?: (...args: unknown[]) => void,
 *   now?: () => number,
 *   setTimer?: (fn: () => void, ms: number) => any,
 *   clearTimer?: (id: any) => void,
 * }} deps unsupported: 업데이트를 하지 않는 판이면 그 이유 (빈 문자열이면 지원)
 */
export function createUpdater({
  currentVersion,
  unsupported = '',
  loadEngine,
  autoCheck,
  isWorking = () => false,
  confirmWhileWorking = async () => false,
  onAvailable = () => {},
  log = () => {},
  now = Date.now,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  /** @type {UpdateState} */
  const state = { supported: !unsupported, reason: unsupported, phase: 'idle', current: currentVersion, version: '', percent: 0, error: '', checkedAt: null, notes: [] };
  /** @type {Set<(s: UpdateState) => void>} */
  const listeners = new Set();
  const snapshot = () => ({ ...state });
  /** @param {Partial<UpdateState>} patch */
  function set(patch) {
    Object.assign(state, patch);
    const s = snapshot();
    for (const cb of listeners) cb(s);
  }

  /** @type {Promise<Engine> | null} */
  let engineLoading = null;
  function engine() {
    engineLoading ??= Promise.resolve(loadEngine()).then((e) => {
      e.autoDownload = false; // 사용자가 누르기 전에는 받지 않는다
      e.autoInstallOnAppQuit = false; // 누르기 전에는 설치하지도 않는다
      e.allowDowngrade = false;
      e.allowPrerelease = false;
      e.disableWebInstaller = true; // 설치 파일 하나를 통째로 받는 방식만 쓴다
      e.requestHeaders = { ...ANONYMOUS_HEADERS };
      e.logger = {
        info: (/** @type {unknown} */ m) => log(String(m)),
        warn: (/** @type {unknown} */ m) => log('주의', String(m)),
        error: (/** @type {unknown} */ m) => log('오류', String(m).split('\n')[0]),
        debug: () => {},
      };
      e.on('download-progress', (/** @type {{ percent?: number }} */ p) => {
        if (state.phase !== 'downloading') return;
        const percent = Math.min(100, Math.max(0, Math.floor(p?.percent ?? 0)));
        if (percent !== state.percent) set({ percent });
      });
      // 'error'를 듣는 곳이 없으면 예외가 된다. 확인/받기의 실패는 아래의 await가 처리하고, 설치 실패는 여기서만 알 수 있다.
      e.on('error', (/** @type {unknown} */ err) => {
        if (state.phase === 'installing') set({ phase: 'ready', error: describeError('설치하지', err) });
      });
      return e;
    });
    engineLoading.catch(() => (engineLoading = null));
    return engineLoading;
  }

  /** @type {Promise<UpdateState> | null} */
  let checking = null;
  /** 진행 중인 확인을 사용자가 직접 눌렀다 (실패를 보여 준다) */
  let checkingManual = false;

  /** @param {{ manual?: boolean }} [opts] @returns {Promise<UpdateState>} */
  function check({ manual = false } = {}) {
    if (!state.supported) return Promise.resolve(snapshot());
    if (checking) {
      checkingManual ||= manual;
      return checking;
    }
    if (state.phase === 'downloading' || state.phase === 'installing' || installing) return Promise.resolve(snapshot());

    const before = snapshot();
    checkingManual = manual;
    set({ phase: 'checking', error: '' });
    checking = (async () => {
      try {
        const result = await (await engine()).checkForUpdates();
        if (!result) throw new Error('업데이트를 확인할 수 없는 실행 방식이에요');
        const version = String(result.updateInfo?.version ?? '');
        if (result.isUpdateAvailable && VERSION_RE.test(version)) {
          // 이미 받아 둔 버전이면 받은 상태를 유지한다
          const ready = before.phase === 'ready' && before.version === version;
          const notes = notesBetween(result.updateInfo?.releaseNotes, currentVersion, version);
          set({ phase: ready ? 'ready' : 'available', version, percent: ready ? 100 : 0, checkedAt: now(), notes });
          log('새 버전', version);
          onAvailable(version, { manual: checkingManual });
        } else {
          set({ phase: 'latest', version: '', percent: 0, checkedAt: now(), notes: [] });
          log('최신 버전', currentVersion);
        }
      } catch (e) {
        log('확인 실패', e instanceof Error ? e.message.split('\n')[0] : e);
        // 이미 알고 있던 새 버전은 잊지 않는다. 자동 확인의 실패는 화면에 보여 주지 않는다.
        const known = before.phase === 'available' || before.phase === 'ready';
        const error = checkingManual ? describeError('업데이트를 확인하지', e) : '';
        const phase = known ? before.phase : error ? 'error' : before.phase === 'error' ? 'idle' : before.phase;
        set({ phase, error });
      } finally {
        checking = null;
      }
      return snapshot();
    })();
    return checking;
  }

  let installing = false;

  /** "업데이트" / "설치하고 다시 시작": 아직 받지 않았으면 받고, 설치한 뒤 다시 실행한다 */
  async function install() {
    if (!state.supported || installing || checking) return snapshot();
    if (state.phase !== 'available' && state.phase !== 'ready') return snapshot();
    installing = true;
    try {
      const e = await engine();
      if (state.phase === 'available') {
        set({ phase: 'downloading', percent: 0, error: '' });
        log('받기 시작', state.version);
        try {
          await e.downloadUpdate();
        } catch (err) {
          log('받기 실패', err instanceof Error ? err.message.split('\n')[0] : err);
          set({ phase: 'available', percent: 0, error: describeError('업데이트를 받지', err) });
          return snapshot();
        }
        set({ phase: 'ready', percent: 100 });
        log('받기 완료', state.version);
      }
      if (isWorking() && !(await confirmWhileWorking())) {
        log('설치 미룸 (작업 중)');
        return snapshot();
      }
      set({ phase: 'installing', error: '' });
      log('설치 시작', state.version);
      try {
        e.quitAndInstall(true, true); // 설치 마법사 없이 설치하고, 끝나면 다시 실행한다
      } catch (err) {
        set({ phase: 'ready', error: describeError('설치하지', err) });
      }
    } finally {
      installing = false;
    }
    return snapshot();
  }

  // --- 자동 확인 ---

  let timer = /** @type {any} */ (null);
  function schedule(/** @type {number} */ ms) {
    timer = setTimer(() => {
      schedule(CHECK_EVERY_MS);
      void check();
    }, ms);
  }
  function stop() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }
  /** 설정의 "자동으로 새 버전 확인"에 맞춰 예약을 켜고 끈다. 시작할 때도 부른다. */
  function sync() {
    if (!state.supported || !autoCheck()) stop();
    else if (timer === null) schedule(FIRST_CHECK_MS);
  }

  return {
    state: snapshot,
    /** @param {(s: UpdateState) => void} cb */
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    check,
    install,
    sync,
    dispose: stop,
  };
}

/**
 * 트레이/펫 메뉴의 업데이트 항목 하나.
 * @param {UpdateState} s
 * @param {{ check: () => void, install: () => void }} actions
 * @returns {{ label: string, enabled?: boolean, click?: () => void }}
 */
export function updateMenuItem(s, { check, install }) {
  if (s.phase === 'checking') return { label: '업데이트 확인 중…', enabled: false };
  if (s.phase === 'downloading') return { label: `업데이트 받는 중 ${s.percent}%`, enabled: false };
  if (s.phase === 'installing') return { label: '업데이트 설치 중…', enabled: false };
  // 숫자를 읽었을 때 받침이 있으면(영, 삼, 육) "으로"
  if (s.phase === 'available') return { label: `새 버전 ${s.version}${/[036]$/.test(s.version) ? '으로' : '로'} 업데이트`, click: install };
  if (s.phase === 'ready') return { label: `${s.version} 설치하고 다시 시작`, click: install };
  return { label: '업데이트 확인', click: check };
}
