// @ts-check
// 동작 로그를 켜고 끄고, 저장할 폴더를 바꾼다. 디버그판은 항상 남기고, 일반판은 설정에서 켠 때만 남긴다.
import fs from 'node:fs';
import path from 'node:path';
import { createLogger } from './logger.js';

const FILE_NAME = 'aipet.log';

/** 폴더를 만들 수 있고 그 안에 쓸 수 있는가 @param {string} dir */
function writable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.aipet-write-test-${process.pid}`);
    fs.writeFileSync(probe, '');
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {{
 *   defaultDir: string,
 *   forced: boolean,
 *   settings: () => { logging: boolean, logDir: string },
 *   onOpen?: (log: (tag: string, ...args: unknown[]) => void) => void,
 *   mirror?: boolean,
 * }} opts
 *   forced: 설정과 상관없이 남긴다 (디버그판, AIPET_DEBUG=1). onOpen: 로그 파일을 새로 열 때마다 머리말을 남긴다.
 */
export function createLogControl({ defaultDir, forced, settings, onOpen, mirror = true }) {
  /** @type {ReturnType<typeof createLogger> | null} */
  let logger = null;
  let dir = defaultDir;
  /** 고른 폴더를 쓸 수 없어 기본 폴더를 쓰고 있으면 그 사유 */
  let problem = '';
  /** 마지막으로 반영한 설정 (같으면 폴더를 다시 검사하지 않는다) @type {string | null} */
  let applied = null;

  /** @param {string} tag @param {...unknown} args */
  const log = (tag, ...args) => logger?.log(tag, ...args);

  /** 설정을 반영한다. 켜짐/꺼짐이나 파일 위치가 바뀌었으면 true */
  function sync() {
    const s = settings();
    const key = JSON.stringify([s.logging, s.logDir]);
    if (key === applied) return false;
    applied = key;

    const before = logger?.file ?? null;
    const on = forced || s.logging;
    const custom = s.logDir.trim();
    problem = '';
    dir = defaultDir;
    if (custom) {
      if (path.isAbsolute(custom) && (!on || writable(custom))) dir = custom;
      else problem = '고른 폴더에 쓸 수 없어서 기본 폴더를 써요';
    }
    const file = on ? path.join(dir, FILE_NAME) : null;
    if (file === before) return false;
    if (before) log('log', file ? `로그 위치를 옮깁니다 → ${file}` : '로그를 끕니다');
    logger = file ? createLogger({ file, mirror }) : null;
    if (logger) onOpen?.(log);
    return true;
  }

  sync();

  return {
    log,
    sync,
    enabled: () => logger !== null,
    /** 설정 창에 보여 줄 상태. dir: 지금 쓰는(켜면 쓰게 될) 폴더 */
    state: () => ({ enabled: logger !== null, forced, dir, defaultDir, custom: dir !== defaultDir, problem }),
  };
}
