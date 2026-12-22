// @ts-check
import { app, dialog, nativeTheme, protocol, safeStorage, screen, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findAgyBinary } from './agent/antigravityAdapter.js';
import { findCodexBinary } from './agent/codexCliAdapter.js';
import { createAttachmentStore } from './attachments.js';
import { createConfig } from './config.js';
import { createLogControl } from './logControl.js';
import { buildMenuTemplate } from './menu.js';
import { createPersonaStore } from './personas.js';
import { createSettingsWindow } from './settingsWindow.js';
import { configureSkinRoots, loadSkin, registerSkinProtocol, SKIN_SCHEME, skinSheetPath } from './skin.js';
import { createStore } from './store.js';
import { configureToolsDir } from './tools/toolPaths.js';
import { createToolSetup } from './tools/toolSetup.js';
import { createTray } from './tray.js';
import { createUpdater, updateMenuItem } from './updater.js';
import { createOverlayManager } from './windows.js';

const here = path.dirname(fileURLToPath(import.meta.url));

protocol.registerSchemesAsPrivileged([
  { scheme: SKIN_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // 창이 모두 닫혀도(디스플레이 재구성 등) 종료하지 않는다. 종료는 트레이/펫 메뉴의 "종료"로 한다.
  app.on('window-all-closed', () => {});

  app.whenReady().then(async () => {
    registerSkinProtocol();
    const userData = app.getPath('userData');

    // 디버그 빌드(npm run dist:debug)는 package.json에 aipetBuild:"debug"가 들어가 있다. AIPET_DEBUG=1도 같은 모드다.
    /** @type {{ version?: string, aipetBuild?: string }} */
    let pkg = {};
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(here, '../../package.json'), 'utf8'));
    } catch {
      // 버전을 몰라도 동작에는 영향이 없다
    }
    // debug: 개발용 점검(히트박스 표시, 시험용 환경변수). 동작 로그는 디버그 빌드에서는 항상, 일반 빌드에서는 설정에서 켠 때 남긴다.
    const debug = process.env.AIPET_DEBUG === '1';
    const debugBuild = pkg.aipetBuild === 'debug';
    const store = createStore({ file: path.join(userData, 'settings.json'), safeStorage });
    const logs = createLogControl({
      defaultDir: path.join(userData, 'logs'),
      forced: debug || debugBuild,
      settings: () => store.get().diagnostics,
      onOpen: (write) => {
        const displays = screen.getAllDisplays().map((d) => `${d.id}:${d.bounds.x},${d.bounds.y} ${d.bounds.width}x${d.bounds.height} @${d.scaleFactor}x`);
        const mode = debugBuild ? '디버그 빌드' : debug ? '환경변수 디버그' : '설정에서 켬';
        write('start', `AIPet ${pkg.version ?? '?'} (${mode})`, `electron ${process.versions.electron}`, `${os.type()} ${os.release()}`, app.isPackaged ? 'packaged' : 'dev');
        write('start', '모니터', displays.join(' | '));
      },
    });
    const log = logs.log;
    // 디버그에서는 예외가 나도 기록하고 계속 실행한다. 일반판은 기록만 하고 앱의 원래 오류 처리를 바꾸지 않는다.
    process.on(debug || debugBuild ? 'uncaughtException' : 'uncaughtExceptionMonitor', (/** @type {Error} */ e) => log('error', 'uncaughtException', e?.stack ?? e));
    process.on('unhandledRejection', (e) => log('error', 'unhandledRejection', e instanceof Error ? (e.stack ?? e.message) : e));
    app.on('before-quit', () => log('exit', '종료'));
    /** 로그 폴더를 연다 (아직 없으면 만든다) */
    const openLogFolder = async () => {
      const { dir } = logs.state();
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {
        // 만들 수 없으면 openPath가 실패한다
      }
      await shell.openPath(dir);
    };

    // 사용자가 추가하는 스킨 폴더: userData/skins/<이름>/skin.json (설정 창에서 폴더를 열 수 있다)
    const userSkins = path.join(userData, 'skins');
    try {
      fs.mkdirSync(userSkins, { recursive: true });
    } catch {
      // 만들 수 없어도 번들 스킨은 쓸 수 있다
    }
    configureSkinRoots(userSkins);

    // 말투 파일: userData/personas/*.txt (처음에는 저장소의 personas/ 내용으로 채운다)
    const personas = createPersonaStore({
      dir: path.join(userData, 'personas'),
      seedDir: path.resolve(here, '../../personas'),
    });
    nativeTheme.themeSource = store.get().general.theme; // 창을 만들기 전에 정해야 처음에 다른 색이 번쩍이지 않는다
    const config = createConfig({ store, personas, userDataDir: userData });

    /** @type {ReturnType<typeof createOverlayManager>} */
    let manager;
    /** @type {ReturnType<typeof createSettingsWindow>} */
    let settings;

    // 앱이 대신 설치하는 도구(전용 Node.js, Codex, Antigravity)는 이 폴더 아래에만 둔다. 지우면 깨끗이 사라진다.
    const toolsRoot = path.join(userData, 'tools');
    configureToolsDir(toolsRoot);
    const tools = createToolSetup({
      root: toolsRoot,
      refresh: (id) => (id ? manager.refresh(id) : manager.refreshAll()),
      kindOf: (id) => config.connection(id).kind,
      findBin: (id) => (config.connection(id).kind === 'antigravity-cli' ? findAgyBinary(config.antigravity(id).path) : findCodexBinary(config.codex(id).path)),
      stopAgents: (tool) => manager.stopAgents(tool),
      openExternal: (url) => void shell.openExternal(url),
      // 실행이 막혔거나 없는 파일을 가리키는 "실행 파일 경로"가 적혀 있으면, 새로 설치한 것이 쓰이도록 그 경로를 비운다
      beforeRefresh: (tool) => {
        const st = manager.statuses();
        const stale = store.get().connections.filter((c) => c.kind === tool && c.options.path && ['launch-failed', 'bad-path'].includes(st[c.id]?.problem ?? ''));
        if (stale.length) store.update({ connections: store.get().connections.map((c) => (stale.some((s) => s.id === c.id) ? { ...c, options: { ...c.options, path: '' } } : c)) });
      },
      onFinish: (r) => manager.notifySetupResult(r),
    });

    /** 새 버전 알림 말풍선에 붙일 한 줄: 가장 최근 버전의 제목 (여러 버전이면 "외 N개") @param {{ title: string }[]} notes */
    const updateSummary = (notes) => {
      const t = notes[0]?.title ?? '';
      if (!t) return '';
      const short = t.length > 40 ? `${t.slice(0, 40)}…` : t;
      return notes.length > 1 ? `${short} 외 ${notes.length - 1}개` : short;
    };
    // 앱 안에서 업데이트하기: GitHub Releases의 새 버전을 확인하고, 사용자가 누르면 받아 설치하고 다시 실행한다.
    const updater = createUpdater({
      currentVersion: app.getVersion(),
      unsupported: debugBuild ? '디버그판은 앱 안에서 업데이트하지 않아요.' : app.isPackaged ? '' : '개발 실행에서는 업데이트하지 않아요.',
      loadEngine: async () => (await import('electron-updater')).default.autoUpdater,
      autoCheck: () => store.get().updates.autoCheck,
      isWorking: () => manager.isWorking(),
      confirmWhileWorking: async () => {
        /** @type {Electron.MessageBoxOptions} */
        const box = {
          type: 'warning',
          title: 'AIPet 업데이트',
          message: '펫이 아직 작업 중이에요. 지금 설치할까요?',
          detail: '설치하면 앱이 다시 시작돼요. 진행 중인 작업은 끊기고 대화는 이어지지 않아요.',
          buttons: ['지금 설치', '나중에'],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        };
        const parent = settings.getWindow();
        const r = parent ? await dialog.showMessageBox(parent, box) : await dialog.showMessageBox(box);
        return r.response === 0;
      },
      onAvailable: (version, { manual }) => {
        const seen = () => void store.update({ updates: { notifiedVersion: version } });
        if (manual) seen(); // 직접 확인했으면 화면에서 이미 보고 있다
        else if (store.get().updates.notifiedVersion !== version) manager.notifyUpdate(version, seen, updateSummary(updater.state().notes));
      },
      log: (...args) => log('update', ...args),
    });

    // 트레이와 펫 우클릭이 같은 메뉴를 쓴다. manager/settings는 아래에서 만들어진 뒤에 호출된다.
    /** @param {string} [petId] */
    const getMenuTemplate = (petId) =>
      buildMenuTemplate({
        petId,
        isVisible: manager.isVisible,
        setVisible: manager.setVisible,
        isDnd: () => store.get().general.doNotDisturb,
        setDnd: (v) => store.update({ general: { doNotDisturb: v } }),
        connections: () => store.get().connections,
        statuses: manager.statuses,
        setConnectionEnabled: (id, enabled) =>
          store.update({ connections: store.get().connections.map((c) => (c.id === id ? { ...c, enabled } : c)) }),
        listPersonas: () => personas.list(),
        selectPersona: (connectionId, personaId) =>
          store.update({ connections: store.get().connections.map((c) => (c.id === connectionId ? { ...c, persona: personaId } : c)) }),
        openSettings: (tab) => settings.open(tab),
        refreshAll: manager.refreshAll,
        openLogs: logs.enabled() ? () => void openLogFolder() : undefined,
        // 설정의 업데이트 구역을 열어 결과와 진행 상황을 보여 준다
        updateItem: updateMenuItem(updater.state(), {
          check: () => {
            settings.open('general');
            void updater.check({ manual: true });
          },
          install: () => {
            settings.open('general');
            void updater.install();
          },
        }),
      });

    // 대화에 첨부한 파일의 복사본: 앱을 켤 때 남아 있는 것(PC가 대화 도중 꺼졌을 때 등)을 지우고, 끌 때도 지운다.
    const attachments = createAttachmentStore({ root: path.join(userData, 'attachments'), getLimits: () => store.get().attachments });
    attachments.clearAllSync();
    app.on('will-quit', () => attachments.clearAllSync());

    manager = createOverlayManager({
      attachments,
      preloadPath: path.join(here, '../preload/preload.cjs'),
      rendererPath: path.join(here, '../renderer/index.html'),
      debug,
      isLogging: logs.enabled,
      log,
      store,
      config,
      // AIPET_SKIN을 주면 모든 연결이 그 스킨을 쓴다 (디버그/검증용)
      loadSkin: (name, tuning) => loadSkin(process.env.AIPET_SKIN || name, tuning),
      getMenuTemplate,
      openSettings: (tab) => settings.open(tab),
      getToolSetup: () => tools,
      isSettingsOpen: () => !!settings?.getWindow(),
    });

    settings = createSettingsWindow({
      store,
      config,
      personas,
      manager,
      tools,
      userDataDir: userData,
      preloadPath: path.join(here, '../preload/settingsPreload.cjs'),
      htmlPath: path.join(here, '../settings/index.html'),
      packaged: app.isPackaged,
      logs: { state: logs.state, openFolder: openLogFolder },
      updater,
    });

    // 트레이 아이콘은 첫 번째 연결의 스킨으로 만든다. 불러오지 못하면 기본 스킨을 쓴다.
    const first = store.get().connections.find((c) => c.enabled) ?? store.get().connections[0];
    /** @type {Awaited<ReturnType<typeof loadSkin>>} */
    let iconSkin;
    try {
      iconSkin = await loadSkin(first?.skin ?? 'default', store.get().skinTuning[first?.skin ?? 'default']);
    } catch {
      iconSkin = await loadSkin('default');
    }
    createTray({
      iconPath: skinSheetPath(iconSkin.name, iconSkin.animations.idle.sheet) ?? '',
      frameSize: iconSkin.frameSize,
      hitbox: iconSkin.hitbox,
      getMenuTemplate: () => getMenuTemplate(),
      onToggle: () => manager.setVisible(!manager.isVisible()),
    });

    // 설정이 바뀔 때마다: 테마와 로그인 시 자동 시작 반영, 열려 있는 설정 창 갱신
    store.onChange((s) => {
      if (nativeTheme.themeSource !== s.general.theme) nativeTheme.themeSource = s.general.theme;
      // 개발 중(electron.exe 직접 실행)에는 시작 프로그램에 등록하지 않는다.
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: s.general.launchAtLogin });
      if (logs.sync()) manager.loggingChanged(); // 동작 로그를 켜고 끄거나 폴더를 바꿨다: 바로 반영한다
      updater.sync(); // 자동 확인을 켜고 끈 것을 반영한다
      settings.pushState();
    });
    manager.onStatus(() => settings.pushState());
    tools.subscribe(() => settings.pushState()); // 설치/로그인 진행 상태가 바뀔 때마다 설정 창에 알린다

    await manager.start();
    updater.sync();

    // 디버그용: AIPET_UPDATE_NOW=1이면 곧바로 확인하고, 잠시 뒤 새 버전이 있으면 설치한다 (마우스 조작 없이 업데이트 흐름을 시험)
    if (debug && process.env.AIPET_UPDATE_NOW === '1') {
      setTimeout(() => void updater.check({ manual: true }), 2000);
      setTimeout(() => void updater.install(), 9000);
    }

    // 디버그용: 설정 창을 열고 렌더링 결과를 PNG로 저장 (AIPET_OPEN_SETTINGS=1, AIPET_CAPTURE_DIR)
    if (process.env.AIPET_DEBUG === '1' && process.env.AIPET_OPEN_SETTINGS === '1') {
      settings.open();
      setTimeout(async () => {
        const w = settings.getWindow();
        const dir = process.env.AIPET_CAPTURE_DIR;
        if (!w || !dir) return;
        // AIPET_SETTINGS_SCROLL=<요소 id>: 그 요소가 있는 탭으로 전환하고 보이도록 스크롤한 뒤 캡처한다
        if (process.env.AIPET_SETTINGS_SCROLL) {
          await w.webContents.executeJavaScript(
            `(() => { const el = document.getElementById(${JSON.stringify(process.env.AIPET_SETTINGS_SCROLL)}); if (!el) return; const p = el.closest('[role=tabpanel]'); if (p) document.getElementById(p.getAttribute('aria-labelledby'))?.click(); el.scrollIntoView(); })()`,
          );
          await new Promise((r) => setTimeout(r, 300));
        }
        const { writeFile } = await import('node:fs/promises');
        await writeFile(path.join(dir, 'settings.png'), (await w.webContents.capturePage()).toPNG());
      }, 4000);
    }

    // 이미 실행 중인데 또 실행하면: 숨겨 둔 펫을 보여 준다.
    app.on('second-instance', () => manager.setVisible(true));
  });
}
