// @ts-check
// Antigravity CLI(agy)를 앱 전용 폴더에 설치한다. Electron에 의존하지 않고, 네트워크·프로세스는 바꿔 끼울 수 있게 해서 테스트한다.
//
// 공식 설치 스크립트(https://antigravity.google/cli/install.ps1)와 같은 곳에서 받는다: ① 버전 정보(주소, SHA-512)를 읽고 ② 실행 파일
// 하나를 받아 해시를 확인한다. 공식 스크립트는 여기까지만 확인하지만, 해시도 같은 서버에서 온 것이라 앱은 ③ Windows 코드 서명이
// Google의 것인지도 확인한다. `agy install`은 실행하지 않는다 (PATH와 셸 설정을 바꾸는 명령이라 필요 없다).
import fs from 'node:fs';
import path from 'node:path';
import { launchFailureMessage } from '../agent/cli.js';
import { downloadFile, fetchTextFrom, runProcess } from './installer.js';
import { privateAgyDir } from './toolPaths.js';

const MANIFEST_BASE = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/';
const DOWNLOAD_BASE = 'https://storage.googleapis.com/antigravity-public/antigravity-cli/';

/** 버전 정보를 읽는다. 받는 곳이 공식 저장소가 아니거나 해시가 없으면 null @param {string} text @returns {{ version: string, url: string, sha512: string } | null} */
export function parseAgyManifest(text) {
  try {
    const m = JSON.parse(text);
    const url = new URL(String(m?.url ?? '')).href; // '..'이 든 주소를 풀어서 비교한다
    const sha512 = String(m?.sha512 ?? '').toLowerCase();
    if (!url.startsWith(DOWNLOAD_BASE) || !/^[0-9a-f]{128}$/.test(sha512)) return null;
    return { version: String(m?.version ?? ''), url, sha512 };
  } catch {
    return null;
  }
}

/**
 * 파일의 Windows 코드 서명이 유효하고 서명한 곳이 Google LLC인가. 확인할 수 없으면 false.
 * @param {string} file @param {{ runProc?: typeof runProcess, signal?: AbortSignal }} [opts]
 */
export async function isSignedByGoogle(file, { runProc = runProcess, signal } = {}) {
  const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // 경로는 명령에 끼워 넣지 않고 환경변수로 넘긴다
  const script = '$s = Get-AuthenticodeSignature -LiteralPath $env:AIPET_SIGN_FILE; "$($s.Status)|$($s.SignerCertificate.Subject)"';
  const r = await runProc({ file: ps, args: ['-NoProfile', '-NonInteractive', '-Command', script], env: { ...process.env, AIPET_SIGN_FILE: file }, signal, timeoutMs: 60_000 });
  return r.code === 0 && /^Valid\|(?:.*,\s*)?O=Google LLC(?:,|$)/m.test(r.stdout.trim());
}

/**
 * @param {{
 *   root: string, platform?: string, arch?: string,
 *   fetchText?: typeof fetchTextFrom, download?: typeof downloadFile, runProc?: typeof runProcess, verifySignature?: typeof isSignedByGoogle,
 * }} opts
 */
export function createAgyInstaller({ root, platform = process.platform, arch = process.arch, fetchText = fetchTextFrom, download = downloadFile, runProc = runProcess, verifySignature = isSignedByGoogle }) {
  /**
   * 설치한다 (이미 있으면 최신으로 바꾼다). 새 파일을 다 확인한 뒤에 바꾸므로, 실패하면 앞의 것이 그대로 남는다.
   * @param {{ signal?: AbortSignal, onProgress?: (p: { step: string, message: string, percent: number | null }) => void, beforeReplace?: () => void }} [opts]
   *   beforeReplace: 쓰고 있는 agy를 끝낼 기회 (실행 중인 파일은 바꿀 수 없다)
   * @returns {Promise<{ ok: true, bin: string, version: string } | { ok: false, step: string, reason: string, cancelled?: boolean }>}
   */
  async function installAgy({ signal, onProgress = () => {}, beforeReplace = () => {} } = {}) {
    const part = path.join(root, 'downloads', 'agy.exe.part');
    /** @param {string} step @param {string} reason */
    const fail = (step, reason) => {
      fs.rmSync(part, { force: true });
      return { ok: /** @type {const} */ (false), step, reason: signal?.aborted ? '설치를 취소했어요' : reason, ...(signal?.aborted ? { cancelled: true } : {}) };
    };
    /** @param {string} step @param {string} message @param {number | null} [percent] */
    const say = (step, message, percent = null) => onProgress({ step, message, percent });

    if (platform !== 'win32') return fail('unsupported', '이 설치 기능은 Windows에서만 쓸 수 있어요');
    if (arch !== 'x64' && arch !== 'arm64') return fail('unsupported', `이 컴퓨터(${arch})는 지원하지 않아요`);
    try {
      say('prepare', 'Antigravity 정보를 확인하는 중…');
      fs.mkdirSync(path.dirname(part), { recursive: true });
      const info = parseAgyManifest(await fetchText(`${MANIFEST_BASE}windows_${arch === 'arm64' ? 'arm64' : 'amd64'}.json`, signal));
      if (!info) return fail('prepare', 'Antigravity의 내려받기 정보가 예상과 달라서 설치하지 않았어요. AIPet을 업데이트한 뒤 다시 시도해 주세요');

      const mb = (/** @type {number} */ n) => (n / 1048576).toFixed(0);
      const hash = await download({
        url: info.url,
        dest: part,
        signal,
        allow: DOWNLOAD_BASE,
        algorithm: 'sha512',
        onProgress: (got, total) => say('download', total ? `Antigravity 내려받는 중… ${mb(got)} / ${mb(total)}MB` : `Antigravity 내려받는 중… ${mb(got)}MB`, total ? Math.min(99, Math.round((got / total) * 100)) : null),
      });
      if (signal?.aborted) return fail('download', '');
      say('verify', '받은 파일을 확인하는 중…');
      if (hash.toLowerCase() !== info.sha512) return fail('verify', '내려받은 파일이 공식 해시와 달라서 쓰지 않았어요. 네트워크(회사 방화벽·프록시)가 파일을 바꿨을 수 있어요');

      // 서명 확인과 실행은 .exe 이름이어야 한다
      const ready = path.join(root, 'downloads', 'agy.exe');
      fs.rmSync(ready, { force: true });
      fs.renameSync(part, ready);
      try {
        if (!(await verifySignature(ready, { signal }))) return fail('verify', '내려받은 파일의 Google 서명을 확인하지 못해서 쓰지 않았어요');
        if (signal?.aborted) return fail('verify', '');
        const v = await runProc({ file: ready, args: ['--version'], env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: '1' }, signal, timeoutMs: 60_000 });
        if (signal?.aborted) return fail('verify', '');
        if (v.code !== 0) return fail('verify', launchFailureMessage('agy', v.error ?? v.stderr, { bin: ready }));

        say('install', '앱 전용 폴더에 넣는 중…');
        beforeReplace();
        const dir = privateAgyDir(root);
        fs.mkdirSync(dir, { recursive: true });
        const bin = path.join(dir, 'agy.exe');
        await replaceFile(ready, bin);
        return { ok: true, bin, version: v.stdout.trim() || info.version };
      } finally {
        fs.rmSync(ready, { force: true, maxRetries: 3, retryDelay: 100 });
      }
    } catch (e) {
      if (signal?.aborted) return fail('cancelled', '');
      const msg = String(/** @type {Error} */ (e)?.message ?? e);
      if (/fetch failed|ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|HTTP \d+|network|terminated/i.test(msg)) return fail('network', `인터넷에 연결하지 못했어요. 연결이나 회사 방화벽·프록시를 확인해 주세요. (${msg})`);
      if (/\b(EBUSY|EPERM|EACCES)\b/.test(msg)) return fail('install', `파일을 바꾸지 못했어요: Antigravity를 쓰는 중이거나 백신이 잡고 있을 수 있어요. 잠시 뒤에 다시 시도해 주세요. (${msg})`);
      return fail('error', `설치 중 문제가 생겼어요: ${msg}`);
    }
  }

  return { installAgy };
}

/** 방금 끝낸 프로세스가 파일을 잠깐 잡고 있을 수 있어서 몇 번 다시 해 본다 @param {string} from @param {string} to */
async function replaceFile(from, to) {
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (i >= 10) throw e;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}
