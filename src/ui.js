// DOM HUD: element badge + health, the move list (flashes on cast; click to
// cast), reticle, toasts, the element ring, the look-joystick indicator,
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
      $('movesList').innerHTML = el.moves.slice().sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)).map((m, i) =>
        `<div class="mv" data-id="${m.id}" title="Click (or key ${keyOf(i)}) to cast without the camera">
          <span class="k">${keyOf(i)}</span><b>${m.name}</b><span class="t">${TIER[m.tier] || ''}</span><span class="h">${m.how}</span></div>`).join('');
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
      // look joystick
      const L = g.moves.look;
      const lk = $('look');
      if (L.side) {
        lk.classList.add('on');
        const yaw = L.yawRate / 2.1, pit = L.pitchRate / 1.3;
        $('lookDot').style.transform = `translate(${(-yaw * 26).toFixed(1)}px, ${(-pit * 26).toFixed(1)}px)`;
      } else lk.classList.remove('on');
      // walk indicator
      const w = P.lean.walk, s = P.lean.strafe;
      $('walk').textContent = Math.abs(w) > 0.05 || Math.abs(s) > 0.05
        ? (w > 0.05 ? (w > 1 ? '⏩ running' : '▲ walking') : w < -0.05 ? '▼ backing up' : '') + (s > 0.05 ? ' ▶' : s < -0.05 ? ' ◀' : '')
        : '';
      $('fuel').style.width = (P.fuel / 2.5 * 100).toFixed(0) + '%';
      $('fuelBox').style.opacity = P.onGround ? 0 : 1;
    }
    stats(text) { $('stats').textContent = text; }
    reticle(x, y, on) {
      const r = $('reticle');
      r.style.display = on ? 'block' : 'none';
      if (on) r.style.transform = `translate(${x - 14}px, ${y - 14}px)`;
    }
  }
  // the order the move list is shown in (matches the proposal numbering)
  const ORDER = ['jab', 'charged', 'twin', 'whip', 'shield', 'burst', 'flamethrower', 'wall', 'eruption', 'nova',
    'meteor', 'vortex', 'drill', 'darts', 'mine', 'disc', 'ignite', 'lightning', 'jet', 'smother'];
  GAME.UI = UI;
  GAME.MOVE_ORDER = ORDER;
})();
