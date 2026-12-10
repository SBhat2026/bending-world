// DOM HUD: element badge + health, the move list (flashes on cast; click to
// cast), reticle, toasts, the element ring, the head gauge,
// fire shield overlay, stats.
(function () {
  const GAME = window.GAME;
  const $ = (id) => document.getElementById(id);
  const TIER = { 1: '✅', 2: '⚠️', 3: '⚠️⚠️' };
  const ICON = { fire: '🔥', water: '💧', earth: '🪨', air: '🌪️' };

  class UI {
    constructor(game) {
      this.g = game;
      this.toastT = 0;
      this.built = null;
      $('movesHead').addEventListener('click', () => $('moves').classList.toggle('min'));
    }
    buildMoves(el) {
      if (this.built === el) return;
      this.built = el;
      const keyOf = (i) => (i < 10 ? String((i + 1) % 10) : '⇧' + ((i - 9) % 10));
      const order = GAME.GESTURE_ORDER;
      $('movesList').innerHTML = (this.g.moves.rightOnly ? el.soloMoves : el.moves).slice().sort((a, b) => order.indexOf(a.g) - order.indexOf(b.g)).map((m, i) =>
        `<div class="mv" data-id="${m.id}" title="Click (or key ${keyOf(i)}) to cast without the camera">
          <span class="k">${keyOf(i)}</span><b>${m.name}</b><span class="t">${m.gesture}</span><span class="h">${m.how}</span></div>`).join('');
      $('movesList').querySelectorAll('.mv').forEach(d => d.addEventListener('click', () => this.g.castById(d.dataset.id)));
      $('elName').textContent = el.name;
      $('elIcon').textContent = ICON[el.id] || '✦';
      document.documentElement.style.setProperty('--el', el.color);
    }
    flash(id) {
      const d = document.querySelector(`.mv[data-id="${id}"]`);
      if (!d) return;
      d.classList.remove('hit'); void d.offsetWidth; d.classList.add('hit');
    }
    toast(text) {
      const t = $('toast'); t.textContent = text; t.classList.remove('on'); void t.offsetWidth; t.classList.add('on');
    }
    ring(R, els) {
      const el = $('ring');
      if (!R.open) { el.classList.remove('on'); return; }
      el.classList.add('on');
      if (el.dataset.n !== String(els.length)) {
        el.dataset.n = String(els.length);
        el.innerHTML = '<div class="rt">Slide your joined hands to pick · pull apart to choose</div>' + els.map((e, i) =>
          `<div class="re ${e.unlocked === false ? 'locked' : ''}" data-i="${i}"><i>${ICON[e.id] || '✦'}</i><b>${e.name}</b>${e.unlocked === false ? '<span>later</span>' : ''}</div>`).join('');
      }
      el.querySelectorAll('.re').forEach(d => d.classList.toggle('sel', +d.dataset.i === R.sel));
    }
    update(dt) {
      const g = this.g, P = g.player;
      $('hpFill').style.width = Math.max(0, P.hp / P.maxHp * 100).toFixed(1) + '%';
      $('hurt').style.opacity = Math.min(0.85, P.hurtFlash * 0.9 + (P.hp < 30 ? 0.25 + 0.1 * Math.sin(performance.now() / 200) : 0));
      // walk indicator
      const w = P.lean.walk, s = P.lean.strafe;
      $('walk').textContent = Math.abs(w) > 0.05 || Math.abs(s) > 0.05
        ? (w > 0.05 ? (w > 1 ? '⏩ running' : '▲ walking') : w < -0.05 ? '▼ backing up' : '') + (s > 0.05 ? ' ▶' : s < -0.05 ? ' ◀' : '')
        : '';
      $('fuel').style.width = (P.fuel / 2.5 * 100).toFixed(0) + '%';
      $('fuelBox').style.opacity = P.onGround ? 0 : 1;
    }
    stats(text) { $('stats').textContent = text; }
    // state: 'ok' | 'weak' | 'lost' (hand ray) or 'centre' (keyboard)
    reticle(x, y, on, lock, state) {
      const r = $('reticle');
      r.style.display = on ? 'block' : 'none';
      r.classList.toggle('lock', !!lock);
      r.classList.toggle('weak', state === 'weak');
      r.classList.toggle('lost', state === 'lost');
      if (on) r.style.transform = `translate(${x - 14}px, ${y - 14}px)`;
    }
    // head gauge: dot = head turn/tilt vs the turn dead zone; bar = lean in/out
    headGauge(H) {
      const lk = $('look');
      if (!H || !H.present) { lk.classList.remove('on'); return; }
      lk.classList.add('on');
      const C = H.cfg, R = 30;
      const dz = C.turnDz / 1.2 * R;
      lk.style.setProperty('--dz', (dz * 2).toFixed(0) + 'px');
      const x = Math.max(-1.2, Math.min(1.2, H.dbg.yaw)) / 1.2 * R, y = -Math.max(-1.2, Math.min(1.2, H.dbg.pitch)) / 1.2 * R;
      const dot = $('lookDot');
      dot.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      dot.classList.toggle('turn', Math.abs(H.yawRate) > 0.01 || Math.abs(H.pitchRate) > 0.01);
      const b = $('leanBar').firstElementChild, l = Math.max(-1, Math.min(1, H.dbg.lean));
      b.classList.toggle('back', l < 0);
      b.style.height = (Math.abs(l) * 50).toFixed(0) + '%';
    }
  }
  GAME.UI = UI;
})();
