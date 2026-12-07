// GitHub Releases에 일반판을 올린다. 설치된 앱의 "업데이트"가 쓰는 파일 세 개를 함께 올린다.
//   node tools/release.mjs                    올린다 (먼저 npm run dist, 그리고 git push). 설명은 tools/release-template.md
//   node tools/release.mjs <릴리스 설명.md>   설명 파일을 따로 줄 때
//   node tools/release.mjs --check            올리지 않고 빌드 결과와 업데이트 내역만 확인한다
//
// 업데이트 내역은 CHANGELOG.md에서 뽑는다: 릴리스 설명에는 지난 공개 릴리스 뒤의 모든 버전 내역을 넣고({{CHANGES}} 자리, 없으면 끝에),
// latest.yml에는 최근 버전들의 내역(releaseNotes)을 실어서 설치된 앱이 "어떤 업데이트인지" 보여 줄 수 있게 한다.
//
// 순서: 초안 릴리스 생성 → 설치 파일, .blockmap, latest.yml 업로드 → 확인 → 공개.
// 파일이 다 올라가기 전에는 초안이라, 설치된 앱이 반쯤 올라간 릴리스를 보지 않는다.
// 토큰은 git 자격 증명 관리자에서 읽고 화면에 출력하지 않는다. 디버그판은 올리지 않는다.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compareVersions, parseChangelog, toReleaseNotes } from '../src/shared/releaseNotes.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 올릴 파일을 확인한다: 세 파일이 있고, latest.yml이 이 버전의 설치 파일을 정확히 가리켜야 한다.
 * @param {string} dir 빌드 출력 폴더 @param {string} version
 * @returns {{ name: string, file: string, size: number }[]} 올리는 순서 (latest.yml이 마지막)
 */
export function checkBuild(dir, version) {
  const exe = `AIPet-Setup-${version}.exe`;
  const names = [exe, `${exe}.blockmap`, 'latest.yml'];
  const files = names.map((name) => {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) throw new Error(`빌드 결과가 없어요: ${file} (먼저 npm run dist)`);
    return { name, file, size: fs.statSync(file).size };
  });
  const yml = fs.readFileSync(path.join(dir, 'latest.yml'), 'utf8');
  const field = (/** @type {RegExp} */ re) => re.exec(yml)?.[1]?.trim() ?? '';
  const sha512 = createHash('sha512').update(fs.readFileSync(files[0].file)).digest('base64');
  const problems = [
    field(/^version:\s*(.+)$/m) !== version && '버전이 달라요',
    field(/^path:\s*(.+)$/m) !== exe && '설치 파일 이름이 달라요',
    field(/^sha512:\s*(.+)$/m) !== sha512 && '해시가 설치 파일과 달라요',
    Number(field(/^\s+size:\s*(\d+)$/m)) !== files[0].size && '크기가 설치 파일과 달라요',
  ].filter(Boolean);
  if (problems.length) throw new Error(`latest.yml이 설치 파일과 맞지 않아요: ${problems.join(', ')} (다시 빌드해 주세요)`);
  return files;
}

const yaml = createRequire(import.meta.url)('js-yaml'); // electron-updater가 함께 설치한다

/**
 * 릴리스 설명을 만든다: {{VERSION}}과 {{CHANGES}}(지난 공개 릴리스 뒤의 버전별 내역)를 채운다.
 * @param {string} template @param {{ version: string, notes: import('../src/shared/releaseNotes.js').VersionNote[], since: string | null }} o
 */
export function buildBody(template, { version, notes, since }) {
  const head = since ? `## 변경 내역 (${since} 이후)` : '## 변경 내역';
  const changes = [head, ...notes.map((n) => `### ${n.version} — ${n.title}\n\n${n.body}`)].join('\n\n');
  const body = template.replaceAll('{{VERSION}}', version);
  return body.includes('{{CHANGES}}') ? body.replace('{{CHANGES}}', () => changes) : `${body.trimEnd()}\n\n${changes}\n`;
}

/** latest.yml에 업데이트 내역(releaseNotes)을 싣는다 (다른 값은 그대로) @param {string} ymlText @param {unknown} releaseNotes */
export function withReleaseNotes(ymlText, releaseNotes) {
  const doc = yaml.load(ymlText);
  return yaml.dump({ ...doc, releaseNotes }, { lineWidth: -1 });
}

/** 이 버전까지의 내역: 최신순 @param {string} version */
function changelogUpTo(version) {
  const all = parseChangelog(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')).filter((n) => compareVersions(n.version, version) <= 0);
  if (all[0]?.version !== version) throw new Error(`CHANGELOG.md에 ${version} 내역이 없어요 (제목이 "## 날짜 — ${version}: 제목" 형식이고 "(빌드 예정)"이 없어야 해요)`);
  return all;
}

const git = (/** @type {string[]} */ ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

function readToken() {
  const out = execFileSync('git', ['credential', 'fill'], { cwd: root, input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', timeout: 60_000 });
  const token = /^password=(.+)$/m.exec(out)?.[1];
  if (!token) throw new Error('git 자격 증명에서 GitHub 토큰을 읽지 못했어요');
  return token;
}

async function main() {
  const arg = process.argv[2];
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const { owner, repo } = pkg.build.publish;
  const version = pkg.version;
  const tag = `v${version}`;
  const dist = path.join(root, 'dist');
  checkBuild(dist, version);
  const notes = changelogUpTo(version);
  // 설치된 앱이 보여 줄 업데이트 내역을 latest.yml에 싣는다 (해시와 크기는 그대로라 다시 확인해도 맞다)
  const ymlFile = path.join(dist, 'latest.yml');
  fs.writeFileSync(ymlFile, withReleaseNotes(fs.readFileSync(ymlFile, 'utf8'), toReleaseNotes(notes)));
  const files = checkBuild(dist, version);
  console.log(`빌드 확인: ${files.map((f) => `${f.name} (${f.size})`).join(', ')}`);
  console.log(`latest.yml에 실은 업데이트 내역: ${notes.slice(0, 15).map((n) => n.version).join(', ')}`);
  if (arg === '--check') return;

  const template = fs.readFileSync(arg ?? path.join(root, 'tools', 'release-template.md'), 'utf8');
  const sha = git('rev-parse', 'HEAD');
  git('fetch', '--quiet', 'origin', 'main');
  if (git('rev-parse', 'origin/main') !== sha) throw new Error('지금 커밋이 origin/main과 달라요. 먼저 git push 해 주세요');

  const token = readToken();
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'aipet-release' };
  /** @param {string} url @param {RequestInit} [init] @returns {Promise<any>} */
  const api = async (url, init = {}) => {
    const res = await fetch(url, { ...init, headers: { ...headers, .../** @type {any} */ (init.headers) } });
    if (!res.ok) throw new Error(`GitHub 요청 실패 ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res.status === 204 ? null : res.json();
  };
  const base = `https://api.github.com/repos/${owner}/${repo}`;

  if ((await api(base)).private) throw new Error('비공개 저장소라 중단해요 (설치된 앱이 받을 수 없어요)');
  // 초안은 태그로 조회되지 않아서 목록에서 찾는다
  let release = (await api(`${base}/releases?per_page=100`)).find((/** @type {any} */ r) => r.tag_name === tag);
  if (release && !release.draft) throw new Error(`이미 공개된 릴리스예요: ${release.html_url}`);
  // 릴리스 설명에는 지난 공개 릴리스 뒤의 모든 버전 내역을 넣는다 (빌드만 하고 올리지 않은 버전 포함)
  const since = (await api(`${base}/releases?per_page=100`))
    .filter((/** @type {any} */ r) => !r.draft && compareVersions(String(r.tag_name).replace(/^v/, ''), version) < 0)
    .map((/** @type {any} */ r) => String(r.tag_name).replace(/^v/, ''))
    .sort((/** @type {string} */ a, /** @type {string} */ b) => compareVersions(b, a))[0] ?? null;
  const body = buildBody(template, { version, notes: notes.filter((n) => !since || compareVersions(n.version, since) > 0), since });
  release ??= await api(`${base}/releases`, { method: 'POST', body: JSON.stringify({ tag_name: tag, target_commitish: sha, name: `AIPet ${version}`, body, draft: true, prerelease: false }) });
  console.log('초안 릴리스', release.id);

  for (const f of files) {
    const old = (release.assets ?? []).find((/** @type {any} */ a) => a.name === f.name);
    if (old) await api(`${base}/releases/assets/${old.id}`, { method: 'DELETE' }); // 지난번에 올리다 만 것은 새로 올린다
    const url = `${release.upload_url.split('{')[0]}?name=${encodeURIComponent(f.name)}`;
    const asset = await api(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: fs.readFileSync(f.file) });
    if (asset.state !== 'uploaded' || asset.size !== f.size) throw new Error(`업로드가 완전하지 않아요: ${f.name} (${asset.state}, ${asset.size}/${f.size})`);
    console.log('올림', f.name, asset.size);
  }

  const published = await api(`${base}/releases/${release.id}`, { method: 'PATCH', body: JSON.stringify({ tag_name: tag, target_commitish: sha, body, draft: false, make_latest: 'true' }) });
  console.log('공개', published.html_url);

  // 설치된 앱이 보는 주소로 확인한다 (로그인 없이)
  const latest = await fetch(`https://github.com/${owner}/${repo}/releases/latest/download/latest.yml`, { headers: { 'User-Agent': 'aipet-release' } });
  const text = latest.ok ? await latest.text() : '';
  if (!new RegExp(`^version:\\s*${version.replaceAll('.', '\\.')}\\s*$`, 'm').test(text)) throw new Error(`공개는 됐지만 최신 릴리스의 latest.yml 확인에 실패했어요 (${latest.status})`);
  console.log(`확인: 최신 릴리스의 latest.yml이 ${version}을 가리켜요`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
