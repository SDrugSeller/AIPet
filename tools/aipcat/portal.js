// 기본 문: 정면을 보는 타원 포털. 점에서 열려 소용돌이치다가 빨려 들듯 닫힌다. (128×128 좌표)
// eslint-disable-next-line no-unused-vars
const Portal = (() => {
  const INK = '#0D1B24';
  const MINT = '#3DF2B8';
  const DARK = '#1FC795';
  const WHITE = '#FFFFFF';
  const TAU = Math.PI * 2;
  const CX = 64;
  const CY = 66;
  const RX = 41;
  const RY = 53;
  const LINE = 1.3;

  /** 앞의 OPEN장은 열리는 그림, 나머지는 닫히는 그림 */
  const OPEN = [0.07, 0.24, 0.47, 0.73, 0.96, 1.07, 1];
  const CLOSE = [0.86, 0.63, 0.4, 0.21, 0.07];
  const SIZES = [...OPEN, ...CLOSE];

  function oval(c, rx, ry) {
    c.beginPath();
    c.ellipse(CX, CY, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, TAU);
  }

  function star(c, x, y, r, color) {
    if (r < 0.8) return;
    const k = r * 0.26;
    const p = new Path2D(`M ${x} ${y - r} L ${x + k} ${y - k} L ${x + r} ${y} L ${x + k} ${y + k} L ${x} ${y + r} L ${x - k} ${y + k} L ${x - r} ${y} L ${x - k} ${y - k} Z`);
    c.strokeStyle = INK;
    c.lineWidth = LINE * 1.6;
    c.lineJoin = 'round';
    c.stroke(p);
    c.fillStyle = color;
    c.fill(p);
  }

  /** @param {CanvasRenderingContext2D} c @param {number} i */
  function drawFrame(c, i) {
    const s = SIZES[i];
    const rx = RX * s;
    const ry = RY * s;
    const spin = i * 0.62;

    // 바깥으로 번지는 빛
    c.save();
    c.translate(CX, CY);
    c.scale(1, RY / RX);
    const glow = c.createRadialGradient(0, 0, rx * 0.85, 0, 0, rx * 1.17 + 2);
    glow.addColorStop(0, 'rgba(61,242,184,0.6)');
    glow.addColorStop(1, 'rgba(61,242,184,0)');
    c.fillStyle = glow;
    c.beginPath();
    c.arc(0, 0, rx * 1.17 + 2, 0, TAU);
    c.fill();
    c.restore();

    // 고리와 속
    oval(c, rx + LINE, ry + LINE);
    c.fillStyle = INK;
    c.fill();
    oval(c, rx, ry);
    c.fillStyle = MINT;
    c.fill();
    const ring = Math.min(6.5, 2 + rx * 0.12);
    oval(c, rx - ring, ry - ring);
    c.fillStyle = INK;
    c.fill();

    // 소용돌이: 가운데로 감겨 드는 세 갈래 (두 가지 민트색을 엇갈린다)
    c.save();
    oval(c, rx - ring, ry - ring);
    c.clip();
    c.lineCap = 'round';
    for (let arm = 0; arm < 6; arm++) {
      const main = arm % 2 === 0;
      const steps = 26;
      for (let k = 0; k < steps; k++) {
        const at = (j) => {
          const t = j / steps; // 0 가운데 ~ 1 가장자리
          const a = (arm / 6) * TAU + spin + (1 - t) * 4.4;
          return [CX + Math.cos(a) * (rx - ring) * t * 1.02, CY + Math.sin(a) * (ry - ring) * t * 1.02];
        };
        const t = (k + 0.5) / steps;
        c.globalAlpha = (main ? 0.95 : 0.7) * Math.min(1, t * 1.5);
        c.strokeStyle = main ? MINT : DARK;
        c.lineWidth = Math.max(0.4, (main ? 5.2 : 3) * t * s);
        c.beginPath();
        c.moveTo(...at(k));
        c.lineTo(...at(k + 1));
        c.stroke();
      }
    }
    c.globalAlpha = 1;
    const core = c.createRadialGradient(CX, CY, 0, CX, CY, rx * 0.5 + 0.1);
    core.addColorStop(0, 'rgba(255,255,255,0.95)');
    core.addColorStop(0.35, 'rgba(61,242,184,0.75)');
    core.addColorStop(1, 'rgba(61,242,184,0)');
    c.fillStyle = core;
    c.fillRect(0, 0, 128, 128);
    c.restore();

    // 고리 둘레를 도는 별. 아주 작을 때는 별 하나만 반짝인다
    if (s < 0.15) star(c, CX, CY, 11, WHITE);
    for (let k = 0; k < 4; k++) {
      const a = spin * 0.55 + (k / 4) * TAU + 0.5;
      const r = (k % 2 ? 4.4 : 6.2) * Math.min(1, s) * (0.7 + 0.3 * Math.sin(i * 1.7 + k * 2));
      if (s > 0.2) star(c, CX + Math.cos(a) * (rx + 7), CY + Math.sin(a) * (ry + 4), r, k % 2 ? WHITE : MINT);
    }
  }

  return { frames: SIZES.length, openFrames: OPEN.length, drawFrame };
})();
