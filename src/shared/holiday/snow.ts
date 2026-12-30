/** Adapted from the owner's dracoteka-snow-code.txt. No globals or dependencies. */
export function mountSnow(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let width = 0, height = 0, frame = 0, last = 0, drawn = 0, running = false;
  let flakes: ReturnType<typeof flake>[] = [];
  const random = (min: number, max: number) => min + Math.random() * (max - min);
  function flake(first = false) {
    const radius = random(.65, 2.35);
    return { x: random(0, width), y: first ? random(0, height) : -radius - random(0, 20),
      radius, fall: random(16, 42) + radius * 9, drift: random(-8, 8),
      phase: random(0, Math.PI * 2), sway: random(.65, 1.4), opacity: random(.25, .82) };
  }
  function resize() {
    width = Math.max(1, window.innerWidth); height = Math.max(1, window.innerHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    flakes = Array.from({ length: Math.min(width < 650 ? 52 : 125, Math.max(28, Math.round(width * height / 11000))) }, () => flake(true));
  }
  function draw(now: number) {
    if (!running) return;
    frame = requestAnimationFrame(draw);
    if (now - drawn < 1000 / 30 - .5) return;
    const dt = Math.min(.05, (now - (last || now)) / 1000);
    last = drawn = now;
    ctx!.clearRect(0, 0, width, height); ctx!.fillStyle = "#fff";
    for (let i = 0; i < flakes.length; i++) {
      let f = flakes[i]; f.phase += dt * f.sway;
      f.x += (3.9 + f.drift + Math.sin(f.phase) * 8) * dt;
      f.y += f.fall * dt;
      if (f.y - f.radius > height) f = flakes[i] = flake();
      if (f.x < -10) f.x = width + 8;
      if (f.x > width + 10) f.x = -8;
      ctx!.globalAlpha = f.opacity; ctx!.beginPath();
      ctx!.arc(f.x, f.y, f.radius, 0, Math.PI * 2); ctx!.fill();
    }
    ctx!.globalAlpha = 1;
  }
  function stop() {
    running = false; cancelAnimationFrame(frame); frame = last = drawn = 0;
    ctx!.clearRect(0, 0, width, height);
  }
  function sync() {
    canvas.hidden = motion.matches || document.hidden;
    if (canvas.hidden) stop();
    else if (!running) { running = true; frame = requestAnimationFrame(draw); }
  }
  resize();
  window.addEventListener("resize", resize, { passive: true });
  document.addEventListener("visibilitychange", sync);
  motion.addEventListener("change", sync);
  sync();
  return () => {
    stop(); window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", sync);
    motion.removeEventListener("change", sync);
  };
}
