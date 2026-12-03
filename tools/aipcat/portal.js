// 기본 문: 위에서 내려다본 은하 모양의 포털. 흰 성운이 나선으로 감겨 돌고, 테두리 없이 가장자리가 구름처럼 흩어진다.
// 선을 긋지 않는다: 점마다 구름 무늬(잡음)를 나선으로 비틀어 밝기를 정한다. 작은 빛에서 열려 돌다가 빨려 들듯 닫힌다. (128×128 좌표)
// eslint-disable-next-line no-unused-vars
const Portal = (() => {
  const TAU = Math.PI * 2;
  const CX = 64;
  const CY = 66;
  const RX = 47; // 은하의 가로 반지름 (구름 끝은 조금 더 흩어진다)
  const RY = 53;
  const SIZE = 384; // 계산하는 해상도 (그릴 때 줄인다)

  /** 시트 순서: 열리는 그림(크기) → 열려 있는 동안 한 바퀴 도는 그림 HOLD장 → 닫히는 그림(크기) */
  const OPEN = [0.08, 0.26, 0.48, 0.72, 0.94, 1.05, 1];
  const CLOSE = [0.86, 0.64, 0.42, 0.23, 0.08];
  const HOLD = 48;
  const HOLD_FPS = 10; // 한 바퀴 4.8초
  const TURN = 0.4; // 열리고 닫힐 때 한 장마다 도는 각도

  /**
   * i번째 장의 크기·회전각·별 깜빡임. 반복 구간은 마지막 열림 그림에서 이어져 한 바퀴를 돌고 처음과 맞물린다.
   * @param {number} i
   */
  function frameState(i) {
    const last = OPEN.length - 1;
    if (i >= OPEN.length && i < OPEN.length + HOLD) {
      const turn = ((i - OPEN.length) / HOLD) * TAU;
      return { s: 1, spin: last * TURN + turn, glint: last * 1.9 + turn * 3, pulse: last * 2.3 + turn * 3, orbit: last * TURN * 0.6 + turn };
    }
    const n = i < OPEN.length ? i : i - HOLD; // 반복 구간을 건너뛴 순번
    const s = n < OPEN.length ? OPEN[n] : CLOSE[n - OPEN.length];
    return { s, spin: n * TURN, glint: n * 1.9, pulse: n * 2.3, orbit: n * TURN * 0.6 };
  }

  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };

  /** 같은 입력에는 항상 같은 값(0~1) */
  function hash(x, y) {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function noise(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const u = smooth(0, 1, x - xi);
    const v = smooth(0, 1, y - yi);
    return mix(mix(hash(xi, yi), hash(xi + 1, yi), u), mix(hash(xi, yi + 1), hash(xi + 1, yi + 1), u), v);
  }
  /** 겹친 잡음: 구름 같은 거친 질감 (0~1, 평균 0.5 근처) */
  function cloud(x, y, octaves) {
    let sum = 0;
    let amp = 0.5;
    let total = 0;
    for (let i = 0; i < octaves; i++) {
      sum += noise(x, y) * amp;
      total += amp;
      [x, y] = [x * 2.03 + 17.1, y * 2.03 + 9.7];
      amp *= 0.58;
    }
    return sum / total;
  }

  /** 반지름에 따라 팔이 감기는 각도 */
  const twist = (r) => 2.5 * Math.log(r + 0.13);

  /** 한 점의 색 [r, g, b, a]. dx, dy: 은하 반지름을 1로 본 좌표 */
  function sample(dx, dy, spin) {
    const r = Math.hypot(dx, dy);
    if (r > 1.32) return null;
    const phi = Math.atan2(dy, dx) - twist(r) + spin; // 은하와 함께 도는 좌표
    const gx = r * Math.cos(phi);
    const gy = r * Math.sin(phi);
    const big = cloud(gx * 3.6 + 11, gy * 3.6 + 5, 5);
    const fine = cloud(gx * 11 + 31, gy * 11 + 23, 4);
    // 비틀지 않고 같이 돌기만 하는 잡음: 나선 결 위에 뭉게뭉게한 덩어리와 알갱이를 만든다
    const t = Math.atan2(dy, dx) + spin;
    const clump = cloud(r * Math.cos(t) * 8.5 + 53, r * Math.sin(t) * 8.5 + 41, 5);
    const lump = clamp01((clump - 0.5) * 2.4 + 0.5);
    const ragged = r + (big - 0.5) * 0.7 + (fine - 0.5) * 0.24 + (lump - 0.5) * 0.24;

    // 두 갈래의 팔: 구름에 밀려 폭과 경계가 들쭉날쭉하다
    const arm = (0.5 + 0.5 * Math.cos(2 * phi + (big - 0.5) * 4.2 + (fine - 0.5) * 1.6)) ** 2.1;
    const edge = 1 - smooth(0.5, 1.14, ragged);
    const puff = clamp01((big - 0.27) * 2.3) * (0.4 + 1.2 * fine) * (0.4 + 1.2 * lump);
    const core = Math.exp(-(r * r) / 0.03);
    const glow = Math.exp(-(r * r) / 0.17);
    const white = clamp01(edge * (0.1 + 1.25 * arm) * puff * 1.12 + core * 1.1 + glow * 0.34 * (0.6 + 0.8 * fine));

    // 흰 구름이 밝은 바탕화면에서도 보이도록 뒤에 깔리는 옅은 밤하늘빛 (테두리 없이 흩어진다)
    const sky = (1 - smooth(0.42, 1.12, ragged)) * 0.86;
    const deep = smooth(0.05, 0.95, r);
    const back = [mix(44, 120, deep), mix(54, 136, deep), mix(84, 170, deep)];
    const front = [mix(200, 255, white), mix(214, 255, white), mix(240, 255, white)];
    const a = white + sky * (1 - white);
    if (a < 0.004) return null;
    return [0, 1, 2].map((k) => (front[k] * white + back[k] * sky * (1 - white)) / a).concat(a);
  }

  /** 팔을 따라 흩어진 별: [반지름, 은하 좌표의 각도, 크기, 밝기] */
  const STARS = Array.from({ length: 70 }, (_, i) => {
    const r = 0.12 + hash(i, 1) ** 0.8 * 1.06;
    const arm = (i % 2) * Math.PI;
    return [r, arm + (hash(i, 2) - 0.5) * 1.7, 0.28 + hash(i, 3) ** 3 * 0.95, 0.45 + hash(i, 4) * 0.55];
  });

  /** 테두리 없는 네 갈래 반짝임 */
  function twinkle(c, x, y, r, alpha) {
    if (r < 0.7) return;
    const k = r * 0.16;
    c.save();
    c.globalAlpha = alpha;
    c.shadowColor = 'rgba(150,180,255,0.95)';
    c.shadowBlur = 9;
    c.fillStyle = '#FFFFFF';
    c.fill(new Path2D(`M ${x} ${y - r} L ${x + k} ${y - k} L ${x + r} ${y} L ${x + k} ${y + k} L ${x} ${y + r} L ${x - k} ${y + k} L ${x - r} ${y} L ${x - k} ${y - k} Z`));
    c.restore();
  }

  /** @param {CanvasRenderingContext2D} c @param {number} i */
  function drawFrame(c, i) {
    const { s, spin, glint, pulse, orbit } = frameState(i); // spin이 커지면 팔의 끝이 뒤따라오는 방향으로 돈다
    const rx = RX * s;
    const ry = RY * s;

    const layer = document.createElement('canvas');
    layer.width = layer.height = SIZE;
    const l = layer.getContext('2d');
    const img = l.createImageData(SIZE, SIZE);
    const unit = 128 / SIZE;
    for (let py = 0; py < SIZE; py++) {
      const y = (py + 0.5) * unit;
      // 그림 가장자리에서 잘린 선이 생기지 않게 서서히 지운다
      const fadeY = smooth(0, 5, y) * smooth(0, 5, 128 - y);
      for (let px = 0; px < SIZE; px++) {
        const x = (px + 0.5) * unit;
        const col = sample((x - CX) / rx, (y - CY) / ry, spin);
        if (!col) continue;
        const at = (py * SIZE + px) * 4;
        img.data[at] = col[0];
        img.data[at + 1] = col[1];
        img.data[at + 2] = col[2];
        img.data[at + 3] = col[3] * 255 * fadeY * smooth(0, 5, x) * smooth(0, 5, 128 - x);
      }
    }
    l.putImageData(img, 0, 0);
    c.imageSmoothingQuality = 'high';
    c.drawImage(layer, 0, 0, 128, 128);

    c.fillStyle = '#FFFFFF';
    for (const [r, phi, size, light] of STARS) {
      const a = phi + twist(r) - spin;
      const x = CX + Math.cos(a) * r * rx;
      const y = CY + Math.sin(a) * r * ry;
      if (s < 0.2 || x < 2 || x > 126 || y < 2 || y > 126) continue;
      c.globalAlpha = light * (0.65 + 0.35 * Math.sin(glint + r * 40));
      c.beginPath();
      c.arc(x, y, size * Math.min(1, s), 0, TAU);
      c.fill();
    }
    c.globalAlpha = 1;

    if (s < 0.15) twinkle(c, CX, CY, 13, 1); // 열리기 직전과 닫힌 직후의 반짝임
    else {
      for (const [r, phi, size] of [[0.86, 0.4, 6], [0.74, 3.6, 4.6], [1.05, 2.1, 3.6]]) {
        const a = phi + twist(r) - orbit;
        twinkle(c, CX + Math.cos(a) * r * rx * 0.94, CY + Math.sin(a) * r * ry * 0.94, size * Math.min(1, s) * (0.75 + 0.25 * Math.sin(pulse + size)), 0.95);
      }
    }
  }

  return { frames: OPEN.length + HOLD + CLOSE.length, openFrames: OPEN.length, holdFrames: HOLD, holdFps: HOLD_FPS, drawFrame };
})();
