// Confetti for the end of a game: two bursts from the lower corners that fall back down.
// It draws on its own canvas over the page and never takes a click.

const COLORS = ['#FF4D6D', '#1FB57A', '#4DA8FF', '#FFC23D', '#8558EC', '#FFFFFF'];
const SECONDS = 5.2;
const FADE = 1;

const between = (low, high) => low + Math.random() * (high - low);

export function confetti() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelector('.v-confetti')?.remove();

  const canvas = document.createElement('canvas');
  canvas.className = 'v-confetti';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);

  const width = window.innerWidth;
  const height = window.innerHeight;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Fast enough to clear most of the window whatever its height.
  const reach = Math.sqrt(height / 800);
  const count = width < 600 ? 60 : 100;
  const pieces = [];
  for (const side of [0, 1]) {
    for (let i = 0; i < count; i += 1) {
      // Up and inward: 35 to 80 degrees above the floor.
      const angle = between(35, 80) * (Math.PI / 180);
      const speed = between(650, 1500) * reach;
      pieces.push({
        x: side ? width + 10 : -10,
        y: height * between(0.72, 0.9),
        vx: Math.cos(angle) * speed * (side ? -1 : 1),
        vy: -Math.sin(angle) * speed,
        w: between(7, 13),
        h: between(9, 17),
        round: Math.random() < 0.22,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        spin: between(0, Math.PI * 2),
        spinSpeed: between(-9, 9),
        flip: between(0, Math.PI * 2),
        flipSpeed: between(4, 11),
        delay: between(0, 0.25),
      });
    }
  }

  let last = null;
  let elapsed = 0;
  function frame(now) {
    // A tab left in the background picks up where it stopped.
    const dt = last === null ? 0 : Math.min((now - last) / 1000, 0.05);
    last = now;
    elapsed += dt;
    ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = Math.max(0, Math.min(1, (SECONDS - elapsed) / FADE));
    const drag = 0.985 ** (dt * 60);
    for (const p of pieces) {
      if (elapsed < p.delay) continue;
      p.vx *= drag;
      p.vy = p.vy * drag + 1250 * dt;
      // Once it is falling, paper drifts down more than it drops.
      if (p.vy > 260) p.vy = 260 + (p.vy - 260) * 0.9;
      p.x += (p.vx + Math.sin(p.flip) * 40) * dt;
      p.y += p.vy * dt;
      p.spin += p.spinSpeed * dt;
      p.flip += p.flipSpeed * dt;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin);
      ctx.scale(1, Math.cos(p.flip));
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
    }
    if (elapsed < SECONDS && canvas.isConnected) requestAnimationFrame(frame);
    else canvas.remove();
  }
  requestAnimationFrame(frame);
}
