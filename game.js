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

  const SET = { music: 1, haptics: 1, shake: 1, voice: 1 };
  try { Object.assign(SET, JSON.parse(store.get('nebula.set') || '{}')); } catch (err) { /* défauts */ }
  const ST = { runs: 0, kills: 0, time: 0 };
  try { Object.assign(ST, JSON.parse(store.get('nebula.stats') || '{}')); } catch (err) { /* défauts */ }
  // Basses par secteur (une gamme différente toutes les 4 vagues)
  const MUS = [[55, 55, 65.4, 49], [49, 49, 58.3, 43.7], [58.3, 58.3, 69.3, 51.9], [61.7, 55, 61.7, 46.2], [51.9, 51.9, 61.7, 46.2], [65.4, 58.3, 65.4, 49], [46.2, 46.2, 55, 41.2], [55, 65.4, 73.4, 49]];
  /* ------------------------------ audio ------------------------------ */
  const Sound = {
    ac: null, bt: 0, beat: 0, on: store.get('nebula.mute') !== '1',
    ensure() {
      if (!this.ac) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) this.ac = new AC(); }
      if (this.ac && this.ac.state === 'suspended') this.ac.resume().catch(() => {});
      return this.ac;
    },
    tone(freq, dur, type, vol, slide, delay) {
      if (!this.on || !this.ac) return;
      const ac = this.ac, t = ac.currentTime + (delay || 0), o = ac.createOscillator(), g = ac.createGain();
      o.type = type || 'square';
      o.frequency.setValueAtTime(Math.max(20, freq), t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.001, vol || 0.04), t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(ac.destination);
      o.start(t); o.stop(t + dur + 0.03);
    },
    // bruit filtré : explosions, souffles, grondements
    noise(dur, vol, f0, f1) {
      if (!this.on || !this.ac) return;
      const now = performance.now();
      if (dur < 0.5 && now - (this.nt || 0) < 30) return;
      this.nt = now;
      const ac = this.ac, t = ac.currentTime, n = Math.max(1, Math.floor(ac.sampleRate * dur));
      const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
      src.buffer = buf; f.type = 'lowpass';
      f.frequency.setValueAtTime(Math.max(40, f0), t);
      f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f); f.connect(g); g.connect(ac.destination);
      src.start(t);
    },
    // souffle filtré programmable (type de filtre, fréquences, attaque, départ différé)
    hiss(dur, vol, type, f0, f1, delay, attack) {
      const ac = this.ac, t = ac.currentTime + (delay || 0), n = Math.floor(ac.sampleRate * dur);
      const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
      let last = 0; // bruit brun + blanc : plus grave et plus « matière » qu'un bruit blanc seul
      for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; last = (last + 0.04 * w) / 1.04; d[i] = last * 3 + w * 0.3; }
      const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
      src.buffer = buf; f.type = type;
      f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + (attack || 0.005));
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f); f.connect(g); g.connect(ac.destination); src.start(t);
    },
    // explosion : claquement sec, corps grondant, coup sourd
    boom(size) {
      if (!this.on || !this.ac) return;
      const now = performance.now();
      if (size < 1 && now - (this.bt2 || 0) < 45) return;
      this.bt2 = now;
      const k = Math.min(1.8, Math.max(0.35, size)), v = 0.9 + Math.random() * 0.25;
      this.hiss(0.07, 0.12 * k, 'highpass', 2500 * v, 1200);
      this.hiss(0.25 + 0.45 * k, 0.16 * k, 'lowpass', 1800 * v, 70);
      this.tone(110 * v, 0.18 + 0.25 * k, 'sine', 0.12 * k, 32);
    },
    // OMEGA BEAM : montée en charge, détonation, puis flux soutenu
    beam(wind, dur) {
      if (!this.on || !this.ac) return;
      this.tone(180, wind, 'sine', 0.07, 1600); this.tone(90, wind, 'sawtooth', 0.04, 800);
      this.hiss(wind, 0.1, 'bandpass', 300, 5000, 0, wind * 0.9);
      this.hiss(0.6, 0.3, 'lowpass', 3000, 80, wind); this.tone(80, 0.7, 'sine', 0.2, 28, wind);
      this.hiss(dur + 0.25, 0.22, 'lowpass', 1400, 500, wind, 0.06);
      this.hiss(dur, 0.06, 'bandpass', 3500, 2200, wind, 0.05);
      this.tone(55, dur, 'sawtooth', 0.07, 48, wind); this.tone(56.5, dur, 'sawtooth', 0.07, 50, wind);
    },
    arp(notes, step, type, vol) { notes.forEach((f, i) => this.tone(f, step * 1.7, type, vol, null, i * step)); },
    gameOver() { this.arp([392, 330, 262, 196, 147], 0.16, 'sawtooth', 0.05); this.noise(1.2, 0.18, 1800, 60); },
    music(dt) {
      if (!this.on || !this.ac || !SET.music) return;
      this.bt -= dt;
      if (this.bt > 0) return;
      this.bt = Math.max(0.24, 0.46 - G.wave * 0.012 - (G.bossWave ? 0.08 : 0));
      const sec = Math.floor(Math.max(0, G.wave - 1) / 4) % MUS.length;
      const n = MUS[sec][this.beat++ % 4] * (G.bossWave ? 1.19 : 1);
      this.tone(n, 0.2, sec % 2 ? 'square' : 'sawtooth', sec % 2 ? 0.02 : 0.028, n * 0.8);
      if (this.beat % 2 === 0) this.tone(2200, 0.03, 'square', 0.006);
      // l'arpège s'ajoute à partir de la vague 5 et monte avec le combo
      if (G.wave >= 5) this.tone(n * (G.mult >= 4 ? 8 : 4) * [1, 1.5, 1.25, 2][this.beat % 4], 0.09, 'triangle', 0.012);
    }
  };

  // Voix robotique (synthèse vocale du navigateur, si disponible)
  const Voice = {
    ok: typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined', last: 0,
    say(text, pitch, rate) {
      if (!this.ok || !Sound.on || !SET.voice) return;
      const now = performance.now();
      if (now - this.last < 350) return;
      this.last = now;
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.pitch = pitch || 0.5; u.rate = rate || 0.9; u.volume = 0.9; u.lang = 'en-US';
        speechSynthesis.speak(u);
      } catch (err) { /* pas de voix */ }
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
      pts: [[0, -20], [7, -8], [18, -2], [14, 8], [5, 6], [0, 12], [-5, 6], [-14, 8], [-18, -2], [-7, -8]] },
    { id: 'tempest', name: 'TEMPEST', tag: 'TRIPLE SHOT', fan: true, hp: 95, speed: 1.05, rate: 0.95, dmg: 0.75, dashCd: 3, pulseCd: 9,
      col: 'rgba(255,82,82,.85)', line: '#ff5252', hull: '#ffe9e9', cock: '#d91e1e', halo: 'rgba(255,82,82,.28)', trail: '#ff8a80',
      fl: ['rgba(255,200,190,.9)', 'rgba(255,90,80,.45)', 'rgba(255,40,40,0)'],
      pts: [[0, -22], [5, -8], [9, -15], [11, 0], [21, 9], [6, 7], [0, 12], [-6, 7], [-21, 9], [-11, 0], [-9, -15], [-5, -8]] },
    { id: 'oracle', name: 'ORACLE', tag: 'HOMING', home: true, hp: 85, speed: 1, rate: 0.75, dmg: 0.9, dashCd: 2.8, pulseCd: 8,
      col: 'rgba(64,255,200,.85)', line: '#40ffc8', hull: '#e6fff7', cock: '#00b884', halo: 'rgba(64,255,200,.28)', trail: '#8affdb',
      fl: ['rgba(200,255,235,.9)', 'rgba(60,230,180,.45)', 'rgba(20,200,150,0)'],
      pts: [[0, -19], [10, -10], [17, 4], [10, 12], [8, 2], [0, 9], [-8, 2], [-10, 12], [-17, 4], [-10, -10]] }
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
  // Niveaux de difficulté. NORMAL = la difficulté d'origine du jeu. PRISM ne dépasse pas NORMAL.
  const DIFFS = {
    easy:   { name: 'EASY',   icon: '☆', hp: 0.65, boss: 0.55, spd: 0.82, dmg: 0.7,  beam: 0.7,  rate: 0.75, pull: 0.8, shield: 1.15, drops: 1.4,  desc: 'Weaker enemies and bosses, slower and softer bullets, narrow AEGIS shield, faster OMEGA charge.' },
    normal: { name: 'NORMAL', icon: '★', hp: 1,    boss: 1,    spd: 1,    dmg: 1,    beam: 1,    rate: 1,    pull: 1.3, shield: 1.9,  drops: 1,    desc: 'The original difficulty. Full-strength bosses and the wide AEGIS shield.' },
    hard:   { name: 'HARD',   icon: '✪', hp: 1.3,  boss: 1.35, spd: 1.15, dmg: 1.25, beam: 1.2,  rate: 1.15, pull: 2, shield: 2.2,  drops: 0.8,  desc: 'Tougher enemies and bosses, faster and harsher bullets, fewer bonuses. Good luck.' }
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
  const SKIN_NEED = { vanguard: 0, nova: 1, comet: 2, phantom: 3, echo: 5, solaris: 6, viper: 8, titan: 10, tempest: 7, oracle: 9 };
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
    Sound.arp([784, 988, 1175, 1568], 0.08, 'triangle', 0.05);
  }
  const SPEC = {
    scout:  { r: 14, hp: 2,  score: 12,  color: '#ff5bb0' },
    zig:    { r: 15, hp: 2,  score: 18,  color: '#ffd166' },
    gunner: { r: 18, hp: 4,  score: 30,  color: '#7bffb2' },
    dasher: { r: 14, hp: 3,  score: 28,  color: '#ff9f43' },
    tank:   { r: 24, hp: 10, score: 60,  color: '#b98cff' },
    sniper: { r: 16, hp: 3,  score: 45,  color: '#5b9dff' },
    splitter: { r: 21, hp: 5, score: 40, color: '#e8ff5a' },
    bomber: { r: 20, hp: 6,  score: 50,  color: '#ff6b4a' },
    kamikaze: { r: 13, hp: 2, score: 35, color: '#ff2d55' },
    spinner: { r: 18, hp: 7, score: 65,  color: '#3ee6d0' },
    healer: { r: 17, hp: 6,  score: 70,  color: '#6dff6d' },
    boss:   { r: 54, hp: 100, score: 400, color: '#ff4757' }
  };
  const PU = {
    spread: '#ffd166', shield: '#4de2ff', repair: '#7bffb2', rapid: '#ff7bd5', bomb: '#ff9f43', squad: '#b0ff6b', revenant: '#d8f0ff',
    freeze: '#8fd3ff', seek: '#ff7b7b', lance: '#ffe14d', recharge: '#4dffb8', double: '#ffc933',
    orbit: '#7df9ff', mini: '#ffb3ec', storm: '#b388ff', ghost: '#c3b6ff'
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
    { name: 'VORTEX', color: '#35d0ff', hp: 420, per: 46, armor: 0 },
    { name: 'METEOR KING', color: '#c98a5a', hp: 480, per: 52, armor: 0.2 },
    { name: 'HYDRA', color: '#59e36b', hp: 500, per: 52, armor: 0.1 },
    { name: 'STORM HAWK', color: '#ffe14d', hp: 440, per: 48, armor: 0 },
    { name: 'PULSAR', color: '#ff6ee7', hp: 430, per: 46, armor: 0 },
    { name: 'SCORPION', color: '#ff8c32', hp: 460, per: 50, armor: 0.15 },
    { name: 'FROST QUEEN', color: '#a8e6ff', hp: 470, per: 50, armor: 0.1 },
    { name: 'WARLORD', color: '#d9455f', hp: 540, per: 55, armor: 0.2 },
    { name: 'NECROMANCER', color: '#9d7bff', hp: 500, per: 50, armor: 0.1 },
    { name: 'TWIN STAR', color: '#ffcf8a', hp: 520, per: 52, armor: 0.1 },
    { name: 'TYPHOON', color: '#4fe0c0', hp: 540, per: 52, armor: 0.15 },
    { name: 'OVERLORD', color: '#ff4040', hp: 620, per: 56, armor: 0.2 },
    { name: 'SUPERNOVA', color: '#ffd166', hp: 1200, per: 60, armor: 0.1 }
  ];
  const RAGE = ['#ff2d4d', '#3dff8a', '#9b6bff', '#ff7a1a', '#e07aff', '#ff9fd0', '#eaff7a', '#c8fff6', '#ff3b3b', '#ffffff', '#ffcf5a', '#ffffff', '#b8f0ff', '#ff8a4a', '#c8ff5a', '#ffffff', '#ffc2f5', '#ffd23a', '#ffffff', '#ff3355', '#d0b8ff', '#ffe0b0', '#a0fff0', '#ffffff', '#ff9a3a'];
  const FINAL = BOSSES.length - 1; // SUPERNOVA : toujours le dernier
  const SECTORS = ['NEBULA GATE', 'CRIMSON DRIFT', 'VOID REACH', 'STARFORGE', 'EVENT HORIZON', 'DEAD SUN', 'ION STORM', 'THE ABYSS'];
  const PUNAME = { spread: 'SPREAD', shield: 'SHIELD', repair: 'REPAIR', rapid: 'RAPID', bomb: 'BOMB', squad: 'SQUAD', revenant: 'REVENANT', freeze: 'CHRONO', seek: 'SEEKER', lance: 'LANCE', recharge: 'RECHARGE', double: 'SCORE x2', orbit: 'ORBIT', mini: 'MINI', storm: 'STORM', ghost: 'GHOST' };
  const lasers = [];
  const wings = [];
  const arcQ = [];
  let stars = [], blobs = [], planets = [], bgHue = 205;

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
    planets = [];
    for (let i = 0; i < 2; i++) planets.push({ x: rand(0.15, 0.85) * W, y: rand(-0.2, 0.8) * H, r: Math.min(W, H) * rand(0.16, 0.3), h: i * 140 + 30, v: rand(6, 10), ring: Math.random() < 0.6 });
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
    const th = (205 + Math.floor(Math.max(0, G.wave - 1) / 4) * 55) % 360;
    bgHue = (bgHue + (((th - bgHue + 540) % 360) - 180) * Math.min(1, dt * 0.6) + 360) % 360;
    for (const p of planets) {
      p.y += p.v * dt;
      if (p.y - p.r * 1.8 > H) { p.y = -p.r * 1.8; p.x = rand(0.15, 0.85) * W; p.ring = Math.random() < 0.6; }
    }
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
    const hue = bgHue;
    for (const b of blobs) {
      const h = (hue + b.h) % 360;
      const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
      g.addColorStop(0, 'hsla(' + h + ',85%,55%,0.13)');
      g.addColorStop(1, 'hsla(' + h + ',85%,55%,0)');
      ctx.fillStyle = g;
      ctx.fillRect(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
    }
    for (const p of planets) {
      const h = (hue + p.h) % 360;
      const g = ctx.createRadialGradient(p.x - p.r * 0.35, p.y - p.r * 0.35, p.r * 0.1, p.x, p.y, p.r);
      g.addColorStop(0, 'hsla(' + h + ',60%,62%,.5)'); g.addColorStop(1, 'hsla(' + h + ',70%,14%,.5)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.fill();
      if (p.ring) {
        ctx.strokeStyle = 'hsla(' + h + ',50%,72%,.28)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, p.r * 1.6, p.r * 0.35, -0.35, 0, TAU); ctx.stroke();
      }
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
  function hideOverlays() { el.start.classList.add('hidden'); el.over.classList.add('hidden'); el.pause.classList.add('hidden'); $('overlay-menu').classList.add('hidden'); }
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
    if (player.chill > 0) { dx *= 0.45; dy *= 0.45; }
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
    if (m === 8 && G.mult < 8) Voice.say('Maximum combo', 0.7, 1);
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
      if (enemies[enemies.length - 1].bk === 9) G.bs = (1 + Math.min(0.5, G.wave * 0.03)) * Math.min(1, DF().spd);
      const bn = BOSSES[Math.min(bossNo() - 1, FINAL)].name;
      el.wave.textContent = 'WAVE ' + G.wave + ' · BOSS';
      showBanner('⚠ ' + bn + ' ⚠', 'boss');
      if (bn === 'SUPERNOVA') setTimeout(() => showBanner('FINAL BOSS', 'boss'), 1700);
      Sound.tone(70, 0.7, 'sawtooth', 0.07, 140);
      Sound.arp([440, 330, 440, 330, 440, 330], 0.2, 'sawtooth', 0.04);
      Voice.say(bn === 'SUPERNOVA' ? 'Warning. Final boss.' : 'Warning. Boss incoming.', 0.5, 0.85);
      G.flash = 0.45; G.shake = 12;
    } else {
      G.remaining = Math.min(5 + G.wave * 2, 22);
      G.waveTotal = G.remaining;
      G.spawnInterval = Math.max(0.28, 0.95 - G.wave * 0.05);
      G.spawnTimer = 0.5;
      el.wave.textContent = 'WAVE ' + G.wave;
      showBanner(G.wave % 4 === 1 ? 'SECTOR ' + (Math.floor((G.wave - 1) / 4) + 1) + ' · ' + SECTORS[Math.floor((G.wave - 1) / 4) % SECTORS.length] : 'WAVE ' + G.wave);
    }
  }
  function pickType() {
    const r = Math.random(), w = G.wave;
    // Nouveaux ennemis : débloqués au fil des vagues, plus fréquents en difficulté élevée.
    const extra = [['bomber', 7], ['kamikaze', 12], ['spinner', 20], ['healer', 30]].filter((x) => w >= x[1]);
    if (extra.length && Math.random() < 0.07 * extra.length * DF().rate) return extra[Math.floor(Math.random() * extra.length)][0];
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
      e.hp = e.maxHp = Math.round((B.hp + G.wave * B.per) * (G.modeId === 'onehit' ? 0.6 + G.wave * 0.1 : 1) * (bi === 9 ? Math.min(1, DF().boss) : DF().boss));
      e.armor = B.armor;
      if (bi === FINAL) e.r = 64;
      else if ([10, 12, 13, 16, 17, 18, 19, 20, 22, 23].includes(bi)) e.r = bi === 23 ? 60 : 54;
    } else {
      const hm = G.modeId === 'onehit' ? 0.5 + (G.wave - 1) * 0.28 : 1 + (G.wave - 1) * 0.13;
      e.maxHp = e.hp = Math.max(1, Math.round(s.hp * hm * DF().hp));
      e.baseX = e.x;
    }
    enemies.push(e);
  }
  // Formations : V d'éclaireurs, ligne de zigzags synchronisés, pince de chaque côté.
  function spawnFormation() {
    const opts = ['vee'];
    if (G.wave >= 4) opts.push('line');
    if (G.wave >= 5 && G.remaining >= 6) opts.push('pincer');
    const f = opts[Math.floor(Math.random() * opts.length)];
    const put = (kind, x, y) => {
      spawnEnemy(kind);
      const m = enemies[enemies.length - 1];
      m.t = 0; m.phase = 1; m.x = clamp(x, 24, W - 24); m.y = y; m.baseX = m.x; m.fireCd = rand(2.5, 4);
      G.remaining--;
    };
    if (f === 'vee') { for (let k = -2; k <= 2; k++) put('scout', W / 2 + k * 40, -30 - Math.abs(k) * 24); }
    else if (f === 'line') { for (let k = 0; k < 5; k++) put('zig', W * (0.14 + 0.18 * k), -30); }
    else { for (let k = 0; k < 3; k++) { put('zig', 110, -30 - k * 36); put('zig', W - 110, -30 - k * 36); } }
  }
  function updateWave(dt) {
    if (G.mode !== 'playing') return;
    if (G.waveActive) {
      if (G.remaining > 0) {
        G.spawnTimer -= dt;
        if (G.spawnTimer <= 0) {
          if (G.wave >= 3 && G.remaining >= 5 && Math.random() < 0.2) {
            spawnFormation();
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
          Sound.arp([523, 659, 784, 1047], 0.07, 'triangle', 0.05);
          ring(W / 2, H, '#4de2ff', 1000, 0.9); G.flash = Math.max(G.flash, 0.12);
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
    if (Math.random() < 0.5) particles.push({ kind: 'dot', x: p.x, y: p.y - 18, vx: rand(-30, 30), vy: -60, life: 0.08, maxLife: 0.08, color: '#ffffff', size: 6 });
    if (p.spread > 0) {
      for (let i = -2; i <= 2; i++) {
        const a = -Math.PI / 2 + i * 0.1;
        bullets.push({ x: p.x + Math.cos(a) * 16, y: p.y + Math.sin(a) * 16, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 3.2, dmg: SHIP.dmg, life: 2 });
      }
      Sound.tone(700, 0.05, 'square', 0.02, 520);
    } else if (SHIP.fan) {
      for (let i = -1; i <= 1; i++) { const a = -Math.PI / 2 + i * 0.16; bullets.push({ x: p.x + i * 8, y: p.y - 12, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 3.4, dmg: SHIP.dmg, life: 2 }); }
      Sound.tone(820, 0.05, 'square', 0.018, 560);
    } else {
      for (let i = -1; i <= 1; i += 2) bullets.push({ x: p.x + i * 7, y: p.y - 12, vx: 0, vy: -sp, r: 3.4, dmg: SHIP.dmg, life: 2 });
      Sound.tone(940, 0.05, 'square', 0.016, 640);
    }
    if (p.rapid > 0) bullets.push({ x: p.x, y: p.y - 18, vx: 0, vy: -sp * 1.1, r: 3.6, dmg: 2 * SHIP.dmg, life: 2 });
    for (let i = n0; i < bullets.length; i++) {
      if (p.seek > 0 || SHIP.home) bullets[i].home = true;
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
    for (let i = 0; i < 6; i++) particles.push({ kind: 'ghost', x: player.x + ((nx - player.x) * i) / 6, y: player.y, vx: 0, vy: 0, life: 0.3 + i * 0.03, maxLife: 0.4, color: SHIP.line, size: 0, pts: SHIP.pts });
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
    Sound.beam(BEAM.wind, BEAM.dur);
    Voice.say('Omega beam', 0.45, 0.95);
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
    while (asteroids.length) breakAst(asteroids.length - 1);
    ring(player.x, player.y, '#ffffff', 1100, 0.8);
    ring(player.x, player.y, '#ff9f43', 800, 0.7);
    G.shake = 20; G.flash = 0.9;
    Sound.tone(80, 0.7, 'sawtooth', 0.1, 25);
    Sound.noise(0.9, 0.3, 3200, 70);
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
  function explode(x, y, color, n) {
    burst(x, y, color, n || 26, 300, 0.7); ring(x, y, color, 300, 0.5);
    Sound.boom((n || 26) / 36);
  }
  function shards(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), sp = rand(90, 300), l = rand(0.5, 0.9);
      particles.push({ kind: 'shard', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: l, maxLife: l, color, size: rand(4, 9), rot: rand(0, TAU), vr: rand(-12, 12) });
    }
    if (particles.length > 520) particles.splice(0, particles.length - 520);
  }
  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      if (p.kind === 'ring') { p.r += p.speed * dt; p.speed *= Math.exp(-2.2 * dt); }
      else { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= Math.exp(-1.4 * dt); p.vy *= Math.exp(-1.4 * dt); if (p.vr) p.rot += p.vr * dt; }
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
      } else if (p.kind === 'ghost') {
        ctx.globalAlpha = k * 0.45; ctx.fillStyle = p.color;
        ctx.save(); ctx.translate(p.x, p.y); ctx.beginPath();
        p.pts.forEach((q, i) => { if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
        ctx.closePath(); ctx.fill(); ctx.restore();
      } else if (p.kind === 'shard') {
        const dx2 = Math.cos(p.rot) * p.size * (0.4 + k), dy2 = Math.sin(p.rot) * p.size * (0.4 + k);
        ctx.strokeStyle = p.color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(p.x - dx2, p.y - dy2); ctx.lineTo(p.x + dx2, p.y + dy2); ctx.stroke();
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
      if (b.orb) { // couronne du VORTEX
        const o = b.orb; o.t += dt * ts;
        const rad = 190 - 100 * Math.min(1, o.t / 1.4), a = o.a + o.t * 2.2;
        b.x = o.e.x + Math.cos(a) * rad; b.y = o.e.y + Math.sin(a) * rad; b.g = 0;
        if (o.t >= 1.6 || o.e.hp <= 0) { b.vx = Math.cos(a + 0.35) * 175 * G.bs; b.vy = Math.sin(a + 0.35) * 175 * G.bs; b.orb = null; }
        continue;
      }
      if (b.ttl !== undefined) { b.ttl -= dt * ts; if (b.ttl <= 0) { ebullets.splice(i, 1); continue; } }
      if (b.soul > 0) {
        b.soul -= dt * ts;
        const a = Math.atan2(player.y - b.y, player.x - b.x);
        b.vx += (Math.cos(a) * 150 - b.vx) * Math.min(1, dt * ts * 2); b.vy += (Math.sin(a) * 150 - b.vy) * Math.min(1, dt * ts * 2);
      }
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
      if (b.bounce > 0 && (b.x < 6 || b.x > W - 6)) { b.vx = -b.vx; b.x = clamp(b.x, 6, W - 6); b.bounce--; if (b.split) { b.split = false; ebullets.push(Object.assign({}, b, { vy: b.vy * 0.55, g: 0 })); } }
      if (b.y < -40 || b.y > H + 40 || b.x < -40 || b.x > W + 40) ebullets.splice(i, 1);
    }
  }
  function updateEnemies(dt) {
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      e.t += dt;
      if (e.flash > 0) e.flash = Math.max(0, e.flash - dt * 5);
      switch (e.kind) {
        case 'bomber': // traverse lentement en lâchant des bombes
          e.y += 45 * dt;
          e.x = e.baseX + Math.sin(e.t * 0.9) * W * 0.22;
          e.fireCd -= dt * DF().rate;
          if (e.fireCd <= 0 && e.y > 20 && e.y < H * 0.6) { e.fireCd = 2.6; ebullets.push({ x: e.x, y: e.y + e.r, vx: 0, vy: 105 * G.bs, r: 9, color: '#ff6b4a', dmg: 13, t: 0, g: 0, fuse: 1.7 }); }
          break;
        case 'kamikaze': { // fonce sur le joueur en corrigeant sa trajectoire
          const v = (130 + Math.min(120, G.wave * 3)) * DF().spd;
          if (e.y < player.y - 110) e.ang = Math.atan2(player.y - e.y, player.x - e.x);
          e.x += Math.cos(e.ang) * v * dt; e.y += Math.max(0.35, Math.sin(e.ang)) * v * dt;
          break;
        }
        case 'spinner': // tourelle qui tire en croix tournante
          e.y += (e.y < e.targetY ? 90 : 14) * dt;
          e.fireCd -= dt * DF().rate;
          if (e.fireCd <= 0 && e.y > 40 && e.y < H * 0.7) { e.fireCd = 1.5; e.spin += 0.5; for (let k = 0; k < 4; k++) enemyShot(e, 150, e.spin + (k * TAU) / 4, '#8ffff0', 5, 9); }
          break;
        case 'healer': // soigne les ennemis proches (pas les boss) : à détruire en priorité
          e.y += (e.y < e.targetY ? 80 : 12) * dt;
          e.x = e.baseX + Math.sin(e.t * 1.2) * 50;
          e.fireCd -= dt * DF().rate;
          if (e.fireCd <= 0) {
            e.fireCd = 2.5;
            for (const o of enemies) if (o !== e && o.kind !== 'boss' && o.hp < o.maxHp && Math.hypot(o.x - e.x, o.y - e.y) < 150) o.hp = Math.min(o.maxHp, o.hp + o.maxHp * 0.35);
            ring(e.x, e.y, '#6dff6d', 280, 0.5);
          }
          break;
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
          if (e.st !== 0) bossTrait(e, dt);
          break;
      }
      if (e.kind !== 'boss' && e.y - e.r > H + 30) enemies.splice(i, 1);
    }
  }

  /* ------------------------------ bosses ----------------------------- */
  // Le CRIMSON RAM est intouchable pendant sa charge (ph 2).
  function immune(e) { return e.kind === 'boss' && ((e.bk === 3 && e.ph === 2) || (e.bk === 5 && (e.ph === 1 || e.ph === 2)) || (e.bk === 23 && enemies.some((g) => g.guard))); }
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
    Sound.noise(2.6, 0.28, 900, 50);
    Voice.say('Supernova', 0.3, 0.75);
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
    const cad = e.bk === 9 || e.bk === FINAL ? 1 : e.bk >= 12 ? DF().rate : Math.max(1, DF().rate); // cadence selon la difficulté
    e.fireCd -= dt * cad;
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
      const pull = (e.ph === 1 ? 1.1 : (R ? 0.5 : 0.32)) * DF().pull;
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
      e.spin += dt * (R ? 1.1 : 0.8) * (e.dir || 1);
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
        for (let k = 0; k < n; k++) { enemyShot(e, 200, Math.PI / 2 + (k - (n - 1) / 2) * 0.26, '#c8d0ff', 5, 10); ebullets[ebullets.length - 1].bounce = 2; ebullets[ebullets.length - 1].split = k % 2 === 0; }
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
    } else if (e.bk === 12) { // VORTEX : double spirale qui change de sens
      e.x = W / 2 + Math.sin(e.t * 0.4) * W * 0.18;
      e.y = 160 + Math.sin(e.t * 1.1) * 7;
      if (e.fireCd <= 0) {
        e.fireCd = R ? 0.17 : 0.24; e.spin += Math.sin(e.t * 0.5) > 0 ? 0.33 : -0.33;
        const n = R ? 3 : 2;
        for (let k = 0; k < n; k++) enemyShot(e, 160, e.spin + (k * TAU) / n, '#9ce8ff', 5, 10);
      }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) { e.aimCd = R ? 2.2 : 3; for (let k = -1; k <= 1; k++) enemyShot(e, 260, a + k * 0.14, '#ffffff', 5, 11); }
    } else if (e.bk === 13) { // METEOR KING : pluie de météores + gerbes visées
      e.x = W / 2 + Math.sin(e.t * 0.35) * W * 0.25;
      e.y = 145 + Math.sin(e.t * 0.9) * 6;
      if (e.fireCd <= 0) {
        e.fireCd = R ? 0.3 : 0.45;
        ebullets.push({ x: rand(20, W - 20), y: -20, vx: rand(-25, 25), vy: rand(150, 220) * G.bs, r: rand(7, 12), color: '#d99a66', dmg: 13, t: 0, g: 0 });
      }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) { e.aimCd = R ? 1.8 : 2.6; for (let k = -2; k <= 2; k++) enemyShot(e, 210, a + k * 0.2, '#ffb07a', 6, 11); Sound.tone(90, 0.2, 'sawtooth', 0.04, 60); }
    } else if (e.bk === 14) { // HYDRA : trois têtes tirent à tour de rôle
      e.x = W / 2 + Math.sin(e.t * 0.55) * W * 0.22;
      e.y = 150 + Math.sin(e.t * 1.3) * 8;
      if (e.fireCd <= 0) {
        e.fireCd = (R ? 0.5 : 0.75) * (headCount(e) > 3 ? 0.8 : 1);
        const nh = headCount(e), h = (e.volley++ % nh) / ((nh - 1) / 2) - 1, hx = e.x + h * e.r * 1.45, ha = Math.atan2(player.y - e.y, player.x - hx);
        for (let k = -1; k <= 1; k++) ebullets.push({ x: hx, y: e.y + e.r * (0.85 - 0.5 * h * h), vx: Math.cos(ha + k * 0.2) * 220 * G.bs, vy: Math.sin(ha + k * 0.2) * 220 * G.bs, r: 5, color: '#b6ff9a', dmg: 11, t: 0, g: 0 });
        Sound.tone(220, 0.1, 'square', 0.03, 140);
      }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) { e.aimCd = R ? 3.4 : 4.8; minion(e, 0, 'dasher'); }
    } else if (e.bk === 15) { // STORM HAWK : passages rapides + éclairs
      e.x = W / 2 + Math.sin(e.t * (R ? 1.6 : 1.2)) * W * 0.38;
      e.y = 140 + Math.sin(e.t * 2.4) * 18;
      if (e.fireCd <= 0) { e.fireCd = R ? 0.2 : 0.3; enemyShot(e, 240, Math.PI / 2, '#fff08a', 5, 10); }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) {
        e.aimCd = R ? 2.4 : 3.4;
        lasers.push({ x: clamp(player.x, 20, W - 20), t: 0, warn: 1, on: 0.55 });
        for (let k = -1; k <= 1; k += 2) enemyShot(e, 250, a + k * 0.15, '#ffffff', 5, 11);
      }
    } else if (e.bk === 16) { // PULSAR : anneaux avec une ouverture qui tourne
      e.x = W / 2 + Math.sin(e.t * 0.3) * W * 0.15;
      e.y = 160 + Math.sin(e.t * 1.4) * 6;
      if (e.fireCd <= 0) {
        e.fireCd = R ? 1.0 : 1.4; e.spin += 0.7;
        for (let k = 3; k < 22; k++) enemyShot(e, 140, e.spin + (k * TAU) / 22, '#ff9df5', 5, 11);
        Sound.tone(260, 0.15, 'sine', 0.04, 90);
      }
    } else if (e.bk === 17) { // SCORPION : dards en rafale + bombes à retardement
      e.x += (player.x - e.x) * Math.min(1, dt * 0.7);
      e.y = 145 + Math.sin(e.t * 1.5) * 8;
      if (e.fireCd <= 0) { e.volley++; e.fireCd = e.volley % 5 === 0 ? (R ? 0.8 : 1.2) : 0.11; enemyShot(e, 290, a, '#ffa04d', 4, 9); }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) { e.aimCd = R ? 2.2 : 3.2; ebullets.push({ x: e.x, y: e.y + e.r, vx: rand(-40, 40), vy: 110 * G.bs, r: 11, color: '#ff7a3d', dmg: 14, t: 0, g: 0, fuse: 1.8 }); }
    } else if (e.bk === 18) { // FROST QUEEN : flocons à six branches
      e.x = W / 2 + Math.sin(e.t * 0.45) * W * 0.25;
      e.y = 150 + Math.sin(e.t * 0.8) * 9;
      if (e.fireCd <= 0) {
        e.fireCd = R ? 0.9 : 1.3; e.spin += 0.3;
        for (let k = 0; k < 6; k++) for (let j = 0; j < 3; j++) enemyShot(e, 100 + j * 35, e.spin + (k * TAU) / 6, '#d6f4ff', 5, 10);
      }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) { e.aimCd = R ? 1.7 : 2.5; for (let k = -1; k <= 1; k++) enemyShot(e, 250, a + k * 0.13, '#ffffff', 5, 11); }
    } else if (e.bk === 19) { // WARLORD : tirs en éventail + renforts
      e.x = W / 2 + Math.sin(e.t * 0.4) * W * 0.28;
      e.y = 145 + Math.sin(e.t * 1.0) * 6;
      if (e.fireCd <= 0) { e.fireCd = R ? 0.8 : 1.15; for (let k = -3; k <= 3; k++) enemyShot(e, 210, a + k * 0.14, '#ff8a8a', 5, 11); }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) { e.aimCd = R ? 4 : 5.5; minion(e, -50, 'sniper'); minion(e, 50, R ? 'tank' : 'zig'); }
    } else if (e.bk === 20) { // NECROMANCER : orbes lents + réveille des diviseurs
      e.x = W / 2 + Math.sin(e.t * 0.35) * W * 0.25;
      e.y = 150 + Math.sin(e.t * 1.1) * 8;
      if (e.fireCd <= 0) { e.fireCd = R ? 0.8 : 1.2; e.spin += 0.4; for (let k = 0; k < 9; k++) enemyShot(e, 115, e.spin + (k * TAU) / 9, '#c9b3ff', 7, 11); }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) { e.aimCd = R ? 4 : 5.5; minion(e, -45, 'splitter'); minion(e, 45, 'splitter'); }
    } else if (e.bk === 21) { // TWIN STAR : deux étoiles en orbite qui tirent chacune
      e.x = W / 2 + Math.sin(e.t * 0.4) * W * 0.15;
      e.y = 160;
      if (e.fireCd <= 0) {
        e.fireCd = R ? 0.45 : 0.65;
        for (const d of [0, Math.PI]) {
          const sx = e.x + Math.cos(e.t * 1.5 + d) * 75, sy = e.y + Math.sin(e.t * 1.5 + d) * 35, q = Math.atan2(player.y - sy, player.x - sx);
          ebullets.push({ x: sx, y: sy, vx: Math.cos(q) * 220 * G.bs, vy: Math.sin(q) * 220 * G.bs, r: 6, color: '#ffd9a0', dmg: 11, t: 0, g: 0 });
        }
      }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) { e.aimCd = R ? 2.4 : 3.4; for (let k = 0; k < 14; k++) enemyShot(e, 160, (k * TAU) / 14, '#ffffff', 5, 10); }
    } else if (e.bk === 22) { // TYPHOON : vents de tirs venant des côtés
      e.x = W / 2 + Math.sin(e.t * 0.7) * W * 0.3;
      e.y = 145 + Math.sin(e.t * 1.4) * 10;
      if (e.fireCd <= 0) {
        e.fireCd = R ? 0.35 : 0.5;
        const left = Math.floor(e.t / 3) % 2 === 0;
        ebullets.push({ x: left ? -10 : W + 10, y: rand(H * 0.3, H - 60), vx: (left ? 1 : -1) * 150 * G.bs, vy: 30, r: 6, color: '#8fffe6', dmg: 11, t: 0, g: 0 });
      }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) { e.aimCd = R ? 1.4 : 2.1; for (let k = -2; k <= 2; k++) enemyShot(e, 220, a + k * 0.17, '#ffffff', 5, 11); }
    } else if (e.bk === 23) { // OVERLORD : éventails + lasers
      e.x = W / 2 + Math.sin(e.t * 0.45) * W * 0.22;
      e.y = 150 + Math.sin(e.t * 0.9) * 6;
      if (e.fireCd <= 0) { e.fireCd = R ? 0.75 : 1.05; e.volley++; const n = e.volley % 2 ? 4 : 3; for (let k = -n; k <= n; k++) enemyShot(e, 205, a + k * 0.15, '#ff8a8a', 5, 11); }
      e.aimCd -= dt * cad;
      if (e.aimCd <= 0) { e.aimCd = R ? 2.8 : 4; for (let k = 0; k < (R ? 3 : 2); k++) lasers.push({ x: clamp(k === 0 ? player.x : rand(30, W - 30), 20, W - 20), t: 0, warn: 1, on: 0.55 }); }
    } else if (e.bk === FINAL) { // SUPERNOVA : boss final
      // presque imbattable : ne garde que 35 % des dégâts reçus, quelle que soit leur source
      if (e.last !== undefined && e.hp < e.last) e.hp = e.last - (e.last - e.hp) * 0.35;
      e.last = e.hp;
      e.x = W / 2 + Math.sin(e.t * 0.5) * W * 0.22;
      e.y = 150 + Math.sin(e.t * 1.2) * 8;
      if (!e.crit && e.hp < e.maxHp * 0.25) { e.crit = true; showBanner('CRITICAL MASS', 'boss'); ring(e.x, e.y, '#ff5a3a', 700, 0.8); G.shake = 18; Sound.tone(50, 1.2, 'sawtooth', 0.1, 220); }
      if (e.fireCd <= 0) {
        e.volley++; e.fireCd = e.crit ? 0.4 : (R ? 0.55 : 0.7);
        if (e.volley % 3 === 0) { const n = e.crit ? 22 : 15; for (let k = 0; k < n; k++) enemyShot(e, 150, e.t + (k * TAU) / n, '#ffd9a0', 6, 12); }
        else for (let k = -2; k <= 2; k++) enemyShot(e, 250, a + k * 0.15, '#fff1c0', 5, 11);
      }
      e.aimCd -= dt;
      if (e.aimCd <= 0) {
        e.aimCd = e.crit ? 2.2 : 3.4;
        const n = e.crit ? 5 : 3;
        minion(e, -60, 'kamikaze'); minion(e, 60, 'kamikaze');
        for (let k = 0; k < n; k++) lasers.push({ x: clamp(k === 0 ? player.x : rand(30, W - 30), 20, W - 20), t: 0, warn: 1, on: 0.55 });
      }
    }
  }
  function updateLasers(dt) {
    for (let i = lasers.length - 1; i >= 0; i--) {
      const l = lasers[i];
      if (!l) continue;
      l.t += dt;
      if (l.t > l.warn + l.on) { lasers.splice(i, 1); continue; }
      if (l.t > l.warn && player.alive && Math.abs(l.h ? player.y - l.y : player.x - l.x) < 14 + player.r * 0.5) playerHit(18);
    }
  }
  function drawLasers() {
    const boss = enemies.find((e) => e.kind === 'boss');
    const col = boss ? (boss.rage ? RAGE[boss.bk] : boss.color) : '#8fb4ff';
    ctx.fillStyle = col;
    for (const l of lasers) {
      if (l.t < 0) continue;
      if (l.h) {
        const on = l.t >= l.warn;
        ctx.globalAlpha = on ? 0.85 : 0.2 + 0.3 * (l.t / l.warn);
        ctx.fillRect(0, l.y - (on ? 12 : 1), W, on ? 24 : 2);
        if (on) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, l.y - 2, W, 4); ctx.fillStyle = col; }
        continue;
      }
      if (l.t < l.warn) { ctx.globalAlpha = 0.2 + 0.3 * (l.t / l.warn); ctx.fillRect(l.x - 1, 0, 2, H); }
      else {
        const k = 1 - (l.t - l.warn) / l.on;
        ctx.globalAlpha = 0.1 + 0.35 * k; ctx.fillRect(l.x - 26, 0, 52, H);
        ctx.globalAlpha = 0.95; ctx.fillRect(l.x - 9 * k - 3, 0, 18 * k + 6, H);
        ctx.globalAlpha = 1; ctx.fillStyle = '#ffffff'; ctx.fillRect(l.x - 2 * k - 1, 0, 4 * k + 2, H);
        ctx.fillStyle = col;
      }
    }
    ctx.globalAlpha = 1;
  }
  function drawBoss(e, flash) {
    const r = e.r;
    if (drawElite(e, flash)) return;
    if (e.bk === 11 && e.ix !== undefined) { // le double qui traque le joueur
      ctx.save(); ctx.translate(e.ix - e.x, 0); ctx.globalAlpha = 0.45;
      shape([[0, -0.75], [0.6, 0], [0, 0.75], [-0.6, 0]], r, '#8f9cff', '#ffffff'); ctx.restore();
    }
    if (e.bk === 21 && e.beamK > 2.5) { // rayon rotatif
      const c = Math.cos(e.la) * 480, s = Math.sin(e.la) * 480, on = e.beamK > 3.5;
      ctx.strokeStyle = '#ffcf8a'; ctx.globalAlpha = on ? 0.9 : 0.35; ctx.lineWidth = on ? 12 : 2;
      ctx.beginPath(); ctx.moveTo(-c, -s); ctx.lineTo(c, s); ctx.stroke(); ctx.globalAlpha = 1;
    }
    ctx.fillStyle = flash ? '#ffffff' : (e.rage ? RAGE[e.bk] : e.color);
    if (e.bk === 0) {
      ctx.rotate(Math.sin(e.t * 0.7) * 0.08);
      ctx.beginPath();
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * TAU, rr = k % 2 === 0 ? r : r * 0.72, x = Math.cos(a) * rr, y = Math.sin(a) * rr * 0.86;
        if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(30,4,10,.85)'; poly(6, r * 0.5, 0); ctx.fill();
      ctx.strokeStyle = 'rgba(255,220,190,' + (0.7 + 0.3 * Math.sin(e.t * (e.rage ? 12 : 6))).toFixed(2) + ')'; ctx.lineWidth = 3;
      poly(6, r * 0.32, e.t); ctx.stroke();
      ctx.fillStyle = '#ffd166';
      for (let k = -1; k <= 1; k++) ctx.fillRect(k * r * 0.55 - 6, r * 0.34, 12, 4);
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
      ctx.fillStyle = 'rgba(5,10,40,.85)'; ctx.fillRect(-r * 0.16, -r * 0.55, r * 0.32, r * 1.1);
      ctx.fillStyle = flash ? '#fff' : '#cfe0ff';
      const lh = r * 0.9 * (0.6 + 0.4 * Math.sin(e.t * 5));
      ctx.fillRect(-r * 0.05, -lh / 2, r * 0.1, lh);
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
    } else if (e.bk === 5) { // PHASE WRAITH : chasseur furtif
      ctx.globalAlpha = e.ph === 1 ? 0.1 + 0.9 * Math.max(0, e.wait / 0.5) : e.ph === 2 ? 0.1 + 0.9 * (1 - Math.max(0, e.wait / 0.45)) : 1;
      const wc = ctx.fillStyle;
      shape([[0, 1.15], [-0.3, 0.2], [-1.3, -0.35], [-0.9, -0.75], [-0.35, -0.45], [0, -0.9], [0.35, -0.45], [0.9, -0.75], [1.3, -0.35], [0.3, 0.2]], r, wc, '#ffffff');
      shape([[0, -0.55], [0.14, 0], [0, 0.7], [-0.14, 0]], r, '#2a0a1c');
      for (const d of [-1, 1]) shape([[d * 0.5, -0.3], [d * 0.95, -0.45], [d * 0.55, -0.05]], r, '#2a0a1c');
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
    } else if (e.bk === 12) { // VORTEX
      const c = flash ? '#fff' : (e.rage ? RAGE[12] : e.color);
      ctx.rotate(e.t * (e.rage ? 3 : 1.6));
      ctx.strokeStyle = c; ctx.lineWidth = 8;
      for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(0, 0, r * (1 - k * 0.22), k * 1.6, k * 1.6 + 4.2); ctx.stroke(); }
      disc(0, 0, r * 0.18, '#ffffff');
    } else if (e.bk === 13) { // METEOR KING
      ctx.fillStyle = flash ? '#fff' : (e.rage ? RAGE[13] : e.color);
      poly(8, r, e.t * 0.3); ctx.fill();
      for (let k = 0; k < 3; k++) disc(Math.cos(k * 2.3) * r * 0.45, Math.sin(k * 2.3) * r * 0.45, r * 0.16, '#6b3f26');
      disc(0, 0, r * 0.18, '#ffd166');
    } else if (e.bk === 14) { // HYDRA : cous en segments, têtes en pointe de flèche
      const c = e.rage ? RAGE[14] : e.color, nh = headCount(e), z = nh > 5 ? 0.22 : nh > 3 ? 0.26 : 0.34;
      for (let j = 0; j < nh; j++) {
        const k = j / ((nh - 1) / 2) - 1, x = k * r * 1.45, y = r * (0.85 - 0.5 * k * k);
        ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, -r * 0.35); ctx.lineTo(x * 0.55, -r * 0.2); ctx.lineTo(x, y); ctx.stroke();
        for (const f of [0.35, 0.68]) {
          const px = (x * 0.55 + x * 0.45 * f) / r, py = -0.2 + (y / r + 0.2) * f;
          shape([[px, py - 0.09], [px + 0.09, py], [px, py + 0.09], [px - 0.09, py]], r, '#10240f', c);
        }
        const hx = x / r, hy = y / r;
        shape([[hx - z, hy - z * 0.8], [hx, hy - z * 0.35], [hx + z, hy - z * 0.8], [hx + z * 0.7, hy + z * 0.3], [hx, hy + z * 1.2], [hx - z * 0.7, hy + z * 0.3]], r, c, '#e4ffe4');
        ctx.fillStyle = '#10240f'; ctx.fillRect(x - r * z * 0.12, y - r * z * 0.15, r * z * 0.24, r * z * 0.8);
      }
      shape([[0, -1.05], [0.55, -0.7], [0.55, -0.1], [0, 0.22], [-0.55, -0.1], [-0.55, -0.7]], r, '#10240f', c);
      shape([[0, -0.75], [0.26, -0.42], [0, -0.08], [-0.26, -0.42]], r, c, '#ffffff');
    } else if (e.bk === 15) { // STORM HAWK
      ctx.fillStyle = flash ? '#fff' : (e.rage ? RAGE[15] : e.color);
      const f = Math.sin(e.t * 8) * r * 0.2;
      ctx.beginPath(); ctx.moveTo(0, r * 0.8); ctx.lineTo(r * 0.3, 0); ctx.lineTo(r * 1.4, -r * 0.5 + f); ctx.lineTo(r * 0.2, -r * 0.5);
      ctx.lineTo(0, -r * 0.3); ctx.lineTo(-r * 0.2, -r * 0.5); ctx.lineTo(-r * 1.4, -r * 0.5 + f); ctx.lineTo(-r * 0.3, 0); ctx.closePath(); ctx.fill();
      disc(0, 0, r * 0.18, '#ffffff');
    } else if (e.bk >= 20 && e.bk < FINAL) { // NECROMANCER, TWIN STAR, TYPHOON, OVERLORD
      const c = flash ? '#fff' : (e.rage ? RAGE[e.bk] : e.color);
      ctx.fillStyle = c; ctx.strokeStyle = c; ctx.lineWidth = 7;
      if (e.bk === 20) { poly(5, r, -Math.PI / 2); ctx.stroke(); for (let k = 0; k < 5; k++) disc(Math.cos(e.t + k * 1.26) * r * 0.55, Math.sin(e.t + k * 1.26) * r * 0.55, 6, c); }
      else if (e.bk === 21) { for (const d of [0, Math.PI]) disc(Math.cos(e.t * 1.5 + d) * 75, Math.sin(e.t * 1.5 + d) * 35, r * 0.38, c); }
      else if (e.bk === 22) { ctx.rotate(e.t * 3); for (let k = 0; k < 3; k++) { ctx.rotate(TAU / 3); ctx.beginPath(); ctx.arc(r * 0.45, 0, r * 0.55, 0, Math.PI * 1.3); ctx.stroke(); } }
      else { ctx.beginPath(); ctx.moveTo(-r, -r * 0.8); ctx.lineTo(-r * 0.4, -r * 0.2); ctx.lineTo(0, -r); ctx.lineTo(r * 0.4, -r * 0.2); ctx.lineTo(r, -r * 0.8); ctx.lineTo(r * 0.75, r * 0.7); ctx.lineTo(-r * 0.75, r * 0.7); ctx.closePath(); ctx.fill(); }
      disc(0, 0, r * 0.2, '#ffffff');
    } else if (e.bk >= 16 && e.bk < FINAL) { // PULSAR, SCORPION, FROST QUEEN, WARLORD
      const c = flash ? '#fff' : (e.rage ? RAGE[e.bk] : e.color);
      ctx.fillStyle = c; ctx.strokeStyle = c; ctx.lineWidth = 6;
      if (e.bk === 16) {
        disc(0, 0, r * 0.45, c);
        ctx.rotate(e.t * 2);
        for (const rr of [0.75, 1.05]) { ctx.beginPath(); ctx.arc(0, 0, r * rr, 0.5, TAU - 0.5); ctx.stroke(); }
      } else if (e.bk === 17) {
        poly(5, r * 0.7, Math.PI / 2); ctx.fill();
        for (const d of [-1, 1]) { ctx.beginPath(); ctx.moveTo(d * r * 0.5, 0); ctx.quadraticCurveTo(d * r * 1.4, 0, d * r, r * 0.9); ctx.stroke(); disc(d * r, r * 0.9, r * 0.18, c); }
      } else if (e.bk === 18) {
        ctx.rotate(e.t * 0.4);
        for (let k = 0; k < 6; k++) { ctx.rotate(TAU / 6); ctx.fillRect(0, -4, r * 1.1, 8); disc(r * 1.1, 0, 7, c); }
      } else {
        ctx.fillRect(-r * 0.8, -r * 0.6, r * 1.6, r * 1.2);
        for (const d of [-1, 1]) ctx.fillRect(d * r - r * 0.18, -r * 0.3, r * 0.36, r * 1.2);
      }
      disc(0, 0, r * 0.18, '#1a0a12'); disc(0, 0, r * 0.09, '#ffffff');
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
  /* ----------------------- pouvoirs uniques des boss ----------------- */
  const TRAITS = ['RIFTS · portals open on the sides', 'BROOD · heals while its swarm lives', 'CROSSFIRE · horizontal lasers', 'SCORCH · charges leave fire',
    'LENSING · bends your shots', 'MIRAGE · decoys fire after each jump', 'REVERSAL · blades switch direction', 'REFLECT · shield returns your shots',
    'MAGNETIC · mines drift toward you', 'REFRACTION · shots split on walls', 'SHUTTERS · strike when the core opens', 'DOUBLE · a reflection hunts you',
    'CROWN · gathers orbs then releases', 'METEORS · throws real rocks', 'REGROWTH · grows new heads', 'SWEEP · rolling lightning',
    'REPULSE · shockwaves push you back', 'STING · tail strike and venom', 'FROSTBITE · ice slows you', 'ARTILLERY · watch the red zones',
    'SOULS · the fallen chase you', 'TETHER · rotating star beam', 'GALE · winds drag you', 'GUARD · kill the escorts first', 'FLARE · slip through the gap'];
  const hz = [];
  function foeShot(x, y, ang, spd, color, r, dmg) {
    const b = { x, y, vx: Math.cos(ang) * spd * G.bs, vy: Math.sin(ang) * spd * G.bs, r, color, dmg, t: 0, g: 0 };
    ebullets.push(b);
    return b;
  }
  const headCount = (e) => (e.hp < e.maxHp * 0.33 ? 7 : e.hp < e.maxHp * 0.66 ? 5 : 3);
  function segDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, k = clamp(((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    return Math.hypot(px - x1 - dx * k, py - y1 - dy * k);
  }
  function bossTrait(e, dt) {
    if (dt <= 0) return;
    const R = e.rage;
    e.tk = (e.tk === undefined ? 3 : e.tk) - dt;
    const every = (slow, fast) => { if (e.tk > 0) return false; e.tk = R ? fast : slow; return true; };
    switch (e.bk) {
      case 0:
        if (every(5, 3.6)) for (const x of [28, W - 28]) hz.push({ k: 'rift', x, y: rand(H * 0.36, H * 0.6), t: 0, warn: 1, on: 0.1, col: '#ff8095' });
        break;
      case 1: {
        const n = Math.min(4, enemies.filter((o) => o.kind !== 'boss').length);
        if (n) {
          e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.004 * n * dt);
          if (every(0.5, 0.5)) ring(e.x, e.y, '#7bffb2', 200, 0.35);
        }
        break;
      }
      case 2:
        if (every(5.5, 4)) lasers.push({ h: true, y: player.y, x: 0, t: 0, warn: 1.1, on: 0.45 });
        break;
      case 3:
        e.trail = (e.trail || 0) - dt;
        if (e.ph === 2 && e.trail <= 0 && e.y < H - 30) { e.trail = 0.05; const b = foeShot(e.x + rand(-12, 12), e.y, 0, 0, '#ff7a1a', 8, 9); b.ttl = R ? 2.2 : 1.5; }
        break;
      case 4:
        for (const b of bullets) { const d = Math.hypot(b.x - e.x, b.y - e.y); if (d < 200 && d > e.r + 12) b.vx += (b.x >= e.x ? 1 : -1) * 750 * dt; }
        break;
      case 5:
        if (e.ph === 1 && e.lastPh !== 1) hz.push({ k: 'decoy', x: e.x, y: e.y, t: 0, warn: 1.1, on: 0.1, col: '#ff9fd0' });
        e.lastPh = e.ph;
        break;
      case 6:
        if (e.tk < 1) e.flash = Math.floor(e.t * 14) % 2 ? 0.8 : 0;
        if (every(7, 5)) { e.dir = -(e.dir || 1); popup(e.x, e.y + e.r + 16, 'REVERSE', '#e8ff7a'); Sound.tone(700, 0.3, 'square', 0.04, 150); }
        break;
      case 8:
        for (const b of ebullets) if (b.fuse !== undefined) b.vx = clamp(b.vx + Math.sign(player.x - b.x) * 110 * dt, -130, 130);
        break;
      case 10: {
        const open = e.t % 7 > 4.5;
        if (open !== e.open) { e.open = open; if (open) { popup(e.x, e.y + e.r, 'CORE OPEN', '#ffe29a'); Sound.tone(300, 0.25, 'triangle', 0.05, 900); } }
        e.armor = open ? -0.8 : 0.65;
        break;
      }
      case 11:
        if (e.ix === undefined) e.ix = W - e.x;
        e.ix += (player.x - e.ix) * Math.min(1, dt * 1.6);
        if (every(1.1, 0.75)) foeShot(e.ix, e.y + 30, Math.PI / 2, 260, '#8f9cff', 6, 10);
        break;
      case 12:
        if (every(6.5, 4.8)) {
          const n = R ? 20 : 15;
          for (let k = 0; k < n; k++) { const b = foeShot(e.x, e.y, 0, 0, '#6fe0ff', 6, 11); b.orb = { e, a: (k * TAU) / n, t: 0 }; }
          Sound.tone(150, 1.2, 'sine', 0.06, 900);
        }
        break;
      case 13:
        if (every(3.6, 2.5) && asteroids.length < 4) { spawnAsteroid(); const a = asteroids[asteroids.length - 1]; a.x = clamp(e.x + rand(-60, 60), a.r, W - a.r); a.y = e.y + 30; a.vx = clamp((player.x - a.x) * 0.5, -120, 120); }
        break;
      case 14:
        if (headCount(e) > (e.heads || 3)) { popup(e.x, e.y + e.r, 'NEW HEADS', '#b6ff9a'); ring(e.x, e.y, '#59e36b', 500, 0.6); G.shake = 12; }
        e.heads = headCount(e);
        break;
      case 15:
        if (every(6.5, 4.6)) {
          const dir = Math.random() < 0.5;
          for (let k = 0; k < 5; k++) lasers.push({ x: (W / 5) * ((dir ? k : 4 - k) + 0.5), t: -k * 0.3, warn: 0.9, on: 0.4 });
        }
        break;
      case 16:
        if (every(5.5, 4)) hz.push({ k: 'push', x: e.x, y: e.y, t: 0, rad: e.r, col: '#ff9df5' });
        break;
      case 17:
        if (every(3.8, 2.7)) {
          const x1 = e.x, y1 = e.y - e.r * 0.6, a = Math.atan2(player.y - y1, player.x - x1), d = Math.hypot(player.x - x1, player.y - y1) + 50;
          hz.push({ k: 'sting', x: x1, y: y1, x2: x1 + Math.cos(a) * d, y2: y1 + Math.sin(a) * d, t: 0, warn: 0.85, on: 0.25, dmg: 18, col: '#ff8c32' });
        }
        break;
      case 18:
        if (every(4.2, 3)) { const a = Math.atan2(player.y - e.y, player.x - e.x); for (let k = -1; k <= 1; k++) foeShot(e.x, e.y, a + k * 0.22, 210, '#4fc3ff', 9, 8).chill = true; }
        break;
      case 19:
        if (every(4.2, 3)) {
          for (let k = 0; k < (R ? 4 : 3); k++) hz.push({ k: 'zone', x: k ? rand(40, W - 40) : player.x, y: k ? rand(H * 0.45, H - 70) : player.y, rad: 48, t: -k * 0.2, warn: 1.15, on: 0.25, dmg: 16, col: '#ff3355' });
          Sound.tone(500, 0.6, 'sine', 0.04, 120);
        }
        break;
      case 21:
        e.la = (e.la || 0) + dt * (R ? 0.75 : 0.5);
        e.beamK = e.t % 6;
        if (e.beamK > 3.5 && player.alive) {
          const c = Math.cos(e.la) * 480, s = Math.sin(e.la) * 480;
          if (segDist(player.x, player.y, e.x - c, e.y - s, e.x + c, e.y + s) < 6 + player.r * 0.5) playerHit(14);
        }
        break;
      case 22: {
        const wind = Math.sin(e.t * 0.8) * (R ? 130 : 90);
        if (player.alive && player.beamT < 0) player.x = clamp(player.x + wind * dt, 22, W - 22);
        if (Math.random() < 0.35) particles.push({ kind: 'dot', x: wind > 0 ? -5 : W + 5, y: rand(100, H), vx: wind * 7, vy: 0, life: 0.7, maxLife: 0.7, color: '#8fffe6', size: 3 });
        break;
      }
      case 23: {
        const stage = e.hp < e.maxHp * 0.35 ? 2 : e.hp < e.maxHp * 0.7 ? 1 : 0;
        if (stage > (e.stage || 0)) {
          e.stage = stage;
          for (const side of [-1, 1]) {
            spawnEnemy('gunner');
            const m = enemies[enemies.length - 1];
            m.guard = true; m.x = m.baseX = W / 2 + side * W * 0.28; m.y = e.y; m.targetY = e.y + 70;
          }
          showBanner('ROYAL GUARD', 'boss'); ring(e.x, e.y, '#ff4040', 500, 0.7);
        }
        break;
      }
      case FINAL:
        if (every(7.5, 5.5)) { hz.push({ k: 'flare', x: e.x, y: e.y, t: 0, rad: e.r, gap: Math.PI / 2 + rand(-0.5, 0.5), dmg: 18, col: '#ffb347' }); Sound.tone(80, 0.8, 'sawtooth', 0.06, 300); }
        break;
    }
  }
  function updateHazards(dt) {
    if (!enemies.some((e) => e.kind === 'boss')) { hz.length = 0; return; }
    for (let i = hz.length - 1; i >= 0; i--) {
      const h = hz[i];
      if (!h) continue;
      h.t += dt;
      if (h.k === 'push' || h.k === 'flare') {
        const before = h.rad;
        h.rad += (h.k === 'push' ? 330 : 175) * dt;
        const d = Math.hypot(player.x - h.x, player.y - h.y);
        if (player.alive && d >= before && d < h.rad) {
          if (h.k === 'push') { player.y = clamp(player.y + 100, 74, H - 46); player.x = clamp(player.x + (player.x >= h.x ? 50 : -50), 22, W - 22); G.shake = Math.max(G.shake, 8); }
          else if (angDiff(Math.atan2(player.y - h.y, player.x - h.x), h.gap) > 0.45) playerHit(h.dmg);
        }
        if (h.rad > Math.hypot(W, H)) hz.splice(i, 1);
        continue;
      }
      if (h.t < h.warn) continue;
      if (h.k === 'rift' || h.k === 'decoy') {
        const a = Math.atan2(player.y - h.y, player.x - h.x), n = h.k === 'rift' ? 1 : 2;
        for (let k = -n; k <= n; k++) foeShot(h.x, h.y, a + k * 0.17, 220, h.col, 5, 10);
        hz.splice(i, 1);
        continue;
      }
      if (player.alive && !h.done) {
        const hit = h.k === 'zone' ? Math.hypot(player.x - h.x, player.y - h.y) < h.rad : segDist(player.x, player.y, h.x, h.y, h.x2, h.y2) < 9 + player.r * 0.5;
        if (hit) { h.done = true; playerHit(h.dmg); }
      }
      if (!h.boomed) {
        h.boomed = true;
        if (h.k === 'zone') { explode(h.x, h.y, h.col, 18); G.shake = Math.max(G.shake, 6); }
        else { const b = foeShot(h.x2, h.y2, 0, 0, '#9dff3d', 17, 8); b.ttl = 1.8; }
      }
      if (h.t > h.warn + h.on) hz.splice(i, 1);
    }
  }
  function drawHazards() {
    for (const h of hz) {
      if (h.t < 0) continue;
      ctx.save();
      ctx.strokeStyle = h.col; ctx.fillStyle = h.col;
      const k = h.warn ? clamp(h.t / h.warn, 0, 1) : 1;
      if (h.k === 'zone') {
        ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(h.x, h.y, h.rad, 0, TAU); ctx.stroke();
        ctx.globalAlpha = h.t < h.warn ? 0.22 : 0.7; disc(h.x, h.y, h.rad * k, h.col);
      } else if (h.k === 'sting') {
        ctx.globalAlpha = h.t < h.warn ? 0.25 + 0.4 * k : 1; ctx.lineWidth = h.t < h.warn ? 2 : 13; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(h.x2, h.y2); ctx.stroke();
        disc(h.x2, h.y2, 6 + 6 * k, h.col);
      } else if (h.k === 'rift' || h.k === 'decoy') {
        ctx.globalAlpha = 0.3 + 0.6 * k;
        if (h.k === 'rift') {
          ctx.lineWidth = 3;
          for (let j = 0; j < 3; j++) { ctx.beginPath(); ctx.ellipse(h.x, h.y, 8 + j * 6, 18 + j * 9, Math.sin(h.t * 6 + j) * 0.3, 0, TAU); ctx.stroke(); }
        } else { ctx.translate(h.x, h.y); shape([[0, 1.15], [-0.3, 0.2], [-1.3, -0.35], [-0.9, -0.75], [-0.35, -0.45], [0, -0.9], [0.35, -0.45], [0.9, -0.75], [1.3, -0.35], [0.3, 0.2]], 38, 'transparent', h.col); }
      } else {
        ctx.lineWidth = h.k === 'flare' ? 11 : 6; ctx.globalAlpha = 0.75;
        ctx.beginPath();
        if (h.k === 'flare') ctx.arc(h.x, h.y, h.rad, h.gap + 0.55, h.gap - 0.55 + TAU); else ctx.arc(h.x, h.y, h.rad, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  /* -------------------- nouveaux designs (plus massifs) -------------- */
  function shape(pts, r, fill, line) {
    ctx.beginPath();
    pts.forEach((q, i) => { if (i) ctx.lineTo(q[0] * r, q[1] * r); else ctx.moveTo(q[0] * r, q[1] * r); });
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    if (line) { ctx.strokeStyle = line; ctx.lineWidth = 2.5; ctx.stroke(); }
  }
  function drawElite(e, flash) {
    const r = e.r, t = e.t, hit = flash, c = e.rage ? RAGE[e.bk] : e.color;
    flash = false; // le boss garde ses couleurs : un simple voile quand il est touché
    const dark = '#141722', glow = 0.6 + 0.4 * Math.sin(t * 6);
    const eye = (x, y, s, col) => { // réacteur en losange
      const gem = (k, f) => { ctx.beginPath(); ctx.moveTo(x, y - k); ctx.lineTo(x + k, y); ctx.lineTo(x, y + k); ctx.lineTo(x - k, y); ctx.closePath(); ctx.fillStyle = f; ctx.fill(); };
      ctx.globalAlpha = 0.35 * glow; gem(s * 2.4, col); ctx.globalAlpha = 1; gem(s * 1.25, col); gem(s * 0.55, '#ffffff');
    };
    if (e.bk === 10) { // rempart géométrique : blocs, deux tourelles losanges, volets
      shape([[-1.75, 0], [-1.35, -0.62], [1.35, -0.62], [1.75, 0], [1.35, 0.62], [-1.35, 0.62]], r, '#232a38', '#e6ecf5');
      for (const d of [-1, 1]) {
        shape([[d * 0.6, -0.48], [d * 0.98, -0.48], [d * 0.98, 0.48], [d * 0.6, 0.48]], r, c, '#e6ecf5');
        shape([[d * 1.42, -0.36], [d * 1.68, 0], [d * 1.42, 0.36], [d * 1.16, 0]], r, c, '#e6ecf5');
        eye(d * r * 1.42, 0, 5, '#ffcf5a');
      }
      shape([[-0.5, -0.85], [0.5, -0.85], [0.5, 0.85], [-0.5, 0.85]], r, '#0d111b', '#e6ecf5');
      shape([[0, -0.4], [0.4, 0], [0, 0.4], [-0.4, 0]], r, e.open ? '#ffd23a' : '#4a5266');
      if (e.open) eye(0, 0, r * 0.12, '#ffd23a');
      const o = e.open ? 0.34 : 0; // les volets coulissent
      for (const d of [-1, 1]) shape([[d * o, -0.72], [d * 0.45, -0.72], [d * 0.45, 0.72], [d * o, 0.72]], r, '#66728a', '#e6ecf5');
    } else if (e.bk === 12) { // vortex géométrique : lames droites + tunnel d'hexagones
      const spin = t * (e.rage ? 2.2 : 1.1);
      ctx.globalAlpha = 0.14; disc(0, 0, r * 1.7, c); ctx.globalAlpha = 1;
      ctx.save(); ctx.rotate(spin);
      for (let k = 0; k < 6; k++) { ctx.rotate(TAU / 6); shape([[0.5, -0.87], [1.65, -0.35], [1.2, -0.2], [0.93, -0.38]], r, c, '#e8fbff'); }
      ctx.restore();
      ctx.lineJoin = 'miter';
      for (let k = 0; k < 6; k++) { // chaque hexagone est plus petit et décalé : effet de spirale
        poly(6, r * Math.pow(0.82, k), -spin * 0.6 + k * (0.22 + 0.06 * Math.sin(t * 1.5)));
        ctx.fillStyle = k % 2 ? '#0b2d45' : '#04121f'; ctx.fill();
        ctx.strokeStyle = k % 2 ? '#e8fbff' : c; ctx.lineWidth = 3.5 - k * 0.3; ctx.stroke();
      }
      ctx.save(); ctx.rotate(spin * 1.5); eye(0, 0, 0.1, c); poly(4, r * 0.24, 0); ctx.fillStyle = c; ctx.fill(); poly(4, r * 0.12, 0); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.restore();
    } else if (e.bk === 13) { // météore taillé en facettes, couronne à trois pointes
      const pts = [[-0.5, -0.95], [0.5, -0.95], [1.1, -0.3], [0.95, 0.55], [0.3, 1.1], [-0.45, 1.0], [-1.05, 0.45], [-1.1, -0.35]];
      pts.forEach((q, k) => { shape([[0, 0], q, pts[(k + 1) % pts.length]], r, ['#c98a5a', '#a66d43', '#8a5533'][k % 3], '#ffd9b0'); });
      for (const x of [-0.45, 0, 0.45]) shape([[x - 0.2, -1.05], [x, x ? -1.45 : -1.65], [x + 0.2, -1.05]], r, '#ffd166', '#fff0b8');
      shape([[0, -0.45], [0.55, 0.1], [0, 0.65], [-0.55, 0.1]], r, '#1c0d05', '#ff7a1a');
      eye(0, r * 0.1, r * 0.2, '#ff7a1a');
      for (let k = 0; k < 3; k++) {
        const a = t * 0.9 + (k * TAU) / 3;
        ctx.save(); ctx.translate(Math.cos(a) * r * 1.55, Math.sin(a) * r * 0.9); ctx.rotate(t * 2);
        shape([[0, -0.2], [0.17, 0], [0, 0.2], [-0.17, 0]], r, c, '#ffd9b0'); ctx.restore();
      }
    } else if (e.bk === 16) { // étoile à neutrons
      ctx.save(); ctx.rotate(t * 1.2);
      ctx.globalAlpha = 0.45; shape([[-0.12, 0], [-0.45, -2.3], [0.45, -2.3], [0.12, 0], [0.45, 2.3], [-0.45, 2.3]], r, c); ctx.globalAlpha = 1;
      ctx.restore();
      ctx.strokeStyle = c; ctx.lineWidth = 5;
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.ellipse(0, 0, r * 1.35, r * 0.42, t * 1.5 + (k * Math.PI) / 3, 0, TAU); ctx.stroke(); }
      disc(0, 0, r * 0.68, dark); ctx.beginPath(); ctx.arc(0, 0, r * 0.68, 0, TAU); ctx.stroke();
      eye(0, 0, r * (0.3 + 0.08 * Math.sin(t * 9)), c);
    } else if (e.bk === 17) { // scorpion : pattes droites, pinces en V, queue de losanges
      ctx.strokeStyle = c; ctx.lineWidth = 5; ctx.lineJoin = 'miter';
      for (const d of [-1, 1]) for (let k = 0; k < 3; k++) {
        const y = -0.3 + k * 0.33, w = Math.sin(t * 6 + k * 2) * 0.07;
        ctx.beginPath(); ctx.moveTo(d * r * 0.4, y * r); ctx.lineTo(d * r * 1.0, (y - 0.22 + w) * r); ctx.lineTo(d * r * 1.35, (y + 0.15 + w) * r); ctx.stroke();
      }
      for (const d of [-1, 1]) {
        ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(d * r * 0.35, r * 0.5); ctx.lineTo(d * r * 1.15, r * 0.8); ctx.stroke();
        const o = 0.08 * Math.sin(t * 4);
        shape([[d * 0.9, 0.65], [d * 1.5, 0.85], [d * 1.2, 1.75], [d * 1.15, 1.1], [d * (0.92 - o), 1.05], [d * (0.72 - o), 1.6], [d * 0.7, 0.95]], r, c, '#ffe2c2');
      }
      for (const [x, y, z] of [[0, -0.75, 0.3], [0.14, -1.15, 0.25], [0.2, -1.5, 0.2]]) shape([[x, y - z], [x + z, y], [x, y + z], [x - z, y]], r, c, '#ffe2c2');
      shape([[0.02, -1.62], [0.38, -1.62], [-0.15, -2.05]], r, '#9dff3d', '#eaffd0');
      shape([[-0.35, -0.55], [0.35, -0.55], [0.62, 0.05], [0.35, 0.85], [-0.35, 0.85], [-0.62, 0.05]], r, '#2a1206', c);
      shape([[0, -0.35], [0.34, 0.1], [0, 0.62], [-0.34, 0.1]], r, c, '#ffe2c2');
      eye(0, r * 0.12, r * 0.13, '#9dff3d');
    } else if (e.bk === 18) { // reine de glace, épurée
      ctx.save(); ctx.rotate(t * 0.35);
      for (let k = 0; k < 6; k++) { ctx.rotate(TAU / 6); shape([[0.95, 0], [1.15, -0.1], [1.5, 0], [1.15, 0.1]], r, c, '#ffffff'); }
      ctx.restore();
      shape([[-0.6, -0.6], [-0.65, -1.25], [-0.25, -0.9], [0, -1.5], [0.25, -0.9], [0.65, -1.25], [0.6, -0.6]], r, '#dff6ff');
      shape([[0, -0.9], [0.75, -0.4], [0.75, 0.4], [0, 1.1], [-0.75, 0.4], [-0.75, -0.4]], r, c, '#ffffff');
      shape([[0, -0.6], [0.3, 0.1], [0, 0.75], [-0.3, 0.1]], r, '#163a63', '#ffffff');
      eye(0, r * 0.1, r * 0.1, '#2f9fe8');
    } else if (e.bk === 19) { // seigneur de guerre
      for (const d of [-1, 1]) {
        shape([[d * 0.6, -0.5], [d * 1.55, -0.85], [d * 1.75, 0.1], [d * 1.3, 0.45], [d * 0.7, 0.3]], r, c, '#ffd166');
        for (const x of [1.0, 1.35]) shape([[d * (x - 0.1), -0.7], [d * (x + 0.08), -1.25], [d * (x + 0.14), -0.75]], r, '#e8e2d8');
        ctx.fillStyle = dark; ctx.fillRect(d * r * 1.35 - 9, r * 0.2, 18, r * 0.85); eye(d * r * 1.35, r * 1.08, 6, '#ff7a1a');
      }
      shape([[-0.85, -0.55], [0.85, -0.55], [0.7, 0.5], [0, 1.15], [-0.7, 0.5]], r, '#5a1a28', c);
      for (const d of [-1, 1]) shape([[d * 0.5, -0.55], [d * 0.5, -1.4], [d * 0.72, -1.4], [d * 0.72, -0.55]], r, '#e8e2d8', '#8a7a60');
      shape([[-0.48, -0.75], [0, -0.98], [0.48, -0.75], [0.4, 0.05], [0, 0.35], [-0.4, 0.05]], r, c, '#ffd166');
      ctx.fillStyle = '#ffd166';
      for (const y of [-0.55, -0.34, -0.13]) ctx.fillRect(-r * 0.22, r * y, r * 0.44, r * 0.08);
      eye(0, r * 0.65, r * 0.15, '#ff3355');
    } else if (e.bk === 20) { // porte-drones sombre
      shape([[0, 1.3], [-0.35, 0.45], [-1.35, 0.75], [-1.05, -0.45], [-0.5, -0.6], [-0.35, -1.15], [0.35, -1.15], [0.5, -0.6], [1.05, -0.45], [1.35, 0.75], [0.35, 0.45]], r, '#2b1c52', c);
      for (const d of [-1, 1]) shape([[d * 0.62, -0.25], [d * 0.95, -0.15], [d * 1.05, 0.4], [d * 0.65, 0.2]], r, c, '#e9e4ff');
      shape([[0, -0.8], [0.45, -0.3], [0.45, 0.25], [0, 0.75], [-0.45, 0.25], [-0.45, -0.3]], r, '#0c0620', '#e9e4ff');
      eye(0, 0, r * 0.17, '#b388ff');
      for (let k = 0; k < 4; k++) { const a = t * 1.3 + (k * TAU) / 4; eye(Math.cos(a) * r * 1.6, Math.sin(a) * r * 0.65, 5, c); }
    } else if (e.bk === 22) { // ouragan à lames
      for (let j = 0; j < 3; j++) {
        ctx.save(); ctx.rotate(t * (2 + j) * (j % 2 ? -1 : 1));
        ctx.strokeStyle = c; ctx.globalAlpha = 0.9 - j * 0.2; ctx.lineWidth = 9 - j * 2;
        for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.arc(0, 0, r * (0.75 + j * 0.35), (k * TAU) / 3, (k * TAU) / 3 + 1.4); ctx.stroke(); }
        ctx.restore();
      }
      ctx.save(); ctx.rotate(t * 4);
      for (let k = 0; k < 5; k++) { ctx.rotate(TAU / 5); shape([[0.2, -0.2], [1.2, -0.45], [0.75, 0.15], [0.2, 0.2]], r, c, '#e6fff9'); }
      ctx.restore();
      disc(0, 0, r * 0.4, dark); eye(0, 0, r * 0.2, '#4fe0c0');
    } else if (e.bk === 23) { // suzerain
      for (const d of [-1, 1]) {
        shape([[d * 0.6, -0.3], [d * 2.0, -0.95], [d * 1.65, -0.25], [d * 1.9, 0.15], [d * 1.35, 0.25], [d * 1.45, 0.75], [d * 0.65, 0.5]], r, '#4a0e14', c);
        eye(d * r * 1.25, -r * 0.1, 6, '#ffd166');
      }
      shape([[-0.8, -0.75], [-0.4, -0.55], [0, -1.35], [0.4, -0.55], [0.8, -0.75], [0.9, 0.35], [0.4, 0.7], [0, 1.3], [-0.4, 0.7], [-0.9, 0.35]], r, c, '#ffd166');
      shape([[-0.55, -0.35], [0.55, -0.35], [0.3, 0.55], [0, 0.85], [-0.3, 0.55]], r, dark);
      eye(0, r * 0.05, r * 0.26, '#ff4040');
      if (immune(e)) { ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 4; ctx.globalAlpha = 0.5 + 0.3 * glow; ctx.beginPath(); ctx.arc(0, 0, r * 1.5, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1; }
    } else return false;
    if (hit) { ctx.globalAlpha = 0.18; disc(0, 0, r, '#ffffff'); ctx.globalAlpha = 1; }
    return true;
  }
  /* ----------------------------- astéroïdes -------------------------- */
  const asteroids = [];
  const boomQ = [];
  function spawnAsteroid() {
    const r = rand(18, 34), pts = [];
    for (let k = 0; k < 9; k++) pts.push(rand(0.72, 1.12));
    const hp = Math.round(r / 7);
    asteroids.push({ x: rand(r, W - r), y: -r - 10, r, vx: rand(-40, 40) + (player.x - W / 2) * 0.05, vy: rand(120, 190), hp, maxHp: hp, rot: rand(0, TAU), vr: rand(-2, 2), pts, flash: 0 });
  }
  function breakAst(i) {
    const a = asteroids[i];
    explode(a.x, a.y, '#9fb4d0', 14); shards(a.x, a.y, '#bcd0f0', 9);
    G.score += 15;
    Sound.tone(200, 0.12, 'square', 0.04, 90);
    if (Math.random() < 0.12) dropPowerup(a.x, a.y);
    asteroids.splice(i, 1);
  }
  function updateAsteroids(dt) {
    if (G.mode === 'playing' && G.wave >= 3 && !G.bossWave && G.waveActive) {
      G.astT -= dt;
      if (G.astT <= 0) { spawnAsteroid(); G.astT = rand(9, 15); }
    }
    for (let i = asteroids.length - 1; i >= 0; i--) {
      const a = asteroids[i];
      a.x += a.vx * dt; a.y += a.vy * dt; a.rot += a.vr * dt; a.flash = Math.max(0, a.flash - dt * 6);
      if (a.y - a.r > H + 20 || a.x < -80 || a.x > W + 80) asteroids.splice(i, 1);
    }
  }
  function collideAsteroids() {
    for (let i = asteroids.length - 1; i >= 0; i--) {
      const a = asteroids[i];
      let dead = false;
      for (let j = bullets.length - 1; j >= 0; j--) {
        const b = bullets[j];
        if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= (a.r + b.r) ** 2) {
          bullets.splice(j, 1); a.hp -= b.dmg; a.flash = 1;
          burst(b.x, b.y, '#bcd0f0', 3, 120, 0.2);
          if (a.hp <= 0) { dead = true; break; }
        }
      }
      if (dead) { breakAst(i); continue; }
      if (player.alive && G.mode === 'playing' && (a.x - player.x) ** 2 + (a.y - player.y) ** 2 <= (a.r + player.r * 0.72) ** 2) { playerHit(14); breakAst(i); }
    }
  }
  function drawAsteroids() {
    for (const a of asteroids) {
      ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(a.rot);
      ctx.fillStyle = a.flash > 0 ? '#ffffff' : 'rgba(95,115,145,.92)';
      ctx.strokeStyle = '#bcd0f0'; ctx.lineWidth = 2;
      ctx.beginPath();
      a.pts.forEach((m, k) => { const an = (k / a.pts.length) * TAU, x = Math.cos(an) * a.r * m, y = Math.sin(an) * a.r * m; if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(30,40,60,.5)';
      ctx.beginPath(); ctx.arc(-a.r * 0.25, -a.r * 0.15, a.r * 0.2, 0, TAU); ctx.arc(a.r * 0.3, a.r * 0.25, a.r * 0.13, 0, TAU); ctx.fill();
      ctx.restore();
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
    if (e.kind !== 'boss' && enemies.some((o) => o.bk === 20)) foeShot(e.x, e.y, -Math.PI / 2, 90, '#c9b3ff', 8, 10).soul = 2.6;
    addScore(e.score, e.x, e.y, e.color);
    if (e.kind === 'boss' && e.bk === FINAL) { addScore(5000, e.x, e.y - 40, '#ffd166'); supernova(e); updateHUD(); return; }
    if (e.kind === 'boss') {
      explode(e.x, e.y, '#ff8b9e', 70);
      shards(e.x, e.y, '#ffd166', 28);
      for (let k = 0; k < 9; k++) boomQ.push({ t: 0.1 + k * 0.09, x: e.x + rand(-e.r, e.r), y: e.y + rand(-e.r, e.r) }); explode(e.x, e.y, '#ffd166', 40);
      ring(e.x, e.y, '#ffffff', 520, 0.8);
      G.shake = 24; G.hitstop = 0.14; G.flash = 0.6; lasers.length = 0;
      Sound.tone(90, 0.8, 'sawtooth', 0.1, 30);
      showBanner('SECTOR CLEAR', 'clear');
      if (G.modeId === 'bossrush') { player.hp = Math.min(player.maxHp, player.hp + 25); hc.hp = -1; }
      dropPowerup(e.x - 30, e.y, 'spread'); dropPowerup(e.x + 30, e.y, 'repair');
      dropPowerup(e.x, e.y + 20, 'shield'); dropPowerup(e.x, e.y - 24, 'bomb');
      if (!player.revenant && Math.random() < 0.3) dropPowerup(e.x + 52, e.y, 'revenant');
      if (G.modeId === 'bossrush') dropPowerup(e.x - 52, e.y, 'recharge');
      buzz([20, 40, 30]);
    } else {
      explode(e.x, e.y, e.color, e.kind === 'tank' ? 34 : 20);
      shards(e.x, e.y, e.color, e.kind === 'tank' ? 12 : 7);
      G.shake = Math.max(G.shake, e.kind === 'tank' ? 8 : 3);
      if (e.kind === 'tank') { buzz(14); G.hitstop = 0.04; }
      // petite "pitié" : plus de bonus quand on est à court de vie
      const pity = player.hp < player.maxHp * 0.4 ? 1.6 : 1;
      if (G.modeId !== 'bossrush' && Math.random() < (e.kind === 'tank' ? 0.55 : e.kind === 'sniper' ? 0.25 : 0.11) * (hasSkill('scav') ? 2 : 1) * pity * DF().drops) dropPowerup(e.x, e.y);
    }
    updateHUD();
  }
  function dropPowerup(x, y, forced) {
    const pool = ['spread', 'shield', 'rapid', 'bomb', 'squad', 'freeze', 'seek', 'lance', 'recharge', 'double', 'mini', 'storm', 'ghost'];
    if (player.hp < 75) pool.push('repair', 'repair');
    if (Math.random() < 0.3) pool.push('orbit'); // bonus rare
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
    player.hp = G.modeId === 'onehit' ? 0 : Math.max(0, player.hp - Math.max(1, Math.round(dmg * (enemies.some((b) => b.kind === 'boss' && b.bk === 9) ? Math.min(1, DF().dmg) : DF().dmg) * (hasSkill('plating') ? 0.75 : 1))));
    player.invuln = 1.3;
    G.hurt = 0.7; G.glitch = 0.3;
    comboReset();
    G.shake = Math.max(G.shake, 14);
    burst(player.x, player.y, '#ff8b9e', 18, 260, 0.5);
    Sound.tone(130, 0.28, 'sawtooth', 0.08, 50);
    Sound.noise(0.25, 0.2, 1800, 100);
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
      Voice.say('Second chance', 0.6, 0.9);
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
          if (blk && e.bk === 7 && (e.refl = (e.refl || 0) + 1) % 7 === 0) foeShot(b.x, b.y, Math.atan2(player.y - b.y, player.x - b.x), 230, '#8ff0e0', 6, 10);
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
      const b = ebullets[i];
      if (!b) continue;
      const dx = b.x - player.x, dy = b.y - player.y, d2 = dx * dx + dy * dy;
      const rr = b.r + player.r * 0.72;
      if (d2 <= rr * rr) {
        ebullets.splice(i, 1);
        burst(b.x, b.y, b.color, 6, 160, 0.3);
        if (b.chill && player.invuln <= 0) { player.chill = 2.5; popup(player.x, player.y - 30, 'FROZEN', '#8fd8ff'); }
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
        { const pi = Object.keys(PU).indexOf(p.type); Sound.tone(520 + pi * 45, 0.14, 'triangle', 0.05, 900 + pi * 60); Sound.tone(780 + pi * 50, 0.2, 'sine', 0.025, 1500, 0.05); burst(player.x, player.y, p.color, 12, 220, 0.5); }
        if (p.type === 'spread') { player.spread = Math.max(player.spread, 10); showBanner('SPREAD', 'clear'); }
        else if (p.type === 'rapid') { player.rapid = Math.max(player.rapid, 9); showBanner('RAPID FIRE', 'clear'); }
        else if (p.type === 'shield') { player.shield = 12; showBanner('SHIELD', 'clear'); }
        else if (p.type === 'freeze') { G.freeze = 3.5; showBanner('CHRONO', 'clear'); Sound.tone(900, 0.4, 'sine', 0.06, 200); }
        else if (p.type === 'seek') { player.seek = Math.max(player.seek || 0, 10); showBanner('SEEKER', 'clear'); }
        else if (p.type === 'lance') { player.lance = Math.max(player.lance || 0, 9); showBanner('LANCE', 'clear'); }
        else if (p.type === 'recharge') { player.charge = beamNeed(); player.dashCd = 0; player.pulseCd = 0; showBanner('RECHARGED', 'clear'); }
        else if (p.type === 'double') { G.dbl = Math.max(G.dbl || 0, 15); showBanner('DOUBLE SCORE', 'clear'); }
        else if (p.type === 'orbit') { if (!(player.orbit > 0)) player.orbitN = 0; player.orbit = 10; showBanner('ORBIT', 'clear'); }
        else if (p.type === 'mini') { player.mini = 10; player.r = 8; showBanner('MINI', 'clear'); }
        else if (p.type === 'storm') { player.storm = 8; player.stormCd = 0; showBanner('STORM', 'clear'); }
        else if (p.type === 'ghost') { player.ghost = 5; player.invuln = Math.max(player.invuln, 5); showBanner('GHOST', 'clear'); }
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
      player.ghost = Math.max(0, (player.ghost || 0) - dt);
      if (player.mini > 0) { player.mini -= dt; if (player.mini <= 0) player.r = 15; }
      if (player.storm > 0) { // la foudre frappe un ennemi au hasard
        player.storm -= dt; player.stormCd -= dt;
        const t = enemies.filter((e) => e.y > 0 && !immune(e));
        if (player.stormCd <= 0 && t.length) {
          player.stormCd = 0.6;
          const e = t[Math.floor(Math.random() * t.length)];
          e.hp -= e.kind === 'boss' ? e.maxHp * 0.01 * (1 - (e.armor || 0)) : 4; e.flash = 1;
          ring(e.x, e.y, PU.storm, 220, 0.3); burst(e.x, e.y, PU.storm, 8, 180, 0.3); Sound.tone(700, 0.08, 'sawtooth', 0.03, 120);
          if (e.hp <= 0) destroyEnemy(enemies.indexOf(e));
        }
      }
      if (player.orbit > 0) { // deux orbes tournent et absorbent les tirs
        player.orbit -= dt;
        for (const d of [0, Math.PI]) {
          const ox = player.x + Math.cos(G.time * 4 + d) * 42, oy = player.y + Math.sin(G.time * 4 + d) * 42;
          for (let i = ebullets.length - 1; i >= 0; i--) if (Math.hypot(ebullets[i].x - ox, ebullets[i].y - oy) < ebullets[i].r + 11) { ebullets.splice(i, 1); player.orbitN++; }
          particles.push({ kind: 'dot', x: ox, y: oy, vx: 0, vy: 0, life: 0.12, maxLife: 0.12, color: PU.orbit, size: 7 });
        }
        if (player.orbit <= 0 && player.orbitN > 0) { // fin du bonus : les tirs absorbés repartent en cercle
          const n = Math.min(60, player.orbitN);
          for (let k = 0; k < n; k++) { const q = (k * TAU) / n - Math.PI / 2; bullets.push({ x: player.x, y: player.y, vx: Math.cos(q) * 460, vy: Math.sin(q) * 460, r: 4, dmg: 2 * SHIP.dmg, life: 2 }); }
          ring(player.x, player.y, PU.orbit, 500, 0.6); Sound.tone(300, 0.3, 'triangle', 0.06, 900);
          player.orbitN = 0;
        }
      }
      player.shield = Math.max(0, player.shield - dt);
      player.chill = Math.max(0, (player.chill || 0) - dt);
      player.fireCd -= dt;
      player.dashCd = Math.max(0, player.dashCd - dt);
      player.pulseCd = Math.max(0, player.pulseCd - dt);
      player.warp = Math.max(0, (player.warp || 0) - dt);
      if (player.beamT >= 0) {
        const before = player.beamT;
        player.beamT += dt;
        if (player.beamT >= BEAM.wind) {
          if (before < BEAM.wind) { Sound.tone(70, 0.9, 'sawtooth', 0.1, 40); Sound.noise(1.4, 0.22, 3200, 300); G.flash = Math.max(G.flash, 0.3); }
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
    updateHazards(fdt);
    updateWings(dt);
    updateAsteroids(fdt);
    updateEnemies(fdt);
    updatePowerups(dt);
    updateParticles(dt);
    collide();
    collideAsteroids();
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
    G.hurt = Math.max(0, (G.hurt || 0) - dt * 1.6);
    G.glitch = Math.max(0, (G.glitch || 0) - dt * 1.8);
    if (player.alive && player.hp <= 30 && G.mode === 'playing') {
      G.hb = (G.hb || 0) - dt;
      if (G.hb <= 0) { G.hb = 0.9; Sound.tone(70, 0.12, 'sine', 0.08, 45); Sound.tone(60, 0.12, 'sine', 0.07, 40, 0.16); }
    }
    for (let i = boomQ.length - 1; i >= 0; i--) {
      const b = boomQ[i];
      b.t -= dt;
      if (b.t <= 0) { explode(b.x, b.y, i % 2 ? '#ffd166' : '#ff8b9e', 22); G.shake = Math.max(G.shake, 9); boomQ.splice(i, 1); }
    }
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
    if (p.mini > 0) ctx.scale(0.6, 0.6);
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
    if (p.chill > 0) { ctx.globalAlpha = 0.45; disc(p.x, p.y, 23, '#8fd8ff'); ctx.globalAlpha = 1; }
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
      } else if (e.kind === 'bomber') {
        ctx.fillRect(-e.r * 1.2, -e.r * 0.4, e.r * 2.4, e.r * 0.8); disc(0, 0, e.r * 0.65, ctx.fillStyle);
        disc(0, e.r * 0.2, e.r * 0.25, '#2a0a05');
      } else if (e.kind === 'kamikaze') {
        ctx.rotate(e.ang - Math.PI / 2); poly(3, e.r * 1.2, Math.PI / 2); ctx.fill();
        disc(0, 0, e.r * 0.3, Math.floor(e.t * 10) % 2 ? '#ffffff' : '#3a0010');
      } else if (e.kind === 'spinner') {
        ctx.rotate(e.t * 2); ctx.fillRect(-e.r, -e.r * 0.25, e.r * 2, e.r * 0.5); ctx.fillRect(-e.r * 0.25, -e.r, e.r * 0.5, e.r * 2);
        disc(0, 0, e.r * 0.4, '#05302a');
      } else if (e.kind === 'healer') {
        disc(0, 0, e.r, ctx.fillStyle);
        ctx.fillStyle = '#063a06'; ctx.fillRect(-e.r * 0.6, -e.r * 0.18, e.r * 1.2, e.r * 0.36); ctx.fillRect(-e.r * 0.18, -e.r * 0.6, e.r * 0.36, e.r * 1.2);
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
    ctx.strokeStyle = SHIP.halo; ctx.lineWidth = 3;
    for (const b of bullets) { ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - b.vx * 0.025, b.y - b.vy * 0.025); ctx.stroke(); }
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
      else if (p.type === 'orbit') { ctx.arc(0, 0, 6, 0, TAU); ctx.stroke(); disc(6, 0, 2.5, '#f2feff'); }
      else if (p.type === 'mini') { ctx.moveTo(0, -3); ctx.lineTo(3, 3); ctx.lineTo(-3, 3); ctx.closePath(); ctx.stroke(); }
      else if (p.type === 'storm') { ctx.moveTo(-1, -7); ctx.lineTo(-4, 1); ctx.lineTo(0, 0); ctx.lineTo(-2, 7); ctx.moveTo(5, -5); ctx.lineTo(2, 1); ctx.lineTo(5, 1); ctx.stroke(); }
      else if (p.type === 'ghost') { ctx.arc(0, -1, 5, Math.PI, 0); ctx.lineTo(5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5, 6); ctx.closePath(); ctx.stroke(); }
      else if (p.type === 'revenant') { ctx.moveTo(0, -6); ctx.lineTo(0, 6); ctx.moveTo(-4, -2); ctx.lineTo(4, -2); ctx.stroke(); }
      else if (p.type === 'squad') { ctx.moveTo(-6, 4); ctx.lineTo(-3, -5); ctx.lineTo(0, 4); ctx.moveTo(0, 4); ctx.lineTo(3, -5); ctx.lineTo(6, 4); ctx.stroke(); }
      else { ctx.arc(0, 0, 5, 0, TAU); ctx.stroke(); disc(0, 0, 1.6, '#f2feff'); }
      ctx.font = '700 8px ui-monospace, Menlo, monospace'; ctx.textAlign = 'center'; ctx.fillStyle = p.color; ctx.globalAlpha = 0.9;
      ctx.fillText(PUNAME[p.type] || '', 0, p.r + 14);
      ctx.textAlign = 'left'; ctx.globalAlpha = 1;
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
      ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(x + w * 0.5 - 0.5, y - 2, 1, 11);
      if (boss.bk === FINAL) ctx.fillRect(x + w * 0.25 - 0.5, y - 2, 1, 11);
      ctx.fillStyle = 'rgba(255,190,200,.9)'; ctx.font = '600 10px ui-monospace, Menlo, monospace'; ctx.textAlign = 'center';
      ctx.fillText(boss.name + (boss.rage ? ' · ENRAGED' : '') + (immune(boss) ? ' · INVULNERABLE' : ''), W / 2, y - 7);
      ctx.fillStyle = 'rgba(220,235,255,.65)'; ctx.fillText(TRAITS[boss.bk], W / 2, y + 20);
      ctx.textAlign = 'left';
    }
    if (!boss && G.mode === 'playing' && G.waveActive && G.waveTotal > 0) {
      const k = clamp(1 - (G.remaining + enemies.length) / G.waveTotal, 0, 1), w = 96, x = (W - w) / 2;
      ctx.fillStyle = 'rgba(255,255,255,.1)'; ctx.fillRect(x, topY, w, 3);
      ctx.fillStyle = '#4de2ff'; ctx.fillRect(x, topY, w * k, 3);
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
    const t = [['SPREAD', player.spread, 10, PU.spread], ['RAPID', player.rapid, 9, PU.rapid], ['SHIELD', player.shield, 12, PU.shield], ['SQUAD', wings.length && wings[0].state === 'escort' ? wings[0].life : 0, 10, PU.squad], ['SEEKER', player.seek || 0, 10, PU.seek], ['LANCE', player.lance || 0, 9, PU.lance], ['CHRONO', G.freeze || 0, 3.5, PU.freeze], ['SCORE x2', G.dbl || 0, 15, PU.double], ['ORBIT', player.orbit || 0, 10, PU.orbit], ['MINI', player.mini || 0, 10, PU.mini], ['STORM', player.storm || 0, 8, PU.storm], ['GHOST', player.ghost || 0, 5, PU.ghost]];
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
    if (G.mode === 'playing' && G.mult >= 6) {
      ctx.strokeStyle = 'rgba(255,209,102,' + (0.12 + 0.08 * Math.sin(G.time * 6)).toFixed(2) + ')'; ctx.lineWidth = 8; ctx.strokeRect(0, 0, W, H);
    }
    if (player.alive && player.hp <= 30 && G.mode === 'playing') {
      ctx.strokeStyle = 'rgba(255,60,90,' + (0.25 + 0.25 * Math.sin(G.time * 8)).toFixed(2) + ')';
      ctx.lineWidth = 10; ctx.strokeRect(0, 0, W, H);
    }
    if (player.warp > 0) { ctx.fillStyle = 'rgba(80,140,255,.09)'; ctx.fillRect(0, 0, W, H); }
    if (G.freeze > 0) { ctx.fillStyle = 'rgba(140,200,255,.13)'; ctx.fillRect(0, 0, W, H); }
    if (G.hurt > 0) { ctx.strokeStyle = 'rgba(255,60,90,' + Math.min(0.8, G.hurt) + ')'; ctx.lineWidth = 16; ctx.strokeRect(0, 0, W, H); }
    if (G.flash > 0) { ctx.fillStyle = 'rgba(255,255,255,' + Math.min(0.7, G.flash) + ')'; ctx.fillRect(0, 0, W, H); }
  }

  function drawGlitch() {
    const n = 2 + Math.floor(G.glitch * 5);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let k = 0; k < n; k++) {
      const sh = Math.max(4, Math.floor(rand(6, 36) * DPR)), sy = Math.floor(rand(0, Math.max(1, canvas.height - sh)));
      const off = Math.floor(rand(-28, 28) * Math.min(1, G.glitch) * DPR * 1.2);
      ctx.drawImage(canvas, 0, sy, canvas.width, sh, off, sy, canvas.width, sh);
    }
    ctx.restore();
  }
  function render() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    drawBg();
    ctx.save();
    if (G.shake > 0.2) { const sk = G.shake * (SET.shake ? 0.6 : 0.12); ctx.translate(rand(-sk, sk), rand(-sk, sk)); }
    drawPowerups(); drawAsteroids(); drawEnemies(); drawLasers(); drawHazards();
    ctx.globalCompositeOperation = 'lighter'; drawBullets(); ctx.globalCompositeOperation = 'source-over';
    drawBeam(); drawWings(); drawPlayer();
    ctx.globalCompositeOperation = 'lighter'; drawParticles(); ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
    drawOverlayHud();
    drawNova();
    if (G.glitch > 0.02) drawGlitch();
  }

  /* --------------------------- flow / controls ----------------------- */
  let last = performance.now();

  function buzz(pattern) {
    if (!userActivated || !SET.haptics) return;
    const n = navigator;
    if (!n || typeof n.vibrate !== 'function') return;
    if (n.userActivation && n.userActivation.hasBeenActive === false) return;
    try { n.vibrate(pattern); } catch (err) { /* ignore */ }
  }
  function startGame() {
    Sound.ensure();
    Sound.arp([392, 523, 659, 784], 0.06, 'square', 0.03);
    bullets.length = ebullets.length = enemies.length = powerups.length = particles.length = texts.length = 0;
    lasers.length = 0; wings.length = 0; asteroids.length = 0; boomQ.length = 0;
    Object.assign(player, { x: W / 2, y: H * 0.8, maxHp: SHIP.hp, hp: SHIP.hp, fireCd: 0, invuln: 0, spread: 0, rapid: 0, shield: 0, orbit: 0, mini: 0, storm: 0, r: 15, ghost: 0, bombs: hasSkill('arsenal') ? 2 : 1, tilt: 0, alive: true, dashCd: 0, pulseCd: 0, face: 0, warp: 0, revived: false, charge: 0, beamT: -1, beamUses: 0, beamTick: 0, revenant: false, seek: 0, lance: 0, chill: 0 });
    hz.length = 0;
    Object.assign(G, {
      mode: 'playing', score: 0, time: 0, shake: 0, wave: 0, waveActive: false, wavePause: 1.3, remaining: 0,
      bossWave: false, spawnTimer: 0, nova: null, combo: 0, comboT: 0, mult: 1, maxCombo: 0, kills: 0, slow: 1, hitstop: 0, flash: 0, bs: 1,
      freeze: 0, dbl: 0, waveHit: false, perfects: 0, bossKills: 0, puTimer: rand(8, 16), astT: 9, waveTotal: 0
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
    Sound.gameOver(); G.glitch = 1;
    Sound.noise(0.5, 0.3, 600, 60); Sound.tone(55, 1.2, 'sawtooth', 0.12, 30); // impact du K.O.
    setTimeout(() => Voice.say('K. O.!', 0.1, 0.65), 450);
    buzz([40, 60, 80]);
    updateHUD();
    setTimeout(endGame, 900);
  }
  function endGame() {
    if (G.mode !== 'dying') return;
    G.mode = 'over'; G.slow = 1; G.glitch = 0;
    addStats();
    const isRecord = G.score > G.best;
    if (isRecord) { G.best = G.score; store.set(bestKey(), String(G.best)); }
    el.record.classList.toggle('hidden', !isRecord);
    el.finalScore.textContent = fmt(G.score);
    el.finalBest.textContent = fmt(G.best);
    const rank = G.score < 500 ? 'ROOKIE' : G.score < 2000 ? 'PILOT' : G.score < 5000 ? 'ACE' : G.score < 10000 ? 'COMMANDER' : 'LEGEND';
    el.extra.textContent = MODES[G.modeId].name + ' · ' + DF().name + ' · ' + rank + ' · WAVE ' + G.wave + ' · ' + G.kills + ' KILLS · COMBO ×' + G.maxCombo + (G.perfects ? ' · ' + G.perfects + ' PERFECT' : '');
    hc.best = '';
    updateHUD(); setHud(false);
    el.over.classList.remove('hidden');
  }
  function pauseGame() {
    if (G.mode !== 'playing') return;
    G.mode = 'paused'; G.glitch = 0; dragId = null; prev.clear();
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
  function addStats() {
    ST.runs++; ST.kills += G.kills; ST.time += G.time;
    store.set('nebula.stats', JSON.stringify(ST));
  }
  const statsLine = () => 'RUNS ' + ST.runs + ' · KILLS ' + fmt(ST.kills) + ' · ' + Math.round(ST.time / 60) + ' MIN PLAYED';
  function renderTrophies() {
    $('menu-grid').className = 'cards c3';
    const info = (t) => '<div class="sp-title">TROPHIES <i>' + got.length + '/' + TROPHIES.length + '</i></div><div class="srow sk"><em>' + (t ? t.name + ' — ' + t.desc : statsLine() + ' · tap a trophy for details') + '</em></div>';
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
    // code 1234 : liste des boss, pour affronter directement celui qu'on veut en Boss Rush
    if (store.get('nebula.pick') === '1') {
      const list = document.createElement('div');
      list.style.cssText = 'grid-column:1/-1;width:100%;display:grid;grid-template-columns:1fr 1fr;gap:6px;max-height:38vh;overflow:auto';
      BOSSES.forEach((b, i) => {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.textContent = (i + 1) + ' · ' + b.name;
        btn.style.cssText = 'padding:10px 6px;border-radius:8px;background:rgba(255,255,255,.06);color:' + b.color + ';border:1px solid ' + b.color + ';font:inherit';
        btn.addEventListener('click', () => { setMode('bossrush'); startGame(); G.wave = i; el.wave.textContent = 'WAVE ' + (i + 1); });
        list.appendChild(btn);
      });
      $('menu-grid').appendChild(list);
    }
    const go = () => {
      const v = ($('code-in').value || '').trim();
      if (!v) return;
      if (v === '1234') {
        store.set('nebula.pick', '1'); Sound.tone(600, 0.3, 'triangle', 0.07, 1600);
        renderRedeem();
        $('menu-tag').textContent = 'CODE ACCEPTED · pick any boss below!';
        return;
      }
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
  function renderSettings() {
    $('menu-grid').className = 'cards c3';
    const defs = [['music', '♪', 'MUSIC'], ['voice', '◉', 'VOICE'], ['haptics', '▥', 'VIBRATION'], ['shake', '≋', 'SCREEN SHAKE']];
    $('menu-stats').innerHTML = '<div class="sp-title">SETTINGS <i>SAVED</i></div><div class="srow sk"><em>Tap a card to switch it on or off.</em></div>';
    $('menu-grid').innerHTML = defs.map((d) => '<button class="card skin' + (SET[d[0]] ? ' on' : '') + '" data-set="' + d[0] + '"><span>' + d[1] + '</span><b>' + d[2] + '</b><i>' + (SET[d[0]] ? 'ON' : 'OFF') + '</i></button>').join('');
    $('menu-grid').querySelectorAll('[data-set]').forEach((c) => c.addEventListener('click', () => {
      const k = c.dataset.set;
      SET[k] = SET[k] ? 0 : 1;
      store.set('nebula.set', JSON.stringify(SET));
      Sound.tone(700, 0.08, 'triangle', 0.04, 1000);
      if (k === 'haptics' && SET.haptics) buzz(40);
      renderSettings();
    }));
  }
  let menuFrom = null;
  document.querySelectorAll('[data-menu]').forEach((b) => b.addEventListener('click', () => {
    const kind = b.dataset.menu;
    $('menu-title').textContent = kind.toUpperCase();
    $('menu-tag').textContent = kind === 'skins' ? 'Tap a ship to equip it.' : kind === 'modes' ? 'Pick a game mode. It applies to your next run.' : kind === 'trophies' ? 'Complete goals to unlock trophies.' : kind === 'redeem' ? 'Type your code and press REDEEM.' : kind === 'difficulty' ? 'Applies to your next run. Records are kept per level.' : kind === 'settings' ? 'Music, voice, vibration and screen shake.' : 'Equip up to 3 skills.';
    if (kind === 'skins') renderSkins(); else if (kind === 'modes') renderModes(); else if (kind === 'trophies') renderTrophies(); else if (kind === 'redeem') renderRedeem(); else if (kind === 'difficulty') renderDiff(); else if (kind === 'settings') renderSettings(); else renderSkills();
    menuFrom = b.closest('.overlay');
    if (menuFrom) menuFrom.classList.add('hidden');
    $('overlay-menu').classList.remove('hidden');
  }));
  $('btn-menu-back').addEventListener('click', () => {
    $('overlay-menu').classList.add('hidden');
    (menuFrom || el.start).classList.remove('hidden');
  });
  function quitRun() {
    if (G.time > 5) addStats();
    if (G.score > G.best) { G.best = G.score; store.set(bestKey(), String(G.best)); }
    bullets.length = ebullets.length = enemies.length = powerups.length = particles.length = texts.length = 0;
    lasers.length = 0; wings.length = 0; asteroids.length = 0; boomQ.length = 0;
    Object.assign(player, { alive: false, beamT: -1, charge: 0, beamUses: 0 });
    Object.assign(G, { mode: 'start', slow: 1, nova: null, hitstop: 0, flash: 0, shake: 0, glitch: 0 });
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
  document.addEventListener('click', (e) => { if (e.target && e.target.closest && e.target.closest('.chip,.cta,.card')) { Sound.ensure(); Sound.tone(520, 0.05, 'triangle', 0.03, 760); } });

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
