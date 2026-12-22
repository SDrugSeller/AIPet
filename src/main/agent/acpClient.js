// @ts-check
// ACP(Agent Client Protocol) 클라이언트: 자식 프로세스의 stdin/stdout으로 한 줄짜리 JSON-RPC 메시지를 주고받는다.
// 어떤 에이전트를 쓰는지는 모른다 (antigravityAdapter.js가 쓴다). 프로세스는 받아서 쓰므로 가짜로 바꿔 시험할 수 있다.
import { killTree, readLines } from './cli.js';

/** 상대가 돌려준 오류. code로 종류를 가린다 (-32000 = 로그인 필요) */
export class AcpError extends Error {
  /** @param {string} message @param {number} [code] */
  constructor(message, code = 0) {
    super(message);
    this.code = code;
  }
}

/**
 * @param {{
 *   child: import('node:child_process').ChildProcess,
 *   onRequest: (method: string, params: any) => any,
 *   onUpdate: (update: any, sessionId: string) => void,
 *   onExit: (info: { code: number | null, error?: string, stderr: string }) => void,
 * }} opts
 *   onRequest: 에이전트가 앱에 묻는 것(승인 요청 등)의 답을 돌려준다. undefined면 "지원하지 않음"으로 답한다
 */
export function createAcpClient({ child, onRequest, onUpdate, onExit }) {
  let nextId = 0;
  let closed = false;
  let stderr = '';
  /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void, timer: NodeJS.Timeout | null }>} */
  const waiting = new Map();

  /** @param {object} msg */
  const write = (msg) => {
    if (!closed) child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  };

  /** @param {number | null} code @param {string} [error] */
  const finish = (code, error) => {
    if (closed) return;
    closed = true;
    for (const w of waiting.values()) {
      if (w.timer) clearTimeout(w.timer);
      w.reject(new AcpError(error ?? `프로그램이 종료되었어요 (코드 ${code})`));
    }
    waiting.clear();
    onExit({ code, error, stderr });
  };

  readLines(child.stdout, (line) => {
    /** @type {any} */
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return; // 프로토콜이 아닌 출력은 무시
    }
    if (typeof m?.method === 'string') {
      if (m.id === undefined) {
        if (m.method === 'session/update') onUpdate(m.params?.update, String(m.params?.sessionId ?? ''));
        return;
      }
      const result = onRequest(m.method, m.params);
      write(result === undefined ? { id: m.id, error: { code: -32601, message: 'Method not supported' } } : { id: m.id, result });
      return;
    }
    const w = waiting.get(m?.id);
    if (!w) return;
    waiting.delete(m.id);
    if (w.timer) clearTimeout(w.timer);
    if (m.error) w.reject(new AcpError(String(m.error.message ?? '알 수 없는 오류'), Number(m.error.code) || 0));
    else w.resolve(m.result);
  });
  child.stderr?.setEncoding('utf8').on('data', (d) => (stderr = (stderr + d).slice(-2000)));
  child.stdin?.on('error', () => {});
  child.on('error', (e) => finish(null, e.message));
  child.on('close', (code) => finish(code));

  return {
    get closed() {
      return closed;
    },
    /** @param {string} method @param {object} params @param {number} [timeoutMs] 0이면 끝날 때까지 기다린다 @returns {Promise<any>} */
    call(method, params, timeoutMs = 30_000) {
      if (closed) return Promise.reject(new AcpError('프로그램이 종료되었어요'));
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = timeoutMs
          ? setTimeout(() => {
              waiting.delete(id);
              reject(new AcpError(`응답이 없어요 (${method})`));
            }, timeoutMs)
          : null;
        waiting.set(id, { resolve, reject, timer });
        write({ id, method, params });
      });
    },
    /** @param {string} method @param {object} params */
    notify: (method, params) => write({ method, params }),
    /** 정상 종료를 부탁한다 (입력을 닫으면 스스로 끝난다). 끝나지 않으면 강제로 끝낸다 */
    close() {
      if (closed) return;
      child.stdin?.end();
      const t = setTimeout(() => killTree(child), 1500);
      t.unref?.();
      child.once('close', () => clearTimeout(t));
    },
    kill: () => killTree(child),
  };
}
