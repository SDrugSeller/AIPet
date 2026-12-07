// @ts-check
// 업데이트 내역: CHANGELOG.md에서 버전별 내용을 뽑고(배포할 때), 앱에서 보여 줄 형태로 바꾼다(업데이트 확인할 때).
// 내역은 글자로만 다룬다(HTML로 넣지 않는다). 렌더러와 main이 함께 쓴다.

/** @typedef {{ version: string, title: string, body: string }} VersionNote 한 버전의 내역 (body: 마크다운 목록) */
/** @typedef {{ level: number, text: string }} NoteItem 목록 한 줄 (level 0이 맨 바깥) */

const SEMVER = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;
/** 내역 하나의 최대 길이, 보여 줄 최대 버전 수 */
export const MAX_NOTE_CHARS = 4000;
export const MAX_NOTES = 15;

/** X.Y.Z 비교 (형식이 다르면 0) @param {string} a @param {string} b */
export function compareVersions(a, b) {
  const x = SEMVER.exec(a);
  const y = SEMVER.exec(b);
  if (!x || !y) return 0;
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) - Number(y[i]);
  return 0;
}

/**
 * CHANGELOG.md를 버전별로 나눈다. 제목 줄 형식: "## 날짜 — 0.3.3: 제목" (아직 빌드 전인 "(빌드 예정)"은 뺀다)
 * @param {string} text @returns {VersionNote[]} 문서 순서(최신이 먼저)
 */
export function parseChangelog(text) {
  /** @type {VersionNote[]} */
  const out = [];
  /** @type {{ version: string, title: string, lines: string[] } | null} */
  let cur = null;
  const flush = () => {
    if (cur) out.push({ version: cur.version, title: cur.title, body: cur.lines.join('\n').trim() });
    cur = null;
  };
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('## ')) {
      flush();
      const m = /^## .*?(\d+\.\d+\.\d+)(\([^)]*\))?\s*:\s*(.*)$/.exec(line);
      if (m && !m[2]) cur = { version: m[1], title: m[3].trim(), lines: [] };
    } else if (cur) {
      cur.lines.push(line);
    }
  }
  flush();
  return out;
}

/** 마크다운 강조와 코드 표시, 링크를 걷어 낸 글자 @param {string} s */
const plain = (s) =>
  s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();

/**
 * 내역 본문(마크다운 목록)을 보여 줄 줄로 바꾼다. "- "로 시작하는 줄은 들여쓰기(2칸)로 단계를 정하고,
 * 목록이 아닌 줄은 바로 앞 항목에 이어 붙인다.
 * @param {string} body @returns {NoteItem[]}
 */
export function noteItems(body) {
  /** @type {NoteItem[]} */
  const items = [];
  for (const raw of body.replace(/\r\n/g, '\n').split('\n')) {
    if (!raw.trim()) continue;
    const m = /^(\s*)[-*]\s+(.*)$/.exec(raw);
    if (m) items.push({ level: Math.min(3, Math.floor(m[1].length / 2)), text: plain(m[2]) });
    else if (items.length) items[items.length - 1].text += ` ${plain(raw)}`;
    else items.push({ level: 0, text: plain(raw) });
  }
  return items.filter((i) => i.text);
}

/**
 * 업데이트 정보에 실려 온 내역(releaseNotes)에서, 지금 버전보다 새롭고 받을 버전까지인 것만 최신순으로 고른다.
 * 배포 스크립트는 [{ version, note }] 배열로 싣는다(note 첫 줄이 제목). 문자열(GitHub가 만든 HTML 등)은 쓰지 않는다.
 * @param {unknown} releaseNotes @param {string} current @param {string} latest
 * @returns {{ version: string, title: string, items: NoteItem[] }[]}
 */
export function notesBetween(releaseNotes, current, latest) {
  if (!Array.isArray(releaseNotes)) return [];
  /** @type {{ version: string, title: string, items: NoteItem[] }[]} */
  const out = [];
  for (const n of releaseNotes) {
    const version = typeof n?.version === 'string' ? n.version : '';
    const note = typeof n?.note === 'string' ? n.note.slice(0, MAX_NOTE_CHARS) : '';
    if (!SEMVER.test(version) || !note) continue;
    if (compareVersions(version, current) <= 0 || compareVersions(version, latest) > 0) continue;
    if (out.some((o) => o.version === version)) continue;
    const [first, ...rest] = note.replace(/\r\n/g, '\n').split('\n');
    out.push({ version, title: plain(first).slice(0, 120), items: noteItems(rest.join('\n')).slice(0, 30) });
  }
  return out.sort((a, b) => compareVersions(b.version, a.version)).slice(0, MAX_NOTES);
}

/** 배포 때 업데이트 정보 파일에 싣는 형태 @param {VersionNote[]} notes */
export const toReleaseNotes = (notes) => notes.slice(0, MAX_NOTES).map((n) => ({ version: n.version, note: `${n.title}\n${n.body}` }));
