(() => {
  'use strict';

  // ===== helpers
  const clamp = (v,a,b) => Math.max(a, Math.min(b,v));
  const lerp = (a,b,t) => a + (b-a)*t;
  const rand = (a,b) => a + Math.random()*(b-a);
  const dist2 = (ax,ay,bx,by) => {
    const dx = ax-bx, dy = ay-by; return dx*dx+dy*dy;
  };
  const easeOut = t => 1 - Math.pow(1-t,3);

  // ===== DOM
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d', { alpha: true });

  const scoreEl = document.getElementById('score');
  const comboEl = document.getElementById('combo');
  const bestEl  = document.getElementById('best');
  const hungerFill = document.getElementById('hungerFill');
  const hungerGlow = document.getElementById('hungerGlow');
  const hungerText = document.getElementById('hungerText');
  const moodEl = document.getElementById('mood');

  const overlay = document.getElementById('overlay');
  const calib = document.getElementById('calib');
  const btnStart = document.getElementById('btnStart');
  const btnHow = document.getElementById('btnHow');
  const btnBack = document.getElementById('btnBack');
  const btnSave = document.getElementById('btnSave');

  const btnPause = document.getElementById('btnPause');
  const btnSound = document.getElementById('btnSound');
  const btnReset = document.getElementById('btnReset');

  const treatsEl = document.getElementById('treats');
  const questEl = document.getElementById('quest');
  const toast = document.getElementById('toast');

  const mx = document.getElementById('mx');
  const my = document.getElementById('my');
  const mr = document.getElementById('mr');

  // ===== assets
  const IMG = {
    face: new Image(),
    rest: new Image(),
  };
  IMG.face.src = './assets/dog_face.jpg';
  IMG.rest.src = './assets/dog_rest.jpg';

  function coverRect(imgW,imgH, rectW,rectH){
    const s = Math.max(rectW/imgW, rectH/imgH);
    const w = imgW*s, h = imgH*s;
    const x = (rectW-w)/2, y = (rectH-h)/2;
    return {x,y,w,h,s};
  }

  // ===== persistent config
  const DEFAULT_MOUTH = { x: 0.51, y: 0.55, r: 0.075 }; // normalized on face image
  const saved = JSON.parse(localStorage.getItem('mofu_mouth') || 'null');
  const mouthCfg = saved || DEFAULT_MOUTH;

  // init sliders
  mx.value = Math.round(mouthCfg.x * 100);
  my.value = Math.round(mouthCfg.y * 100);
  mr.value = Math.round(mouthCfg.r * 100);

  // ===== audio (richer than beep)
  let audioOn = true;
  let AC = null;
  function ensureAC(){
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume().catch(()=>{});
  }
  function pluck(freq=440, dur=0.12, gain=0.12, type='triangle'){
    if (!audioOn) return;
    try{
      ensureAC();
      const t0 = AC.currentTime;
      const o = AC.createOscillator();
      const g = AC.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t0);
      o.frequency.exponentialRampToValueAtTime(freq*1.25, t0 + dur*0.55);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(AC.destination);
      o.start(t0); o.stop(t0+dur+0.02);
    }catch(_){}
  }
  function hitSound(mult=1){
    pluck(520*mult, 0.11, 0.10, 'triangle');
    pluck(780*mult, 0.08, 0.06, 'sine');
  }
  function treatSound(){
    pluck(392, 0.18, 0.12, 'triangle');
    pluck(523.25, 0.18, 0.08, 'sine');
    pluck(659.25, 0.18, 0.06, 'sine');
  }
  function missSound(){ pluck(196, 0.14, 0.08, 'sawtooth'); }

  // ===== state
  const S = {
    running: false,
    paused: false,
    t: 0,
    last: 0,
    dt: 0,

    // progression
    score: 0,
    best: Number(localStorage.getItem('mofu_best') || 0),
    combo: 0,
    comboTime: 0,
    treats: Number(localStorage.getItem('mofu_treats') || 0),
    questTarget: 10,
    questProgress: 0,

    hunger: 0.78, // 0..1
    mood: 'ごきげん',

    // visuals
    camShake: 0,
    vignette: 0.35,
    scene: 0, // 0 rest -> 1 face
    sceneVel: 0,

    pellets: [],
    particles: [],
    splashes: [],

    pointer: {x:0,y:0, down:false, id:null, downT:0, downX:0, downY:0, moved:false},
  };

  bestEl.textContent = S.best;
  treatsEl.textContent = S.treats;
  questEl.textContent = `${S.questTarget}回食べさせよう`;

  // ===== toast
  let toastTimer = 0;
  function showToast(msg){
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(()=> toast.classList.remove('show'), 1200);
  }

  // ===== resizing
  function resize(){
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
  }
  window.addEventListener('resize', resize, {passive:true});

  // ===== input mapping
  function posFromEvent(e){
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left), y: (e.clientY - r.top) };
  }

  function spawnFood(x, y, kind='kibble', impulse=null){
    const w = canvas.getBoundingClientRect().width;
    const h = canvas.getBoundingClientRect().height;

    const isTreat = kind === 'treat';
    const r = isTreat ? rand(9, 12) : rand(6, 8);
    const p = {
      kind,
      x: clamp(x, 22, w-22),
      y: clamp(y, 12, h-12) - 40,
      vx: impulse ? impulse.vx : rand(-35, 35),
      vy: impulse ? impulse.vy : 0,
      r,
      rot: rand(0, Math.PI*2),
      vr: rand(-6,6),
      age: 0,
      alive: true,
    };
    S.pellets.push(p);
    S.camShake = Math.min(1, S.camShake + (isTreat ? 0.20 : 0.12));
    pluck(isTreat ? 330 : 250, 0.06, 0.06, 'sine');
  }

  function burst(x,y, power=1, hue='white'){
    const count = Math.floor(10 + power*10);
    for(let i=0;i<count;i++){
      const a = rand(0, Math.PI*2);
      const sp = rand(90, 240) * (0.7 + power*0.6);
      S.particles.push({
        x,y,
        vx: Math.cos(a)*sp,
        vy: Math.sin(a)*sp - rand(60,140),
        t:0,
        life: rand(0.35, 0.75),
        r: rand(1.8, 3.8),
        hue,
      });
    }
    // splash ring
    S.splashes.push({x,y,t:0,life:0.35, r: 10, power});
  }

  // pointer interactions:
  // - tap: kibble drop
  // - long press: rapid kibble
  // - swipe: treat throw
  function pointerDown(e){
    if (!S.running || S.paused) return;
    ensureAC(); // user gesture
    canvas.setPointerCapture(e.pointerId);
    const p = posFromEvent(e);
    S.pointer = {x:p.x,y:p.y, down:true, id:e.pointerId, downT:performance.now(), downX:p.x, downY:p.y, moved:false};
    // tiny preview tick
    pluck(240, 0.04, 0.035, 'sine');
  }
  function pointerMove(e){
    if (!S.pointer.down || S.pointer.id !== e.pointerId) return;
    const p = posFromEvent(e);
    S.pointer.x = p.x; S.pointer.y = p.y;
    const dx = p.x - S.pointer.downX, dy = p.y - S.pointer.downY;
    if (dx*dx + dy*dy > 14*14) S.pointer.moved = true;
  }
  function pointerUp(e){
    if (!S.pointer.down || S.pointer.id !== e.pointerId) return;
    const upT = performance.now();
    const p = posFromEvent(e);
    const dt = upT - S.pointer.downT;
    const dx = p.x - S.pointer.downX;
    const dy = p.y - S.pointer.downY;
    const v2 = dx*dx + dy*dy;

    if (v2 > 40*40 && dt < 450){
      // swipe => treat throw
      const impulse = { vx: dx * 2.4, vy: dy * 2.0 - 180 };
      spawnFood(S.pointer.downX, S.pointer.downY, 'treat', impulse);
      treatSound();
      showToast('🍖 おやつ！');
    } else {
      // tap => kibble
      spawnFood(p.x, p.y, 'kibble');
    }

    S.pointer.down = false;
    S.pointer.id = null;
  }
  function pointerCancel(){
    S.pointer.down = false;
    S.pointer.id = null;
  }

  canvas.addEventListener('pointerdown', pointerDown, {passive:true});
  canvas.addEventListener('pointermove', pointerMove, {passive:true});
  canvas.addEventListener('pointerup', pointerUp, {passive:true});
  canvas.addEventListener('pointercancel', pointerCancel, {passive:true});

  // long-press auto feed
  function longPressFeed(){
    if (!S.pointer.down || S.paused) return;
    const held = performance.now() - S.pointer.downT;
    if (held > 320 && !S.pointer.moved){
      // rate increases with time
      const rate = clamp((held - 320) / 900, 0, 1);
      if (Math.random() < 0.18 + rate*0.32){
        spawnFood(S.pointer.x, S.pointer.y, 'kibble');
      }
    }
  }

  // ===== UI actions
  btnStart.addEventListener('click', () => startGame());
  btnHow.addEventListener('click', () => {
    calib.classList.remove('hidden');
    overlay.querySelector('.panel').classList.add('hidden');
  });
  btnBack.addEventListener('click', () => {
    calib.classList.add('hidden');
    overlay.querySelector('.panel').classList.remove('hidden');
  });
  btnSave.addEventListener('click', () => {
    mouthCfg.x = Number(mx.value)/100;
    mouthCfg.y = Number(my.value)/100;
    mouthCfg.r = Number(mr.value)/100;
    localStorage.setItem('mofu_mouth', JSON.stringify(mouthCfg));
    showToast('✅ 保存したよ');
  });

  btnPause.addEventListener('click', () => {
    if (!S.running) return;
    S.paused = !S.paused;
    btnPause.textContent = S.paused ? '▶️' : '⏸';
    showToast(S.paused ? '一時停止' : '再開');
    if (!S.paused) {
      S.last = performance.now()/1000;
      requestAnimationFrame(loop);
    }
  });

  btnSound.addEventListener('click', () => {
    audioOn = !Hook.audioOn;
    Hook.audioOn = audioOn;
    btnSound.textContent = audioOn ? '🔊 ON' : '🔈 OFF';
    showToast(audioOn ? 'サウンド ON' : 'サウンド OFF');
  });

  btnReset.addEventListener('click', () => {
    localStorage.removeItem('mofu_best');
    localStorage.removeItem('mofu_treats');
    S.best = 0; S.treats = 0;
    bestEl.textContent = '0';
    treatsEl.textContent = '0';
    showToast('リセットしたよ');
  });

  // Slight indirection so btnSound can toggle while keeping closure stable.
  const Hook = { audioOn: true };
  Object.defineProperty(Hook, 'audioOn', {
    get(){ return audioOn; },
    set(v){ audioOn = v; }
  });

  // ===== game start
  function startGame(){
    overlay.style.display = 'none';
    S.running = true;
    S.paused = false;
    S.score = 0; S.combo = 0; S.comboTime = 0;
    S.hunger = 0.78;
    S.questProgress = 0;
    S.pellets.length = 0;
    S.particles.length = 0;
    S.splashes.length = 0;
    S.scene = 0.35; // start from rest, move to face
    S.sceneVel = 0;
    S.camShake = 0;
    scoreEl.textContent = '0';
    comboEl.textContent = '0';
    questEl.textContent = `${S.questTarget}回食べさせよう`;
    resize();
    S.last = performance.now()/1000;
    requestAnimationFrame(loop);
  }

  // ===== render helpers
  function mouthWorld(rect){
    return {
      x: rect.x + rect.w * mouthCfg.x,
      y: rect.y + rect.h * mouthCfg.y,
      r: rect.w * mouthCfg.r,
    };
  }

  function drawBackground(w,h){
    // parallax gradient + subtle stars
    ctx.save();
    ctx.globalAlpha = 0.18;
    for (let i=0;i<52;i++){
      const x = (Math.sin(S.t*0.17 + i*1.3)*0.5+0.5)*w;
      const y = (Math.cos(S.t*0.13 + i*0.9)*0.5+0.5)*h;
      ctx.beginPath();
      ctx.arc(x,y, 0.8 + (i%4)*0.4, 0, Math.PI*2);
      ctx.fillStyle = 'white';
      ctx.fill();
    }
    ctx.restore();

    // vignette
    ctx.save();
    const g = ctx.createRadialGradient(w*0.5, h*0.45, 50, w*0.5, h*0.45, Math.max(w,h)*0.9);
    g.addColorStop(0, 'rgba(255,255,255,0.05)');
    g.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = g;
    ctx.fillRect(0,0,w,h);
    ctx.restore();
  }

  function drawScene(w,h){
    // Crossfade between rest and face with a "cinematic" blur layer
    const rest = IMG.rest, face = IMG.face;

    const s = S.scene; // 0..1
    const rRect = coverRect(rest.naturalWidth, rest.naturalHeight, w, h);
    const fRect = coverRect(face.naturalWidth, face.naturalHeight, w, h);

    // rest layer (slight zoom)
    ctx.save();
    ctx.globalAlpha = 1 - s;
    const z1 = 1 + 0.015*Math.sin(S.t*0.35);
    ctx.translate(w*0.5, h*0.5);
    ctx.scale(z1,z1);
    ctx.translate(-w*0.5, -h*0.5);
    ctx.filter = 'blur(6px)';
    ctx.drawImage(rest, rRect.x, rRect.y, rRect.w, rRect.h);
    ctx.filter = 'none';
    ctx.globalAlpha *= 0.85;
    ctx.drawImage(rest, rRect.x, rRect.y, rRect.w, rRect.h);
    ctx.restore();

    // face layer (ken burns)
    ctx.save();
    ctx.globalAlpha = s;
    const z2 = 1.02 + 0.02*Math.sin(S.t*0.22 + 1.2);
    const panx = Math.sin(S.t*0.18)*14;
    const pany = Math.cos(S.t*0.15)*10;
    ctx.translate(w*0.5+panx, h*0.5+pany);
    ctx.scale(z2,z2);
    ctx.translate(-w*0.5, -h*0.5);
    ctx.filter = 'blur(8px)';
    ctx.drawImage(face, fRect.x, fRect.y, fRect.w, fRect.h);
    ctx.filter = 'none';
    ctx.globalAlpha *= 0.92;
    ctx.drawImage(face, fRect.x, fRect.y, fRect.w, fRect.h);
    ctx.restore();

    return { fRect, rRect };
  }

  // ===== loop
  function loop(ts){
    if (!S.running || S.paused) return;

    const now = ts/1000;
    S.dt = clamp(now - S.last, 0, 1/20);
    S.last = now;
    S.t += S.dt;

    // hunger drains (slightly faster with high score to keep flow)
    const drain = 0.018 + clamp(S.score/250, 0, 0.018);
    S.hunger = clamp(S.hunger - S.dt * drain, 0, 1);

    // scene transitions: if hungry -> more face (begging), if full -> more rest
    const targetScene = S.hunger < 0.45 ? 0.95 : (S.hunger > 0.86 ? 0.25 : 0.70);
    S.sceneVel += (targetScene - S.scene) * S.dt * 1.6;
    S.sceneVel *= Math.pow(0.80, S.dt*60);
    S.scene = clamp(S.scene + S.sceneVel * S.dt, 0, 1);

    // combo timeout
    if (S.combo > 0){
      S.comboTime -= S.dt;
      if (S.comboTime <= 0){
        S.combo = 0;
        comboEl.textContent = '0';
        showToast('コンボ終了');
      }
    }

    // long press autofeed
    longPressFeed();

    // update pellets & particles
    const w = canvas.getBoundingClientRect().width;
    const h = canvas.getBoundingClientRect().height;

    for (const p of S.pellets){
      p.age += S.dt;
      p.vy += 720*S.dt;
      p.vx *= Math.pow(0.992, S.dt*60);
      p.x += p.vx*S.dt;
      p.y += p.vy*S.dt;
      p.rot += p.vr*S.dt;

      // floor bounce
      if (p.y > h - 26){
        p.y = h - 26;
        p.vy *= -0.32;
        p.vx *= 0.76;
        if (Math.abs(p.vy) < 70) p.vy = 0;
      }
      // walls
      if (p.x < 18){ p.x=18; p.vx *= -0.42; }
      if (p.x > w-18){ p.x=w-18; p.vx *= -0.42; }

      // timeout
      if (p.age > 6.5) p.alive = false;
    }

    for (const pt of S.particles){
      pt.t += S.dt;
      pt.vy += 900*S.dt;
      pt.x += pt.vx*S.dt;
      pt.y += pt.vy*S.dt;
      pt.vx *= Math.pow(0.985, S.dt*60);
      pt.vy *= Math.pow(0.990, S.dt*60);
    }
    S.particles = S.particles.filter(pt => pt.t < pt.life);

    for (const sp of S.splashes){
      sp.t += S.dt;
      sp.r += 260*S.dt*sp.power;
    }
    S.splashes = S.splashes.filter(sp => sp.t < sp.life);

    // collision with mouth (face image rect)
    const face = IMG.face;
    let mouth = null;
    let fRect = null;

    if (face.complete && face.naturalWidth){
      fRect = coverRect(face.naturalWidth, face.naturalHeight, w, h);
      mouth = mouthWorld(fRect);
    }

    if (mouth){
      for (const p of S.pellets){
        if (!p.alive) continue;
        const rr = mouth.r + p.r*(p.kind==='treat'? 1.3 : 1.15);
        if (dist2(p.x,p.y,mouth.x,mouth.y) <= rr*rr){
          // eat!
          p.alive = false;

          const isTreat = p.kind==='treat';
          const base = isTreat ? 6 : 1;
          const mult = 1 + clamp(S.combo/10, 0, 1.5);
          const gain = Math.round(base * mult);

          S.score += gain;
          scoreEl.textContent = String(S.score);

          // combo
          S.combo = clamp(S.combo + (isTreat?2:1), 0, 99);
          S.comboTime = 2.2;
          comboEl.textContent = String(S.combo);

          // hunger
          S.hunger = clamp(S.hunger + (isTreat?0.20:0.11), 0, 1);

          // fx
          S.camShake = Math.min(1, S.camShake + (isTreat?0.40:0.26));
          burst(mouth.x, mouth.y, isTreat?1.35:0.9);
          if (isTreat) treatSound(); else hitSound(1 + mult*0.06);

          // quest / treats
          S.questProgress += 1;
          if (S.questProgress >= S.questTarget){
            S.questProgress = 0;
            S.treats += 1;
            localStorage.setItem('mofu_treats', String(S.treats));
            treatsEl.textContent = String(S.treats);
            showToast('🎁 ごほうび +1');
            pluck(880, 0.14, 0.10, 'sine');
          }
          questEl.textContent = `${S.questTarget}回食べさせよう（${S.questProgress}/${S.questTarget}）`;

          // best
          if (S.score > S.best){
            S.best = S.score;
            localStorage.setItem('mofu_best', String(S.best));
            bestEl.textContent = String(S.best);
          }
        }
      }
    }

    // remove dead
    S.pellets = S.pellets.filter(p => p.alive);

    // mood text
    let mood = 'ごきげん';
    if (S.hunger < 0.18) mood = 'おなかぺこぺこ…';
    else if (S.hunger < 0.40) mood = 'おねだり中';
    else if (S.hunger > 0.88) mood = '満足そう';
    if (S.combo >= 10) mood = 'ノリノリ！';
    S.mood = mood;
    moodEl.textContent = mood;

    // UI meter
    const pct = Math.round(S.hunger*100);
    hungerFill.style.width = pct + '%';
    hungerText.textContent = pct + '%';
    hungerGlow.style.opacity = String(0.22 + 0.25*(S.combo>0 ? 1 : 0));

    // camera shake
    S.camShake = clamp(S.camShake - S.dt*1.8, 0, 1);

    // render
    render();

    requestAnimationFrame(loop);
  }

  function render(){
    const w = canvas.getBoundingClientRect().width;
    const h = canvas.getBoundingClientRect().height;

    const s = S.camShake;
    const sx = (Math.random()-0.5) * 7.5 * s;
    const sy = (Math.random()-0.5) * 7.5 * s;

    ctx.save();
    ctx.clearRect(0,0,w,h);
    ctx.translate(sx,sy);

    drawBackground(w,h);

    // show loading if needed
    if (!IMG.face.complete || !IMG.rest.complete || !IMG.face.naturalWidth || !IMG.rest.naturalWidth){
      ctx.fillStyle = 'rgba(255,255,255,.10)';
      ctx.fillRect(0,0,w,h);
      ctx.fillStyle = 'rgba(255,255,255,.88)';
      ctx.font = '800 16px system-ui';
      ctx.fillText('読み込み中…', 18, 28);
      ctx.restore();
      return;
    }

    const { fRect } = drawScene(w,h);

    // subtle cinematic color wash based on hunger
    ctx.save();
    const low = clamp((0.45 - S.hunger) / 0.45, 0, 1);
    ctx.globalAlpha = 0.20 * low;
    const g = ctx.createRadialGradient(w*0.5, h*0.5, 80, w*0.5, h*0.5, Math.max(w,h)*0.7);
    g.addColorStop(0,'rgba(255,140,200,.25)');
    g.addColorStop(1,'rgba(255,140,200,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0,0,w,h);
    ctx.restore();

    // pellets
    for (const p of S.pellets){
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);

      // shadow
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = 'rgba(0,0,0,.75)';
      ctx.beginPath();
      ctx.ellipse(2.5, 3.5, p.r*1.05, p.r*0.70, 0, 0, Math.PI*2);
      ctx.fill();

      ctx.globalAlpha = 1.0;

      if (p.kind === 'treat'){
        // soft meat cube
        ctx.fillStyle = '#E07A7A';
        roundRect(-p.r, -p.r, p.r*2, p.r*2, Math.max(4, p.r*0.55));
        ctx.fill();

        ctx.fillStyle = 'rgba(255,255,255,.28)';
        ctx.beginPath();
        ctx.ellipse(-p.r*0.2, -p.r*0.3, p.r*0.55, p.r*0.35, 0, 0, Math.PI*2);
        ctx.fill();
      } else {
        // kibble
        ctx.fillStyle = '#F3C26A';
        roundRect(-p.r, -p.r, p.r*2, p.r*2, Math.max(3, p.r*0.55));
        ctx.fill();

        ctx.fillStyle = 'rgba(255,255,255,.32)';
        ctx.beginPath();
        ctx.ellipse(-p.r*0.25, -p.r*0.35, p.r*0.45, p.r*0.35, 0, 0, Math.PI*2);
        ctx.fill();
      }

      ctx.restore();
    }

    // particles
    for (const pt of S.particles){
      const u = pt.t/pt.life;
      const a = 1 - easeOut(u);
      ctx.save();
      ctx.globalAlpha = a*0.9;
      ctx.fillStyle = 'rgba(255,255,255,.92)';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI*2);
      ctx.fill();
      ctx.restore();
    }

    // splashes
    for (const sp of S.splashes){
      const u = sp.t/sp.life;
      const a = 1 - u;
      ctx.save();
      ctx.globalAlpha = a*0.45;
      ctx.strokeStyle = 'rgba(255,255,255,.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI*2);
      ctx.stroke();
      ctx.restore();
    }

    // mouth indicator while calibration panel is visible (for accuracy)
    if (overlay.style.display !== 'none' && !calib.classList.contains('hidden')){
      const m = mouthWorld(fRect);
      ctx.save();
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = 'rgba(255,80,110,.95)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI*2);
      ctx.stroke();
      ctx.restore();
    }

    // ground shade
    ctx.save();
    const g2 = ctx.createLinearGradient(0, h-160, 0, h);
    g2.addColorStop(0, 'rgba(0,0,0,0)');
    g2.addColorStop(1, 'rgba(0,0,0,0.60)');
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = g2;
    ctx.fillRect(0,h-170,w,170);
    ctx.restore();

    ctx.restore();
  }

  function roundRect(x,y,w,h,r){
    r = Math.min(r, w/2, h/2);
    ctx.beginPath();
    ctx.moveTo(x+r, y);
    ctx.arcTo(x+w, y, x+w, y+h, r);
    ctx.arcTo(x+w, y+h, x, y+h, r);
    ctx.arcTo(x, y+h, x, y, r);
    ctx.arcTo(x, y, x+w, y, r);
    ctx.closePath();
  }

  // ===== overlay calibration preview (show circle live)
  function onCalibChange(){
    mouthCfg.x = Number(mx.value)/100;
    mouthCfg.y = Number(my.value)/100;
    mouthCfg.r = Number(mr.value)/100;
  }
  mx.addEventListener('input', onCalibChange);
  my.addEventListener('input', onCalibChange);
  mr.addEventListener('input', onCalibChange);

  // ===== initial
  resize();
  // keep overlay visible until start; render a static frame with rest image if loaded
  function bootRender(){
    const w = canvas.getBoundingClientRect().width;
    const h = canvas.getBoundingClientRect().height;
    ctx.clearRect(0,0,w,h);
    drawBackground(w,h);
    if (IMG.rest.complete && IMG.rest.naturalWidth){
      const rr = coverRect(IMG.rest.naturalWidth, IMG.rest.naturalHeight, w, h);
      ctx.save();
      ctx.globalAlpha = 0.95;
      ctx.filter = 'blur(8px)';
      ctx.drawImage(IMG.rest, rr.x, rr.y, rr.w, rr.h);
      ctx.filter = 'none';
      ctx.globalAlpha = 0.65;
      ctx.drawImage(IMG.rest, rr.x, rr.y, rr.w, rr.h);
      ctx.restore();
    } else {
      ctx.fillStyle='rgba(255,255,255,.10)';
      ctx.fillRect(0,0,w,h);
    }
    requestAnimationFrame(bootRender);
  }
  requestAnimationFrame(bootRender);

  // set default sound UI
  btnSound.textContent = audioOn ? '🔊 ON' : '🔈 OFF';
})();