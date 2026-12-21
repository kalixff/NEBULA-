'use strict';
(() => {
  /* NEBULA STRIKE v3 - build 3.0 */
  // Si un élément manque dans index.html (fichiers pas à jour), on renvoie un faux élément inerte
  // plutôt que de planter tout le jeu au chargement.
  const stubEl = () => {
    const s = {
      textContent: '', innerHTML: '', className: '', dataset: {}, offsetWidth: 0,
      style: { setProperty() {}, display: '' },
      classList: { add() {}, remove() {}, toggle() {}, contains: () => true },
      addEventListener() {}, removeEventListener() {}, querySelector: () => stubEl(), querySelectorAll: () => [],
      getBoundingClientRect: () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 })
    };
    return s;
  };
  const $ = (id) => document.getElementById(id) || stubEl();
  const canvas = $('game');
  const ctx = canvas.getContext('2d', { alpha: false });
  const el = {
    score: $('score'), best: $('best'), wave: $('wave'), hpFill: $('hpfill'), banner: $('banner'),
    start: $('overlay-start'), over: $('overlay-over'), pause: $('overlay-pause'),
    finalScore: $('final-score'), finalBest: $('final-best'), record: $('record'),
    mute: $('btn-mute'), pauseBtn: $('btn-pause'), startBest: $('start-best'),
    bomb: $('btn-bomb'), bombN: $('bomb-n'), extra: $('final-extra'), dash: $('btn-dash'), pulse: $('btn-pulse'), beam: $('btn-beam')
  };
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const TAU = Math.PI * 2;
  const fmt = (n) => n.toLocaleString('en-US');
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
  };
  let W = 1, H = 1, DPR = 1, topY = 58, leftY = 92;

  /* ------------------------------ audio ------------------------------ */
  const Sound = {
    ac: null, bt: 0, beat: 0, on: store.get('nebula.mute') !== '1',
    ensure() {
      if (!this.ac) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) this.ac = new AC(); }
      if (this.ac && this.ac.state === 'suspended') this.ac.resume().catch(() => {});
      return this.ac;
    },
    tone(freq, dur, type, vol, slide) {
      if (!this.on || !this.ac) return;
      const ac = this.ac, t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.type = type || 'square';
      o.frequency.setValueAtTime(Math.max(20, freq), t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.001, vol || 0.04), t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(ac.destination);
      o.start(t); o.stop(t + dur + 0.03);
    },
    music(dt) {
      if (!this.on || !this.ac) return;
      this.bt -= dt;
      if (this.bt > 0) return;
      this.bt = Math.max(0.24, 0.46 - G.wave * 0.012 - (G.bossWave ? 0.08 : 0));
      const n = [55, 55, 65.4, 49][this.beat++ % 4] * (G.bossWave ? 1.19 : 1);
      this.tone(n, 0.2, 'sawtooth', 0.028, n * 0.8);
      if (this.beat % 2 === 0) this.tone(2200, 0.03, 'square', 0.006);
      // l'arpège s'ajoute à partir de la vague 5 et monte avec le combo
      if (G.wave >= 5) this.tone(n * (G.mult >= 4 ? 8 : 4) * [1, 1.5, 1.25, 2][this.beat % 4], 0.09, 'triangle', 0.012);
    }
  };

  /* ------------------------------ state ------------------------------ */
  // Skins : chaque vaisseau a ses stats (1 = normal) et son look. Le gameplay lit SHIP.
  const SKINS = [
    { id: 'vanguard', name: 'VANGUARD', tag: 'ALL-ROUND', hp: 100, speed: 1, rate: 1, dmg: 1, dashCd: 3, pulseCd: 9,
      col: 'rgba(77,226,255,.85)', line: '#4de2ff', hull: '#e8feff', cock: '#1d9bff', halo: 'rgba(90,225,255,.28)', trail: '#6fd8ff',
      fl: ['rgba(150,245,255,.9)', 'rgba(90,160,255,.45)', 'rgba(90,120,255,0)'],
      pts: [[0, -21], [6, -4], [17, 6], [6, 5], [0, 10], [-6, 5], [-17, 6], [-6, -4]] },
    { id: 'nova', name: 'NOVA', tag: 'AGILE', hp: 80, speed: 1.25, rate: 1.15, dmg: 1, dashCd: 2.4, pulseCd: 9,
      col: 'rgba(255,123,213,.85)', line: '#ff7bd5', hull: '#fff0fa', cock: '#ff3d9a', halo: 'rgba(255,123,213,.28)', trail: '#ff9be0',
      fl: ['rgba(255,200,240,.9)', 'rgba(255,110,200,.45)', 'rgba(255,90,170,0)'],
      pts: [[0, -24], [4, -6], [14, 10], [4, 6], [0, 12], [-4, 6], [-14, 10], [-4, -6]] },
    { id: 'phantom', name: 'PHANTOM', tag: 'SNIPER', hp: 90, speed: 1.1, rate: 0.9, dmg: 1.5, dashCd: 2.2, pulseCd: 10,
      col: 'rgba(185,140,255,.85)', line: '#b98cff', hull: '#f1e8ff', cock: '#7a3dff', halo: 'rgba(185,140,255,.28)', trail: '#c9a6ff',
      fl: ['rgba(225,200,255,.9)', 'rgba(150,110,255,.45)', 'rgba(120,80,255,0)'],
      pts: [[0, -20], [5, -6], [19, 2], [15, 10], [6, 4], [3, 12], [0, 7], [-3, 12], [-6, 4], [-15, 10], [-19, 2], [-5, -6]] },
    { id: 'solaris', name: 'SOLARIS', tag: 'TANK', hp: 140, speed: 0.85, rate: 1, dmg: 1.2, dashCd: 3.8, pulseCd: 6.5,
      col: 'rgba(255,176,58,.85)', line: '#ffb03a', hull: '#fff3dc', cock: '#ff7a1a', halo: 'rgba(255,176,58,.28)', trail: '#ffc266',
      fl: ['rgba(255,230,170,.9)', 'rgba(255,150,60,.45)', 'rgba(255,100,40,0)'],
      pts: [[0, -18], [8, -6], [20, -2], [22, 10], [10, 8], [6, 12], [-6, 12], [-10, 8], [-22, 10], [-20, -2], [-8, -6]] },
    { id: 'comet', name: 'COMET', tag: 'SPEEDSTER', hp: 70, speed: 1.45, rate: 1.1, dmg: 0.9, dashCd: 1.9, pulseCd: 10,
      col: 'rgba(182,255,77,.85)', line: '#b6ff4d', hull: '#f6ffe0', cock: '#6bd100', halo: 'rgba(182,255,77,.28)', trail: '#c9ff7a',
      fl: ['rgba(230,255,170,.9)', 'rgba(150,230,60,.45)', 'rgba(110,200,40,0)'],
      pts: [[0, -24], [3, -8], [16, 12], [4, 7], [0, 14], [-4, 7], [-16, 12], [-3, -8]] },
    { id: 'titan', name: 'TITAN', tag: 'JUGGERNAUT', hp: 170, speed: 0.75, rate: 0.9, dmg: 1.4, dashCd: 4.5, pulseCd: 6,
      col: 'rgba(159,180,204,.85)', line: '#9fb4cc', hull: '#eef3f9', cock: '#4f6a8a', halo: 'rgba(159,180,204,.28)', trail: '#b7c8dc',
      fl: ['rgba(220,232,245,.9)', 'rgba(140,165,200,.45)', 'rgba(110,140,190,0)'],
      pts: [[0, -17], [9, -9], [23, -4], [23, 9], [12, 12], [7, 8], [-7, 8], [-12, 12], [-23, 9], [-23, -4], [-9, -9]] },
    { id: 'viper', name: 'VIPER', tag: 'GLASS CANNON', hp: 60, speed: 1.2, rate: 1.3, dmg: 1.3, dashCd: 2.6, pulseCd: 9,
      col: 'rgba(255,91,107,.85)', line: '#ff5b6b', hull: '#ffe9ec', cock: '#d60f2a', halo: 'rgba(255,91,107,.28)', trail: '#ff8a96',
      fl: ['rgba(255,190,198,.9)', 'rgba(255,90,110,.45)', 'rgba(255,60,90,0)'],
      pts: [[0, -22], [4, -8], [12, -4], [20, 12], [7, 5], [0, 9], [-7, 5], [-20, 12], [-12, -4], [-4, -8]] },
    { id: 'echo', name: 'ECHO', tag: 'QUICK RECHARGE', hp: 110, speed: 1, rate: 1.05, dmg: 1, dashCd: 2, pulseCd: 5.5,
      col: 'rgba(91,255,214,.85)', line: '#5bffd6', hull: '#e4fff8', cock: '#12b894', halo: 'rgba(91,255,214,.28)', trail: '#8affe3',
      fl: ['rgba(190,255,238,.9)', 'rgba(70,230,190,.45)', 'rgba(40,200,170,0)'],
      pts: [[0, -20], [7, -8], [18, -2], [14, 8], [5, 6], [0, 12], [-5, 6], [-14, 8], [-18, -2], [-7, -8]] }
  ];
  // Skills : perks passifs, 2 emplacements, sauvegardés.
  const SKILLS = [
    { id: 'drone', name: 'DRONE', icon: '✦', desc: 'A wingman drone fires beside you' },
    { id: 'overdrive', name: 'OVERDRIVE', icon: '⚡', desc: 'At ×3 combo: +30% fire rate' },
    { id: 'warp', name: 'TIME WARP', icon: '◷', desc: 'Dash slows enemy bullets for 1.5s' },
    { id: 'wind', name: 'SECOND WIND', icon: '♥', desc: 'Survive one fatal hit per run' },
    { id: 'magnet', name: 'MAGNET', icon: '◉', desc: 'Pulls bonuses from far away' },
    { id: 'leech', name: 'LEECH', icon: '✚', desc: 'Every 10 kills restores 6 HP' },
    { id: 'arc', name: 'ARC', icon: '↯', desc: 'Kills arc lightning to 2 nearby foes' },
    { id: 'scav', name: 'SCAVENGER', icon: '❖', desc: 'Enemies drop bonuses twice as often' },
    { id: 'plating', name: 'PLATING', icon: '▣', desc: 'Take 25% less damage' },
    { id: 'afterburn', name: 'AFTERBURN', icon: '»', desc: 'Dash recharges 35% faster' },
    { id: 'surge', name: 'SURGE', icon: '◎', desc: 'Pulse: bigger radius, 35% faster' },
    { id: 'arsenal', name: 'ARSENAL', icon: '✹', desc: 'Start with 2 bombs, carry up to 4' }
  ];
  let eq = ['drone', 'overdrive'];
  try { const sv = JSON.parse(store.get('nebula.skills') || 'null'); if (Array.isArray(sv)) eq = sv; } catch (err) { /* defaults */ }
  eq = eq.filter((id) => SKILLS.some((k) => k.id === id)).slice(0, 3);
  const hasSkill = (id) => eq.includes(id);
  const drone = { x: 0, y: 0, cd: 0 };
  let skinIdx = Math.max(0, SKINS.findIndex((k) => k.id === store.get('nebula.skin')));
  let SHIP = SKINS[skinIdx];
  // Modes de jeu (beam: l'OMEGA BEAM est dispo dans ce mode).
  const MODES = {
    survival: { name: 'SURVIVAL', icon: '∞', beam: true, desc: 'Waves and bosses. Charge the OMEGA BEAM by surviving without a hit.' },
    onehit: { name: 'ONE HIT', icon: '☠', beam: false, desc: 'One hit and you are dead. Enemies start weak but grow tougher fast.' },
    bossrush: { name: 'BOSS RUSH', icon: '♛', beam: true, desc: 'Non-stop bosses, each tougher than the last. A little repair after each kill.' }
  };
  // Niveaux de difficulté. HARD = la difficulté d'origine du jeu (tous les coefficients à 1).
  const DIFFS = {
    easy:   { name: 'EASY',   icon: '☆', hp: 0.65, boss: 0.55, spd: 0.82, dmg: 0.7,  beam: 0.7,  shield: 1.15, drops: 1.4,  desc: 'Weaker enemies and bosses, slower and softer bullets, narrow AEGIS shield, faster OMEGA charge.' },
    normal: { name: 'NORMAL', icon: '★', hp: 0.85, boss: 0.78, spd: 0.92, dmg: 0.85, beam: 0.85, shield: 1.55, drops: 1.15, desc: 'A fairer challenge: tougher than easy, but bosses and the AEGIS shield are more forgiving.' },
    hard:   { name: 'HARD',   icon: '✪', hp: 1,    boss: 1,    spd: 1,    dmg: 1,    beam: 1,    shield: 1.9,  drops: 1,    desc: 'The original difficulty. Full-strength bosses and the wide AEGIS shield. Good luck.' }
  };
  let diffId = store.get('nebula.diff');
  if (!DIFFS[diffId]) diffId = 'normal';
  const DF = () => DIFFS[diffId];
  const dsuf = () => (diffId === 'hard' ? '' : '.' + diffId); // HARD garde les anciens records
  // OMEGA BEAM : charge (base + step * utilisations) sans être touché, immobile pendant le tir.
  const BEAM = { base: 12, step: 5, wind: 0.55, dur: 1.4, half: 34, dmgFrac: 0.18 };
  const beamNeed = () => (BEAM.base + BEAM.step * (player.beamUses || 0)) * DF().beam;
  const bestKey = () => (G.modeId === 'survival' ? 'nebula.best' : 'nebula.best.' + G.modeId) + dsuf();
  const bestOf = (id) => parseInt(store.get((id === 'survival' ? 'nebula.best' : 'nebula.best.' + id) + dsuf()) || '0', 10) || 0;
  const G = {
    modeId: 'survival',
    mode: 'start', score: 0, best: parseInt(store.get('nebula.best') || '0', 10) || 0,
    time: 0, shake: 0, wave: 0, waveActive: false, wavePause: 1.2, remaining: 0,
    spawnTimer: 0, spawnInterval: 0.9, bossWave: false,
    combo: 0, comboT: 0, mult: 1, maxCombo: 0, kills: 0, slow: 1, hitstop: 0, flash: 0, bs: 1
  };
  const player = {
    x: 0, y: 0, r: 15, hp: SHIP.hp, maxHp: SHIP.hp, fireCd: 0, invuln: 0,
    spread: 0, rapid: 0, shield: 0, bombs: 1, tilt: 0, alive: false, dashCd: 0, pulseCd: 0, face: 0, charge: 0, beamT: -1, beamUses: 0, beamTick: 0
  };
  const bullets = [], ebullets = [], enemies = [], powerups = [], particles = [], texts = [];
  /* ------------------------------ trophies ---------------------------- */
  const TROPHIES = [
    { id: 'w5', icon: '★', name: 'WAVE 5', desc: 'Reach wave 5 in any mode' },
    { id: 'w10', icon: '★', name: 'WAVE 10', desc: 'Reach wave 10 in any mode' },
    { id: 'w20', icon: '✪', name: 'WAVE 20', desc: 'Reach wave 20 in any mode' },
    { id: 'boss', icon: '♛', name: 'BOSS DOWN', desc: 'Defeat any boss' },
    { id: 'rush3', icon: '☠', name: 'RUSHER', desc: 'Defeat 3 bosses in a single BOSS RUSH run' },
    { id: 'combo8', icon: '×', name: 'MAX COMBO', desc: 'Reach the ×8 combo multiplier' },
    { id: 'perfect3', icon: '◈', name: 'UNTOUCHED', desc: 'Clear 3 waves without a hit in one run' },
    { id: 'score10k', icon: '◆', name: '10K CLUB', desc: 'Score 10,000 points in one run' },
    { id: 'beam', icon: '║', name: 'OMEGA', desc: 'Fire the OMEGA BEAM' },
    { id: 'sniper', icon: '⌖', name: 'COUNTER SNIPE', desc: 'Destroy a SNIPER' },
    { id: 'splitter', icon: '❖', name: 'DIVIDE', desc: 'Destroy a SPLITTER' },
    { id: 'nova', icon: '✹', name: 'SUPERNOVA', desc: 'Defeat the final boss' }
  ];
  let got = [];
  try { const sv = JSON.parse(store.get('nebula.trophies') || '[]'); if (Array.isArray(sv)) got = sv; } catch (err) { /* none */ }
  // Paliers : nombre de trophées requis. Le code REDEEM débloque tout d'un coup.
  const REDEEM_CODE = '1441';
  let allOpen = store.get('nebula.all') === '1';
  const SKIN_NEED = { vanguard: 0, nova: 1, comet: 2, phantom: 3, echo: 5, solaris: 6, viper: 8, titan: 10 };
  const SKILL_NEED = { drone: 0, overdrive: 0, magnet: 1, scav: 2, plating: 3, warp: 4, afterburn: 5, surge: 6, leech: 7, arc: 8, wind: 9, arsenal: 10 };
  const skinNeed = (k) => SKIN_NEED[k.id] || 0;
  const skillNeed = (k) => SKILL_NEED[k.id] || 0;
  const skinOpen = (k) => allOpen || got.length >= skinNeed(k);
  const skillOpen = (k) => allOpen || got.length >= skillNeed(k);
  // sécurité : un vaisseau / skill sauvegardé mais encore verrouillé est retiré
  if (!skinOpen(SHIP)) { skinIdx = 0; SHIP = SKINS[0]; }
  eq = eq.filter((id) => skillOpen(SKILLS.find((k) => k.id === id)));
  function unlock(id) {
    if (got.includes(id)) return;
    const t = TROPHIES.find((x) => x.id === id);
    if (!t) return;
    got.push(id);
    store.set('nebula.trophies', JSON.stringify(got));
    setTimeout(() => { if (G.mode === 'playing' || G.mode === 'dying') showBanner('TROPHY · ' + t.name, 'clear'); }, 900);
    const fresh = SKINS.filter((k) => skinNeed(k) === got.length).map((k) => 'SHIP ' + k.name)
      .concat(SKILLS.filter((k) => skillNeed(k) === got.length).map((k) => 'SKILL ' + k.name));
    if (fresh.length) setTimeout(() => { if (G.mode === 'playing' || G.mode === 'dying') showBanner('UNLOCKED · ' + fresh[0], 'clear'); }, 2600);
    Sound.tone(700, 0.25, 'triangle', 0.06, 1500);
  }
  const SPEC = {
    scout:  { r: 14, hp: 2,  score: 12,  color: '#ff5bb0' },
    zig:    { r: 15, hp: 2,  score: 18,  color: '#ffd166' },
    gunner: { r: 18, hp: 4,  score: 30,  color: '#7bffb2' },
    dasher: { r: 14, hp: 3,  score: 28,  color: '#ff9f43' },
    tank:   { r: 24, hp: 10, score: 60,  color: '#b98cff' },
    sniper: { r: 16, hp: 3,  score: 45,  color: '#5b9dff' },
    splitter: { r: 21, hp: 5, score: 40, color: '#e8ff5a' },
    boss:   { r: 54, hp: 100, score: 400, color: '#ff4757' }
  };
  const PU = {
    spread: '#ffd166', shield: '#4de2ff', repair: '#7bffb2', rapid: '#ff7bd5', bomb: '#ff9f43', squad: '#b0ff6b', revenant: '#d8f0ff',
    freeze: '#8fd3ff', seek: '#ff7b7b', lance: '#ffe14d', recharge: '#4dffb8', double: '#ffc933'
  };
  const BOSSES = [
    { name: 'WARP VECTOR', color: '#ff4757', hp: 300, per: 40, armor: 0 }, { name: 'HIVE MOTHER', color: '#7bffb2', hp: 400, per: 48, armor: 0.2 },
    { name: 'LASER WARDEN', color: '#5b8cff', hp: 260, per: 34, armor: 0 }, { name: 'CRIMSON RAM', color: '#ffb03a', hp: 330, per: 42, armor: 0.1 },
    { name: 'GRAVITON', color: '#c04bff', hp: 420, per: 50, armor: 0.1 },
    { name: 'PHASE WRAITH', color: '#ff6fb5', hp: 340, per: 40, armor: 0 },
    { name: 'BLADE CORE', color: '#d4ff3d', hp: 380, per: 46, armor: 0.1 },
    { name: 'AEGIS', color: '#8ff0e0', hp: 330, per: 40, armor: 0 },
    { name: 'MINELAYER', color: '#ff6b6b', hp: 400, per: 46, armor: 0.1 },
    { name: 'PRISM', color: '#a0a8ff', hp: 360, per: 42, armor: 0 },
    { name: 'BARRICADE', color: '#9aa6b8', hp: 520, per: 55, armor: 0.25 },
    { name: 'MIRROR', color: '#cfd8ff', hp: 340, per: 40, armor: 0 },
    { name: 'SUPERNOVA', color: '#ffd166', hp: 760, per: 60, armor: 0.1 }
  ];
  const RAGE = ['#ff2d4d', '#3dff8a', '#9b6bff', '#ff7a1a', '#e07aff', '#ff9fd0', '#eaff7a', '#c8fff6', '#ff3b3b', '#ffffff', '#ffcf5a', '#ffffff', '#ff9a3a'];
  const FINAL = BOSSES.length - 1; // SUPERNOVA : toujours le dernier
  const lasers = [];
  const wings = [];
  const arcQ = [];
  let stars = [], blobs = [];

  /* ------------------------------ layout ----------------------------- */
  function measure() {
    const c = document.querySelector('.hud-block.center'), l = document.querySelector('.hud-block');
    if (!c || !l) return;
    const cb = c.getBoundingClientRect().bottom, lb = l.getBoundingClientRect().bottom;
    if (cb > 0) topY = cb + 16;
    if (lb > 0) leftY = lb + 26;
  }
  function buildStars() {
    stars = [];
    const n = clamp(Math.round((W * H) / 6500), 60, 220);
    for (let i = 0; i < n; i++) {
      const z = Math.random();
      stars.push({ x: Math.random() * W, y: Math.random() * H, s: 0.6 + z * 1.8, v: 14 + z * 95, a: 0.14 + z * 0.6 });
    }
    blobs = [];
    for (let i = 0; i < 4; i++) {
      blobs.push({ x: Math.random() * W, y: Math.random() * H, r: Math.max(W, H) * rand(0.35, 0.6), h: i * 55, v: rand(5, 12) });
    }
  }
  function fit() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(rect.width || window.innerWidth));
    H = Math.max(1, Math.round(rect.height || window.innerHeight));
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    buildStars();
    measure();
    if (player.alive) {
      player.x = clamp(player.x, 30, W - 30);
      player.y = clamp(player.y, 80, H - 46);
    } else { player.x = W / 2; player.y = H * 0.8; }
  }
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', () => setTimeout(fit, 120));

  function updateBg(dt) {
    for (const s of stars) {
      s.y += s.v * dt * (1 + Math.min(1.2, G.wave * 0.04));
      if (s.y > H + 2) { s.y = -2; s.x = Math.random() * W; }
    }
    for (const b of blobs) {
      b.y += b.v * dt;
      if (b.y - b.r > H) { b.y = -b.r; b.x = Math.random() * W; }
    }
  }
  function drawBg() {
    ctx.fillStyle = '#04050d';
    ctx.fillRect(0, 0, W, H);
    const hue = (205 + G.wave * 30) % 360;
    for (const b of blobs) {
      const h = (hue + b.h) % 360;
      const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
      g.addColorStop(0, 'hsla(' + h + ',85%,55%,0.13)');
      g.addColorStop(1, 'hsla(' + h + ',85%,55%,0)');
      ctx.fillStyle = g;
      ctx.fillRect(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
    }
    ctx.fillStyle = '#cfeaff';
    for (const s of stars) { ctx.globalAlpha = s.a; ctx.fillRect(s.x, s.y, s.s, s.s); }
    ctx.globalAlpha = 1;
  }

  /* ------------------------------- HUD ------------------------------- */
  const hc = { score: '', best: '', hp: -1, bomb: -1, dash: -1, pulse: -1 };
  function cdUi(btn, num, txt, prevTxt) {
    num.textContent = txt;
    btn.classList.toggle('cool', txt !== '');
    if (txt === '' && prevTxt) {
      btn.classList.remove('ping'); void btn.offsetWidth; btn.classList.add('ping');
      if (G.mode === 'playing') Sound.tone(900, 0.06, 'sine', 0.025, 1300);
    }
  }
  function updateHUD() {
    const st = fmt(G.score);
    if (hc.score !== st) {
      el.score.textContent = st; hc.score = st;
      if (G.mode === 'playing') { el.score.classList.remove('pop'); void el.score.offsetWidth; el.score.classList.add('pop'); }
    }
    const bt = fmt(Math.max(G.best, G.score));
    if (hc.best !== bt) { el.best.textContent = bt; el.startBest.textContent = bt; hc.best = bt; }
    const pct = Math.round((player.hp / player.maxHp) * 100);
    if (hc.hp !== pct) { el.hpFill.style.width = pct + '%'; el.hpFill.classList.toggle('low', pct <= 30); hc.hp = pct; }
    if (hc.bomb !== player.bombs) {
      el.bombN.textContent = player.bombs;
      el.bomb.classList.toggle('empty', player.bombs <= 0);
      hc.bomb = player.bombs;
    }
    const d = Math.round(clamp(player.dashCd / SHIP.dashCd, 0, 1) * 20), q = Math.round(clamp(player.pulseCd / SHIP.pulseCd, 0, 1) * 30);
    if (hc.dash !== d) { el.dash.style.setProperty('--cd', d * 5 + '%'); hc.dash = d; }
    if (hc.pulse !== q) { el.pulse.style.setProperty('--cd', (q / 30) * 100 + '%'); hc.pulse = q; }
    const cdTxt = (v) => (v > 0 ? (v < 10 ? v.toFixed(1) : String(Math.ceil(v))) : '');
    const dT = cdTxt(player.dashCd), pT = cdTxt(player.pulseCd);
    if (hc.dtxt !== dT) { cdUi(el.dash, $('cd-dash'), dT, hc.dtxt); hc.dtxt = dT; }
    if (hc.ptxt !== pT) { cdUi(el.pulse, $('cd-pulse'), pT, hc.ptxt); hc.ptxt = pT; }
    if (MODES[G.modeId].beam) {
      const need = beamNeed(), bq = Math.round(clamp(player.charge / need, 0, 1) * 40);
      if (hc.beam !== bq) { el.beam.style.setProperty('--cd', (1 - bq / 40) * 100 + '%'); hc.beam = bq; }
      const bT = cdTxt(need - player.charge > 0.05 ? need - player.charge : 0);
      if (hc.btxt !== bT) { cdUi(el.beam, $('cd-beam'), bT, hc.btxt); hc.btxt = bT; }
      const lv = player.beamUses + 1;
      if (hc.blv !== lv) { el.beam.querySelector('.lbl').textContent = 'OMEGA Lv.' + lv; hc.blv = lv; }
    }
  }
  let bannerTimer = 0;
  function showBanner(text, kind) {
    el.banner.textContent = text;
    el.banner.className = '';
    void el.banner.offsetWidth;
    el.banner.className = 'show' + (kind ? ' ' + kind : '');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { el.banner.className = ''; }, 1500);
  }
  function hideOverlays() { el.start.classList.add('hidden'); el.over.classList.add('hidden'); el.pause.classList.add('hidden'); }
  function setHud(on) { document.body.classList.toggle('hud-off', !on); }
  function popup(x, y, txt, color) {
    texts.push({ x, y, txt, color: color || '#eafcff', life: 0.9, max: 0.9, big: G.mult >= 4 });
    if (texts.length > 40) texts.shift();
  }

  /* ------------------------------ input ------------------------------ */
  const keys = new Set();
  const prev = new Map();
  let dragId = null, userActivated = false, lastTap = 0;

  function movePlayer(dx, dy) {
    if (!player.alive || player.beamT >= 0) return;
    player.x = clamp(player.x + dx, 22, W - 22);
    player.y = clamp(player.y + dy, 74, H - 46);
    player.tilt = clamp(dx * 0.02, -0.42, 0.42);
    if (dx > 0.3) player.face = 1; else if (dx < -0.3) player.face = -1;
  }
  canvas.addEventListener('pointerdown', (e) => {
    userActivated = true;
    if (G.mode !== 'playing') return;
    e.preventDefault();
    Sound.ensure();
    const now = performance.now();
    if (now - lastTap < 260) { useBomb(); lastTap = 0; } else lastTap = now;
    dragId = e.pointerId;
    prev.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  window.addEventListener('pointermove', (e) => {
    if (e.pointerId !== dragId) return;
    const p = prev.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    prev.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (G.mode === 'playing') { e.preventDefault(); movePlayer(dx * 1.1 * SHIP.speed, dy * 1.1 * SHIP.speed); }
  }, { passive: false });
  const endDrag = (e) => { if (e.pointerId === dragId) { dragId = null; prev.delete(e.pointerId); } };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  window.addEventListener('keydown', (e) => {
    if (e.target && e.target.tagName === 'INPUT') return;
    userActivated = true;
    const k = e.key.toLowerCase();
    if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(k)) e.preventDefault();
    keys.add(k);
    if (k === 'p' || k === 'escape') togglePause();
    if ((k === ' ' || k === 'enter') && (G.mode === 'start' || G.mode === 'over')) startGame();
    if ((k === 'b' || k === 'shift') && !e.repeat) useBomb();
    if (k === 'e' && !e.repeat) useDash();
    if (k === 'q' && !e.repeat) usePulse();
    if (k === 'r' && !e.repeat) useBeam();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  function updateKeyboard(dt) {
    let dx = 0, dy = 0;
    if (keys.has('arrowleft') || keys.has('a')) dx--;
    if (keys.has('arrowright') || keys.has('d')) dx++;
    if (keys.has('arrowup') || keys.has('w')) dy--;
    if (keys.has('arrowdown') || keys.has('s')) dy++;
    if (dx || dy) { const l = Math.hypot(dx, dy); movePlayer((dx / l) * 470 * SHIP.speed * dt, (dy / l) * 470 * SHIP.speed * dt); }
  }

  /* ------------------------------ scoring ---------------------------- */
  function addScore(base, x, y, color) {
    const pts = base * G.mult * (G.dbl > 0 ? 2 : 1);
    G.score += pts;
    if (G.score >= 10000) unlock('score10k');
    if (x !== undefined) popup(x, y, '+' + pts, color);
  }
  function comboUp() {
    G.combo++;
    G.comboT = 2.4;
    const m = Math.min(8, 1 + Math.floor(G.combo / 4));
    if (m > G.mult && m > 1) { showBanner('COMBO ×' + m, 'clear'); Sound.tone(500 + m * 60, 0.12, 'triangle', 0.05, 900 + m * 80); }
    G.mult = m;
    if (m >= 8) unlock('combo8');
    if (G.combo > G.maxCombo) G.maxCombo = G.combo;
  }
  function comboReset() { G.combo = 0; G.comboT = 0; G.mult = 1; }

  /* ------------------------------ waves ------------------------------ */
  function bossNo() { return G.modeId === 'bossrush' ? G.wave : Math.floor(G.wave / 4); }
  function startWave() {
    G.wave++;
    if (G.wave >= 5) unlock('w5');
    if (G.wave >= 10) unlock('w10');
    if (G.wave >= 20) unlock('w20');
    G.waveActive = true;
    G.waveHit = false;
    G.bossWave = G.modeId === 'bossrush' || G.wave % 4 === 0;
    G.bs = (1 + Math.min(0.5, G.wave * 0.03)) * DF().spd;
    if (G.bossWave) {
      G.remaining = 0;
      spawnEnemy('boss');
      const bn = BOSSES[Math.min(bossNo() - 1, FINAL)].name;
      el.wave.textContent = 'WAVE ' + G.wave + ' · BOSS';
      showBanner('⚠ ' + bn + ' ⚠', 'boss');
      if (bn === 'SUPERNOVA') setTimeout(() => showBanner('FINAL BOSS', 'boss'), 1700);
      Sound.tone(70, 0.7, 'sawtooth', 0.07, 140);
    } else {
      G.remaining = Math.min(5 + G.wave * 2, 22);
      G.spawnInterval = Math.max(0.28, 0.95 - G.wave * 0.05);
      G.spawnTimer = 0.5;
      el.wave.textContent = 'WAVE ' + G.wave;
      showBanner('WAVE ' + G.wave);
    }
  }
  function pickType() {
    const r = Math.random(), w = G.wave;
    if (w >= 5 && r < 0.1) return 'sniper';
    if (w >= 6 && r < 0.18) return 'splitter';
    if (w >= 3 && r < 0.12) return 'tank';
    if (w >= 2 && r < 0.26) return 'dasher';
    if (w >= 2 && r < 0.5) return 'gunner';
    if (r < 0.76) return 'zig';
    return 'scout';
  }
  function spawnEnemy(kind) {
    const s = SPEC[kind], m = s.r + 12;
    const e = {
      kind, r: s.r, x: rand(m, Math.max(m + 1, W - m)), y: -s.r - 24, t: rand(0, 10),
      phase: Math.random() < 0.5 ? -1 : 1, flash: 0, fireCd: rand(1, 2.2), hp: 1, maxHp: 1, baseX: 0,
      targetY: rand(90, Math.max(110, Math.min(H * 0.42, 330))), volley: 0, color: s.color, score: s.score,
      st: 0, ang: Math.PI / 2, wait: 0, spin: 0, aimCd: 1, rage: false
    };
    if (kind === 'boss') {
      e.x = W / 2; e.y = -70; e.baseX = W / 2;
      e.fireCd = 1.8;
      const bi = Math.min(bossNo() - 1, FINAL);
      e.bk = bi; e.color = BOSSES[bi].color; e.name = BOSSES[bi].name;
      const B = BOSSES[bi];
      e.hp = e.maxHp = Math.round((B.hp + G.wave * B.per) * (G.modeId === 'onehit' ? 0.6 + G.wave * 0.1 : 1) * DF().boss);
      e.armor = B.armor;
      if (bi === FINAL) e.r = 64;
    } else {
      const hm = G.modeId === 'onehit' ? 0.5 + (G.wave - 1) * 0.28 : 1 + (G.wave - 1) * 0.13;
      e.maxHp = e.hp = Math.max(1, Math.round(s.hp * hm * DF().hp));
      e.baseX = e.x;
    }
    enemies.push(e);
  }
  function updateWave(dt) {
    if (G.mode !== 'playing') return;
    if (G.waveActive) {
      if (G.remaining > 0) {
        G.spawnTimer -= dt;
        if (G.spawnTimer <= 0) {
          if (G.wave >= 3 && G.remaining >= 5 && Math.random() < 0.12) {
            // formation en V : 5 éclaireurs synchronisés
            for (let k = -2; k <= 2; k++) {
              spawnEnemy('scout');
              const m = enemies[enemies.length - 1];
              m.t = 0; m.phase = 1; m.x = clamp(W / 2 + k * 40, 24, W - 24); m.y = -30 - Math.abs(k) * 24; m.baseX = m.x; m.fireCd = rand(2.5, 4);
            }
            G.remaining -= 5;
            G.spawnTimer = G.spawnInterval * 2;
          } else {
            spawnEnemy(pickType());
            G.remaining--;
            G.spawnTimer = G.spawnInterval * rand(0.75, 1.25);
          }
        }
      } else if (enemies.length === 0) {
        G.waveActive = false;
        G.wavePause = 2.2;
        const perfect = !G.waveHit && player.alive;
        if (perfect) { G.perfects++; if (G.perfects >= 3) unlock('perfect3'); addScore(60 * G.wave, player.x, player.y - 34, '#ffd166'); }
        if (!G.bossWave) {
          addScore(25 * G.wave);
          showBanner('WAVE ' + G.wave + ' CLEAR' + (perfect ? ' · PERFECT' : ''), 'clear');
          Sound.tone(660, 0.14, 'triangle', 0.05, 990);
          if (G.wave % 2 === 0) dropPowerup(W / 2, -10, Math.random() < 0.5 ? 'bomb' : 'rapid');
        }
      }
    } else {
      G.wavePause -= dt;
      if (G.wavePause <= 0) startWave();
    }
  }

  /* ----------------------------- shooting ---------------------------- */
  function playerShoot() {
    const p = player, sp = 820, n0 = bullets.length;
    if (p.spread > 0) {
      for (let i = -2; i <= 2; i++) {
        const a = -Math.PI / 2 + i * 0.1;
        bullets.push({ x: p.x + Math.cos(a) * 16, y: p.y + Math.sin(a) * 16, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 3.2, dmg: SHIP.dmg, life: 2 });
      }
      Sound.tone(700, 0.05, 'square', 0.02, 520);
    } else {
      for (let i = -1; i <= 1; i += 2) bullets.push({ x: p.x + i * 7, y: p.y - 12, vx: 0, vy: -sp, r: 3.4, dmg: SHIP.dmg, life: 2 });
      Sound.tone(940, 0.05, 'square', 0.016, 640);
    }
    if (p.rapid > 0) bullets.push({ x: p.x, y: p.y - 18, vx: 0, vy: -sp * 1.1, r: 3.6, dmg: 2 * SHIP.dmg, life: 2 });
    for (let i = n0; i < bullets.length; i++) {
      if (p.seek > 0) bullets[i].home = true;
      if (p.lance > 0) { bullets[i].pc = 3; bullets[i].r *= 1.5; }
    }
  }
  function enemyShot(e, speed, angle, color, r, dmg) {
    const s = speed * G.bs;
    ebullets.push({
      x: e.x + Math.cos(angle) * e.r * 0.55, y: e.y + Math.sin(angle) * e.r * 0.55,
      vx: Math.cos(angle) * s, vy: Math.sin(angle) * s, r, color, dmg, t: 0, g: 0
    });
  }
  function useDash() {
    if (G.mode !== 'playing' || !player.alive || player.dashCd > 0 || player.beamT >= 0) return;
    const dx = keys.has('arrowleft') || keys.has('a') ? -1 : keys.has('arrowright') || keys.has('d') ? 1 : (player.face || (player.x < W / 2 ? 1 : -1));
    const nx = clamp(player.x + dx * 130, 22, W - 22);
    for (let i = 0; i < 9; i++) {
      particles.push({ kind: 'dot', x: player.x + ((nx - player.x) * i) / 8, y: player.y + rand(-8, 8), vx: 0, vy: rand(-20, 20), life: 0.35, maxLife: 0.35, color: SHIP.trail, size: 7 });
    }
    player.x = nx; player.tilt = dx * 0.4;
    player.invuln = Math.max(player.invuln, 0.45);
    player.dashCd = SHIP.dashCd * (hasSkill('afterburn') ? 0.65 : 1);
    if (hasSkill('warp')) player.warp = 1.5;
    ring(player.x, player.y, '#6fd8ff', 240, 0.35);
    Sound.tone(300, 0.12, 'sawtooth', 0.04, 1100);
    buzz(10);
  }
  function usePulse() {
    if (G.mode !== 'playing' || !player.alive || player.pulseCd > 0) return;
    player.pulseCd = SHIP.pulseCd * (hasSkill('surge') ? 0.65 : 1);
    const R = hasSkill('surge') ? 230 : 170;
    ring(player.x, player.y, '#4de2ff', 520, 0.5);
    ring(player.x, player.y, '#ffffff', 380, 0.4);
    for (let i = ebullets.length - 1; i >= 0; i--) {
      const b = ebullets[i], dx = b.x - player.x, dy = b.y - player.y;
      if (dx * dx + dy * dy < R * R) { burst(b.x, b.y, b.color, 3, 120, 0.35); ebullets.splice(i, 1); G.score += 1; }
    }
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i], dx = e.x - player.x, dy = e.y - player.y, rr = R + e.r;
      if (dx * dx + dy * dy < rr * rr) { if (!immune(e)) e.hp -= e.kind === 'boss' ? e.maxHp * 0.02 : 4; e.flash = 1; if (e.hp <= 0) destroyEnemy(i); }
    }
    G.shake = Math.max(G.shake, 8);
    Sound.tone(300, 0.3, 'triangle', 0.07, 900);
    buzz(20);
  }
  function useBeam() {
    if (!MODES[G.modeId].beam || G.mode !== 'playing' || !player.alive || player.beamT >= 0 || player.charge < beamNeed()) return;
    player.beamT = 0; player.beamTick = 0; player.charge = 0; unlock('beam');
    showBanner('OMEGA BEAM Lv.' + (player.beamUses + 1), 'clear');
    Sound.tone(120, 0.55, 'sawtooth', 0.09, 900);
    buzz([20, 30, 40]);
  }
  function beamHit() {
    const x = player.x, pm = 1 + 0.4 * player.beamUses, h = BEAM.half * (1 + 0.12 * Math.min(player.beamUses, 5));
    for (let i = ebullets.length - 1; i >= 0; i--) {
      const b = ebullets[i];
      if (b.y < player.y && Math.abs(b.x - x) < h + b.r) { burst(b.x, b.y, b.color, 3, 100, 0.3); ebullets.splice(i, 1); }
    }
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (e.y < player.y + e.r && Math.abs(e.x - x) < h + e.r) {
        if (!immune(e)) {
          e.hp -= (e.kind === 'boss' ? (e.maxHp * BEAM.dmgFrac / (BEAM.dur * 10)) * (1 - (e.armor || 0)) : 14) * pm;
          e.flash = 1;
          burst(e.x, e.y, '#ffffff', 3, 160, 0.25);
        }
        if (e.hp <= 0) destroyEnemy(i);
      }
    }
  }
  function drawBeam() {
    if (player.beamT < 0 || !player.alive) return;
    const t = player.beamT, x = player.x, y = player.y - 16, col = SHIP.line;
    if (t < BEAM.wind) {
      const k = t / BEAM.wind;
      ctx.globalAlpha = 0.25 + 0.5 * k; ctx.fillStyle = col; ctx.fillRect(x - 1.5, 0, 3, y);
      ctx.globalAlpha = 0.35; disc(x, y - 6, 8 + 26 * k, col);
      ctx.globalAlpha = 1; disc(x, y - 6, 3 + 9 * k, '#ffffff');
    } else {
      const f = t - BEAM.wind, k = 1 - Math.max(0, (f - (BEAM.dur - 0.3)) / 0.3);
      const hw = BEAM.half * (1 + 0.12 * Math.min(player.beamUses, 5)) * (0.92 + 0.08 * Math.sin(G.time * 40)) * k;
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.25; ctx.fillRect(x - hw, 0, hw * 2, y);
      ctx.globalAlpha = 0.6; ctx.fillRect(x - hw * 0.6, 0, hw * 1.2, y);
      ctx.globalAlpha = 1; ctx.fillStyle = '#ffffff'; ctx.fillRect(x - hw * 0.25, 0, hw * 0.5, y);
      disc(x, y - 4, hw * 0.7, '#ffffff');
    }
    ctx.globalAlpha = 1;
  }
  function useBomb() {
    if (G.mode !== 'playing' || !player.alive || player.bombs <= 0) return;
    player.bombs--;
    player.invuln = Math.max(player.invuln, 1.2);
    for (let i = 0; i < ebullets.length; i++) burst(ebullets[i].x, ebullets[i].y, ebullets[i].color, 3, 120, 0.4);
    ebullets.length = 0; lasers.length = 0;
    ring(player.x, player.y, '#ffffff', 1100, 0.8);
    ring(player.x, player.y, '#ff9f43', 800, 0.7);
    G.shake = 20; G.flash = 0.9;
    Sound.tone(80, 0.7, 'sawtooth', 0.1, 25);
    buzz([30, 30, 60]);
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (!immune(e)) e.hp -= e.kind === 'boss' ? e.maxHp * 0.07 : 14;
      e.flash = 1;
      if (e.hp <= 0) destroyEnemy(i);
    }
    updateHUD();
  }

  /* ----------------------------- particles --------------------------- */
  function burst(x, y, color, n, spd, life) {
    life = life || 0.5;
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), s = rand(spd * 0.15, spd), l = rand(life * 0.45, life);
      particles.push({ kind: 'dot', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: l, maxLife: l, color, size: rand(1.5, 3.6) });
    }
    if (particles.length > 520) particles.splice(0, particles.length - 520);
  }
  function ring(x, y, color, speed, life) {
    particles.push({ kind: 'ring', x, y, r: 5, speed: speed || 260, life: life || 0.45, maxLife: life || 0.45, color, size: 0 });
  }
  function explode(x, y, color, n) { burst(x, y, color, n || 26, 300, 0.7); ring(x, y, color, 300, 0.5); }
  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      if (p.kind === 'ring') { p.r += p.speed * dt; p.speed *= Math.exp(-2.2 * dt); }
      else { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= Math.exp(-1.4 * dt); p.vy *= Math.exp(-1.4 * dt); }
    }
    for (let i = texts.length - 1; i >= 0; i--) {
      const t = texts[i];
      t.life -= dt; t.y -= 38 * dt;
      if (t.life <= 0) texts.splice(i, 1);
    }
  }
  function drawParticles() {
    ctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      const k = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = k;
      if (p.kind === 'ring') {
        ctx.strokeStyle = p.color; ctx.lineWidth = 1 + 2.2 * k;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        const s = Math.max(0.8, p.size * k);
        ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.textAlign = 'center';
    for (const t of texts) {
      const age = 1 - t.life / t.max;
      ctx.font = (t.big ? '800 15px' : '700 12px') + ' ui-monospace, Menlo, monospace';
      ctx.globalAlpha = Math.min(1, t.life / t.max * 1.6);
      ctx.fillStyle = t.color;
      const s = age < 0.12 ? 1 + (0.12 - age) * 4 : 1;
      ctx.save(); ctx.translate(t.x, t.y); ctx.scale(s, s); ctx.fillText(t.txt, 0, 0); ctx.restore();
    }
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }

  /* ------------------------------ entities --------------------------- */
  function updateBullets(dt) {
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      if (b.home) {
        let t = null, bd = 1e9;
        for (const e of enemies) { if (e.y < b.y + 20 && !immune(e)) { const d = (e.x - b.x) ** 2 + (e.y - b.y) ** 2; if (d < bd) { bd = d; t = e; } } }
        if (t) {
          const spd = Math.hypot(b.vx, b.vy), c = Math.atan2(b.vy, b.vx), da = ((Math.atan2(t.y - b.y, t.x - b.x) - c + Math.PI) % TAU + TAU) % TAU - Math.PI, na = c + clamp(da, -6 * dt, 6 * dt);
          b.vx = Math.cos(na) * spd; b.vy = Math.sin(na) * spd;
        }
      }
      if (b.y < -30 || b.life <= 0 || b.x < -30 || b.x > W + 30) bullets.splice(i, 1);
    }
    for (let i = ebullets.length - 1; i >= 0; i--) {
      const b = ebullets[i];
      const ts = G.freeze > 0 ? 0 : (player.warp > 0 ? 0.5 : 1);
      b.x += b.vx * dt * ts; b.y += b.vy * dt * ts; b.t += dt;
      if (b.fuse !== undefined) {
        b.fuse -= dt * ts;
        if (b.fuse <= 0) {
          for (let k = 0; k < 8; k++) { const q = (k * TAU) / 8; ebullets.push({ x: b.x, y: b.y, vx: Math.cos(q) * 150, vy: Math.sin(q) * 150, r: 4, color: '#ffb3b3', dmg: 9, t: 0, g: 0 }); }
          burst(b.x, b.y, '#ff6b6b', 8, 160, 0.4);
          ebullets.splice(i, 1);
          continue;
        }
      }
      if (b.bounce > 0 && (b.x < 6 || b.x > W - 6)) { b.vx = -b.vx; b.x = clamp(b.x, 6, W - 6); b.bounce--; }
      if (b.y < -40 || b.y > H + 40 || b.x < -40 || b.x > W + 40) ebullets.splice(i, 1);
    }
  }
  function updateEnemies(dt) {
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      e.t += dt;
      if (e.flash > 0) e.flash = Math.max(0, e.flash - dt * 5);
      switch (e.kind) {
        case 'scout':
          e.y += (105 + G.wave * 6) * dt;
          e.x += Math.sin(e.t * 2.2 + e.phase) * 55 * dt;
          e.fireCd -= dt;
          if (e.fireCd <= 0 && e.y > 20 && e.y < H * 0.8) { e.fireCd = rand(1.9, 3.4); enemyShot(e, 210, Math.PI / 2, '#ff7bd5', 5, 9); }
          break;
        case 'zig':
          e.y += (85 + G.wave * 4) * dt;
          e.x = e.baseX + Math.sin(e.t * 2.6) * Math.min(90, W * 0.16);
          break;
        case 'gunner':
          if (e.y < e.targetY) e.y += 95 * dt;
          else {
            e.x = e.baseX + Math.sin(e.t * 1.1) * Math.min(110, W * 0.2);
            e.fireCd -= dt;
            if (e.fireCd <= 0) {
              e.fireCd = Math.max(1.0, 2.0 - G.wave * 0.06);
              enemyShot(e, 250, Math.atan2(player.y - e.y, player.x - e.x), '#9dffc4', 5, 10);
              Sound.tone(220, 0.06, 'triangle', 0.02, 160);
            }
          }
          break;
        case 'dasher':
          if (e.st === 0) { e.y += 170 * dt; if (e.y > e.targetY * 0.7) { e.st = 1; e.wait = 0.75; } }
          else if (e.st === 1) {
            e.wait -= dt;
            e.ang = Math.atan2(player.y - e.y, player.x - e.x);
            e.flash = Math.floor(e.t * 14) % 2 ? 0.9 : 0;
            if (e.wait <= 0) { e.st = 2; Sound.tone(500, 0.2, 'sawtooth', 0.04, 900); }
          } else {
            e.x += Math.cos(e.ang) * 560 * dt;
            e.y += Math.sin(e.ang) * 560 * dt;
            if (e.x < -70 || e.x > W + 70 || e.y > H + 70 || e.y < -90) { enemies.splice(i, 1); continue; }
          }
          break;
        case 'splitter':
          e.y += 62 * dt;
          e.x += Math.sin(e.t * 1.6 + e.phase) * 70 * dt;
          break;
        case 'sniper':
          // se pose en haut, verrouille la cible (ligne télégraphiée) puis tire un projectile rapide
          if (e.y < e.targetY * 0.6) { e.y += 120 * dt; break; }
          e.x += (clamp(e.baseX + Math.sin(e.t * 0.7) * 60, 24, W - 24) - e.x) * Math.min(1, dt * 2);
          if (e.st === 0) {
            e.fireCd -= dt;
            if (e.fireCd <= 0) { e.st = 1; e.wait = 1.0; e.ang = Math.atan2(player.y - e.y, player.x - e.x); Sound.tone(900, 0.5, 'sine', 0.02, 1400); }
          } else {
            e.wait -= dt;
            // la visée suit le joueur puis se fige pendant les 0.35 dernières secondes
            if (e.wait > 0.35) e.ang = Math.atan2(player.y - e.y, player.x - e.x);
            if (e.wait <= 0) {
              enemyShot(e, 470, e.ang, '#9fd0ff', 5, 16);
              Sound.tone(260, 0.1, 'sawtooth', 0.04, 120);
              e.st = 0; e.fireCd = Math.max(1.6, 2.8 - G.wave * 0.05);
            }
          }
          if (e.t > 14) e.y += 90 * dt; // repart si on le laisse en vie trop longtemps
          break;
        case 'tank':
          e.y += 48 * dt;
          e.fireCd -= dt;
          if (e.fireCd <= 0 && e.y > 10 && e.y < H * 0.85) {
            e.fireCd = 2.1;
            for (let k = -1; k <= 1; k++) enemyShot(e, 190, Math.PI / 2 + k * 0.28, '#c9a6ff', 7, 13);
            Sound.tone(150, 0.09, 'sawtooth', 0.025, 90);
          }
          break;
        case 'boss':
          bossAI(e, dt);
          break;
      }
      if (e.kind !== 'boss' && e.y - e.r > H + 30) enemies.splice(i, 1);
    }
  }

  /* ------------------------------ bosses ----------------------------- */
  // Le CRIMSON RAM est intouchable pendant sa charge (ph 2).
  function immune(e) { return e.kind === 'boss' && ((e.bk === 3 && e.ph === 2) || (e.bk === 5 && (e.ph === 1 || e.ph === 2))); }
  const armLen = (e) => (e.rage ? 300 : 250) + 120 * Math.sin(e.t * 0.8);
  const angDiff = (a, b) => Math.abs((((a - b) % TAU) + TAU + Math.PI) % TAU - Math.PI);
  function shielded(e, b) {
    if (e.kind !== 'boss' || e.bk !== 7 || e.st === 0) return false;
    return angDiff(Math.atan2(b.y - e.y, b.x - e.x), e.sa === undefined ? Math.PI / 2 : e.sa) < DF().shield;
  }
  function supernova(e) {
    G.nova = { t: 0, x: e.x, y: e.y, r: 0, hit: 0 };
    wings.length = 0;
    G.mode = 'dying';
    ebullets.length = 0; lasers.length = 0;
    showBanner('SUPERNOVA', 'boss');
    Sound.tone(50, 2.4, 'sawtooth', 0.12, 20);
    buzz([60, 40, 60, 40, 120]);
  }
  function drawNova() {
    const n = G.nova;
    if (!n) return;
    if (n.t < 1.4) {
      const k = n.t / 1.4;
      ctx.globalAlpha = 0.35 + 0.5 * k; disc(n.x, n.y, 30 + k * 90, '#fff4c8');
      ctx.globalAlpha = 1; disc(n.x, n.y, 10 + k * 40, '#ffffff');
    } else {
      ctx.globalAlpha = 0.4; disc(n.x, n.y, n.r, '#fff4c8');
      ctx.globalAlpha = 1; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 14;
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, TAU); ctx.stroke();
    }
    if (n.hit) {
      const el2 = performance.now() - n.hit;
      ctx.globalAlpha = G.mode === 'over' ? clamp(1 - (el2 - 900) / 1500, 0, 1) : clamp(el2 / 700, 0, 1);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    }
    ctx.globalAlpha = 1;
  }
  function arcZap(x, y) {
    const near = enemies.map((e) => ({ e, d: Math.hypot(e.x - x, e.y - y) })).filter((o) => o.d < 150 && !immune(o.e)).sort((a, b) => a.d - b.d).slice(0, 2);
    for (const o of near) {
      o.e.hp -= o.e.kind === 'boss' ? o.e.maxHp * 0.01 : 5; o.e.flash = 1;
      ring(o.e.x, o.e.y, '#9fd8ff', 180, 0.25);
      for (let k = 0; k < 6; k++) { const f = k / 6; particles.push({ kind: 'dot', x: x + (o.e.x - x) * f, y: y + (o.e.y - y) * f, vx: 0, vy: 0, life: 0.25, maxLife: 0.25, color: '#9fd8ff', size: 3.5 }); }
    }
    for (let i = enemies.length - 1; i >= 0; i--) if (enemies[i].hp <= 0) destroyEnemy(i);
  }
  function pickTarget(w) {
    const list = enemies.filter((e) => !immune(e));
    if (!list.length) return null;
    const boss = list.find((e) => e.kind === 'boss');
    if (boss) return boss;
    return list.reduce((m, e) => (Math.hypot(e.x - w.x, e.y - w.y) < Math.hypot(m.x - w.x, m.y - w.y) ? e : m), list[0]);
  }
  function summonSquad() {
    if (wings.length) wings.forEach((w) => { if (w.state === 'escort') w.life = Math.min(14, w.life + 6); });
    else for (const side of [-1, 1]) wings.push({ x: player.x + side * 30, y: player.y + 40, side, state: 'escort', life: 10, fireCd: 0.08 * (side + 2), speed: 0, ang: -Math.PI / 2, target: null, t2: 0 });
    ring(player.x, player.y, '#b0ff6b', 360, 0.5);
    showBanner('SQUAD', 'clear');
    Sound.tone(500, 0.25, 'triangle', 0.06, 1200);
  }
  function wingBoom(w) {
    explode(w.x, w.y, '#ffb03a', 30);
    ring(w.x, w.y, '#ffffff', 500, 0.5);
    G.shake = Math.max(G.shake, 10); G.hitstop = Math.max(G.hitstop, 0.04);
    Sound.tone(110, 0.4, 'sawtooth', 0.09, 40);
    const R2 = 95;
    for (let i = ebullets.length - 1; i >= 0; i--) { if (Math.hypot(ebullets[i].x - w.x, ebullets[i].y - w.y) < R2) ebullets.splice(i, 1); }
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (Math.hypot(e.x - w.x, e.y - w.y) < R2 + e.r) {
        if (!immune(e)) e.hp -= e.kind === 'boss' ? e.maxHp * 0.06 * (1 - (e.armor || 0)) : 30;
        e.flash = 1;
        if (e.hp <= 0) destroyEnemy(i);
      }
    }
  }
  function updateWings(dt) {
    if (G.mode !== 'playing') return;
    for (let i = wings.length - 1; i >= 0; i--) {
      const w = wings[i];
      if (!w) continue;
      if (w.state === 'escort') {
        const tx = player.x + w.side * 62 + Math.sin(G.time * 3 + w.side) * 6, ty = player.y + 22;
        w.x += (tx - w.x) * Math.min(1, dt * 8); w.y += (ty - w.y) * Math.min(1, dt * 8);
        w.fireCd -= dt;
        if (w.fireCd <= 0) { w.fireCd = 0.16; bullets.push({ x: w.x, y: w.y - 10, vx: 0, vy: -900, r: 3.6, dmg: 1.3 * SHIP.dmg, life: 2 }); }
        w.life -= dt;
        if (w.life <= 0) { w.state = 'dive'; w.target = pickTarget(w); Sound.tone(300, 0.3, 'sawtooth', 0.05, 900); }
      } else {
        let tg = w.target;
        if (!tg || !enemies.includes(tg) || immune(tg)) tg = w.target = pickTarget(w);
        if (!tg) {
          w.t2 += dt; w.y -= 200 * dt;
          if (w.t2 > 1.5) { wingBoom(w); wings.splice(i, 1); }
          continue;
        }
        const dx = tg.x - w.x, dy = tg.y - w.y, d = Math.hypot(dx, dy) || 1;
        w.speed = Math.min(950, w.speed + 1500 * dt);
        w.ang = Math.atan2(dy, dx);
        w.x += (dx / d) * w.speed * dt; w.y += (dy / d) * w.speed * dt;
        particles.push({ kind: 'dot', x: w.x, y: w.y, vx: rand(-20, 20), vy: rand(-20, 20), life: 0.3, maxLife: 0.3, color: '#ffb03a', size: 4 });
        if (d < tg.r + 12) { wingBoom(w); wings.splice(i, 1); }
      }
    }
  }
  function drawWings() {
    for (const w of wings) {
      if (w.state === 'escort' && w.life < 2 && Math.floor(w.life * 8) % 2) continue;
      ctx.save();
      ctx.translate(w.x, w.y);
      ctx.rotate((w.state === 'dive' ? w.ang : -Math.PI / 2) + Math.PI / 2);
      ctx.fillStyle = 'rgba(255,170,60,.75)';
      ctx.beginPath(); ctx.moveTo(-3, 8); ctx.lineTo(3, 8); ctx.lineTo(0, 16 + Math.random() * 8); ctx.closePath(); ctx.fill();
      ctx.shadowColor = '#ffb03a'; ctx.shadowBlur = 12; ctx.fillStyle = '#ffe4b0';
      ctx.beginPath();
      ctx.moveTo(0, -14); ctx.lineTo(5, 2); ctx.lineTo(12, 10); ctx.lineTo(3, 7); ctx.lineTo(0, 10);
      ctx.lineTo(-3, 7); ctx.lineTo(-12, 10); ctx.lineTo(-5, 2);
      ctx.closePath(); ctx.fill();
      ctx.shadowBlur = 0; ctx.fillStyle = '#ff7a1a'; ctx.fillRect(-1.5, -6, 3, 8);
      ctx.restore();
    }
  }
  function minion(e, dx, kind) {
    if (enemies.length > 9) return;
    spawnEnemy(kind);
    const m = enemies[enemies.length - 1];
    m.x = clamp(e.x + dx, 20, W - 20); m.y = e.y + 30; m.baseX = m.x; m.targetY = m.y + 100;
  }
  function bossAI(e, dt) {
    if (e.st === 0) { e.y += 60 * dt; if (e.y >= 150) e.st = 1; return; }
    if (!e.rage && e.hp < e.maxHp * 0.5) {
      e.rage = true;
      ring(e.x, e.y, '#ffffff', 600, 0.8);
      showBanner('ENRAGED', 'boss');
      G.shake = 16;
      Sound.tone(60, 0.8, 'sawtooth', 0.09, 160);
    }
    const R = e.rage, a = Math.atan2(player.y - e.y, player.x - e.x);
    e.fireCd -= dt;
    if (e.bk === 0) { // WARP VECTOR : tirs visés + anneaux, spirale en rage
      e.x = W / 2 + Math.sin(e.t * (R ? 0.9 : 0.65)) * (W * 0.3);
      e.y = 165 + Math.sin(e.t * 1.6) * 8;
      if (R) {
        if (e.fireCd <= 0) { e.fireCd = 0.12; e.spin += 0.45; enemyShot(e, 170, e.spin, '#ff8095', 5, 10); enemyShot(e, 170, e.spin + Math.PI, '#ff8095', 5, 10); }
        e.aimCd -= dt;
        if (e.aimCd <= 0) { e.aimCd = 1.4; for (let k = -2; k <= 2; k++) enemyShot(e, 270, a + k * 0.14, '#ffd166', 5, 12); }
      } else if (e.fireCd <= 0) {
        e.volley++;
        if (e.volley % 3 === 0) { e.fireCd = 1.7; for (let k = 0; k < 10; k++) enemyShot(e, 170, e.t + (k * TAU) / 10, '#ff8095', 6, 12); }
        else { e.fireCd = 1.05; for (let k = -1; k <= 1; k++) enemyShot(e, 260, a + k * 0.18, '#ff8095', 5, 12); }
        Sound.tone(150, 0.1, 'sawtooth', 0.03, 90);
      }
    } else if (e.bk === 1) { // HIVE MOTHER : éventails lents + invoque des essaims
      e.x = W / 2 + Math.sin(e.t * 0.4) * W * 0.25;
      e.y = 140 + Math.sin(e.t * 1.1) * 7;
      if (e.fireCd <= 0) {
        e.fireCd = R ? 0.8 : 1.3;
        const sw = Math.sin(e.t) * 0.3;
        for (let k = -3; k <= 3; k++) enemyShot(e, 125, Math.PI / 2 + k * 0.21 + sw, '#9dffc4', 6, 10);
      }
      e.aimCd -= dt;
      if (e.aimCd <= 0) {
        e.aimCd = R ? 3 : 4.6;
        minion(e, -34, 'zig'); minion(e, 34, R ? 'dasher' : 'zig');
        Sound.tone(120, 0.2, 'triangle', 0.04, 300);
      }
    } else if (e.bk === 2) { // LASER WARDEN : lasers annoncés + tirs rapides
      e.wait -= dt;
      if (e.wait <= 0) { e.wait = rand(1.8, 2.8); e.tx = rand(W * 0.18, W * 0.82); }
      e.x += (e.tx - e.x) * Math.min(1, dt * 1.6);
      e.y = 150 + Math.sin(e.t * 1.3) * 6;
      e.aimCd -= dt;
      if (e.aimCd <= 0) {
        e.aimCd = R ? 2.3 : 3.3;
        const n = R ? 4 : 3;
        for (let k = 0; k < n; k++) lasers.push({ x: clamp(k === 0 ? player.x : rand(30, W - 30), 20, W - 20), t: 0, warn: 1, on: 0.55 });
        if (R) lasers.push({ x: e.x, t: 0, warn: 1, on: 0.55 });
        Sound.tone(900, 0.5, 'sine', 0.04, 300);
      }
      if (e.fireCd <= 0) { e.fireCd = R ? 1.0 : 1.6; for (let k = -1; k <= 1; k += 2) enemyShot(e, 240, a + k * 0.12, '#8fb4ff', 5, 11); }
    } else if (e.bk === 3) { // CRIMSON RAM : charges dévastatrices à travers l'écran
      if (e.ph === undefined) { e.ph = 0; e.wait = 1.8; }
      if (e.ph === 0) {
        e.x += (player.x - e.x) * Math.min(1, dt * 0.9);
        e.y += (150 - e.y) * Math.min(1, dt * 3);
        e.wait -= dt;
        if (e.fireCd <= 0) { e.fireCd = 1.2; for (let k = -1; k <= 1; k++) enemyShot(e, 260, a + k * 0.2, '#ffd166', 5, 12); }
        if (e.wait <= 0) { e.ph = 1; e.wait = R ? 0.6 : 0.85; Sound.tone(200, 0.5, 'sawtooth', 0.06, 500); }
      } else if (e.ph === 1) {
        e.wait -= dt;
        e.x += rand(-1, 1) * 2;
        e.flash = Math.floor(e.t * 16) % 2 ? 0.8 : 0;
        if (e.wait <= 0) { e.ph = 2; G.shake = 10; }
      } else if (e.ph === 2) {
        e.y += (R ? 1000 : 850) * dt;
        if (e.y > H + 90) { e.ph = 3; e.y = -90; e.x = rand(W * 0.25, W * 0.75); }
      } else {
        e.y += 320 * dt;
        if (e.y >= 150) {
          e.y = 150; e.ph = 0; e.wait = R ? 1.3 : 2.1;
          ring(e.x, e.y, '#ffb03a', 420, 0.6); G.shake = 8;
          const n = R ? 18 : 12;
          for (let k = 0; k < n; k++) enemyShot(e, 190, (k * TAU) / n, '#ffd166', 6, 12);
          Sound.tone(120, 0.2, 'sawtooth', 0.05, 60);
        }
      }
    } else if (e.bk === 4) { // GRAVITON : attire le joueur, effondrement puis explosion
      e.x = W / 2 + Math.sin(e.t * 0.3) * W * 0.2;
      e.y = 175 + Math.sin(e.t * 0.9) * 6;
      if (e.ph === undefined) { e.ph = 0; e.wait = 4; }
      e.wait -= dt;
      const pull = e.ph === 1 ? 1.1 : (R ? 0.5 : 0.32);
      if (player.alive && player.beamT < 0) {
        player.x = clamp(player.x + (e.x - player.x) * pull * dt, 22, W - 22);
        player.y = clamp(player.y + (e.y + 130 - player.y) * pull * 0.5 * dt, 74, H - 46);
      }
      if (e.ph === 0) {
        if (e.fireCd <= 0) { e.fireCd = R ? 0.28 : 0.4; e.spin += 0.55; enemyShot(e, 120, e.spin, '#d9a0ff', 5, 9); enemyShot(e, 120, e.spin + Math.PI, '#d9a0ff', 5, 9); }
        if (e.wait <= 0) { e.ph = 1; e.wait = 1.6; showBanner('COLLAPSE', 'boss'); Sound.tone(60, 1.4, 'sawtooth', 0.08, 300); }
      } else if (e.wait <= 0) {
        e.ph = 0; e.wait = R ? 3.2 : 4;
        ring(e.x, e.y, '#d9a0ff', 700, 0.7); G.shake = 14;
        const n = R ? 28 : 20;
        for (let k = 0; k < n; k++) enemyShot(e, 210, (k * TAU) / n, '#f0d0ff', 6, 13);
        Sound.tone(90, 0.4, 'sawtooth', 0.07, 40);
      }
    } else if (e.bk === 5) { // PHASE WRAITH : se téléporte, intouchable pendant le saut
      if (e.ph === undefined) { e.ph = 0; e.wait = 2.4; }
      e.wait -= dt;
      if (e.ph === 0) {
        e.y = 150 + Math.sin(e.t * 2) * 8;
        e.x = clamp(e.x + Math.sin(e.t * 1.7) * 40 * dt, 40, W - 40);
        if (e.fireCd <= 0) { e.fireCd = R ? 0.7 : 1.0; for (let k = -2; k <= 2; k++) enemyShot(e, 250, a + k * 0.16, '#ff9fd0', 5, 11); }
        if (e.wait <= 0) {
          e.ph = 1; e.wait = 0.5;
          ring(e.x, e.y, '#ff9fd0', 400, 0.4);
          for (let k = 0; k < 8; k++) enemyShot(e, 150, (k * TAU) / 8, '#ff9fd0', 5, 10);
          Sound.tone(900, 0.3, 'sine', 0.05, 200);
        }
      } else if (e.ph === 1) {
        if (e.wait <= 0) { e.ph = 2; e.wait = 0.45; e.x = rand(W * 0.15, W * 0.85); e.y = rand(110, 170); ring(e.x, e.y, '#ff9fd0', 300, 0.45); }
      } else if (e.wait <= 0) {
        e.ph = 0; e.wait = R ? 1.8 : 2.4;
        const n = R ? 14 : 10;
        for (let k = 0; k < n; k++) enemyShot(e, 200, e.t + (k * TAU) / n, '#ffc2e2', 5, 11);
        Sound.tone(300, 0.2, 'sine', 0.05, 900);
      }
    } else if (e.bk === 6) { // BLADE CORE : bras de laser rotatifs
      e.x = W / 2 + Math.sin(e.t * 0.4) * W * 0.22;
      e.y = 160 + Math.sin(e.t * 1.1) * 8;
      e.spin += dt * (R ? 1.1 : 0.8);
      const arms = R ? 4 : 3, L = armLen(e);
      for (let k = 0; k < arms; k++) {
        const ang = e.spin + (k * TAU) / arms, dx = player.x - e.x, dy = player.y - e.y;
        const along = dx * Math.cos(ang) + dy * Math.sin(ang), perp = Math.abs(-dx * Math.sin(ang) + dy * Math.cos(ang));
        if (along > 0 && along < L && perp < 11 + player.r * 0.5 && player.alive) playerHit(16);
      }
      if (e.fireCd <= 0) { e.fireCd = R ? 0.9 : 1.3; for (let k = -1; k <= 1; k++) enemyShot(e, 230, a + k * 0.25, '#e8ff7a', 5, 11); }
    } else if (e.bk === 7) { // AEGIS : bouclier rotatif, il faut viser la brèche
      e.x = W / 2 + Math.sin(e.t * 0.5) * W * 0.25;
      e.y = 160 + Math.sin(e.t * 1.2) * 7;
      e.sa = (e.sa === undefined ? Math.PI / 2 : e.sa) + dt * (R ? 1.3 : 0.85);
      if (e.fireCd <= 0) {
        e.volley++; e.fireCd = R ? 0.85 : 1.2;
        if (e.volley % 3 === 0) { for (let k = 0; k < 14; k++) enemyShot(e, 165, e.t + (k * TAU) / 14, '#b8fff3', 6, 12); }
        else for (let k = -1; k <= 1; k++) enemyShot(e, 250, a + k * 0.2, '#b8fff3', 5, 11);
      }
    } else if (e.bk === 8) { // MINELAYER : sème des mines à retardement
      e.x = W / 2 + Math.sin(e.t * 0.6) * W * 0.3;
      e.y = 150 + Math.sin(e.t * 1.4) * 8;
      if (e.fireCd <= 0) {
        e.fireCd = R ? 0.55 : 0.85;
        ebullets.push({ x: e.x, y: e.y + e.r * 0.6, vx: rand(-50, 50), vy: 75, r: 11, color: '#ff6b6b', dmg: 14, t: 0, g: 0, fuse: rand(1.7, 2.6) });
        Sound.tone(180, 0.08, 'triangle', 0.03, 120);
      }
      e.aimCd -= dt;
      if (e.aimCd <= 0) { e.aimCd = R ? 1.4 : 2.2; for (let k = -1; k <= 1; k++) enemyShot(e, 250, a + k * 0.2, '#ffb3b3', 5, 10); }
    } else if (e.bk === 9) { // PRISM : balles qui rebondissent sur les murs
      e.x = W / 2 + Math.sin(e.t * 0.45) * W * 0.28;
      e.y = 150 + Math.sin(e.t * 1.0) * 8;
      if (e.fireCd <= 0) {
        e.fireCd = R ? 0.9 : 1.3;
        const n = R ? 9 : 7;
        for (let k = 0; k < n; k++) { enemyShot(e, 200, Math.PI / 2 + (k - (n - 1) / 2) * 0.26, '#c8d0ff', 5, 10); ebullets[ebullets.length - 1].bounce = 2; }
        Sound.tone(400, 0.1, 'triangle', 0.03, 800);
      }
      e.aimCd -= dt;
      if (e.aimCd <= 0) { e.aimCd = R ? 1.6 : 2.4; for (let k = -1; k <= 1; k++) enemyShot(e, 260, a + k * 0.12, '#ffffff', 5, 11); }
    } else if (e.bk === 10) { // BARRICADE : murs de balles avec une brèche
      e.x = W / 2 + Math.sin(e.t * 0.35) * W * 0.2;
      e.y = 145 + Math.sin(e.t * 1.0) * 5;
      e.aimCd -= dt;
      if (e.aimCd <= 0) {
        e.aimCd = R ? 2.0 : 2.8;
        const n = Math.max(8, Math.floor(W / 32)), step = (W - 40) / (n - 1), gw = R ? 3 : 4, gap = Math.floor(rand(0, n - gw + 1));
        for (let k = 0; k < n; k++) {
          if (k >= gap && k < gap + gw) continue;
          ebullets.push({ x: 20 + k * step, y: e.y + e.r, vx: 0, vy: 115, r: 6, color: '#ffcf5a', dmg: 12, t: 0, g: 0 });
        }
        Sound.tone(120, 0.25, 'square', 0.04, 80);
      }
      if (e.fireCd <= 0) { e.fireCd = R ? 1.0 : 1.5; for (let k = -1; k <= 1; k += 2) enemyShot(e, 240, a + k * 0.1, '#ffe29a', 5, 11); }
    } else if (e.bk === 11) { // MIRROR : copie tes mouvements en miroir
      e.x += (W - player.x - e.x) * Math.min(1, dt * (R ? 2.2 : 1.4));
      e.y = 150 + Math.sin(e.t * 1.2) * 6;
      if (e.fireCd <= 0) { e.fireCd = R ? 0.13 : 0.2; ebullets.push({ x: e.x, y: e.y + e.r * 0.7, vx: 0, vy: 300, r: 4, color: '#dfe6ff', dmg: 9, t: 0, g: 0 }); }
      e.aimCd -= dt;
      if (e.aimCd <= 0) { e.aimCd = R ? 2.2 : 3.2; for (let k = -2; k <= 2; k++) enemyShot(e, 230, a + k * 0.18, '#ffffff', 5, 11); Sound.tone(500, 0.12, 'sine', 0.04, 250); }
    } else if (e.bk === FINAL) { // SUPERNOVA : boss final
      e.x = W / 2 + Math.sin(e.t * 0.5) * W * 0.22;
      e.y = 150 + Math.sin(e.t * 1.2) * 8;
      if (!e.crit && e.hp < e.maxHp * 0.25) { e.crit = true; showBanner('CRITICAL MASS', 'boss'); ring(e.x, e.y, '#ff5a3a', 700, 0.8); G.shake = 18; Sound.tone(50, 1.2, 'sawtooth', 0.1, 220); }
      if (e.fireCd <= 0) {
        e.volley++; e.fireCd = e.crit ? 0.55 : (R ? 0.75 : 0.95);
        if (e.volley % 3 === 0) { const n = e.crit ? 22 : 15; for (let k = 0; k < n; k++) enemyShot(e, 150, e.t + (k * TAU) / n, '#ffd9a0', 6, 12); }
        else for (let k = -2; k <= 2; k++) enemyShot(e, 250, a + k * 0.15, '#fff1c0', 5, 11);
      }
      e.aimCd -= dt;
      if (e.aimCd <= 0) {
        e.aimCd = e.crit ? 3.2 : 5;
        const n = e.crit ? 4 : 2;
        for (let k = 0; k < n; k++) lasers.push({ x: clamp(k === 0 ? player.x : rand(30, W - 30), 20, W - 20), t: 0, warn: 1, on: 0.55 });
      }
    }
  }
  function updateLasers(dt) {
    for (let i = lasers.length - 1; i >= 0; i--) {
      const l = lasers[i];
      l.t += dt;
      if (l.t > l.warn + l.on) { lasers.splice(i, 1); continue; }
      if (l.t > l.warn && player.alive && Math.abs(player.x - l.x) < 14 + player.r * 0.5) playerHit(18);
    }
  }
  function drawLasers() {
    ctx.fillStyle = '#8fb4ff';
    for (const l of lasers) {
      if (l.t < l.warn) { ctx.globalAlpha = 0.2 + 0.3 * (l.t / l.warn); ctx.fillRect(l.x - 1, 0, 2, H); }
      else {
        const k = 1 - (l.t - l.warn) / l.on;
        ctx.globalAlpha = 0.1 + 0.35 * k; ctx.fillRect(l.x - 26, 0, 52, H);
        ctx.globalAlpha = 1; ctx.fillStyle = '#eaf2ff'; ctx.fillRect(l.x - 9 * k - 3, 0, 18 * k + 6, H);
        ctx.fillStyle = '#8fb4ff';
      }
    }
    ctx.globalAlpha = 1;
  }
  function drawBoss(e, flash) {
    const r = e.r;
    ctx.fillStyle = flash ? '#ffffff' : (e.rage ? RAGE[e.bk] : e.color);
    if (e.bk === 0) {
      ctx.rotate(Math.sin(e.t * 0.7) * 0.08);
      ctx.beginPath();
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * TAU, rr = k % 2 === 0 ? r : r * 0.72, x = Math.cos(a) * rr, y = Math.sin(a) * rr * 0.86;
        if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(30,4,10,.85)';
      ctx.beginPath(); ctx.ellipse(0, 0, r * 0.55, r * 0.42, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = flash ? '#fff' : 'rgba(255,220,190,' + (0.7 + 0.3 * Math.sin(e.t * (e.rage ? 12 : 6))).toFixed(2) + ')';
      ctx.beginPath(); ctx.ellipse(0, 0, r * 0.3, r * 0.2, 0, 0, TAU); ctx.fill();
      for (let k = -1; k <= 1; k++) disc(k * r * 0.62, r * 0.3, 3, '#ffd166');
    } else if (e.bk === 1) {
      ctx.rotate(Math.sin(e.t * 0.5) * 0.1);
      poly(6, r, Math.PI / 6); ctx.fill();
      ctx.fillStyle = 'rgba(5,30,15,.8)'; poly(6, r * 0.62, Math.PI / 6); ctx.fill();
      for (let k = 0; k < 6; k++) {
        const a = e.t * 0.8 + (k * TAU) / 6;
        disc(Math.cos(a) * r * 0.38, Math.sin(a) * r * 0.38, 5 + 2 * Math.sin(e.t * 4 + k), flash ? '#fff' : '#d6ffe8');
      }
      disc(0, 0, r * 0.14, '#ffffff');
    } else if (e.bk === 2) {
      poly(4, r * 1.05, 0, 1.2); ctx.fill();
      ctx.fillRect(-r * 1.05 - 8, -8, 10, 26); ctx.fillRect(r * 1.05 - 2, -8, 10, 26);
      ctx.fillStyle = 'rgba(5,10,40,.85)';
      ctx.beginPath(); ctx.ellipse(0, 0, r * 0.16, r * 0.5, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = flash ? '#fff' : '#cfe0ff';
      ctx.beginPath(); ctx.ellipse(0, 0, r * 0.06, r * 0.4 * (0.6 + 0.4 * Math.sin(e.t * 5)), 0, 0, TAU); ctx.fill();
    } else if (e.bk === 3) {
      ctx.beginPath();
      ctx.moveTo(0, r * 1.15); ctx.lineTo(-r * 1.05, -r * 0.55); ctx.lineTo(-r * 0.45, -r * 0.25);
      ctx.lineTo(0, -r * 0.7); ctx.lineTo(r * 0.45, -r * 0.25); ctx.lineTo(r * 1.05, -r * 0.55);
      ctx.closePath(); ctx.fill();
      disc(0, r * 0.1, r * 0.22, 'rgba(40,10,0,.85)');
      disc(0, r * 0.1, r * 0.1, flash ? '#fff' : '#fff3c4');
      if (e.ph === 1) { ctx.strokeStyle = 'rgba(255,200,80,.6)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, r); ctx.lineTo(0, H); ctx.stroke(); }
      if (e.ph === 2) {
        ctx.strokeStyle = 'rgba(255,235,170,.95)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 0, r * 1.3, 0, TAU); ctx.stroke();
        ctx.globalAlpha = 0.15; disc(0, 0, r * 1.3, '#ffe9a8'); ctx.globalAlpha = 0.35;
        ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 4;
        ctx.beginPath();
        for (let k = -2; k <= 2; k++) { ctx.moveTo(k * r * 0.4, -r * 1.2); ctx.lineTo(k * r * 0.4, -r * 3.2); }
        ctx.stroke(); ctx.globalAlpha = 1;
      }
    } else if (e.bk === 4) { // GRAVITON
      const c = flash ? '#fff' : (e.rage ? RAGE[4] : e.color);
      ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.globalAlpha = 0.55;
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.ellipse(0, 0, r * (1.5 - k * 0.2), r * (0.5 - k * 0.1), e.t * (1 + k * 0.4), 0, TAU); ctx.stroke(); }
      ctx.globalAlpha = 1; disc(0, 0, r * 0.85, '#0b0415');
      ctx.beginPath(); ctx.arc(0, 0, r * 0.85, 0, TAU); ctx.stroke();
      disc(0, 0, r * 0.3, flash ? '#fff' : '#e9c6ff');
      if (e.ph === 1) { ctx.globalAlpha = 0.6; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, r + r * 3 * Math.max(0, e.wait / 1.6), 0, TAU); ctx.stroke(); ctx.globalAlpha = 1; }
    } else if (e.bk === 5) { // PHASE WRAITH
      ctx.globalAlpha = e.ph === 1 ? 0.1 + 0.9 * Math.max(0, e.wait / 0.5) : e.ph === 2 ? 0.1 + 0.9 * (1 - Math.max(0, e.wait / 0.45)) : 1;
      ctx.beginPath();
      ctx.moveTo(0, -r); ctx.lineTo(r * 0.9, -r * 0.1); ctx.lineTo(r * 0.7, r * 0.9); ctx.lineTo(r * 0.35, r * 0.5);
      ctx.lineTo(0, r); ctx.lineTo(-r * 0.35, r * 0.5); ctx.lineTo(-r * 0.7, r * 0.9); ctx.lineTo(-r * 0.9, -r * 0.1);
      ctx.closePath(); ctx.fill();
      disc(-r * 0.3, -r * 0.1, r * 0.13, '#2a0a1c'); disc(r * 0.3, -r * 0.1, r * 0.13, '#2a0a1c');
      ctx.globalAlpha = 1;
    } else if (e.bk === 6) { // BLADE CORE
      if (e.st !== 0) {
        const arms = e.rage ? 4 : 3, L = armLen(e);
        for (let k = 0; k < arms; k++) {
          const ang = e.spin + (k * TAU) / arms, ex = Math.cos(ang) * L, ey = Math.sin(ang) * L;
          ctx.strokeStyle = '#e8ff7a'; ctx.globalAlpha = 0.3; ctx.lineWidth = 22;
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(ex, ey); ctx.stroke();
          ctx.globalAlpha = 0.95; disc(ex, ey, 8, '#e8ff7a'); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4;
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(ex, ey); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = flash ? '#fff' : (e.rage ? RAGE[6] : e.color);
      poly(8, r, e.spin); ctx.fill();
      disc(0, 0, r * 0.6, 'rgba(20,25,0,.85)'); disc(0, 0, r * 0.25, flash ? '#fff' : '#f4ffb0');
    } else if (e.bk === 7) { // AEGIS
      const sa = e.sa === undefined ? Math.PI / 2 : e.sa, c = flash ? '#fff' : (e.rage ? RAGE[7] : e.color);
      ctx.fillStyle = c; poly(6, r * 0.8, 0); ctx.fill();
      disc(0, 0, r * 0.4, 'rgba(5,30,28,.85)'); disc(0, 0, r * 0.18, '#ffffff');
      ctx.strokeStyle = c; ctx.lineCap = 'round';
      ctx.globalAlpha = 0.25; ctx.lineWidth = 20; ctx.beginPath(); ctx.arc(0, 0, r * 1.25, sa - 1.9, sa + 1.9); ctx.stroke();
      ctx.globalAlpha = 0.95; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(0, 0, r * 1.25, sa - 1.9, sa + 1.9); ctx.stroke();
      ctx.globalAlpha = 1;
    } else if (e.bk === 8) { // MINELAYER
      ctx.fillStyle = flash ? '#fff' : (e.rage ? RAGE[8] : e.color);
      poly(10, r, e.t * 0.3); ctx.fill();
      ctx.fillStyle = 'rgba(40,5,5,.85)'; poly(10, r * 0.6, e.t * 0.3); ctx.fill();
      for (let k = 0; k < 5; k++) { const a2 = e.t * 0.8 + (k * TAU) / 5; disc(Math.cos(a2) * r * 0.78, Math.sin(a2) * r * 0.78, 6, '#ffd0d0'); }
      disc(0, 0, r * 0.22, flash ? '#fff' : '#ff9a9a');
    } else if (e.bk === 9) { // PRISM
      ctx.fillStyle = flash ? '#fff' : 'hsl(' + ((e.t * 90) % 360).toFixed(0) + ',80%,65%)';
      ctx.rotate(e.t * 0.5); poly(3, r * 1.1, 0); ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; ctx.stroke();
      ctx.rotate(-e.t * 0.5);
      disc(0, 0, r * 0.25, '#ffffff');
    } else if (e.bk === 10) { // BARRICADE
      ctx.fillStyle = flash ? '#fff' : (e.rage ? RAGE[10] : e.color);
      ctx.fillRect(-r * 1.15, -r * 0.55, r * 2.3, r * 1.1);
      ctx.fillStyle = 'rgba(25,28,35,.85)';
      for (let k = -2; k <= 2; k++) ctx.fillRect(k * r * 0.42 - r * 0.14, -r * 0.4, r * 0.28, r * 0.8);
      disc(0, 0, r * 0.2, '#ffe29a');
    } else if (e.bk === 11) { // MIRROR
      ctx.fillStyle = flash ? '#fff' : '#eef2ff';
      ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r * 0.8, 0); ctx.lineTo(0, r); ctx.lineTo(-r * 0.8, 0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = e.rage ? '#ff9a9a' : '#9aa8ff'; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = 'rgba(120,140,255,.5)';
      ctx.beginPath(); ctx.moveTo(0, -r * 0.7); ctx.lineTo(r * 0.5, 0); ctx.lineTo(0, r * 0.7); ctx.closePath(); ctx.fill();
      disc(0, 0, r * 0.14, '#ffffff');
    } else if (e.bk === FINAL) { // SUPERNOVA
      const pr = r * (1 + 0.05 * Math.sin(e.t * (e.rage ? 9 : 5)));
      ctx.fillStyle = flash ? '#fff' : (e.crit ? '#ff5a3a' : e.rage ? '#ff9a3a' : '#ffd166');
      ctx.beginPath();
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * TAU + e.t * 0.4, rr = k % 2 ? pr * 1.35 : pr, x = Math.cos(a) * rr, y = Math.sin(a) * rr;
        if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath(); ctx.fill();
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, pr * 0.9);
      g.addColorStop(0, '#ffffff'); g.addColorStop(1, 'rgba(255,230,160,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, pr * 0.9, 0, TAU); ctx.fill();
      disc(0, 0, pr * 0.25, '#ffffff');
    }
  }
  function updatePowerups(dt) {
    for (let i = powerups.length - 1; i >= 0; i--) {
      const p = powerups[i];
      p.t += dt;
      p.y += 80 * dt;
      p.baseX = clamp(p.baseX, 26, W - 26);
      if (player.alive) {
        const dx = player.x - p.x, dy = player.y - p.y, d = Math.hypot(dx, dy);
        if (d < (hasSkill('magnet') ? 320 : 120) && d > 1) { p.baseX += (dx / d) * 260 * dt; p.y += (dy / d) * 260 * dt; }
      }
      p.x = p.baseX + Math.sin(p.t * 2.4) * 12;
      if (p.y > H + 30) powerups.splice(i, 1);
    }
  }

  /* ----------------------------- collisions -------------------------- */
  function destroyEnemy(index) {
    const e = enemies[index];
    if (!e) return;
    enemies.splice(index, 1);
    G.kills++;
    comboUp();
    if (e.kind === 'splitter') {
      unlock('splitter');
      for (const side of [-1, 1]) {
        if (enemies.length > 14) break;
        spawnEnemy('scout');
        const m = enemies[enemies.length - 1];
        m.x = clamp(e.x + side * 16, 20, W - 20); m.y = e.y; m.baseX = m.x; m.phase = side; m.hp = m.maxHp = 1; m.fireCd = rand(2.5, 4);
      }
    }
    if (e.kind === 'sniper') unlock('sniper');
    if (e.kind === 'boss') {
      unlock('boss');
      G.bossKills = (G.bossKills || 0) + 1;
      if (G.modeId === 'bossrush' && G.bossKills >= 3) unlock('rush3');
      if (e.bk === FINAL) unlock('nova');
    }
    if (hasSkill('leech') && G.kills % 10 === 0) { player.hp = Math.min(player.maxHp, player.hp + 6); hc.hp = -1; popup(player.x, player.y - 26, '+6 HP', '#7bffb2'); }
    if (hasSkill('arc')) arcQ.push([e.x, e.y]);
    addScore(e.score, e.x, e.y, e.color);
    if (e.kind === 'boss' && e.bk === FINAL) { addScore(5000, e.x, e.y - 40, '#ffd166'); supernova(e); updateHUD(); return; }
    if (e.kind === 'boss') {
      explode(e.x, e.y, '#ff8b9e', 70); explode(e.x, e.y, '#ffd166', 40);
      ring(e.x, e.y, '#ffffff', 520, 0.8);
      G.shake = 24; G.hitstop = 0.14; G.flash = 0.6; lasers.length = 0;
      Sound.tone(90, 0.8, 'sawtooth', 0.1, 30);
      showBanner('SECTOR CLEAR', 'clear');
      if (G.modeId === 'bossrush') { player.hp = Math.min(player.maxHp, player.hp + 25); hc.hp = -1; }
      if (G.modeId !== 'bossrush') {
        dropPowerup(e.x - 30, e.y, 'spread'); dropPowerup(e.x + 30, e.y, 'repair');
        dropPowerup(e.x, e.y + 20, 'shield'); dropPowerup(e.x, e.y - 24, 'bomb');
        if (!player.revenant && Math.random() < 0.3) dropPowerup(e.x + 52, e.y, 'revenant');
      }
      buzz([20, 40, 30]);
    } else {
      explode(e.x, e.y, e.color, e.kind === 'tank' ? 34 : 20);
      G.shake = Math.max(G.shake, e.kind === 'tank' ? 8 : 3);
      Sound.tone(e.kind === 'tank' ? 160 : 420, 0.12, 'square', 0.045, 80);
      if (e.kind === 'tank') { buzz(14); G.hitstop = 0.04; }
      // petite "pitié" : plus de bonus quand on est à court de vie
      const pity = player.hp < player.maxHp * 0.4 ? 1.6 : 1;
      if (G.modeId !== 'bossrush' && Math.random() < (e.kind === 'tank' ? 0.55 : e.kind === 'sniper' ? 0.25 : 0.11) * (hasSkill('scav') ? 2 : 1) * pity * DF().drops) dropPowerup(e.x, e.y);
    }
    updateHUD();
  }
  function dropPowerup(x, y, forced) {
    const pool = ['spread', 'shield', 'rapid', 'bomb', 'squad', 'freeze', 'seek', 'lance', 'recharge', 'double'];
    if (player.hp < 75) pool.push('repair', 'repair');
    const type = forced || (!player.revenant && Math.random() < 0.06 ? 'revenant' : pool[Math.floor(Math.random() * pool.length)]);
    powerups.push({ type, color: PU[type], x, y, baseX: clamp(x, 26, W - 26), r: 13, t: rand(0, 6) });
  }
  function playerHit(dmg) {
    if (!player.alive || G.mode !== 'playing' || player.invuln > 0) return;
    G.waveHit = true;
    if (player.charge < beamNeed()) player.charge = 0;
    if (player.shield > 0) {
      player.shield = 0; player.invuln = 1.0;
      G.shake = Math.max(G.shake, 10);
      ring(player.x, player.y, '#4de2ff', 340, 0.5);
      burst(player.x, player.y, '#4de2ff', 16, 260, 0.4);
      Sound.tone(300, 0.2, 'triangle', 0.07, 650);
      return;
    }
    player.hp = G.modeId === 'onehit' ? 0 : Math.max(0, player.hp - Math.max(1, Math.round(dmg * DF().dmg * (hasSkill('plating') ? 0.75 : 1))));
    player.invuln = 1.3;
    comboReset();
    G.shake = Math.max(G.shake, 14);
    burst(player.x, player.y, '#ff8b9e', 18, 260, 0.5);
    Sound.tone(130, 0.28, 'sawtooth', 0.08, 50);
    buzz(28);
    if (player.hp <= 0 && hasSkill('wind') && !player.revived) {
      player.revived = true;
      player.hp = Math.round(player.maxHp * 0.35);
      player.invuln = 2; player.shield = 4;
      ebullets.length = 0;
      ring(player.x, player.y, '#ff9be0', 600, 0.7); ring(player.x, player.y, '#ffffff', 420, 0.5);
      G.flash = 0.6; G.shake = 12;
      showBanner('SECOND WIND', 'clear');
      Sound.tone(400, 0.4, 'triangle', 0.08, 1200);
      updateHUD();
      return;
    }
    if (player.hp <= 0 && player.revenant) {
      player.revenant = false;
      player.hp = Math.round(player.maxHp * 0.5);
      player.invuln = 2.5; player.shield = 5;
      ebullets.length = 0; lasers.length = 0;
      ring(player.x, player.y, '#d8f0ff', 700, 0.8); ring(player.x, player.y, '#ffffff', 450, 0.5);
      burst(player.x, player.y, '#d8f0ff', 30, 320, 0.7);
      G.flash = 0.7; G.shake = 14;
      showBanner('REVENANT', 'clear');
      Sound.tone(300, 0.6, 'triangle', 0.09, 1500);
      buzz([40, 30, 80]);
      updateHUD();
      return;
    }
    updateHUD();
    if (player.hp <= 0) die();
  }
  function collide() {
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      for (let j = bullets.length - 1; j >= 0; j--) {
        const b = bullets[j], rr = e.r + b.r, dx = e.x - b.x, dy = e.y - b.y;
        if (dx * dx + dy * dy <= rr * rr) {
          if (b.h && b.h.includes(e)) continue;
          const blk = immune(e) || shielded(e, b);
          if (b.pc > 1 && !blk) { b.pc--; (b.h = b.h || []).push(e); } else bullets.splice(j, 1);
          if (!blk) { e.hp -= b.dmg * (e.kind === 'boss' ? 1 - (e.armor || 0) : 1); e.flash = 1; }
          burst(b.x, b.y, blk ? '#ffffff' : e.color, 4, 130, 0.25);
          if (e.hp <= 0) { destroyEnemy(i); break; }
          Sound.tone(340, 0.03, 'square', 0.014, 220);
        }
      }
    }
    if (!player.alive) return;
    for (let i = ebullets.length - 1; i >= 0; i--) {
      const b = ebullets[i], dx = b.x - player.x, dy = b.y - player.y, d2 = dx * dx + dy * dy;
      const rr = b.r + player.r * 0.72;
      if (d2 <= rr * rr) {
        ebullets.splice(i, 1);
        burst(b.x, b.y, b.color, 6, 160, 0.3);
        playerHit(b.dmg);
      } else if (!b.g && G.mode === 'playing') {
        const gr = b.r + player.r + 14;
        if (d2 <= gr * gr) {
          b.g = 1; G.score += 2;
          if (G.combo > 0) G.comboT = Math.min(2.4, G.comboT + 0.25);
          burst(player.x + dx * 0.5, player.y + dy * 0.5, '#ffffff', 2, 70, 0.2);
        }
      }
    }
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i], rr = e.r + player.r * 0.72, dx = e.x - player.x, dy = e.y - player.y;
      if (dx * dx + dy * dy <= rr * rr && !(e.bk === 5 && e.ph !== 0)) {
        playerHit(e.kind === 'boss' ? 35 : 22);
        if (e.kind === 'scout' || e.kind === 'zig' || e.kind === 'dasher') destroyEnemy(i);
        else { if (e.kind !== 'boss' && G.time - (e.ramT || -9) > 0.6) { e.hp -= 5; e.ramT = G.time; e.flash = 1; } if (e.hp <= 0) destroyEnemy(i); }
      }
    }
    for (let i = powerups.length - 1; i >= 0; i--) {
      const p = powerups[i], rr = p.r + player.r + 6, dx = p.x - player.x, dy = p.y - player.y;
      if (dx * dx + dy * dy <= rr * rr) {
        powerups.splice(i, 1);
        ring(player.x, player.y, p.color, 300, 0.45);
        Sound.tone(620, 0.12, 'triangle', 0.05, 980);
        if (p.type === 'spread') { player.spread = Math.max(player.spread, 10); showBanner('SPREAD', 'clear'); }
        else if (p.type === 'rapid') { player.rapid = Math.max(player.rapid, 9); showBanner('RAPID FIRE', 'clear'); }
        else if (p.type === 'shield') { player.shield = 12; showBanner('SHIELD', 'clear'); }
        else if (p.type === 'freeze') { G.freeze = 3.5; showBanner('CHRONO', 'clear'); Sound.tone(900, 0.4, 'sine', 0.06, 200); }
        else if (p.type === 'seek') { player.seek = Math.max(player.seek || 0, 10); showBanner('SEEKER', 'clear'); }
        else if (p.type === 'lance') { player.lance = Math.max(player.lance || 0, 9); showBanner('LANCE', 'clear'); }
        else if (p.type === 'recharge') { player.charge = beamNeed(); player.dashCd = 0; player.pulseCd = 0; showBanner('RECHARGED', 'clear'); }
        else if (p.type === 'double') { G.dbl = Math.max(G.dbl || 0, 15); showBanner('DOUBLE SCORE', 'clear'); }
        else if (p.type === 'revenant') { player.revenant = true; showBanner('REVENANT', 'clear'); }
        else if (p.type === 'squad') { summonSquad(); }
        else if (p.type === 'bomb') { player.bombs = Math.min(hasSkill('arsenal') ? 4 : 3, player.bombs + 1); showBanner('BOMB +1', 'clear'); }
        else { player.hp = Math.min(player.maxHp, player.hp + 35); showBanner('REPAIR', 'clear'); }
        updateHUD();
      }
    }
  }

  /* ------------------------------ update ----------------------------- */
  function update(dt) {
    G.time += dt;
    updateBg(dt);
    if (G.nova) {
      const n = G.nova;
      n.t += dt;
      G.shake = Math.max(G.shake, Math.min(24, n.t * 10));
      if (n.t >= 1.4) {
        n.r = (n.t - 1.4) * 900;
        if (!n.hit && player.alive && n.r >= Math.hypot(player.x - n.x, player.y - n.y)) { n.hit = performance.now(); die(); }
      }
    }
    if (G.mode === 'playing') Sound.music(dt);
    if (G.comboT > 0) { G.comboT -= dt; if (G.comboT <= 0) comboReset(); }
    if (player.alive) {
      updateKeyboard(dt);
      const arena = enemies.find((b) => b.kind === 'boss' && b.st !== 0 && b.y < 260);
      if (arena && G.mode === 'playing') {
        const lim = Math.min(arena.y + arena.r + 26, H - 60);
        if (player.y < lim) player.y += (lim - player.y) * Math.min(1, dt * 12);
      }
      player.tilt += (0 - player.tilt) * Math.min(1, dt * 7);
      player.invuln = Math.max(0, player.invuln - dt);
      player.spread = Math.max(0, player.spread - dt);
      player.rapid = Math.max(0, player.rapid - dt);
      player.seek = Math.max(0, (player.seek || 0) - dt);
      player.lance = Math.max(0, (player.lance || 0) - dt);
      G.freeze = Math.max(0, (G.freeze || 0) - dt);
      G.dbl = Math.max(0, (G.dbl || 0) - dt);
      player.shield = Math.max(0, player.shield - dt);
      player.fireCd -= dt;
      player.dashCd = Math.max(0, player.dashCd - dt);
      player.pulseCd = Math.max(0, player.pulseCd - dt);
      player.warp = Math.max(0, (player.warp || 0) - dt);
      if (player.beamT >= 0) {
        const before = player.beamT;
        player.beamT += dt;
        if (player.beamT >= BEAM.wind) {
          if (before < BEAM.wind) { Sound.tone(70, 0.9, 'sawtooth', 0.1, 40); G.flash = Math.max(G.flash, 0.3); }
          player.beamTick -= dt;
          if (player.beamTick <= 0) { player.beamTick = 0.1; beamHit(); }
          G.shake = Math.max(G.shake, 4);
        }
        if (player.beamT >= BEAM.wind + BEAM.dur) { player.beamT = -1; player.beamUses++; player.charge = 0; }
      } else if (MODES[G.modeId].beam && G.mode === 'playing' && player.charge < beamNeed()) {
        player.charge = Math.min(beamNeed(), player.charge + dt);
        if (player.charge >= beamNeed()) { showBanner('OMEGA BEAM READY', 'clear'); Sound.tone(500, 0.3, 'triangle', 0.06, 1400); }
      }
      if (hasSkill('drone')) {
        drone.x = player.x + Math.sin(G.time * 2.2) * 36;
        drone.y = player.y + 4 + Math.cos(G.time * 2.2) * 12;
        drone.cd -= dt;
        if (G.mode === 'playing' && drone.cd <= 0) {
          drone.cd = 0.32;
          bullets.push({ x: drone.x, y: drone.y - 8, vx: 0, vy: -760, r: 2.6, dmg: 0.7 * SHIP.dmg, life: 2 });
        }
      }
      if (Math.random() < 0.8) {
        particles.push({ kind: 'dot', x: player.x + rand(-3, 3), y: player.y + 10, vx: rand(-12, 12), vy: 130, life: 0.3, maxLife: 0.3, color: SHIP.trail, size: 2.6 });
      }
      if (G.mode === 'playing' && player.fireCd <= 0 && player.beamT < 0) {
        playerShoot();
        player.fireCd = (player.spread > 0 ? 0.15 : 0.125) * (player.rapid > 0 ? 0.62 : 1) / (SHIP.rate * (hasSkill('overdrive') && G.mult >= 3 ? 1.3 : 1));
      }
    }
    updateBullets(dt);
    const fdt = G.freeze > 0 ? 0 : dt;
    updateLasers(fdt);
    updateWings(dt);
    updateEnemies(fdt);
    updatePowerups(dt);
    updateParticles(dt);
    collide();
    while (arcQ.length) { const q = arcQ.shift(); arcZap(q[0], q[1]); }
    updateWave(dt);
    if (G.modeId === 'bossrush' && G.mode === 'playing' && player.alive) {
      // Boss Rush : un bonus aléatoire à intervalles irréguliers et espacés (12 à 26 s)
      G.puTimer -= dt;
      if (G.puTimer <= 0) {
        G.puTimer = rand(12, 26);
        dropPowerup(rand(40, W - 40), -16);
      }
    }
    G.shake *= Math.exp(-7 * dt);
    if (G.shake < 0.15) G.shake = 0;
    G.flash = Math.max(0, G.flash - dt * 2.2);
    updateHUD();
  }

  /* ------------------------------ render ----------------------------- */
  function poly(n, r, rot, sy) {
    ctx.beginPath();
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + (rot || 0), x = Math.cos(a) * r, y = Math.sin(a) * r * (sy || 1);
      if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.closePath();
  }
  function disc(x, y, r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); }

  function drawPlayer() {
    if (!player.alive) return;
    const p = player;
    const blink = p.invuln > 0 && p.shield <= 0 && Math.floor(p.invuln * 14) % 2 === 0;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.tilt);
    ctx.globalAlpha = blink ? 0.4 : 1;
    const f = 13 + Math.random() * 12;
    const fl = ctx.createLinearGradient(0, 8, 0, 10 + f);
    fl.addColorStop(0, SHIP.fl[0]); fl.addColorStop(0.55, SHIP.fl[1]); fl.addColorStop(1, SHIP.fl[2]);
    ctx.fillStyle = fl;
    ctx.beginPath(); ctx.moveTo(-5.5, 8); ctx.lineTo(5.5, 8); ctx.lineTo(0, 10 + f); ctx.closePath(); ctx.fill();
    ctx.shadowColor = p.rapid > 0 ? 'rgba(255,123,213,.9)' : SHIP.col;
    ctx.shadowBlur = 16;
    ctx.fillStyle = SHIP.hull;
    ctx.beginPath();
    SHIP.pts.forEach((q, i) => { if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
    ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = SHIP.cock;
    ctx.beginPath(); ctx.ellipse(0, -6, 3.4, 7, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.beginPath(); ctx.ellipse(-1, -8, 1.1, 2.4, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = SHIP.line; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(-14, 4); ctx.lineTo(-5, 2); ctx.moveTo(14, 4); ctx.lineTo(5, 2); ctx.stroke();
    ctx.restore();
    if (p.revenant) {
      ctx.globalAlpha = 0.3 + 0.15 * Math.sin(G.time * 4); ctx.strokeStyle = PU.revenant; ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.arc(p.x, p.y, 24, 0, TAU); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    if (hasSkill('drone')) {
      ctx.fillStyle = SHIP.hull; ctx.shadowColor = SHIP.col; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.moveTo(drone.x, drone.y - 6); ctx.lineTo(drone.x + 5, drone.y); ctx.lineTo(drone.x, drone.y + 6); ctx.lineTo(drone.x - 5, drone.y);
      ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0;
    }
    if (p.shield > 0) {
      const pulse = 0.55 + 0.35 * Math.sin(G.time * 8), k = Math.min(1, p.shield);
      ctx.globalAlpha = k * pulse; ctx.strokeStyle = '#4de2ff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, 27, 0, TAU); ctx.stroke();
      ctx.globalAlpha = k * 0.14; disc(p.x, p.y, 27, '#4de2ff');
      ctx.globalAlpha = 1;
    }
  }

  function drawEnemies() {
    for (const e of enemies) {
      const flash = e.flash > 0, col = flash ? '#ffffff' : e.color;
      if (e.kind === 'dasher' && e.st === 1) {
        ctx.globalAlpha = 0.25 + 0.2 * Math.sin(e.t * 30);
        ctx.strokeStyle = '#ff9f43'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(e.x, e.y);
        ctx.lineTo(e.x + Math.cos(e.ang) * 700, e.y + Math.sin(e.ang) * 700); ctx.stroke();
      }
      if (e.kind === 'sniper' && e.st === 1) {
        const lock = e.wait <= 0.35;
        ctx.globalAlpha = lock ? 0.85 : 0.3 + 0.2 * Math.sin(e.t * 40);
        ctx.strokeStyle = lock ? '#ffffff' : '#5b9dff'; ctx.lineWidth = lock ? 2 : 1.2;
        ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x + Math.cos(e.ang) * 1400, e.y + Math.sin(e.ang) * 1400); ctx.stroke();
      }
      ctx.globalAlpha = 0.1; disc(e.x, e.y, e.r * 1.45, e.color); ctx.globalAlpha = 1;
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.fillStyle = col;
      if (e.kind === 'scout') {
        ctx.beginPath();
        ctx.moveTo(0, e.r); ctx.lineTo(-e.r * 0.95, -e.r * 0.65); ctx.lineTo(-e.r * 0.3, -e.r * 0.2);
        ctx.lineTo(e.r * 0.3, -e.r * 0.2); ctx.lineTo(e.r * 0.95, -e.r * 0.65);
        ctx.closePath(); ctx.fill();
        disc(0, 2, e.r * 0.26, 'rgba(12,6,20,.8)');
      } else if (e.kind === 'zig') {
        ctx.rotate(e.t * 2.2); poly(4, e.r, 0, 1.05); ctx.fill();
        disc(0, 0, e.r * 0.3, 'rgba(35,25,5,.75)');
      } else if (e.kind === 'gunner') {
        poly(6, e.r, Math.PI / 6); ctx.fill();
        disc(0, 0, e.r * 0.52, 'rgba(5,25,15,.8)');
        const a = Math.atan2(player.y - e.y, player.x - e.x);
        disc(Math.cos(a) * e.r * 0.22, Math.sin(a) * e.r * 0.22, e.r * 0.2, flash ? '#fff' : '#d6ffe8');
      } else if (e.kind === 'dasher') {
        ctx.rotate(e.ang - Math.PI / 2);
        ctx.beginPath(); ctx.moveTo(0, e.r * 1.2); ctx.lineTo(-e.r * 0.85, -e.r * 0.8); ctx.lineTo(0, -e.r * 0.35); ctx.lineTo(e.r * 0.85, -e.r * 0.8);
        ctx.closePath(); ctx.fill();
        disc(0, 0, e.r * 0.2, 'rgba(40,15,0,.85)');
      } else if (e.kind === 'sniper') {
        ctx.rotate(e.st === 1 ? e.ang - Math.PI / 2 : 0);
        ctx.beginPath(); ctx.moveTo(0, e.r * 1.25); ctx.lineTo(-e.r * 0.7, -e.r * 0.2); ctx.lineTo(-e.r * 0.4, -e.r * 0.9);
        ctx.lineTo(0, -e.r * 0.45); ctx.lineTo(e.r * 0.4, -e.r * 0.9); ctx.lineTo(e.r * 0.7, -e.r * 0.2);
        ctx.closePath(); ctx.fill();
        disc(0, 0, e.r * 0.22, e.st === 1 ? '#ffffff' : 'rgba(5,15,40,.85)');
      } else if (e.kind === 'splitter') {
        ctx.rotate(e.t * 1.4); poly(6, e.r, 0); ctx.fill();
        ctx.strokeStyle = 'rgba(30,40,0,.8)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-e.r * 0.6, 0); ctx.lineTo(e.r * 0.6, 0); ctx.stroke();
        disc(-e.r * 0.32, 0, e.r * 0.2, 'rgba(30,40,0,.85)'); disc(e.r * 0.32, 0, e.r * 0.2, 'rgba(30,40,0,.85)');
      } else if (e.kind === 'tank') {
        ctx.rotate(Math.sin(e.t * 0.8) * 0.15); poly(8, e.r, Math.PI / 8); ctx.fill();
        disc(0, 0, e.r * 0.48, 'rgba(20,8,35,.85)');
        disc(0, 0, e.r * 0.22, flash ? '#fff' : '#e6d4ff');
      } else {
        drawBoss(e, flash);
      }
      ctx.restore();
      if (e.kind !== 'boss' && e.hp < e.maxHp && e.maxHp > 2) {
        const w = e.r * 1.6, y = e.y - e.r - 8;
        ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(e.x - w / 2, y, w, 3);
        ctx.fillStyle = e.color; ctx.fillRect(e.x - w / 2, y, w * clamp(e.hp / e.maxHp, 0, 1), 3);
      }
    }
  }

  function drawBullets() {
    ctx.fillStyle = SHIP.halo;
    for (const b of bullets) { ctx.beginPath(); ctx.arc(b.x, b.y, b.r * 2.1, 0, TAU); ctx.fill(); }
    ctx.fillStyle = '#dcfbff';
    for (const b of bullets) { ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.fill(); }
    for (const b of ebullets) {
      const bc = b.fuse !== undefined && b.fuse < 0.8 && Math.floor(b.fuse * 14) % 2 ? '#ffffff' : b.color;
      ctx.globalAlpha = 0.22; disc(b.x, b.y, b.r * 2, bc);
      ctx.globalAlpha = 1; disc(b.x, b.y, b.r, bc);
      disc(b.x - b.r * 0.25, b.y - b.r * 0.25, b.r * 0.35, 'rgba(255,255,255,.75)');
    }
  }

  function drawPowerups() {
    for (const p of powerups) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.t * 1.6);
      ctx.globalAlpha = 0.28; ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.moveTo(0, -p.r); ctx.lineTo(p.r, 0); ctx.lineTo(0, p.r); ctx.lineTo(-p.r, 0); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1; ctx.strokeStyle = p.color; ctx.lineWidth = 2; ctx.stroke();
      ctx.rotate(-p.t * 1.6);
      ctx.strokeStyle = '#f2feff'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
      ctx.beginPath();
      if (p.type === 'repair') { ctx.moveTo(-5, 0); ctx.lineTo(5, 0); ctx.moveTo(0, -5); ctx.lineTo(0, 5); ctx.stroke(); }
      else if (p.type === 'spread') { for (let k = -1; k <= 1; k++) { ctx.moveTo(0, 5); ctx.lineTo(k * 5, -5); } ctx.stroke(); }
      else if (p.type === 'rapid') { ctx.moveTo(-3, 5); ctx.lineTo(-3, -5); ctx.moveTo(3, 5); ctx.lineTo(3, -5); ctx.stroke(); }
      else if (p.type === 'bomb') { ctx.arc(0, 0, 4, 0, TAU); ctx.fillStyle = '#f2feff'; ctx.fill(); }
      else if (p.type === 'freeze') { for (let k = 0; k < 3; k++) { const a2 = (k * Math.PI) / 3; ctx.moveTo(Math.cos(a2) * 6, Math.sin(a2) * 6); ctx.lineTo(-Math.cos(a2) * 6, -Math.sin(a2) * 6); } ctx.stroke(); }
      else if (p.type === 'seek') { ctx.arc(0, 0, 4, 0, TAU); ctx.moveTo(-7, 0); ctx.lineTo(-2, 0); ctx.moveTo(7, 0); ctx.lineTo(2, 0); ctx.moveTo(0, -7); ctx.lineTo(0, -2); ctx.moveTo(0, 7); ctx.lineTo(0, 2); ctx.stroke(); }
      else if (p.type === 'lance') { ctx.moveTo(0, 6); ctx.lineTo(0, -6); ctx.moveTo(-4, -2); ctx.lineTo(0, -6); ctx.lineTo(4, -2); ctx.stroke(); }
      else if (p.type === 'recharge') { ctx.moveTo(2, -6); ctx.lineTo(-3, 1); ctx.lineTo(1, 1); ctx.lineTo(-2, 6); ctx.stroke(); }
      else if (p.type === 'double') { ctx.arc(-3.5, 0, 3, 0, TAU); ctx.moveTo(6.5, 0); ctx.arc(3.5, 0, 3, 0, TAU); ctx.stroke(); }
      else if (p.type === 'revenant') { ctx.moveTo(0, -6); ctx.lineTo(0, 6); ctx.moveTo(-4, -2); ctx.lineTo(4, -2); ctx.stroke(); }
      else if (p.type === 'squad') { ctx.moveTo(-6, 4); ctx.lineTo(-3, -5); ctx.lineTo(0, 4); ctx.moveTo(0, 4); ctx.lineTo(3, -5); ctx.lineTo(6, 4); ctx.stroke(); }
      else { ctx.arc(0, 0, 5, 0, TAU); ctx.stroke(); disc(0, 0, 1.6, '#f2feff'); }
      ctx.restore();
    }
  }

  function drawOverlayHud() {
    const boss = enemies.find((e) => e.kind === 'boss');
    if (boss) {
      const w = Math.min(W * 0.62, 340), x = (W - w) / 2, y = topY, k = clamp(boss.hp / boss.maxHp, 0, 1);
      ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(x, y, w, 7);
      const g = ctx.createLinearGradient(x, y, x + w, y);
      g.addColorStop(0, '#ff4d6d'); g.addColorStop(1, '#ff9f43');
      ctx.fillStyle = g; ctx.fillRect(x, y, w * k, 7);
      ctx.strokeStyle = 'rgba(255,120,140,.5)'; ctx.lineWidth = 1; ctx.strokeRect(x - 0.5, y - 0.5, w + 1, 8);
      ctx.fillStyle = 'rgba(255,190,200,.9)'; ctx.font = '600 10px ui-monospace, Menlo, monospace'; ctx.textAlign = 'center';
      ctx.fillText(boss.name + (boss.rage ? ' · ENRAGED' : '') + (immune(boss) ? ' · INVULNERABLE' : ''), W / 2, y - 7);
      ctx.textAlign = 'left';
    }
    if (G.mode === 'playing' && G.combo > 1) {
      const k = clamp(G.comboT / 2.4, 0, 1), hot = G.mult >= 4;
      ctx.font = '800 22px ui-monospace, Menlo, monospace';
      ctx.fillStyle = hot ? '#ffd166' : '#9dffc4';
      ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 12;
      ctx.fillText('×' + G.mult, 16, leftY);
      ctx.shadowBlur = 0;
      ctx.font = '600 9px ui-monospace, Menlo, monospace';
      ctx.fillStyle = 'rgba(200,240,255,.8)';
      ctx.fillText('COMBO ' + G.combo, 16, leftY + 13);
      ctx.fillStyle = 'rgba(255,255,255,.15)'; ctx.fillRect(16, leftY + 18, 64, 3);
      ctx.fillStyle = hot ? '#ffd166' : '#9dffc4'; ctx.fillRect(16, leftY + 18, 64 * k, 3);
    }
    const t = [['SPREAD', player.spread, 10, PU.spread], ['RAPID', player.rapid, 9, PU.rapid], ['SHIELD', player.shield, 12, PU.shield], ['SQUAD', wings.length && wings[0].state === 'escort' ? wings[0].life : 0, 10, PU.squad], ['SEEKER', player.seek || 0, 10, PU.seek], ['LANCE', player.lance || 0, 9, PU.lance], ['CHRONO', G.freeze || 0, 3.5, PU.freeze], ['SCORE x2', G.dbl || 0, 15, PU.double]];
    let row = 0;
    ctx.font = '600 8px ui-monospace, Menlo, monospace';
    for (const [name, v, max, c] of t) {
      if (v <= 0 || !player.alive) continue;
      const y = H - 100 - row * 14;
      ctx.fillStyle = c; ctx.fillText(name, 16, y);
      ctx.fillStyle = 'rgba(255,255,255,.15)'; ctx.fillRect(58, y - 6, 54, 4);
      ctx.fillStyle = c; ctx.fillRect(58, y - 6, 54 * clamp(v / max, 0, 1), 4);
      row++;
    }
    if (player.revenant && player.alive) { ctx.fillStyle = PU.revenant; ctx.fillText('REVENANT READY', 16, H - 100 - row * 14); }
    if (player.alive && player.hp <= 30 && G.mode === 'playing') {
      ctx.strokeStyle = 'rgba(255,60,90,' + (0.25 + 0.25 * Math.sin(G.time * 8)).toFixed(2) + ')';
      ctx.lineWidth = 10; ctx.strokeRect(0, 0, W, H);
    }
    if (player.warp > 0) { ctx.fillStyle = 'rgba(80,140,255,.09)'; ctx.fillRect(0, 0, W, H); }
    if (G.freeze > 0) { ctx.fillStyle = 'rgba(140,200,255,.13)'; ctx.fillRect(0, 0, W, H); }
    if (G.flash > 0) { ctx.fillStyle = 'rgba(255,255,255,' + Math.min(0.7, G.flash) + ')'; ctx.fillRect(0, 0, W, H); }
  }

  function render() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    drawBg();
    ctx.save();
    if (G.shake > 0.2) ctx.translate(rand(-G.shake, G.shake) * 0.6, rand(-G.shake, G.shake) * 0.6);
    drawPowerups(); drawEnemies(); drawLasers(); drawBullets(); drawBeam(); drawWings(); drawPlayer(); drawParticles();
    ctx.restore();
    drawOverlayHud();
    drawNova();
  }

  /* --------------------------- flow / controls ----------------------- */
  let last = performance.now();

  function buzz(pattern) {
    if (!userActivated) return;
    const n = navigator;
    if (!n || typeof n.vibrate !== 'function') return;
    if (n.userActivation && n.userActivation.hasBeenActive === false) return;
    try { n.vibrate(pattern); } catch (err) { /* ignore */ }
  }
  function startGame() {
    Sound.ensure();
    bullets.length = ebullets.length = enemies.length = powerups.length = particles.length = texts.length = 0;
    lasers.length = 0; wings.length = 0;
    Object.assign(player, { x: W / 2, y: H * 0.8, maxHp: SHIP.hp, hp: SHIP.hp, fireCd: 0, invuln: 0, spread: 0, rapid: 0, shield: 0, bombs: hasSkill('arsenal') ? 2 : 1, tilt: 0, alive: true, dashCd: 0, pulseCd: 0, face: 0, warp: 0, revived: false, charge: 0, beamT: -1, beamUses: 0, beamTick: 0, revenant: false, seek: 0, lance: 0 });
    Object.assign(G, {
      mode: 'playing', score: 0, time: 0, shake: 0, wave: 0, waveActive: false, wavePause: 1.3, remaining: 0,
      bossWave: false, spawnTimer: 0, nova: null, combo: 0, comboT: 0, mult: 1, maxCombo: 0, kills: 0, slow: 1, hitstop: 0, flash: 0, bs: 1,
      freeze: 0, dbl: 0, waveHit: false, perfects: 0, bossKills: 0, puTimer: rand(8, 16)
    });
    if (!store.get('nebula.seen')) {
      store.set('nebula.seen', '1');
      setTimeout(() => { if (G.mode === 'playing' && G.wave <= 1) showBanner('DRAG TO FLY · AUTOFIRE'); }, 1700);
    }
    { const qw = new URLSearchParams(location.search).get('wave'); if (qw) G.wave = Math.max(0, (parseInt(qw, 10) || 1) - 1); }
    Sound.bt = 0; Sound.beat = 0;
    hc.score = ''; hc.best = ''; hc.hp = -1; hc.bomb = -1; hc.dash = -1; hc.pulse = -1; hc.dtxt = null; hc.ptxt = null; hc.beam = -1; hc.btxt = null; hc.blv = null;
    updateHUD();
    el.wave.textContent = 'WAVE 1';
    hideOverlays(); setHud(true);
    showBanner('READY');
    last = performance.now();
  }
  function die() {
    wings.length = 0;
    player.alive = false; player.hp = 0;
    explode(player.x, player.y, '#aef4ff', 44); explode(player.x, player.y, '#ff8b9e', 26);
    ring(player.x, player.y, '#ffffff', 420, 0.7);
    G.shake = 22; G.mode = 'dying'; G.slow = 0.35;
    comboReset();
    Sound.tone(90, 0.7, 'sawtooth', 0.11, 30);
    buzz([40, 60, 80]);
    updateHUD();
    setTimeout(endGame, 900);
  }
  function endGame() {
    if (G.mode !== 'dying') return;
    G.mode = 'over'; G.slow = 1;
    const isRecord = G.score > G.best;
    if (isRecord) { G.best = G.score; store.set(bestKey(), String(G.best)); }
    el.record.classList.toggle('hidden', !isRecord);
    el.finalScore.textContent = fmt(G.score);
    el.finalBest.textContent = fmt(G.best);
    const rank = G.score < 500 ? 'ROOKIE' : G.score < 2000 ? 'PILOT' : G.score < 5000 ? 'ACE' : G.score < 10000 ? 'COMMANDER' : 'LEGEND';
    el.extra.textContent = (G.nova ? 'THE END · ' : '') + MODES[G.modeId].name + ' · ' + DF().name + ' · ' + rank + ' · WAVE ' + G.wave + ' · ' + G.kills + ' KILLS · COMBO ×' + G.maxCombo + (G.perfects ? ' · ' + G.perfects + ' PERFECT' : '');
    hc.best = '';
    updateHUD(); setHud(false);
    el.over.classList.remove('hidden');
  }
  function pauseGame() {
    if (G.mode !== 'playing') return;
    G.mode = 'paused'; dragId = null; prev.clear();
    el.pause.classList.remove('hidden');
  }
  function resumeGame() {
    if (G.mode !== 'paused') return;
    G.mode = 'playing';
    el.pause.classList.add('hidden');
    Sound.ensure(); last = performance.now();
  }
  function togglePause() { if (!$('overlay-menu').classList.contains('hidden')) return; if (G.mode === 'playing') pauseGame(); else if (G.mode === 'paused') resumeGame(); }
  function updateMuteLabel() { el.mute.textContent = Sound.on ? '♪' : '✕'; el.mute.style.opacity = Sound.on ? '1' : '0.55'; }
  const activate = () => { userActivated = true; };
  for (const [id, fn] of [['btn-start', startGame], ['btn-restart', startGame], ['btn-resume', resumeGame]]) {
    $(id).addEventListener('click', activate);
    $(id).addEventListener('click', fn);
  }
  function shipStatsHTML() {
    const rows = [['HULL', SHIP.hp / 20], ['SPEED', SHIP.speed * 5], ['FIRE RATE', SHIP.rate * 5], ['POWER', SHIP.dmg * 5], ['DASH', (3 / SHIP.dashCd) * 5], ['PULSE', (9 / SHIP.pulseCd) * 5]];
    return '<div class="sp-title">' + SHIP.name + ' <i>' + SHIP.tag + '</i></div>' + rows.map((r) => {
      const v = clamp(Math.round(r[1]), 0, 10);
      return '<div class="srow"><span>' + r[0] + '</span><div class="bar"><div style="width:' + v * 10 + '%"></div></div><b>' + v + '</b></div>';
    }).join('');
  }
  function renderSkins() {
    $('menu-grid').className = 'cards c3';
    $('menu-stats').innerHTML = shipStatsHTML();
    $('menu-grid').innerHTML = SKINS.map((k, i) => '<button class="card skin' + (i === skinIdx ? ' on' : '') + (skinOpen(k) ? '' : ' lock') + '" data-skin="' + i + '">'
      + '<svg viewBox="-26 -26 52 52" width="42" height="42"><polygon points="' + k.pts.map((q) => q.join(',')).join(' ') + '" fill="' + k.hull + '" stroke="' + k.line + '" stroke-width="1.5"/></svg>'
      + '<b>' + k.name + '</b><i>' + (!skinOpen(k) ? 'NEED ' + skinNeed(k) + ' ★' : i === skinIdx ? 'EQUIPPED' : k.tag) + '</i></button>').join('');
    $('menu-grid').querySelectorAll('[data-skin]').forEach((c) => c.addEventListener('click', () => {
      const want = SKINS[+c.dataset.skin];
      if (!skinOpen(want)) { $('menu-tag').textContent = want.name + ' unlocks at ' + skinNeed(want) + ' trophies (you have ' + got.length + ').'; Sound.tone(150, 0.12, 'square', 0.04, 100); return; }
      skinIdx = +c.dataset.skin; SHIP = SKINS[skinIdx];
      if (G.mode === 'paused' && player.alive) {
        const f = player.hp / player.maxHp;
        player.maxHp = SHIP.hp; player.hp = Math.max(1, Math.round(f * SHIP.hp));
        player.dashCd = Math.min(player.dashCd, SHIP.dashCd); player.pulseCd = Math.min(player.pulseCd, SHIP.pulseCd);
        hc.hp = -1; updateHUD();
      }
      store.set('nebula.skin', SHIP.id);
      Sound.tone(700, 0.08, 'triangle', 0.04, 1000);
      renderSkins();
    }));
  }
  function renderSkills() {
    $('menu-grid').className = 'cards c3';
    $('menu-stats').innerHTML = '<div class="sp-title">LOADOUT <i>' + eq.length + '/3 EQUIPPED</i></div>' + (eq.length
      ? eq.map((id) => { const k = SKILLS.find((x) => x.id === id); return '<div class="srow sk"><span>' + k.name + '</span><em>' + k.desc + '</em></div>'; }).join('')
      : '<div class="srow sk"><em>Nothing equipped</em></div>');
    $('menu-grid').innerHTML = SKILLS.map((k) => '<button class="card skin' + (eq.includes(k.id) ? ' on' : '') + (skillOpen(k) ? '' : ' lock') + '" data-sk="' + k.id + '"><span>' + k.icon + '</span><b>' + k.name + '</b><i>' + (!skillOpen(k) ? 'NEED ' + skillNeed(k) + ' ★' : eq.includes(k.id) ? 'EQUIPPED' : 'TAP TO EQUIP') + '</i></button>').join('');
    $('menu-grid').querySelectorAll('[data-sk]').forEach((c) => c.addEventListener('click', () => {
      const id = c.dataset.sk, at = eq.indexOf(id), sk = SKILLS.find((x) => x.id === id);
      if (!skillOpen(sk)) { $('menu-tag').textContent = sk.name + ' unlocks at ' + skillNeed(sk) + ' trophies (you have ' + got.length + ').'; Sound.tone(150, 0.12, 'square', 0.04, 100); return; }
      if (at >= 0) eq.splice(at, 1); else { eq.push(id); if (eq.length > 3) eq.shift(); }
      store.set('nebula.skills', JSON.stringify(eq));
      Sound.tone(700, 0.08, 'triangle', 0.04, 1000);
      renderSkills();
    }));
  }
  function updateModeUI() {
    document.querySelectorAll('.chip.mode').forEach((c) => { c.textContent = 'MODE · ' + MODES[G.modeId].name; });
    document.querySelectorAll('.chip.diff').forEach((c) => { c.textContent = 'LEVEL · ' + DF().name; });
    el.beam.style.display = '';
    document.body.dataset.beam = MODES[G.modeId].beam ? '1' : '0';
  }
  function setMode(id) {
    if (!MODES[id]) return;
    G.modeId = id; G.best = bestOf(id);
    store.set('nebula.mode', id);
    hc.best = '';
    updateModeUI(); updateHUD();
  }
  function renderModes() {
    $('menu-grid').className = 'cards c3';
    const m = MODES[G.modeId];
    $('menu-stats').innerHTML = '<div class="sp-title">' + m.name + ' <i>BEST ' + fmt(bestOf(G.modeId)) + '</i></div><div class="srow sk"><em>' + m.desc + '</em></div>';
    $('menu-grid').innerHTML = Object.keys(MODES).map((id) => '<button class="card skin' + (id === G.modeId ? ' on' : '') + '" data-mode="' + id + '"><span>' + MODES[id].icon + '</span><b>' + MODES[id].name + '</b><i>' + (id === G.modeId ? 'SELECTED' : 'TAP') + '</i></button>').join('');
    $('menu-grid').querySelectorAll('[data-mode]').forEach((c) => c.addEventListener('click', () => {
      setMode(c.dataset.mode);
      Sound.tone(700, 0.08, 'triangle', 0.04, 1000);
      renderModes();
    }));
  }
  function renderTrophies() {
    $('menu-grid').className = 'cards c3';
    const info = (t) => '<div class="sp-title">TROPHIES <i>' + got.length + '/' + TROPHIES.length + '</i></div><div class="srow sk"><em>' + (t ? t.name + ' — ' + t.desc : 'Tap a trophy to see how to earn it.') + '</em></div>';
    $('menu-stats').innerHTML = info(null);
    $('menu-grid').innerHTML = TROPHIES.map((t) => '<button class="card skin' + (got.includes(t.id) ? ' on' : ' lock') + '" data-tr="' + t.id + '"><span>' + t.icon + '</span><b>' + t.name + '</b><i>' + (got.includes(t.id) ? 'UNLOCKED' : 'LOCKED') + '</i></button>').join('');
    $('menu-grid').querySelectorAll('[data-tr]').forEach((c) => c.addEventListener('click', () => {
      $('menu-stats').innerHTML = info(TROPHIES.find((x) => x.id === c.dataset.tr));
    }));
  }
  function renderRedeem() {
    $('menu-grid').className = 'redeem';
    $('menu-stats').innerHTML = '<div class="sp-title">REDEEM CODE ' + (allOpen ? '<i>ACTIVE</i>' : '') + '</div><div class="srow sk"><em>Enter a code to unlock content. You have ' + got.length + '/' + TROPHIES.length + ' trophies.</em></div>';
    $('menu-grid').innerHTML = '<input id="code-in" type="text" inputmode="numeric" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="16" placeholder="CODE"><button class="cta" id="code-ok">REDEEM</button>';
    const go = () => {
      const v = ($('code-in').value || '').trim();
      if (!v) return;
      if (v === REDEEM_CODE) {
        if (allOpen) { $('menu-tag').textContent = 'Code already active.'; return; }
        allOpen = true; store.set('nebula.all', '1');
        $('menu-tag').textContent = 'CODE ACCEPTED · all ships and skills unlocked!';
        Sound.tone(600, 0.3, 'triangle', 0.07, 1600);
        renderRedeem();
        $('menu-tag').textContent = 'CODE ACCEPTED · all ships and skills unlocked!';
      } else { $('menu-tag').textContent = 'Invalid code.'; Sound.tone(150, 0.15, 'square', 0.05, 90); }
    };
    $('code-ok').addEventListener('click', go);
    $('code-in').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  }
  function setDiff(id) {
    if (!DIFFS[id]) return;
    diffId = id; store.set('nebula.diff', id);
    G.best = bestOf(G.modeId); hc.best = '';
    updateModeUI(); updateHUD();
  }
  function renderDiff() {
    $('menu-grid').className = 'cards c3';
    const d = DF();
    $('menu-stats').innerHTML = '<div class="sp-title">' + d.name + ' <i>BEST ' + fmt(bestOf(G.modeId)) + '</i></div><div class="srow sk"><em>' + d.desc + '</em></div>';
    $('menu-grid').innerHTML = Object.keys(DIFFS).map((id) => '<button class="card skin' + (id === diffId ? ' on' : '') + '" data-diff="' + id + '"><span>' + DIFFS[id].icon + '</span><b>' + DIFFS[id].name + '</b><i>' + (id === diffId ? 'SELECTED' : 'TAP') + '</i></button>').join('');
    $('menu-grid').querySelectorAll('[data-diff]').forEach((c) => c.addEventListener('click', () => {
      setDiff(c.dataset.diff);
      Sound.tone(700, 0.08, 'triangle', 0.04, 1000);
      renderDiff();
    }));
  }
  let menuFrom = null;
  document.querySelectorAll('[data-menu]').forEach((b) => b.addEventListener('click', () => {
    const kind = b.dataset.menu;
    $('menu-title').textContent = kind.toUpperCase();
    $('menu-tag').textContent = kind === 'skins' ? 'Tap a ship to equip it.' : kind === 'modes' ? 'Pick a game mode. It applies to your next run.' : kind === 'trophies' ? 'Complete goals to unlock trophies.' : kind === 'redeem' ? 'Type your code and press REDEEM.' : kind === 'difficulty' ? 'Applies to your next run. Records are kept per level.' : 'Equip up to 3 skills.';
    if (kind === 'skins') renderSkins(); else if (kind === 'modes') renderModes(); else if (kind === 'trophies') renderTrophies(); else if (kind === 'redeem') renderRedeem(); else if (kind === 'difficulty') renderDiff(); else renderSkills();
    menuFrom = b.closest('.overlay');
    if (menuFrom) menuFrom.classList.add('hidden');
    $('overlay-menu').classList.remove('hidden');
  }));
  $('btn-menu-back').addEventListener('click', () => {
    $('overlay-menu').classList.add('hidden');
    (menuFrom || el.start).classList.remove('hidden');
  });
  function quitRun() {
    if (G.score > G.best) { G.best = G.score; store.set(bestKey(), String(G.best)); }
    bullets.length = ebullets.length = enemies.length = powerups.length = particles.length = texts.length = 0;
    lasers.length = 0; wings.length = 0;
    Object.assign(player, { alive: false, beamT: -1, charge: 0, beamUses: 0 });
    Object.assign(G, { mode: 'start', slow: 1, nova: null, hitstop: 0, flash: 0, shake: 0 });
    dragId = null; prev.clear();
    el.banner.className = '';
    hideOverlays();
    setHud(false);
    el.start.classList.remove('hidden');
    player.x = W / 2; player.y = H * 0.8;
    hc.best = ''; updateHUD();
  }
  let quitArm = 0;
  $('btn-quit').addEventListener('click', () => {
    const b = $('btn-quit');
    if (!quitArm) {
      b.textContent = 'TAP AGAIN TO QUIT';
      quitArm = setTimeout(() => { quitArm = 0; b.textContent = 'MENU'; }, 2500);
      return;
    }
    clearTimeout(quitArm); quitArm = 0; b.textContent = 'MENU';
    quitRun();
  });
  el.pauseBtn.addEventListener('click', togglePause);
  el.dash.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); userActivated = true; useDash(); });
  el.pulse.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); userActivated = true; usePulse(); });
  el.beam.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); userActivated = true; useBeam(); });
  el.bomb.addEventListener('click', (e) => { e.stopPropagation(); useBomb(); });
  el.mute.addEventListener('click', () => {
    Sound.on = !Sound.on;
    store.set('nebula.mute', Sound.on ? '0' : '1');
    updateMuteLabel();
    if (Sound.on) { Sound.ensure(); Sound.tone(660, 0.08, 'triangle', 0.05, 880); }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && G.mode === 'playing') pauseGame(); });
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  /* ------------------------------- loop ------------------------------ */
  function frame(now) {
    requestAnimationFrame(frame);
    const raw = Math.min(0.045, Math.max(0, (now - last) / 1000));
    last = now;
    let dt = raw * G.slow;
    if (G.hitstop > 0) { G.hitstop -= raw; dt = 0; }
    if (G.mode === 'playing' || G.mode === 'dying') update(dt);
    else {
      updateBg(raw * (G.mode === 'paused' ? 0 : 0.45));
      updateParticles(raw);
    }
    render();
  }

  fit();
  setHud(false);
  updateMuteLabel();
  { const sm = store.get('nebula.mode'); if (MODES[sm]) G.modeId = sm; G.best = bestOf(G.modeId); }
  updateModeUI();
  updateHUD();
  requestAnimationFrame(frame);
})();
