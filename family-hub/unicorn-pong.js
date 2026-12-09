(function () {
  'use strict';

  // Local device hours: dawn 05–08, day 08–17, sunset 17–20, night 20–05.
  function phaseAt(date) {
    const hour = date.getHours();
    return hour >= 5 && hour < 8 ? 'dawn' : hour >= 8 && hour < 17 ? 'day' :
      hour >= 17 && hour < 20 ? 'sunset' : 'night';
  }
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  function createState() {
    return { x: 500, y: 300, vx: 270, vy: 145, left: 300, right: 300, gait: 0 };
  }
  // Fixed logical court; bounded substeps prevent tunnelling after a slow frame.
  function step(state, seconds) {
    const next = { ...state };
    let remaining = clamp(Number.isFinite(seconds) ? seconds : 0, 0, 0.1);
    next.left = clamp(next.left, 64, 536);
    next.right = clamp(next.right, 64, 536);
    while (remaining > 0) {
      const dt = Math.min(remaining, 1 / 240);
      remaining -= dt;
      for (const side of ['left', 'right']) {
        next[side] = clamp(next[side] + clamp(next.y - next[side], -360 * dt, 360 * dt), 64, 536);
      }
      next.x += next.vx * dt;
      next.y += next.vy * dt;
      if (next.y <= 12 || next.y >= 588) {
        next.y = clamp(next.y, 12, 588);
        next.vy = next.y === 12 ? Math.abs(next.vy) : -Math.abs(next.vy);
      }
      const side = next.vx < 0 ? 'left' : 'right';
      const plane = side === 'left' ? 106 : 894;
      if ((side === 'left' ? next.x <= plane : next.x >= plane) && Math.abs(next.y - next[side]) <= 66) {
        next.x = plane;
        next.vx = side === 'left' ? Math.abs(next.vx) : -Math.abs(next.vx);
        next.vy = clamp((next.y - next[side]) * 5 + next.vy * 0.5, -240, 240);
        if (Math.abs(next.vy) < 65) next.vy = next.vy < 0 ? -65 : 65;
      }
      if (next.x < -12 || next.x > 1012) {
        next.x = 500;
        next.y = 300;
        next.vx = next.x > state.x ? 270 : -270;
        next.vy = 145;
      }
      next.gait += dt * 13;
    }
    return next;
  }

  if (typeof module === 'object' && module.exports) module.exports = { phaseAt, clamp, createState, step };
  if (typeof document === 'undefined') return;
  // Document-scoped registration survives repeated classic-script integrations.
  const registration = Symbol.for('acmeoptix.unicorn-pong.initialized');
  if (document[registration]) return;
  document[registration] = true;

  const palettes = {
    dawn: ['#efb6cb', '#ffe6bc', '#fffbf4', '#b35b97'],
    day: ['#75bfe9', '#e6f6ff', '#fff8e9', '#7562bc'],
    sunset: ['#8c75b5', '#ffbf98', '#ffe2b9', '#b74677'],
    night: ['#101c3d', '#344977', '#c4d9ff', '#9684ed']
  };
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let dialog, canvas, context, toggle, status, opener;
  let state = createState(), paused = false, frame = 0, previous = 0;

  function stop() {
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    previous = 0;
  }
  function schedule() {
    if (dialog && dialog.open && !paused && !document.hidden && !frame) frame = window.requestAnimationFrame(tick);
  }
  function tick(time) {
    frame = 0;
    if (!dialog.open || paused || document.hidden) return;
    const before = state;
    state = step(state, previous ? (time - previous) / 1000 : 0);
    previous = time;
    draw(before);
    schedule();
  }
  function ellipse(x, y, rx, ry, color) {
    context.fillStyle = color;
    context.beginPath();
    context.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    context.fill();
  }
  function unicorn(x, y, facing, colors, moving) {
    context.save();
    context.translate(x, y);
    context.scale(facing, 1);
    context.lineCap = 'round';
    // Four articulated legs run only while this paddle moves.
    for (let i = 0; i < 4; i++) {
      const hip = -23 + i * 14;
      const stride = moving ? Math.sin(state.gait + i * Math.PI / 2) * 13 : 0;
      context.strokeStyle = i % 2 ? colors[2] : colors[3];
      context.lineWidth = 9;
      context.beginPath();
      context.moveTo(hip, 15);
      context.lineTo(hip + stride, 33);
      context.lineTo(hip - stride * 0.6, 49);
      context.stroke();
      ellipse(hip - stride * 0.6 + 2, 49, 7, 4, colors[3]);
    }
    context.strokeStyle = colors[3];
    context.lineWidth = 12;
    context.beginPath();
    context.moveTo(-29, -6);
    context.bezierCurveTo(-57, -25, -43, 30, -62, 22);
    context.stroke();
    ellipse(0, 0, 36, 23, colors[2]);
    ellipse(22, -23, 15, 29, colors[2]);
    ellipse(30, -43, 21, 14, colors[2]);
    ellipse(14, -32, 8, 24, colors[3]);
    context.fillStyle = '#ffe6a1';
    context.beginPath();
    context.moveTo(29, -54); context.lineTo(34, -80); context.lineTo(39, -53); context.fill();
    ellipse(18, -56, 5, 10, colors[2]);
    ellipse(37, -46, 2.5, 3, '#172344');
    context.restore();
  }
  function draw(before) {
    if (!context) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    context.setTransform(width / rect.width, 0, 0, height / rect.height, 0, 0);
    const phase = phaseAt(new Date());
    const colors = palettes[phase];
    const sky = context.createLinearGradient(0, 0, 0, rect.height);
    sky.addColorStop(0, colors[0]); sky.addColorStop(1, colors[1]);
    context.fillStyle = sky;
    context.fillRect(0, 0, rect.width, rect.height);
    if (phase === 'night') {
      for (let i = 0; i < 65; i++) ellipse(((i * 137 + 23) % 997) / 997 * rect.width, ((i * 83 + 11) % 541) / 600 * rect.height, 1.3, 1.3, '#eef3ff');
    }
    const orbX = rect.width * 0.79, orbY = rect.height * (phase === 'day' || phase === 'night' ? 0.16 : 0.73);
    ellipse(orbX, orbY, 28, 28, phase === 'night' ? '#f2f3da' : '#fff1af');
    if (phase === 'night') ellipse(orbX + 11, orbY - 8, 25, 25, colors[0]);
    const scale = Math.min(rect.width / 1000, rect.height / 600);
    context.translate((rect.width - 1000 * scale) / 2, (rect.height - 600 * scale) / 2);
    context.scale(scale, scale);
    context.strokeStyle = 'rgba(255,255,255,.32)';
    context.lineWidth = 2;
    context.setLineDash([4, 15]);
    context.beginPath(); context.moveTo(500, 30); context.lineTo(500, 570); context.stroke();
    context.setLineDash([]);
    unicorn(64, state.left, 1, colors, before && before.left !== state.left);
    unicorn(936, state.right, -1, colors, before && before.right !== state.right);
    ellipse(state.x, state.y, 12, 12, '#ffffff');
    ellipse(state.x - 3, state.y - 3, 4, 4, '#ffe4ad');
    const description = (paused ? 'Paused' : 'Playing') + ' · ' + phase + ' sky · local device time';
    if (status.textContent !== description) status.textContent = description;
  }
  function setPaused(value) {
    paused = value;
    toggle.textContent = paused ? 'Resume' : 'Pause';
    if (paused) stop();
    draw();
    schedule();
  }
  function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'unicorn-pong';
    dialog.setAttribute('aria-label', 'Unicorn Pong screensaver');
    dialog.innerHTML = '<div class="unicorn-pong__bar"><div><h2>Unicorn Pong</h2><p class="unicorn-pong__status" role="status"></p></div><div class="unicorn-pong__actions"><button type="button" data-pong-pause>Pause</button><button type="button" data-pong-close autofocus>Close</button></div></div><canvas class="unicorn-pong__canvas" role="img" aria-label="Two unicorns automatically play Pong beneath a sky that follows your local device time."></canvas>';
    document.body.appendChild(dialog);
    canvas = dialog.querySelector('canvas');
    context = canvas.getContext('2d');
    toggle = dialog.querySelector('[data-pong-pause]');
    status = dialog.querySelector('.unicorn-pong__status');
    const close = dialog.querySelector('[data-pong-close]');
    toggle.addEventListener('click', () => setPaused(!paused));
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('cancel', event => { event.preventDefault(); dialog.close(); });
    dialog.addEventListener('close', () => { stop(); if (opener && opener.isConnected) opener.focus(); });
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); dialog.close(); }
      if (event.key === 'Tab') {
        event.preventDefault();
        (document.activeElement === toggle ? close : toggle).focus();
      }
    });
    window.addEventListener('resize', () => { if (dialog.open) draw(); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop(); else if (dialog.open) { draw(); schedule(); }
    });
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', () => { if (dialog.open) { draw(); schedule(); } });
    motion.addEventListener('change', event => { if (event.matches && dialog.open) setPaused(true); });
  }
  // Delegation also supports integration buttons added after this deferred script.
  document.addEventListener('click', event => {
    const button = event.target.closest && event.target.closest('[data-unicorn-pong]');
    if (!button) return;
    event.preventDefault();
    if (!dialog) build();
    if (dialog.open) return;
    opener = button;
    state = createState();
    dialog.showModal();
    setPaused(motion.matches);
    dialog.querySelector('[data-pong-close]').focus();
  });
}());
