// @ts-check
// 설정 창 전용 preload. API 키 값은 렌더러로 돌려주지 않는다 (저장/삭제만 가능).
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (/** @type {string} */ channel, /** @type {unknown[]} */ ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('aipetSettings', {
  get: () => invoke('settings:get'),
  set: (/** @type {object} */ patch) => invoke('settings:set', patch),

  // 연결(캐릭터)
  addConnection: (/** @type {string} */ kind) => invoke('settings:add', kind),
  removeConnection: (/** @type {string} */ id) => invoke('settings:remove', id),
  /** id를 생략하면 모든 연결을 다시 확인한다 */
  recheck: (/** @type {string | undefined} */ id) => invoke('settings:recheck', id),
  /** value가 null이면 삭제 */
  setSecret: (/** @type {string} */ connectionId, /** @type {string | null} */ value) => invoke('settings:secret', connectionId, value),
  loginCommand: (/** @type {string} */ connectionId) => invoke('settings:login-command', connectionId),
  pickDir: () => invoke('settings:pick-dir'),

  // 설치하기 / 로그인하기 (Codex, Antigravity)
  toolsInstall: (/** @type {string} */ tool) => invoke('settings:tools-install', tool),
  toolsCancel: () => invoke('settings:tools-cancel'),
  toolsLogin: (/** @type {string} */ connectionId) => invoke('settings:tools-login', connectionId),
  toolsLogout: () => invoke('settings:tools-logout'),
  toolsCancelLogin: () => invoke('settings:tools-cancel-login'),
  toolsOpenLoginUrl: (/** @type {string} */ url) => invoke('settings:tools-open-login-url', url),
  /** 연결의 "모델" 칸에 보여 줄 고를 수 있는 모델 목록 */
  models: (/** @type {string} */ connectionId) => invoke('settings:models', connectionId),
  toolsInfo: () => invoke('settings:tools-info'),
  toolsReinstall: (/** @type {string} */ tool) => invoke('settings:tools-reinstall', tool),
  toolsRemove: (/** @type {'codex' | 'all' | 'agy'} */ scope) => invoke('settings:tools-remove', scope),
  /** 연결 하나의 원인을 진단한다 (후보 실행 파일 실행, 로그인, 폴더, 인터넷) */
  diagnose: (/** @type {string} */ connectionId) => invoke('settings:diagnose', connectionId),

  /** 동작 로그가 저장되는 폴더를 연다 */
  logsOpenFolder: () => invoke('settings:logs-open-folder'),

  // 업데이트
  updateCheck: () => invoke('settings:update-check'),
  updateInstall: () => invoke('settings:update-install'),
  updateNotes: () => invoke('settings:update-notes'),
  onUpdate: (/** @type {(s: any) => void} */ cb) => {
    ipcRenderer.on('settings:update', (_e, s) => cb(s));
  },

  // 말투 파일
  personaRead: (/** @type {string} */ id) => invoke('settings:persona-read', id),
  personaSave: (/** @type {string} */ id, /** @type {string} */ text) => invoke('settings:persona-save', id, text),
  personaCreate: (/** @type {string} */ name, /** @type {string} */ text) => invoke('settings:persona-create', name, text),
  personaDelete: (/** @type {string} */ id) => invoke('settings:persona-delete', id),
  personaOpenFolder: () => invoke('settings:persona-open-folder'),

  // 스킨 추가/크기
  skinsOpenFolder: () => invoke('settings:skins-open-folder'),
  skinsRefresh: () => invoke('settings:skins-refresh'),
  skinInfo: (/** @type {string} */ id) => invoke('settings:skin-info', id),

  onState: (/** @type {(s: any) => void} */ cb) => {
    ipcRenderer.on('settings:state', (_e, s) => cb(s));
  },
  onTab: (/** @type {(tab: string) => void} */ cb) => {
    ipcRenderer.on('settings:tab', (_e, tab) => cb(tab));
  },
});
