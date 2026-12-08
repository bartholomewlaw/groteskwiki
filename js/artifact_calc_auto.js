/*
  Copyright (c) 2026 bartholomewlaw
  All Rights Reserved
*/

document.addEventListener("DOMContentLoaded", () => {
  const el = id => document.getElementById(id);
  const slotsIn = el("auto-slots");
  const modeSel = el("auto-mode");
  const focusSel = el("auto-focus");
  const maxIn = el("auto-max");
  const runBtn = el("auto-run");
  const moreBtn = el("auto-more");
  const note = el("auto-note");
  if (!slotsIn || !runBtn) return;

  const KEYS = ["rad", "hp", "blood", "shock", "food", "water", "temp", "stam", "jump", "melee", "bullet", "anom", "cut", "frac", "cough", "dodge", "aura"];
  const IX = {};
  KEYS.forEach((k, i) => IX[k] = i);
  const SRC = {
    "Накопление радиации": ["rad", 1], "Вывод радиации": ["rad", -1],
    "Здоровье": ["hp", 1], "Кровь": ["blood", 1], "Стойкость": ["shock", 1],
    "Еда": ["food", 1], "Вода": ["water", 1], "Температура": ["temp", 1],
    "Выносливость": ["stam", 1], "Высота прыжка": ["jump", 1],
    "Защита от ударов": ["melee", 1], "Защита от пуль": ["bullet", 1], "Защита от аномалий": ["anom", 1],
    "Шанс пореза": ["cut", 1], "Лечение порезов": ["cut", -1],
    "Шанс перелома": ["frac", 1], "Лечение переломов": ["frac", -1],
    "Шанс кашля": ["cough", 1], "Уклонение": ["dodge", 1], "Аура лечения": ["aura", 1]
  };
  const SCALE = { rad: 10, hp: 3, blood: 100, shock: 50, food: 0.4, water: 0.4, temp: 30, stam: 0.4, jump: 3, melee: 5, bullet: 5, anom: 5, cut: 0.2, frac: 0.5, cough: 0.2, dodge: 3, aura: 2 };
  const CAP = { melee: 95, bullet: 95, anom: 95, dodge: 15 };
  const TEMP_MIN = -20, TEMP_MAX = 40;
  const LOWER_BAD = ["hp", "blood", "shock", "food", "water", "stam", "jump", "melee", "bullet", "anom"];
  const UPPER_BAD = ["rad", "cut", "frac", "cough"];
  const HARD_W = { rad: 3, hp: 2, blood: 2, temp: 2 };
  const FOCUS = {
    all: {},
    protect: { melee: 3, bullet: 3, anom: 3, dodge: 3 },
    survive: { hp: 3, blood: 3, shock: 2, aura: 2, cut: 2, frac: 2 },
    stamina: { stam: 3, jump: 3 },
    food: { food: 3, water: 3 },
    rad: { rad: 3 }
  };
  const LABEL = {
    rad: "радиация", hp: "здоровье", blood: "кровь", shock: "стойкость", food: "еда", water: "вода",
    stam: "выносливость", jump: "прыжок", melee: "защита от ударов", bullet: "защита от пуль", anom: "защита от аномалий",
    cut: "шанс пореза", frac: "шанс перелома", cough: "шанс кашля"
  };

  let pool = [];
  let seen = new Set();
  let shown = new Map();
  let lastKey = "";
  const DIVERSITY = 0.8;

  function buildPool() {
    pool = [];
    (window.ArtCalc ? window.ArtCalc.artifacts() : []).forEach((art, ai) => {
      art.tiers.forEach(t => {
        const v = new Float64Array(KEYS.length);
        for (const [k, val] of Object.entries(t.stats || {})) {
          const m = SRC[k];
          if (m) v[IX[m[0]]] += val * m[1];
        }
        pool.push({ ai, name: art.name, id: art.id, tier: t.tier, img: t.img, v });
      });
    });
  }

  function sat(u) { return 3 * (1 - Math.exp(-u / 3)); }

  function penalty(T) {
    let p = 0;
    LOWER_BAD.forEach(k => { const x = T[IX[k]]; if (x < 0) p += (HARD_W[k] || 1) * (-x / SCALE[k]); });
    UPPER_BAD.forEach(k => { const x = T[IX[k]]; if (x > 0) p += (HARD_W[k] || 1) * (x / SCALE[k]); });
    const t = T[IX.temp];
    if (t > TEMP_MAX) p += HARD_W.temp * (t - TEMP_MAX) / SCALE.temp;
    if (t < TEMP_MIN) p += HARD_W.temp * (TEMP_MIN - t) / SCALE.temp;
    return p;
  }

  function hardViolation(T) {
    let h = 0;
    if (T[IX.rad] > 0.001) h += T[IX.rad] / SCALE.rad;
    if (T[IX.hp] < -0.001) h += -T[IX.hp] / SCALE.hp;
    if (T[IX.blood] < -0.001) h += -T[IX.blood] / SCALE.blood;
    const t = T[IX.temp];
    if (t > TEMP_MAX) h += (t - TEMP_MAX) / SCALE.temp;
    if (t < TEMP_MIN) h += (TEMP_MIN - t) / SCALE.temp;
    return h;
  }

  function benefit(T, W) {
    let b = 0;
    ["hp", "blood", "shock", "food", "water", "stam", "jump", "melee", "bullet", "anom", "dodge", "aura"].forEach(k => {
      let x = T[IX[k]];
      if (x <= 0) return;
      if (CAP[k] !== undefined) x = Math.min(x, CAP[k]);
      b += W[k] * sat(x / SCALE[k]);
    });
    ["rad", "cut", "frac"].forEach(k => {
      const x = -T[IX[k]];
      if (x > 0) b += W[k] * (k === "rad" ? 1 : 0.5) * sat(x / SCALE[k]);
    });
    return b;
  }

  function weights(focus, jitter) {
    const W = {};
    const f = FOCUS[focus] || {};
    const emph = Object.keys(f).length > 0;
    KEYS.forEach(k => {
      let w = f[k] !== undefined ? f[k] : (emph ? 0.4 : 1);
      if (jitter) w *= 0.6 + Math.random() * 0.8;
      W[k] = w;
    });
    return W;
  }

  function settings() {
    const n = Math.max(1, Math.min(60, parseInt(slotsIn.value) || 1));
    const tiers = [1, 2, 3, 4].filter(t => { const c = el("auto-t" + t); return !c || c.checked; });
    let maxCopies = Math.max(1, parseInt(maxIn.value) || 1);
    return { n, tiers, maxCopies, mode: modeSel.value, focus: focusSel.value };
  }

  function candidates(s) {
    return pool.map((p, i) => i).filter(i => s.tiers.includes(pool[i].tier));
  }

  function makeState(s, cand) {
    const names = new Set(cand.map(i => pool[i].ai)).size;
    const maxCopies = Math.max(s.maxCopies, Math.ceil(s.n / Math.max(1, names)));
    const count = new Map();
    const vc = new Map();
    let ov = 0;
    const slots = [];
    const T = new Float64Array(KEYS.length);
    for (let k = 0; k < s.n; k++) {
      let pick = -1;
      for (let tries = 0; tries < 200; tries++) {
        const c = cand[Math.floor(Math.random() * cand.length)];
        if ((count.get(pool[c].ai) || 0) < maxCopies) { pick = c; break; }
      }
      if (pick < 0) pick = cand.find(c => (count.get(pool[c].ai) || 0) < maxCopies);
      slots.push(pick);
      count.set(pool[pick].ai, (count.get(pool[pick].ai) || 0) + 1);
      if ((vc.get(pick) || 0) < (shown.get(pick) || 0)) ov++;
      vc.set(pick, (vc.get(pick) || 0) + 1);
      addVec(T, pool[pick].v, 1);
    }
    return { slots, count, vc, ov, T, maxCopies };
  }

  function addVec(T, v, sign) { for (let i = 0; i < T.length; i++) T[i] += sign * v[i]; }

  function trySwap(st, cand, scoreFn, accept, divW) {
    const si = Math.floor(Math.random() * st.slots.length);
    const old = st.slots[si];
    const nw = cand[Math.floor(Math.random() * cand.length)];
    if (nw === old) return false;
    if (pool[nw].ai !== pool[old].ai && (st.count.get(pool[nw].ai) || 0) >= st.maxCopies) return false;
    const oldC = st.vc.get(old) || 0;
    const nwC = st.vc.get(nw) || 0;
    const dOv = (nwC < (shown.get(nw) || 0) ? 1 : 0) - (oldC <= (shown.get(old) || 0) ? 1 : 0);
    const before = scoreFn(st.T);
    addVec(st.T, pool[old].v, -1);
    addVec(st.T, pool[nw].v, 1);
    const after = scoreFn(st.T);
    if (accept(after - before - (divW || 0) * dOv)) {
      st.slots[si] = nw;
      st.count.set(pool[old].ai, st.count.get(pool[old].ai) - 1);
      st.count.set(pool[nw].ai, (st.count.get(pool[nw].ai) || 0) + 1);
      st.vc.set(old, oldC - 1);
      st.vc.set(nw, nwC + 1);
      st.ov += dOv;
      return true;
    }
    addVec(st.T, pool[nw].v, -1);
    addVec(st.T, pool[old].v, 1);
    return false;
  }

  function signature(slots) { return slots.slice().sort((a, b) => a - b).join(","); }

  function runRandom(s, cand) {
    let best = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const st = makeState(s, cand);
      const steps = 3000 + s.n * 200;
      for (let i = 0; i < steps && hardViolation(st.T) > 0; i++) {
        trySwap(st, cand, T => -hardViolation(T), d => d > 0 || (d === 0 && Math.random() < 0.3));
      }
      const hv = hardViolation(st.T);
      const sig = signature(st.slots);
      if (!best || hv < best.hv || (hv === best.hv && seen.has(best.sig) && !seen.has(sig))) best = { st, hv, sig };
      if (hv === 0 && !seen.has(sig)) break;
    }
    return best;
  }

  function runMinMinus(s, cand, jitter) {
    const W = weights(s.focus, jitter);
    const score = T => benefit(T, W) - 25 * penalty(T);
    let best = null;
    const restarts = 3;
    for (let r = 0; r < restarts; r++) {
      const st = makeState(s, cand);
      const steps = Math.min(40000, 6000 + s.n * 900);
      for (let i = 0; i < steps; i++) {
        const temp = 2 * Math.pow(0.002, i / steps);
        trySwap(st, cand, score, d => d >= 0 || Math.random() < Math.exp(d / temp), DIVERSITY);
      }
      for (let i = 0; i < 3000; i++) trySwap(st, cand, score, d => d > 0, DIVERSITY);
      const sig = signature(st.slots);
      const sc = score(st.T) - DIVERSITY * st.ov - (seen.has(sig) ? 1000 : 0);
      if (!best || sc > best.sc) best = { st, sc, sig, hv: hardViolation(st.T) };
    }
    return best;
  }

  function toBuild(st) {
    const map = new Map();
    st.slots.forEach(i => {
      const p = pool[i];
      const key = p.ai + ":" + p.tier;
      if (map.has(key)) map.get(key).copies++;
      else map.set(key, { id: p.id, name: p.name, tier: p.tier, img: p.img, copies: 1, ai: p.ai });
    });
    return Array.from(map.values()).sort((a, b) => a.ai - b.ai || a.tier - b.tier).map(({ ai, ...rest }) => rest);
  }

  function fmt(x) { return String(parseFloat(Math.abs(x).toFixed(2))); }

  function minusList(T) {
    const out = [];
    if (T[IX.rad] > 0.001) out.push("радиация +" + fmt(T[IX.rad]));
    const t = T[IX.temp];
    if (t > TEMP_MAX) out.push("температура +" + fmt(t) + " (жарко)");
    if (t < TEMP_MIN) out.push("температура −" + fmt(t) + " (холодно)");
    ["hp", "blood", "shock", "food", "water", "stam", "jump", "melee", "bullet", "anom"].forEach(k => {
      if (T[IX[k]] < -0.001) out.push(LABEL[k] + " −" + fmt(T[IX[k]]));
    });
    ["cut", "frac", "cough"].forEach(k => { if (T[IX[k]] > 0.001) out.push(LABEL[k] + " +" + fmt(T[IX[k]])); });
    return out;
  }

  function showNote(res, s, extra) {
    const minus = minusList(res.st.T);
    const works = res.hv === 0;
    let html = '<div class="auto-verdict ' + (works ? "ok" : "bad") + '">' + (works
      ? "Сборка рабочая: радиация не копится, здоровье и кровь не уходят, температура в норме."
      : "Рабочую сборку из выбранных тиров собрать не удалось, это лучшее, что нашлось.") + "</div>";
    html += '<div class="auto-minus">' + (minus.length ? "Минусы в сумме: " + minus.join(", ") : "Минусов в сумме нет.") + "</div>";
    if (res.st.maxCopies > s.maxCopies) html += '<div class="auto-hint">Повторов пришлось разрешить до ' + res.st.maxCopies + ": разных артефактов меньше, чем слотов.</div>";
    if (extra) html += '<div class="auto-hint">' + extra + "</div>";
    note.innerHTML = html;
  }

  function run(more) {
    if (!window.ArtCalc) return;
    if (!pool.length) buildPool();
    const s = settings();
    slotsIn.value = s.n;
    const key = JSON.stringify(s);
    if (!more || key !== lastKey) { seen = new Set(); shown = new Map(); }
    lastKey = key;
    const cand = candidates(s);
    if (!cand.length) { note.innerHTML = '<div class="auto-verdict bad">Отметьте хотя бы один тир.</div>'; return; }
    const res = s.mode === "rand" ? runRandom(s, cand) : runMinMinus(s, cand, more);
    let extra = "";
    if (seen.has(res.sig)) extra = "Других вариантов с такими настройками не нашлось, попробуйте другие тиры или повторы.";
    seen.add(res.sig);
    const vcNow = new Map();
    res.st.slots.forEach(i => vcNow.set(i, (vcNow.get(i) || 0) + 1));
    vcNow.forEach((c, i) => shown.set(i, Math.max(shown.get(i) || 0, c)));
    window.ArtCalc.setBuild(toBuild(res.st));
    showNote(res, s, extra);
    moreBtn.disabled = false;
  }

  runBtn.addEventListener("click", () => run(false));
  moreBtn.addEventListener("click", () => run(true));
  document.addEventListener("artcalc:ready", () => { runBtn.disabled = false; });
  document.addEventListener("artcalc:kit", e => {
    const n = Number(e.detail) || 0;
    if (n > 0) slotsIn.value = n;
  });
  if (window.ArtCalc) runBtn.disabled = false;
});
