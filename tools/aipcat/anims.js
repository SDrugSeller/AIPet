// AiP 고양이의 자세와 동작. 한 동작은 "몇 번째 프레임이면 어떤 자세인가"를 돌려주는 함수다.
// 자세는 모두 같은 항목을 가지므로 두 자세 사이를 섞어 중간 동작을 만든다. (그리기는 rig.js)
/* global Rig */
// eslint-disable-next-line no-unused-vars
const Anims = (() => {
  const { INK, MINT, DARK, WHITE, PINK, LINE, lerp, add, P, union, drawCat } = Rig;
  const GROUND = 121.4; // 발바닥 높이
  const TAU = Math.PI * 2;
  const wave = (t, shift = 0) => Math.sin(TAU * (t + shift));
  const frac = (x) => x - Math.floor(x);
  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  const smooth = (x) => {
    const t = clamp01(x);
    return t * t * (3 - 2 * t);
  };

  /** 두 자세를 섞는다 */
  function mix(a, b, t) {
    if (typeof a === 'number') return lerp(a, b, t);
    if (Array.isArray(a)) return a.map((v, i) => mix(v, b[i], t));
    if (a && typeof a === 'object') return Object.fromEntries(Object.keys(a).map((k) => [k, mix(a[k], b[k], t)]));
    return t < 0.5 ? a : b;
  }
  /** [ [시점, 자세], ... ] 에서 t 시점의 자세 */
  function keys(list, t) {
    let i = 0;
    while (i < list.length - 2 && t > list[i + 1][0]) i++;
    const [t0, a] = list[i];
    const [t1, b] = list[i + 1];
    return mix(a, b, smooth((t - t0) / (t1 - t0 || 1)));
  }
  const copy = (p) => structuredClone(p);

  const leg = (rx, ry, px, py = GROUND, extra = {}) => ({ root: [rx, ry], paw: [px, py], ang: 0, bend: 1, size: 1, front: false, flat: false, ...extra });
  const base = () => ({
    arch: 0.5,
    haunch: 1,
    haunchSit: 0,
    chestFur: 0,
    tailFront: 0,
    ears: { l: 0, r: 0, flat: 0 },
    eyes: { open: 1, mood: 'n' },
    mouth: 0,
    tongue: 0,
    faceY: 0,
  });
  const head = (x, y, rot = 0, look = 0) => ({ x, y, rot, look, sx: 1, sy: 1 });

  const STAND = {
    ...base(),
    hip: [92, 92], chest: [62, 93], hr: 15, cr: 15, mr: 14.8,
    head: head(43, 64),
    nf: leg(60, 96, 55), ff: leg(71, 96, 72), nh: leg(93, 96, 91), fh: leg(101, 94, 106),
    tail: [[10, -5], [19, -8], [25, -19], [20, -34], [16, -43], [22, -46]],
  };
  const SIT = {
    ...base(),
    hip: [80, 107], chest: [58, 87], hr: 16.5, cr: 16.5, mr: 17, haunchSit: 1, chestFur: 1,
    head: head(52, 58),
    nf: leg(66, 97, 59, GROUND, { bend: 0.15 }), ff: leg(53, 96, 46, GROUND, { bend: 0.1 }), nh: leg(81, 112, 78, GROUND, { size: 1.15, flat: true }), fh: leg(76, 110, 72),
    tail: [[9, 7], [23, 11], [34, 2], [33, -14], [31, -26], [39, -28]],
  };
  const LOAF = {
    ...base(),
    hip: [85, 107], chest: [61, 108], hr: 16.5, cr: 15, mr: 17.5, arch: 2, haunch: 1, haunchSit: 0.4, chestFur: 0, tailFront: 1,
    head: head(46, 87),
    nf: leg(56, 112, 45, GROUND, { bend: 0.1 }), ff: leg(60, 112, 57, GROUND, { bend: 0.1 }), nh: leg(87, 113, 79, GROUND, { bend: 0.15 }), fh: leg(90, 112, 94, GROUND, { bend: 0.15 }),
    tail: [[10, -1], [20, 5], [19, 11.5], [4, 13.5], [-15, 13], [-28, 10]],
  };
  const CURL = {
    ...LOAF,
    hip: [86, 106], chest: [63, 109], hr: 17.5, cr: 14.5, mr: 18.5, arch: 3.5, chestFur: 0,
    head: head(47, 96, -0.14),
    nf: leg(56, 113, 40, GROUND, { bend: 0.1 }), ff: leg(60, 113, 52, GROUND, { bend: 0.1 }),
    eyes: { open: 0, mood: 'n' },
    ears: { l: 0.05, r: 0.05, flat: 0.1 },
    tail: [[9, -1], [19, 6], [17, 12.5], [-2, 14], [-24, 13], [-39, 8]],
  };
  const CROUCH = {
    ...STAND,
    hip: [92, 102], chest: [62, 104], arch: 2.5,
    head: head(42, 77, -0.03),
    nf: leg(60, 106, 49, GROUND, { bend: 0.3 }), ff: leg(71, 106, 68, GROUND, { bend: 0.3 }), nh: leg(93, 106, 87, GROUND, { bend: 0.45 }), fh: leg(101, 105, 108, GROUND, { bend: 0.45 }),
    tail: [[10, -4], [20, -6], [26, -13], [27, -22], [24, -29], [28, -33]],
  };
  const STRETCH = {
    ...STAND,
    hip: [93, 90], chest: [60, 108], hr: 15, cr: 14, mr: 13.5, arch: -3.5,
    head: head(40, 84, 0.1),
    nf: leg(56, 111, 22), ff: leg(62, 111, 33), nh: leg(94, 95, 91), fh: leg(101, 94, 107),
    eyes: { open: 0, mood: 'n' },
    mouth: 0.9,
    ears: { l: 0, r: 0, flat: 0.35 },
    tail: [[9, -8], [15, -22], [13, -38], [9, -50], [12, -57], [19, -57]],
  };

  /** 자세 전체를 위아래로 옮긴다 (발도 함께: 공중에 뜬 동작) */
  function lift(p, dy) {
    const q = copy(p);
    for (const o of [q.hip, q.chest, q.nf.root, q.ff.root, q.nh.root, q.fh.root, q.nf.paw, q.ff.paw, q.nh.paw, q.fh.paw]) o[1] += dy;
    q.head.y += dy;
    return q;
  }
  const swayTail = (p, t, ampX, ampY = 0, lag = 0.1) => {
    p.tail = p.tail.map(([x, y], i) => {
      const k = (i / (p.tail.length - 1)) ** 1.4;
      return [x + wave(t, -i * lag) * ampX * k, y + wave(t, -i * lag + 0.25) * ampY * k];
    });
    return p;
  };
  const blink = (p, i, at) => {
    const k = i - at;
    if (k === 0 || k === 2) p.eyes = { ...p.eyes, open: 0.5 };
    if (k === 1) p.eyes = { ...p.eyes, open: 0 };
    return p;
  };
  const breathe = (p, v) => {
    p.cr += v * 0.8;
    p.mr += v * 0.4;
    p.chest[1] -= v * 0.5;
    p.head.y -= v * 0.9;
    return p;
  };

  // ---------------------------------------------------------------- 걷기

  /** 걷기 한 주기: 고양이의 4박자(뒤 가까이 → 앞 가까이 → 뒤 멀리 → 앞 멀리). 디딘 발은 이동 속도와 똑같이 뒤로 간다 */
  const WALK = { frames: 16, fps: 20, speed: 50, duty: 0.64 };
  const STRIDE = WALK.speed * WALK.duty * (WALK.frames / WALK.fps); // 발을 디딘 동안 몸이 나아가는 거리

  function step(phase, neutral, height) {
    const q = frac(phase);
    if (q < WALK.duty) {
      const s = q / WALK.duty;
      const heel = s > 0.8 ? (s - 0.8) / 0.2 : 0; // 떼기 직전에 뒤꿈치가 들린다
      return { x: neutral - STRIDE / 2 + STRIDE * s, y: GROUND - heel * 0.8, ang: -0.32 * heel, air: 0 };
    }
    const s = (q - WALK.duty) / (1 - WALK.duty);
    const up = Math.sin(Math.PI * Math.min(1, s * 1.08));
    return {
      x: neutral + STRIDE / 2 - STRIDE * smooth(s),
      y: GROUND - 0.8 * (1 - s) - up * height,
      ang: s < 0.55 ? lerp(-0.32, -0.85, s / 0.55) : lerp(-0.85, 0, smooth((s - 0.55) / 0.45)),
      air: up,
    };
  }

  function walk(i) {
    const p = i / WALK.frames;
    const q = copy(STAND);
    // 앞발이 몸 밑을 지날 때 어깨가, 뒷발이 지날 때 골반이 가장 높다 (몸이 발 위를 타고 넘는다)
    const shoulder = -1.5 * Math.cos(2 * TAU * (p - 0.57));
    const pelvis = -1.4 * Math.cos(2 * TAU * (p - 0.32));
    q.chest = [62 + 0.7 * wave(2 * p), 93 + shoulder];
    q.hip = [92 - 0.5 * wave(2 * p, 0.2), 92 + pelvis];
    q.arch = 0.6 + 1.1 * wave(2 * p, 0.15);
    q.cr = 15 + 0.35 * wave(2 * p, 0.3);
    q.head = head(43 + 0.8 * wave(p, 0.1), 65 + 1.3 * Math.cos(2 * TAU * (p - 0.7)), 0.035 * wave(2 * p, 0.05));
    const place = (key, offset, neutral, height, rootX, rootY, bodyY) => {
      const s = step(p - offset, neutral, height);
      const swing = (s.x - neutral) / STRIDE; // -0.5(앞) ~ 0.5(뒤)
      // 어깨뼈와 골반이 발을 따라 앞뒤로 미끄러진다
      q[key] = leg(rootX + swing * 6, rootY + bodyY - (1 - s.air) * 0.6 + s.air * 0.6, s.x, s.y, { ang: s.ang });
    };
    place('nh', 0, 91, 6.5, 92, 96, pelvis);
    place('nf', 0.25, 58, 7.5, 60, 96, shoulder);
    place('fh', 0.5, 102, 6, 100, 94, pelvis);
    place('ff', 0.75, 70, 7, 71, 96, shoulder);
    q.ears = { l: 0.03 * wave(2 * p, 0.4), r: -0.03 * wave(2 * p, 0.4), flat: 0 };
    return swayTail(q, p, 4.5, 2, 0.11);
  }

  // ---------------------------------------------------------------- 그 밖의 동작

  function idle(i) {
    const t = i / 24;
    const q = breathe(copy(SIT), wave(2 * t));
    swayTail(q, t, 3.5, 3, 0.09);
    if (i === 12 || i === 14) q.ears.r = -0.22;
    return blink(q, i, 18);
  }

  function drag(i) {
    const t = i / 8;
    const s = wave(t) * 2.4;
    const q = {
      ...copy(STAND),
      chest: [62 + s * 0.35, 70], hip: [70 + s, 94], hr: 14.5, cr: 13, mr: 12, arch: -1, haunch: 0, haunchSit: 0.75, chestFur: 1,
      head: head(53, 47, 0.07 * wave(t, 0.15)),
      nf: leg(58, 77, 48 + s * 1.2, 100, { ang: -0.55, bend: 0.5 }),
      ff: leg(60, 75, 39 + s * 1.1, 92, { ang: -0.6, bend: 0.5 }),
      nh: leg(65, 100, 53 + s * 1.9, 118 - Math.abs(s) * 0.4, { ang: -0.6, bend: 0.6 }),
      fh: leg(76, 100, 76 + s * 2.1, 120 - Math.abs(s) * 0.4, { ang: -0.35, bend: 0.6 }),
      tail: [[9, 5], [18, 11], [26, 18], [34, 18], [39, 12], [39, 5]],
      eyes: { open: 1, mood: 'wide' },
    };
    return swayTail(q, t - 0.2, 5, 2, 0.08);
  }

  const FLY = {
    ...STAND,
    hip: [93, 85], chest: [60, 86], hr: 14.5, cr: 14.5, mr: 13.5, arch: -1,
    head: head(40, 60, -0.04),
    nf: leg(57, 90, 32, 108, { ang: 0.35, bend: 0.5 }), ff: leg(68, 90, 51, 112, { ang: 0.2, bend: 0.6 }),
    nh: leg(93, 89, 110, 112, { ang: -0.35 }), fh: leg(101, 86, 119, 103, { ang: -0.5 }),
    tail: [[10, -6], [19, -14], [24, -28], [20, -41], [15, -48], [20, -53]],
    eyes: { open: 1, mood: 'wide' },
    ears: { l: 0, r: 0, flat: 0.25 },
  };
  function fall(i) {
    const t = i / 6;
    const q = copy(FLY);
    for (const [k, shift] of [['nf', 0], ['ff', 0.5], ['nh', 0.25], ['fh', 0.75]]) {
      q[k].paw[0] += wave(t, shift) * 2.2;
      q[k].paw[1] += wave(t, shift + 0.25) * 1.8;
    }
    return swayTail(q, t, 3, 2);
  }

  function drop(i) {
    const SQUASH = copy(CROUCH);
    SQUASH.hip[1] += 5;
    SQUASH.chest[1] += 6;
    SQUASH.head = { ...head(41, 85, -0.05), sx: 1.07, sy: 0.92 };
    for (const k of ['nf', 'ff', 'nh', 'fh']) SQUASH[k].root[1] += 5;
    SQUASH.nf.paw[0] -= 5;
    SQUASH.fh.paw[0] += 5;
    SQUASH.eyes = { open: 0, mood: 'n' };
    SQUASH.ears.flat = 0.4;
    const SOFT = mix(CROUCH, SQUASH, 0.5);
    SOFT.eyes = { open: 0.5, mood: 'n' };
    return keys([[0, SOFT], [1, SQUASH], [3, CROUCH], [5, STAND], [7, SIT]], i);
  }

  function jump(i) {
    const PUSH = {
      ...copy(STAND),
      hip: [91, 94], chest: [64, 79], arch: 0, head: head(46, 52, 0.1),
      nf: leg(60, 84, 44, 94, { ang: -0.8, bend: 1.4 }), ff: leg(70, 83, 58, 92, { ang: -0.8, bend: 1.4 }),
      nh: leg(93, 99, 103, GROUND, { ang: -0.45, bend: 0.8 }), fh: leg(100, 96, 112, 119, { ang: -0.45, bend: 0.8 }),
      tail: [[10, -1], [19, 2], [27, 0], [29, -8], [27, -16], [30, -21]],
    };
    const LAND = {
      ...copy(FLY),
      chest: [60, 92], hip: [92, 83], head: head(41, 68, -0.12),
      nf: leg(57, 97, 40, 118, { ang: 0.15, bend: 0.6 }), ff: leg(68, 96, 55, 118, { ang: 0.15, bend: 0.6 }),
      nh: leg(92, 88, 90, 107, { ang: -0.2 }), fh: leg(100, 85, 107, 104, { ang: -0.3 }),
      eyes: { open: 1, mood: 'n' },
      ears: { l: 0, r: 0, flat: 0 },
    };
    return keys([[0, CROUCH], [1.6, PUSH], [3.5, { ...FLY, eyes: { open: 1, mood: 'n' } }], [5, FLY], [7, LAND]], i);
  }

  function perchSit(i) {
    const t = i / 12;
    const q = breathe(copy(LOAF), wave(t) * 0.8);
    q.tail[5] = [q.tail[5][0] + wave(2 * t) * 1.5, q.tail[5][1] - Math.max(0, wave(t)) * 8];
    q.tail[4] = [q.tail[4][0], q.tail[4][1] - Math.max(0, wave(t)) * 3];
    return blink(q, i, 8);
  }

  function sleep(i) {
    const t = i / 16;
    const q = copy(CURL);
    const v = wave(t);
    q.hr += v * 0.9;
    q.mr += v * 1.1;
    q.hip[1] -= v * 0.6;
    q.head.y -= v * 0.7;
    if (i === 10) q.ears.r = -0.25;
    return q;
  }

  function wake(i) {
    const peek = { ...copy(CURL), eyes: { open: 0.55, mood: 'n' }, head: head(47, 93, -0.06) };
    const up = { ...copy(LOAF), eyes: { open: 1, mood: 'n' } };
    return keys([[0, CURL], [2, peek], [3.5, up], [6, STRETCH], [8.5, STRETCH], [11, STAND], [13, SIT]], i);
  }

  function think(i) {
    const t = i / 16;
    const q = breathe(copy(SIT), wave(t) * 0.5);
    q.head = head(52 + wave(t) * 1.2, 58, 0.13 + 0.05 * wave(t), 0.35);
    q.faceY = -1.5;
    q.ears.l = 0.12;
    q.nf = leg(57, 95, 33 + wave(2 * t) * 1.2, 90 - Math.max(0, wave(2 * t)) * 2, { ang: 0.75, bend: 0.8, front: true });
    swayTail(q, t, 5, 3, 0.09);
    return blink(q, i, 11);
  }

  function work(i) {
    const t = i / 8;
    const q = copy(SIT);
    const a = Math.max(0, wave(2 * t));
    const b = Math.max(0, -wave(2 * t));
    q.chest = [57, 88 + 0.4 * wave(4 * t)];
    q.head = head(50, 60 + 0.9 * wave(4 * t), -0.07, -0.35);
    q.faceY = 2;
    q.eyes = { open: 0.8, mood: 'n' };
    q.nf = leg(55, 98, 39 - a * 1.5, 113 - a * 7, { ang: -a * 0.5, bend: 0.35 });
    q.ff = leg(50, 96, 27 - b * 1.5, 112 - b * 7, { ang: -b * 0.5, bend: 0.35 });
    return swayTail(q, t, 3, 2, 0.1);
  }

  function talk(i) {
    const t = i / 8;
    const q = copy(SIT);
    q.mouth = [0.05, 0.5, 0.85, 0.35, 0.05, 0.6, 0.75, 0.2][i];
    q.head = head(52, 58 - q.mouth * 1.3, 0.04 * wave(t), 0.04 * wave(t, 0.3));
    q.ears.r = -0.06 * q.mouth;
    return swayTail(q, t, 4, 3, 0.09);
  }

  function done(i) {
    const HAPPY = { open: 1, mood: 'happy' };
    const crouch = { ...copy(CROUCH), eyes: HAPPY };
    const hop = copy(STAND);
    hop.eyes = HAPPY;
    hop.mouth = 0.5;
    hop.arch = 2.5;
    hop.head = head(42, 61, 0.1);
    hop.nf = leg(60, 95, 48, 110, { ang: -0.8, bend: 1.5 });
    hop.ff = leg(71, 95, 62, 108, { ang: -0.8, bend: 1.5 });
    hop.nh = leg(93, 96, 98, 112, { ang: -0.5 });
    hop.fh = leg(101, 94, 111, 110, { ang: -0.5 });
    hop.tail = [[9, -8], [16, -20], [16, -36], [12, -47], [15, -54], [22, -54]];
    const sit = { ...copy(SIT), eyes: HAPPY, mouth: 0.35 };
    const q = keys([[0, { ...copy(SIT), eyes: HAPPY }], [2, crouch], [4, hop], [8, hop], [10, crouch], [13, sit]], i);
    return i >= 3 && i <= 9 ? lift(q, -Math.sin((Math.PI * (i - 2.5)) / 7) * 17) : q;
  }

  function attention(i) {
    const t = i / 12;
    const q = copy(SIT);
    q.eyes = { open: 1, mood: 'wide' };
    q.head = head(55, 58, 0.06 * wave(t));
    q.mouth = 0.25 + 0.2 * Math.max(0, wave(2 * t));
    q.nf = leg(52, 97, 16 + wave(2 * t) * 4.5, 77 - Math.abs(wave(2 * t, 0.25)) * 3, { ang: 1.1 + 0.35 * wave(2 * t), bend: 0.9, front: true });
    q.ears = { l: -0.06, r: 0.06, flat: 0 };
    return swayTail(q, t, 4, 3, 0.1);
  }

  const SAD = {
    ...SIT,
    chest: [58, 91], head: head(50, 68, -0.1),
    eyes: { open: 0.85, mood: 'sad' }, ears: { l: 0, r: 0, flat: 0.85 }, faceY: 1,
    tail: [[9, 7], [19, 13], [28, 14], [34, 13], [37, 10], [39, 12]],
  };
  function error(i) {
    const q = keys([[0, SIT], [3, SAD], [9, SAD]], i);
    if (i >= 2 && i <= 6) q.head.x += (i % 2 ? 1 : -1) * 1.8 * (1 - (i - 2) / 6);
    return q;
  }

  function react(i) {
    const t = i / 12;
    const q = copy(SIT);
    const k = Math.sin(Math.PI * clamp01(i / 11));
    q.eyes = i === 0 || i === 11 ? { open: 0.5, mood: 'n' } : { open: 1, mood: 'happy' };
    q.head = head(52 + wave(1.5 * t) * 4.5 * k, 58 + 2 * k, wave(1.5 * t) * 0.2 * k, wave(1.5 * t) * 0.25 * k);
    q.ears.flat = 0.2 * k;
    q.mouth = 0.25 * k;
    return swayTail(q, t * 1.5, 5, 4, 0.09);
  }

  function yawn(i) {
    const big = copy(SIT);
    big.head = head(54, 55, 0.2);
    big.mouth = 1;
    big.eyes = { open: 0, mood: 'n' };
    big.ears.flat = 0.4;
    big.cr = 18;
    big.chest[1] -= 1.5;
    big.tail[5][1] -= 5;
    const half = mix(SIT, big, 0.5);
    half.eyes = { open: 0.4, mood: 'n' };
    return keys([[0, SIT], [2.5, half], [5, big], [7.5, big], [9.5, half], [11, SIT]], i);
  }

  function lookAround(i) {
    const looks = [0, 0, -0.3, -0.75, -0.9, -0.9, -0.8, -0.25, 0.5, 1, 1.15, 1.15, 1.1, 0.7, 0.25, 0, 0, 0];
    const k = looks[i];
    const q = copy(SIT);
    q.head = head(52 + k * 3.5, 58 - Math.abs(k), k * 0.07, k);
    q.ears = { l: k < 0 ? k * 0.12 : 0, r: k > 0 ? k * 0.12 : 0, flat: 0 };
    swayTail(q, i / 18, 3, 3, 0.09);
    return blink(q, i, 6);
  }

  function groom(i) {
    const lick = copy(SIT);
    lick.head = head(53, 63, -0.12, -0.2);
    lick.eyes = { open: 0, mood: 'n' };
    lick.nf = leg(57, 97, 36, 90, { ang: 0.9, bend: 0.7, front: true });
    const rise = copy(lick);
    rise.nf = leg(56, 96, 38, 108, { ang: 0.4, bend: 0.6, front: true });
    rise.head = head(52, 60, -0.05);
    rise.eyes = { open: 0.6, mood: 'n' };
    const q = keys([[0, SIT], [1.5, rise], [3, lick], [14, lick], [15.5, rise], [17, SIT]], i);
    if (i >= 1 && i <= 16) q.nf.front = true;
    if (i >= 4 && i <= 13) {
      const up = i % 2;
      q.head.y += up ? 2.2 : -0.8;
      q.nf.paw[1] -= up ? 1.5 : 0;
      q.tongue = up ? 1 : 0.25;
    }
    return q;
  }

  function nudge(i) {
    const ready = { ...copy(STAND) };
    ready.chest = [61, 93];
    ready.head = head(43, 66, -0.05, -0.3);
    ready.nf = leg(57, 94, 30, 99, { ang: -0.35, bend: 0.8, front: true });
    const tap = copy(ready);
    tap.chest = [58, 95];
    tap.head = head(39, 69, -0.11, -0.3);
    tap.nf = leg(54, 96, 19, 108, { ang: 0.2, bend: 0.4, front: true });
    const q = keys([[0, STAND], [5, ready], [8, ready], [9.5, tap], [11, ready], [12.5, tap], [14, ready], [17, STAND]], i);
    return swayTail(q, i / 18, 4, 3, 0.1);
  }

  // ---------------------------------------------------------------- 소품

  function badge(c, path, color) {
    union(c, [path], color);
  }
  function heart(c, x, y, s) {
    badge(c, P(`M ${x} ${y + 5 * s} C ${x - 8 * s} ${y - 1 * s}, ${x - 5 * s} ${y - 8 * s}, ${x} ${y - 3.5 * s} C ${x + 5 * s} ${y - 8 * s}, ${x + 8 * s} ${y - 1 * s}, ${x} ${y + 5 * s} Z`), PINK);
  }
  function sparkle(c, x, y, r, color = MINT) {
    if (r <= 0.5) return;
    const k = r * 0.28;
    badge(c, P(`M ${x} ${y - r} L ${x + k} ${y - k} L ${x + r} ${y} L ${x + k} ${y + k} L ${x} ${y + r} L ${x - k} ${y + k} L ${x - r} ${y} L ${x - k} ${y - k} Z`), color);
  }
  function letterZ(c, x, y, s, alpha) {
    c.save();
    c.globalAlpha = alpha;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const p = P(`M ${x - s} ${y - s} L ${x + s} ${y - s} L ${x - s} ${y + s} L ${x + s} ${y + s}`);
    c.strokeStyle = INK;
    c.lineWidth = 2.4 + LINE * 2;
    c.stroke(p);
    c.strokeStyle = MINT;
    c.lineWidth = 2.4;
    c.stroke(p);
    c.restore();
  }
  function dot(c, x, y, r) {
    const p = new Path2D();
    p.arc(x, y, r, 0, TAU);
    badge(c, p, WHITE);
  }
  function laptop(c) {
    // 옆에서 본 작은 노트북: 바닥의 자판과 고양이 쪽으로 열린 화면
    badge(c, P('M 15 115 L 49 115 Q 52 115 52 118 Q 52 121 49 121 L 15 121 Q 12 121 12 118 Q 12 115 15 115 Z'), '#24404E');
    badge(c, P('M 12.5 116 L 4 90 Q 3 87 6 86.5 L 8.5 86 Q 11 86 12 88.5 L 20 115 Z'), '#24404E');
    c.strokeStyle = MINT;
    c.lineWidth = 2;
    c.lineCap = 'round';
    c.stroke(P('M 10.8 91 L 17 111'));
    c.stroke(P('M 22 117 L 46 117'));
  }

  const props = {
    sleep: (c, i) => {
      for (let k = 0; k < 3; k++) {
        const t = frac(i / 16 + k / 3);
        letterZ(c, 80 + t * 22 + Math.sin(t * 7) * 2, 82 - t * 40, 2.2 + t * 2.6, Math.min(1, (1 - t) * 2.2, t * 5));
      }
    },
    think: (c, i) => {
      const n = Math.floor((i % 16) / 4); // 점이 하나씩 늘어난다
      if (n >= 1) dot(c, 87, 36, 2.4);
      if (n >= 2) dot(c, 96, 27, 3.4);
      if (n >= 3) dot(c, 109, 15, 5);
    },
    attention: (c, i) => {
      const y = 32 - Math.abs(wave(i / 12)) * 7;
      badge(c, P(`M 96 ${y - 20} Q 102 ${y - 23} 108 ${y - 20} L 104.5 ${y + 1} Q 102 ${y + 3} 99.5 ${y + 1} Z`), MINT);
      dot(c, 102, y + 11, 4);
    },
    error: (c, i) => {
      if (i < 3) return;
      const y = 40 + Math.min(i - 3, 5) * 3;
      badge(c, P(`M 86 ${y - 8} C 89 ${y - 3}, 91 ${y}, 91 ${y + 2} C 91 ${y + 8}, 81 ${y + 8}, 81 ${y + 2} C 81 ${y}, 83 ${y - 3}, 86 ${y - 8} Z`), '#8FD8FF');
    },
    react: (c, i) => {
      if (i >= 2) heart(c, 94 + wave(i / 6) * 3, 52 - (i - 2) * 3.2, 0.75 + Math.min(i - 2, 4) * 0.1);
      if (i >= 6) heart(c, 108 - wave(i / 6) * 2, 66 - (i - 6) * 3.4, 0.6);
    },
    done: (c, i) => {
      const k = Math.sin(Math.PI * clamp01((i - 3) / 9));
      sparkle(c, 14, 30, 7 * k);
      sparkle(c, 110, 18, 9 * k, WHITE);
      sparkle(c, 116, 66, 6 * k);
    },
  };

  const anim = (frames, fps, pose, extra = {}) => ({ frames, fps, pose, loop: true, ...extra });
  const once = (frames, fps, pose, extra = {}) => anim(frames, fps, pose, { loop: false, next: 'idle', ...extra });

  const list = {
    idle: anim(24, 8, idle),
    walk: anim(WALK.frames, WALK.fps, walk, { moveSpeed: WALK.speed }),
    drag: anim(8, 8, drag),
    fall: anim(6, 12, fall),
    drop: once(8, 14, drop),
    jump: once(8, 12, jump),
    sit: anim(12, 6, perchSit),
    sleep: anim(16, 5, sleep, { over: props.sleep }),
    wake: once(14, 13, wake),
    think: anim(16, 7, think, { over: props.think }),
    work: anim(8, 12, work, { under: laptop }),
    talk: anim(8, 10, talk),
    done: once(14, 13, done, { over: props.done }),
    attention: anim(12, 10, attention, { over: props.attention }),
    error: once(12, 7, (i) => error(Math.min(i, 9)), { over: props.error }),
    react: once(12, 10, react, { over: props.react }),
    yawn: once(12, 8, yawn),
    look_around: once(18, 7, lookAround),
    groom: once(18, 9, groom),
    nudge: anim(18, 8, nudge),
  };

  /** 한 프레임을 128×128 좌표에 그린다 */
  function drawFrame(c, name, i) {
    const a = list[name];
    drawCat(c, a.pose(i), { underFront: a.under });
    a.over?.(c, i);
  }

  return { list, drawFrame, WALK, STRIDE, add, DARK };
})();
