// @ts-check
// 업데이트 내역: CHANGELOG에서 뽑기(배포), 업데이트 정보에 싣기, 앱에서 보여 줄 버전만 고르기
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createUpdater } from '../src/main/updater.js';
import { compareVersions, noteItems, notesBetween, parseChangelog, toReleaseNotes } from '../src/shared/releaseNotes.js';
import { buildBody, withReleaseNotes } from '../tools/release.mjs';

const CHANGELOG = `# 변경 이력

## 다음 예정

- 할 일

## 2026-12-08 — 0.3.5(빌드 예정): 아직

- 안 나감

## 2026-12-07 — 0.3.4: 업데이트 내역 보기

- **업데이트 확인**에서 바뀌는 내용을 보여 줍니다.
  - 버전별로 묶어 \`최신순\`으로
- 릴리스에도 [내역](https://x)을 싣습니다.
  이어지는 줄

## 2026-12-07 — 0.3.3: 바쁨 상태

- 고침

## 2026-12-03 — 0.3.0: 앱 안에서 업데이트

- 처음
`;

test('CHANGELOG를 버전별로 나누고, 빌드 전 버전과 "다음 예정"은 뺀다', () => {
  const notes = parseChangelog(CHANGELOG);
  assert.deepEqual(notes.map((n) => [n.version, n.title]), [['0.3.4', '업데이트 내역 보기'], ['0.3.3', '바쁨 상태'], ['0.3.0', '앱 안에서 업데이트']]);
  assert.deepEqual(noteItems(notes[0].body), [
    { level: 0, text: '업데이트 확인에서 바뀌는 내용을 보여 줍니다.' },
    { level: 1, text: '버전별로 묶어 최신순으로' },
    { level: 0, text: '릴리스에도 내역을 싣습니다. 이어지는 줄' },
  ]);
  assert.ok(compareVersions('0.10.0', '0.9.9') > 0 && compareVersions('1.0.0', '1.0.0') === 0);
});

test('저장소의 CHANGELOG.md도 읽히고, 지금 버전의 내역이 맨 앞에 있다', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const notes = parseChangelog(fs.readFileSync('CHANGELOG.md', 'utf8'));
  assert.ok(notes.length > 10);
  assert.ok(compareVersions(notes[0].version, pkg.version) >= 0, `${notes[0].version} / ${pkg.version}`);
});

test('앱은 지금 버전 뒤부터 받을 버전까지만 최신순으로 보여 주고, 형식이 다른 내역(문자열·HTML)은 쓰지 않는다', () => {
  const rn = toReleaseNotes(parseChangelog(CHANGELOG));
  const shown = notesBetween(rn, '0.3.0', '0.3.4');
  assert.deepEqual(shown.map((n) => n.version), ['0.3.4', '0.3.3']);
  assert.equal(shown[0].title, '업데이트 내역 보기');
  assert.equal(shown[0].items.length, 3);
  assert.deepEqual(notesBetween(rn, '0.3.3', '0.3.3'), []);
  assert.deepEqual(notesBetween('<p>html</p>', '0.3.0', '0.3.4'), []);
  assert.deepEqual(notesBetween([{ version: '../x', note: 'a' }, { version: '0.3.4', note: 5 }, null], '0.3.0', '0.3.4'), []);
});

test('배포: 릴리스 설명에 내역을 채우고, latest.yml에는 다른 값을 그대로 두고 내역만 더한다', () => {
  const notes = parseChangelog(CHANGELOG);
  const body = buildBody('설치 AIPet-Setup-{{VERSION}}.exe\n\n{{CHANGES}}\n\n끝', { version: '0.3.4', notes: notes.slice(0, 2), since: '0.3.0' });
  assert.match(body, /AIPet-Setup-0\.3\.4\.exe/);
  assert.match(body, /## 변경 내역 \(0\.3\.0 이후\)\n\n### 0\.3\.4 — 업데이트 내역 보기\n\n- \*\*업데이트 확인\*\*[\s\S]*### 0\.3\.3 — 바쁨 상태[\s\S]*\n\n끝$/);
  assert.match(buildBody('머리', { version: '0.3.4', notes: notes.slice(0, 1), since: null }), /^머리\n\n## 변경 내역\n\n### 0\.3\.4/);

  const yml = `version: 0.3.4\nfiles:\n  - url: AIPet-Setup-0.3.4.exe\n    sha512: abc==\n    size: 10\npath: AIPet-Setup-0.3.4.exe\nsha512: abc==\nreleaseDate: '2026-12-07T00:00:00.000Z'\n`;
  const out = withReleaseNotes(yml, toReleaseNotes(notes));
  assert.match(out, /^version: 0\.3\.4$/m);
  assert.match(out, /^path: AIPet-Setup-0\.3\.4\.exe$/m);
  assert.match(out, /^sha512: abc==$/m);
  assert.match(out, /^\s+size: 10$/m);
  assert.match(out, /releaseDate: '2026-12-07T00:00:00.000Z'/);
  assert.match(out, /^releaseNotes:/m);
  // 다시 실어도 겹치지 않는다
  assert.equal(withReleaseNotes(out, toReleaseNotes(notes)), out);
});

test('업데이트 확인 결과에 내역이 실려 오면 상태에 담고, 최신이면 비운다', async () => {
  let next = /** @type {any} */ ({ isUpdateAvailable: true, updateInfo: { version: '0.3.4', releaseNotes: toReleaseNotes(parseChangelog(CHANGELOG)) } });
  const engine = { on: () => {}, checkForUpdates: async () => next, downloadUpdate: async () => {}, quitAndInstall: () => {} };
  const updater = createUpdater({ currentVersion: '0.3.3', loadEngine: () => /** @type {any} */ (engine), autoCheck: () => false });
  const s = await updater.check({ manual: true });
  assert.deepEqual(s.notes.map((n) => n.version), ['0.3.4']);
  next = { isUpdateAvailable: false, updateInfo: { version: '0.3.4' } };
  assert.deepEqual((await updater.check({ manual: true })).notes, []);
});
