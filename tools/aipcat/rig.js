// 스페이스 캣(기본 스킨)의 뼈대와 그리기. Electron 숨김 창(브라우저)에서 실행된다. 왼쪽을 바라본다.
// 도형을 따로따로 움직이지 않는다: 뼈대(가슴·골반·네 다리·꼬리)의 위치로부터 몸의 윤곽을 매 프레임 다시 만들고,
// 몸·목·가까운 쪽 다리를 한 덩어리로 합쳐 바깥 테두리를 하나만 두른다. 그래서 관절에서 선이 끊기지 않고 살처럼 휜다.
// eslint-disable-next-line no-unused-vars
const Rig = (() => {
  const INK = '#0D1B24'; // 아이콘의 남색
  const MINT = '#3DF2B8';
  const DARK = '#1FC795';
  const WHITE = '#FFFFFF';
  const FARW = '#CFEFE4'; // 먼 쪽 흰 발
  const PINK = '#FF9DB0'; // 혀
  const IRIS = ['#E2FFC4', '#1FB489']; // 눈동자: 가운데 연두 → 가장자리 청록
  const LINE = 1.3; // 테두리 두께 (128px 프레임 기준)

  const lerp = (a, b, t) => a + (b - a) * t;
  const add = (p, q, k = 1) => [p[0] + q[0] * k, p[1] + q[1] * k];
  const rotate = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const P = (d) => new Path2D(d);

  /** 점들을 부드럽게 지나는 닫힌 곡선 */
  function smoothClosed(pts) {
    const n = pts.length;
    const p = new Path2D();
    p.moveTo(...pts[0]);
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n];
      const b = pts[i];
      const c = pts[(i + 1) % n];
      const d = pts[(i + 2) % n];
      p.bezierCurveTo(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6, c[0], c[1]);
    }
    p.closePath();
    return p;
  }

  /** 점들을 지나는 열린 곡선 위의 점. t: 0~1 */
  function splineAt(pts, t) {
    const n = pts.length - 1;
    const i = Math.min(n - 1, Math.floor(t * n));
    const u = t * n - i;
    const a = pts[Math.max(0, i - 1)];
    const b = pts[i];
    const c = pts[i + 1];
    const d = pts[Math.min(n, i + 2)];
    return [0, 1].map((k) => {
      const m1 = (c[k] - a[k]) / 2;
      const m2 = (d[k] - b[k]) / 2;
      const u2 = u * u;
      const u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * b[k] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * c[k] + (u3 - u2) * m2;
    });
  }

  /** 중심선을 따라 굵기가 변하는 살(다리·꼬리·목). 촘촘한 원들의 합집합이라 어떻게 휘어도 매끈하다 */
  function tube(pts, radii) {
    const p = new Path2D();
    const steps = 56;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const [x, y] = splineAt(pts, t);
      const k = t * (radii.length - 1);
      const i = Math.min(radii.length - 2, Math.floor(k));
      const r = Math.max(0.5, lerp(radii[i], radii[i + 1], k - i));
      p.moveTo(x + r, y);
      p.arc(x, y, r, 0, Math.PI * 2);
    }
    return p;
  }

  /** 여러 살을 한 덩어리로 합쳐 바깥에만 테두리를 두른다 */
  function union(c, paths, color) {
    c.strokeStyle = INK;
    c.lineWidth = LINE * 2;
    for (const p of paths) c.stroke(p);
    c.fillStyle = color;
    for (const p of paths) c.fill(p);
  }

  /** 가슴과 골반 사이의 방향(u)과 등 쪽(n) */
  function spine(pose) {
    const dx = pose.chest[0] - pose.hip[0];
    const dy = pose.chest[1] - pose.hip[1];
    const len = Math.hypot(dx, dy) || 1;
    const u = [dx / len, dy / len];
    const n = [-u[1], u[0]];
    const mid = add([(pose.hip[0] + pose.chest[0]) / 2, (pose.hip[1] + pose.chest[1]) / 2], n, pose.arch);
    return { u, n, mid, len };
  }

  function bodyPath(pose) {
    const { u, n, mid } = spine(pose);
    const { hip: h, chest: c, hr, cr, mr } = pose;
    const at = (o, a, b, r) => add(add(o, u, a * r), n, b * r);
    return smoothClosed([
      at(h, -1, 0.02, hr),
      at(h, -0.72, 0.72, hr),
      at(h, 0, 1, hr),
      at(mid, 0, 1, mr),
      at(c, 0, 1, cr),
      at(c, 0.72, 0.7, cr),
      at(c, 1, -0.02, cr),
      at(c, 0.72, -0.72, cr),
      at(c, 0, -0.96, cr),
      at(mid, 0, -0.9, mr),
      at(h, 0, -0.95, hr),
      at(h, -0.72, -0.7, hr),
    ]);
  }

  // 발은 따로 붙이는 도형이 아니다: 다리의 중심선이 발목에서 앞으로 굽어 발끝까지 이어지고(꼬리처럼 한 줄기),
  // 흰 발은 그 윤곽 안을 칠한 것이라 다리와의 사이에 선이 없다.
  const footPoint = (leg) => add(leg.paw, rotate([-2.7 * leg.size, -3.1], leg.ang));

  /** 어깨/골반 → 관절(뒤로 굽는다) → 발목 → 발끝. 닿지 않으면 다리가 살짝 늘어난다 */
  function legJoints(leg, hind) {
    const root = leg.root;
    const ankle = add(leg.paw, rotate([2.3, -6.4], leg.ang));
    const dx = ankle[0] - root[0];
    const dy = ankle[1] - root[1];
    const d = Math.max(0.01, Math.hypot(dx, dy));
    const a = Math.max(hind ? 11.8 : 10.4, d / 2);
    const h = Math.sqrt(Math.max(0, a * a - (d / 2) ** 2)) * leg.bend;
    const dir = [dx / d, dy / d];
    const joint = [root[0] + dx / 2 + dir[1] * h, root[1] + dy / 2 - dir[0] * h];
    return [root, joint, ankle, footPoint(leg)];
  }
  const legRadii = (leg, hind) => [...(hind ? [8.2, 4.7, 3.7] : [5.9, 4.3, 3.6]), 4.3 * leg.size];
  const legPath = (leg, hind) => tube(legJoints(leg, hind), legRadii(leg, hind));

  /** 흰 발: 다리 윤곽 안쪽의 끝부분만 칠한다. 앞쪽 발에는 발가락 선 두 개 */
  function paintPaw(c, leg, path, color, toes) {
    const f = footPoint(leg);
    const at = (x, y) => add(f, rotate([x * leg.size, y * leg.size], leg.ang));
    c.save();
    c.clip(path);
    c.fillStyle = color;
    c.beginPath();
    c.arc(...at(-0.9, 0.9), 6.3 * leg.size, 0, Math.PI * 2);
    c.fill();
    if (toes) {
      c.strokeStyle = INK;
      c.lineWidth = 0.95;
      c.lineCap = 'round';
      for (const x of [-2.1, 0.9]) {
        c.beginPath();
        c.moveTo(...at(x, 1.9));
        c.lineTo(...at(x - 0.3, 4.3));
        c.stroke();
      }
    }
    c.restore();
  }

  /** 몸(가슴털) 위로 지나가는 앞다리: 테두리를 두른 뒤 어깨 쪽만 덮어 몸에서 뻗어 나온 것처럼 잇는다 */
  function blendLeg(c, leg) {
    const path = legPath(leg, false);
    union(c, [path], MINT);
    const pts = legJoints(leg, false);
    c.fillStyle = MINT;
    c.fill(tube([[leg.root[0] + 9, leg.root[1] - 12], leg.root, splineAt(pts, 0.1)], [6, 7.5, 5.6]));
    paintPaw(c, leg, path, WHITE, true);
  }

  /** 앉았을 때 엉덩이 앞으로 내민 뒷발: 뒤꿈치는 허벅지에 스며들고 발끝만 앞으로 나온다 */
  function seatedFoot(c, leg) {
    const toe = footPoint(leg);
    const heel = [toe[0] + 11, toe[1] + 0.2];
    const path = tube([heel, [(heel[0] + toe[0]) / 2, toe[1]], toe], [4.4, 4.1, 4.3 * leg.size * 0.9]);
    union(c, [path], MINT);
    c.fillStyle = MINT;
    c.fill(tube([[heel[0], heel[1] - 1], [heel[0] + 5, heel[1] - 5]], [4.4, 5]));
    paintPaw(c, leg, path, WHITE, true);
  }

  function drawTail(c, pose) {
    const pts = pose.tail.map((p) => add(pose.hip, p));
    union(c, [tube(pts, [4.2, 3.9, 3.7, 3.5, 3.4, 3.5])], MINT);
  }

  function drawChestFur(c, pose, clip) {
    if (pose.chestFur <= 0.02) return;
    const at = (x, y) => [pose.chest[0] + x, pose.chest[1] + y];
    const p = new Path2D();
    p.moveTo(...at(-12, -8));
    p.bezierCurveTo(...at(-13, 8), ...at(-7, 21), ...at(2, 22));
    p.bezierCurveTo(...at(11, 22), ...at(17, 8), ...at(14, -8));
    p.closePath();
    c.save();
    c.clip(clip);
    c.globalAlpha = Math.min(1, pose.chestFur); // 앉고 일어설 때 서서히 드러난다
    c.fillStyle = WHITE;
    c.fill(p);
    c.restore();
  }

  /** 등 줄무늬: 척추를 따라 놓여서 몸이 휘면 같이 휜다 */
  function drawStripes(c, pose, clip) {
    const { u, n, len } = spine(pose);
    c.save();
    c.clip(clip);
    c.strokeStyle = DARK;
    c.lineWidth = 3.5;
    c.lineCap = 'round';
    for (const t of [0.47, 0.13, -0.22]) {
      const q = add(add(pose.hip, u, t * len), n, pose.arch * Math.max(0, 4 * t * (1 - t)));
      const back = Math.max(0, -t * len);
      const r = t >= 0 ? lerp(pose.hr, pose.cr, t) : Math.sqrt(Math.max(1, pose.hr ** 2 - back ** 2));
      const top = add(q, n, r);
      const inner = add(add(q, n, r - 6.4), u, -1.6);
      c.beginPath();
      c.moveTo(...top);
      c.lineTo(...inner);
      c.stroke();
    }
    c.restore();
  }

  /** 허벅지 선: 서 있을 때와 앉아 있을 때의 곡선 사이를 잇는다 */
  function drawHaunch(c, pose) {
    if (pose.haunch <= 0) return;
    const stand = [[-9, 6], [-10, -4], [2, -7], [11, -1]];
    const sit = [[-10, 9], [-14, -5], [-2, -17], [12, -12]];
    const q = stand.map((p, i) => [pose.hip[0] + lerp(p[0], sit[i][0], pose.haunchSit), pose.hip[1] + lerp(p[1], sit[i][1], pose.haunchSit)]);
    c.save();
    c.globalAlpha = pose.haunch;
    c.strokeStyle = INK;
    c.lineWidth = LINE * 0.95;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(...q[0]);
    c.bezierCurveTo(...q[1], ...q[2], ...q[3]);
    c.stroke();
    c.restore();
  }

  // ---------------------------------------------------------------- 머리

  function earPath(side, angle, flat) {
    const pivot = [17 * side, -13.5];
    const a = (angle + flat * 0.95) * side;
    // 귀의 밑동은 머리에 붙어 있고 끝만 돌아간다
    const pt = (x, y, k = 1) => add(pivot, rotate([x * side - pivot[0], y - pivot[1]], a * k));
    const outer = [pt(28, -6, 0.1), pt(26, -39 + flat * 7), pt(6, -21, 0.1)];
    const inner = [pt(23.5, -16, 0.4), pt(23, -32 + flat * 6), pt(12.5, -21.5, 0.4)];
    const path = (q) => P(`M ${q[0]} L ${q[1]} L ${q[2]} Z`);
    return { outer: path(outer), inner: path(inner) };
  }

  const SKULL = `M -29 -3 C -28 -18, -17 -23, -5 -23 L 5 -23 C 17 -23, 28 -18, 29 -3
    C 30 14, 16 23, -1 23 C -18 23, -30 14, -29 -3 Z`;

  function dot(c, x, y, r, color) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }

  /**
   * 눈 안쪽: 남색 테를 남기고 채운 홍채, 위아래가 뾰족한 도톰한 세로 동공, 반사광 두 점.
   * 동공과 반사광은 눈이 기울어도 곧게 서고, 빛은 두 눈 모두 같은 쪽(왼쪽 위)에 맺힌다.
   * c는 눈 모양을 그린 좌표(기울이고 좌우를 맞춘 상태)여야 한다.
   */
  function paintIris(c, shape, side, tilt, w, h) {
    c.save();
    c.clip(shape);
    c.save();
    c.scale(0.84, 0.8);
    const g = c.createRadialGradient(0, 0.8, 0.5, 0, 0, w);
    g.addColorStop(0, IRIS[0]);
    g.addColorStop(1, IRIS[1]);
    c.fillStyle = g;
    c.fill(shape);
    c.restore();

    c.scale(-side, 1);
    c.rotate(-tilt); // 여기부터는 눈 중심에서 본 머리 기준 방향
    const x = -0.7;
    const tall = h * 0.98;
    c.fillStyle = INK;
    c.fill(P(`M ${x} ${-tall} Q ${x + 6.2} 0 ${x} ${tall} Q ${x - 6.2} 0 ${x} ${-tall} Z`));
    dot(c, x - 1.9, -h * 0.36, 1.45, WHITE);
    dot(c, x + 1.7, h * 0.36, 0.65, WHITE);
    c.restore();
  }

  /** 비스듬한 아몬드 눈: 바깥쪽 끝이 올라간다. 감으면 곡선 한 줄 */
  function drawEye(c, x, y, side, eyes, narrow) {
    const sad = eyes.mood === 'sad';
    const wide = eyes.mood === 'wide' ? 1.12 : 1;
    const tilt = (sad ? -0.18 : 0.46) * -side;
    const w = 9.8 * wide * narrow;
    const h = 6 * wide * (sad ? 0.8 : 1) * Math.max(0, eyes.open);
    c.save();
    c.translate(x, y);
    c.rotate(tilt);
    if (eyes.mood === 'happy' || eyes.open < 0.22) {
      const dip = eyes.mood === 'happy' ? -7 : 5;
      c.strokeStyle = INK;
      c.lineWidth = 2.5;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(-w * 0.82, dip < 0 ? 2 : -1);
      c.quadraticCurveTo(0, dip, w * 0.82, dip < 0 ? 2 : -1);
      c.stroke();
    } else {
      // 바깥쪽 끝(side 방향)이 뾰족하게 올라가고 안쪽이 둥글다
      c.scale(-side, 1);
      const shape = P(`M ${-w} 0 C ${-w * 0.7} ${-h * 1.25}, ${w * 0.55} ${-h * 1.15}, ${w} 0 C ${w * 0.55} ${h * 1.05}, ${-w * 0.7} ${h * 1.1}, ${-w} 0 Z`);
      c.fillStyle = INK;
      c.fill(shape);
      paintIris(c, shape, side, tilt, w, h);
    }
    c.restore();
  }

  function drawHead(c, pose) {
    const h = pose.head;
    const look = h.look;
    c.save();
    c.translate(h.x, h.y + 12);
    c.rotate(h.rot);
    c.scale(h.sx, h.sy);
    c.translate(-look * 1.2, -12);
    const earL = earPath(-1, pose.ears.l, pose.ears.flat);
    const earR = earPath(1, pose.ears.r, pose.ears.flat);
    union(c, [earL.outer, earR.outer, P(SKULL)], MINT);
    c.fillStyle = DARK;
    c.fill(earL.inner);
    c.fill(earR.inner);

    const fx = look * 6;
    const fy = pose.faceY;
    const m = pose.mouth;
    c.fillStyle = WHITE;
    c.beginPath();
    c.ellipse(-2.5 + fx, 15.5 + fy + m * 0.8, 10.5, 6.2 + m * 1.2, 0, 0, Math.PI * 2);
    c.fill();
    drawEye(c, -15.5 + fx, 2.5 + fy, -1, pose.eyes, 1 - Math.max(0, look) * 0.04 - Math.max(0, -look) * 0.16);
    drawEye(c, 10.5 + fx, 2.5 + fy, 1, pose.eyes, 1 - Math.max(0, look) * 0.16);
    c.fillStyle = INK;
    c.fill(P(`M ${-5 + fx} ${12 + fy} L ${fx} ${12 + fy} L ${-2.5 + fx} ${14.8 + fy} Z`));
    if (m > 0.05) {
      c.beginPath();
      c.ellipse(-2.5 + fx, 17.4 + fy + m * 1.6, 2 + m * 2.2, 0.5 + m * 3.6, 0, 0, Math.PI * 2);
      c.fill();
      if (m > 0.55) {
        c.fillStyle = PINK;
        c.beginPath();
        c.ellipse(-2.5 + fx, 18.4 + fy + m * 3, 2.4, 1.5, 0, 0, Math.PI * 2);
        c.fill();
      }
    }
    if (pose.tongue > 0) {
      union(c, [tube([[-2.5 + fx, 15.5 + fy], [-4 + fx, 16.5 + fy + pose.tongue * 5]], [2.2, 2])], PINK);
    }
    c.restore();
  }

  // ---------------------------------------------------------------- 고양이 한 마리

  /** @param {CanvasRenderingContext2D} c 128×128 좌표 @param {any} pose @param {{ underFront?: (c: CanvasRenderingContext2D) => void }} [hooks] */
  function drawCat(c, pose, hooks = {}) {
    c.lineJoin = 'round';
    c.lineCap = 'round';
    const legs = { nf: [pose.nf, false], ff: [pose.ff, false], nh: [pose.nh, true], fh: [pose.fh, true] };
    const farLeg = ([leg, hind]) => {
      if (leg.front) return;
      const path = legPath(leg, hind);
      union(c, [path], DARK);
      paintPaw(c, leg, path, FARW, false);
    };
    farLeg(legs.ff);
    farLeg(legs.fh);
    if (!pose.tailFront) drawTail(c, pose);

    const { u, n } = spine(pose);
    const neckFrom = add(add(pose.chest, u, 3), n, 3);
    const neck = tube([neckFrom, [pose.head.x + 6, pose.head.y + 11]], [pose.cr * 0.7, 10]);
    const body = bodyPath(pose);
    const near = [legs.nf, legs.nh].filter(([leg]) => !leg.front && !leg.flat);
    union(c, [neck, body, ...near.map(([leg, hind]) => legPath(leg, hind))], MINT);
    const clip = new Path2D();
    clip.addPath(body);
    drawChestFur(c, pose, clip);
    drawStripes(c, pose, clip);
    // 흰 가슴털 위로 지나가는 앞다리는 다시 그려 앞에 보이게 한다
    if (pose.chestFur > 0.02 && !pose.nf.front) blendLeg(c, pose.nf);
    drawHaunch(c, pose);
    for (const [leg, hind] of near) paintPaw(c, leg, legPath(leg, hind), WHITE, true);
    if (pose.nh.flat) seatedFoot(c, pose.nh);
    if (pose.tailFront) drawTail(c, pose);
    drawHead(c, pose);

    // 머리나 소품보다 앞에 나오는 다리 (들어 올린 앞발, 자판 두드리는 발)
    hooks.underFront?.(c);
    for (const key of ['ff', 'nf']) {
      const [leg, hind] = legs[key];
      if (!leg.front) continue;
      const path = legPath(leg, hind);
      union(c, [path], key === 'nf' ? MINT : DARK);
      // 어깨 쪽 끝의 둥근 선은 지워서 몸에서 뻗어 나온 팔처럼 잇는다
      c.fillStyle = key === 'nf' ? MINT : DARK;
      c.fill(tube([leg.root, [leg.root[0] + 11, leg.root[1] - 1], [leg.root[0] + 20, leg.root[1] - 6]], [5.9, 6, 5]));
      paintPaw(c, leg, path, key === 'nf' ? WHITE : FARW, key === 'nf');
    }
  }

  return { INK, MINT, DARK, WHITE, PINK, LINE, lerp, add, P, tube, union, drawCat };
})();
