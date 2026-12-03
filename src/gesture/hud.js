// In-game gesture HUD: a small mirrored skeleton (what the camera sees of you,
// no video) and a pop-up naming each recognized gesture.
(function () {
  const G = window.GESTURE = window.GESTURE || {};
  const POSE_COL = { open: '#5be38a', fist: '#ffb347', thwip: '#ff4d5e', point: '#59b8ff',
                     two: '#c99bff', shaka: '#ff7ad9', other: '#d8d8d8', none: '#888' };
  G.POSE_COL = POSE_COL;

  // draws a mirrored skeleton of state into ctx, fitting a W×H video frame
  // into the canvas box (x0,y0,w,h)
  G.drawSkeleton = function (ctx, state, box, opts = {}) {
    if (!state) return;
    const sx = box.w / state.W, sy = box.h / state.H, s = Math.min(sx, sy);
    const ox = box.x + (box.w - state.W * s) / 2, oy = box.y + (box.h - state.H * s) / 2;
    const X = (x) => ox + (state.W - x) * s;      // mirror: reads like a mirror to the player
    const Y = (y) => oy + y * s;
    const lw = opts.lineWidth || 2;
    const b = state.body;
    if (b && b.present) {
      ctx.strokeStyle = opts.bodyColor || 'rgba(255,255,255,0.75)';
      ctx.lineWidth = lw * 1.4; ctx.lineCap = 'round';
      for (const [i, j] of G.POSE.BONES) {
        const p = b.lm[i], q = b.lm[j];
        if (b.vis(i) < 0.3 || b.vis(j) < 0.3) continue;
        ctx.beginPath(); ctx.moveTo(X(p.x), Y(p.y)); ctx.lineTo(X(q.x), Y(q.y)); ctx.stroke();
      }
      ctx.fillStyle = '#fff';
      const n = b.lm[0];
      ctx.beginPath(); ctx.arc(X(n.x), Y(n.y), lw * 2.2, 0, 7); ctx.fill();
    }
    for (const side of ['L', 'R']) {
      const h = state.hands[side];
      if (!h) continue;
      const col = POSE_COL[h.pose] || '#fff';
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = lw;
      for (const [i, j] of G.HAND.BONES) {
        ctx.beginPath(); ctx.moveTo(X(h.img[i].x), Y(h.img[i].y)); ctx.lineTo(X(h.img[j].x), Y(h.img[j].y)); ctx.stroke();
      }
      for (const p of h.img) { ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), lw * 0.9, 0, 7); ctx.fill(); }
      if (opts.labels !== false) {
        ctx.font = `${Math.round(11 * (opts.fontScale || 1))}px system-ui, sans-serif`;
        ctx.fillText(`${side} ${h.pose}`, X(h.img[0].x) - 14, Y(h.img[0].y) + 16 * (opts.fontScale || 1));
      }
    }
  };

  class GestureHUD {
    constructor(opts = {}) {
      const wrap = this.el = document.createElement('div');
      wrap.className = 'ghud';
      wrap.innerHTML = '<canvas width="480" height="270"></canvas><div class="ghud-status"></div>';
      document.body.appendChild(wrap);
      this.cv = wrap.querySelector('canvas');
      this.ctx = this.cv.getContext('2d');
      this.statusEl = wrap.querySelector('.ghud-status');
      const pop = this.popEl = document.createElement('div');
      pop.className = 'gpop';
      document.body.appendChild(pop);
      this._popT = 0;
      this.visible = false;
      this.setVisible(!!opts.visible);
    }
    setVisible(v) { this.visible = v; this.el.style.display = v ? 'block' : 'none'; if (!v) this.popEl.classList.remove('on'); }
    popup(text, color) {
      this.popEl.textContent = text;
      this.popEl.style.color = color || '#fff';
      this.popEl.classList.remove('on');
      void this.popEl.offsetWidth;    // restart the CSS animation
      this.popEl.classList.add('on');
    }
    draw(state, status) {
      if (!this.visible) return;
      const c = this.ctx, w = this.cv.width, h = this.cv.height;
      c.clearRect(0, 0, w, h);
      c.fillStyle = 'rgba(8,10,18,0.55)';
      c.fillRect(0, 0, w, h);
      if (state) G.drawSkeleton(c, state, { x: 0, y: 0, w, h }, { lineWidth: 3, fontScale: 1.6 });
      if (status !== undefined) this.statusEl.textContent = status;
    }
  }
  G.GestureHUD = GestureHUD;

  // one stylesheet for the HUD + calibration screen, injected once
  if (!document.getElementById('gesture-css')) {
    const st = document.createElement('style');
    st.id = 'gesture-css';
    st.textContent = `
.ghud{position:fixed;left:14px;top:96px;width:240px;z-index:40;pointer-events:none;font:12px system-ui,sans-serif;color:#cfd6e6}
.ghud canvas{width:240px;height:135px;border-radius:10px;border:1px solid rgba(255,255,255,.18);display:block}
.ghud-status{margin-top:4px;text-shadow:0 1px 2px #000;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gpop{position:fixed;left:50%;top:18%;transform:translate(-50%,0);z-index:41;pointer-events:none;opacity:0;
  font:800 34px/1 system-ui,sans-serif;letter-spacing:.04em;text-shadow:0 2px 10px rgba(0,0,0,.7)}
.gpop.on{animation:gpop 0.9s ease-out}
@keyframes gpop{0%{opacity:0;transform:translate(-50%,10px) scale(.9)}15%{opacity:1;transform:translate(-50%,0) scale(1.05)}
  70%{opacity:1}100%{opacity:0;transform:translate(-50%,-14px) scale(1)}}
.gcal{position:fixed;inset:0;z-index:100;background:rgba(6,8,14,.94);color:#e8ecf4;font:15px/1.5 system-ui,sans-serif;
  display:flex;gap:28px;padding:28px;box-sizing:border-box;align-items:stretch}
.gcal .gc-view{flex:1 1 62%;position:relative;min-width:0;display:flex;flex-direction:column;gap:10px}
.gcal canvas.gc-cv{width:100%;aspect-ratio:16/9;background:#000;border-radius:14px;border:1px solid rgba(255,255,255,.12);object-fit:contain}
.gcal .gc-cam{display:flex;gap:8px;align-items:center;font-size:13px;color:#9aa6bd}
.gcal select,.gcal button{font:inherit;color:#e8ecf4;background:#1a2030;border:1px solid #39435a;border-radius:8px;padding:7px 12px}
.gcal button{cursor:pointer}.gcal button:hover{border-color:#6a7895}
.gcal button.pri{background:#c8161d;border-color:#e2343a;font-weight:700}
.gcal .gc-side{flex:0 0 340px;display:flex;flex-direction:column;gap:14px;min-width:0}
.gcal .gc-steps{display:flex;flex-wrap:wrap;gap:5px}
.gcal .gc-steps i{width:20px;height:6px;border-radius:3px;background:#2a3245}
.gcal .gc-steps i.done{background:#3ecf75}.gcal .gc-steps i.cur{background:#e8ecf4}
.gcal h2{margin:0;font-size:24px;line-height:1.2}
.gcal .gc-text{color:#c4cbdb}
.gcal .gc-live{min-height:70px;font-size:14px;color:#9aa6bd}
.gcal .gc-live .bad{color:#ffb4a8}.gcal .gc-live .good{color:#8ff0b0}
.gcal .gc-bar{height:8px;border-radius:4px;background:#222a3b;overflow:hidden}
.gcal .gc-bar b{display:block;height:100%;width:0;background:linear-gradient(90deg,#3ecf75,#9cf0b8);transition:width .08s linear}
.gcal .gc-btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto}
.gcal .gc-checks{display:grid;grid-template-columns:1fr 1fr;gap:2px 12px;font-size:13px}
.gcal .gc-err{color:#ffb4a8}
.gcal input[type=range]{width:100%}
@media (max-width:900px){.gcal{flex-direction:column;overflow:auto}.gcal .gc-side{flex:none}}
`;
    document.head.appendChild(st);
  }
})();
