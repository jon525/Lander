/**
 * Lunar Lander Rescue - Authentic Vector Arcade
 */

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

// --- Authentic Constants ---
const CONFIG = {
    GRAVITY: 140,       // px/sec^2
    THRUST: 260,        // px/sec^2
    ROTATE_SPEED: 2.6,  // rad/sec
    STABILIZATION: 0.4, // rad/sec^2 dampening
    SAFE_V: 85,         // px/sec
    SAFE_H: 65,         // px/sec
    SAFE_ANGLE: 0.21,   // ~12 degrees
    FUEL_RATE: 25,      // fuel/sec
    INITIAL_FUEL: 1000,
    GLOW: 12,
    PERSISTENCE: 0.18,  // Phosphor fade
    IDLE_TIMEOUT: 20000 // 20 seconds
};

// --- Game State ---
const state = {
    lander: {
        x: 0, y: 0,
        vx: 0, vy: 0,
        angle: 0,
        fuel: CONFIG.INITIAL_FUEL,
        dead: false,
        landed: false,
        contacting: false,
        crashTime: 0
    },
    terrain: [],
    pads: [],
    astronauts: [],
    score: 0,
    hiScore: localStorage.getItem('ll_hiscore') || 0,
    rescued: 0,
    level: 1,
    keys: {},
    lastTime: 0,
    lastInputTime: Date.now(),
    isAttractMode: true,
    particles: []
};

// --- Input System ---
const setupInput = () => {
    const recordInput = () => {
        state.lastInputTime = Date.now();
        if (state.isAttractMode) exitAttractMode();
    };

    window.addEventListener('keydown', e => {
        state.keys[e.code] = true;
        recordInput();
        if (e.code === 'KeyR' && (state.lander.dead || state.lander.landed)) initGame();
    });
    window.addEventListener('keyup', e => state.keys[e.code] = false);

    const bindBtn = (id, key) => {
        const btn = document.getElementById(id);
        btn.addEventListener('pointerdown', e => {
            e.preventDefault();
            state.keys[key] = true;
            recordInput();
        });
        btn.addEventListener('pointerup', e => {
            e.preventDefault();
            state.keys[key] = false;
        });
        btn.addEventListener('pointerleave', () => state.keys[key] = false);
    };

    bindBtn('btn-left', 'ArrowLeft');
    bindBtn('btn-right', 'ArrowRight');
    bindBtn('btn-thrust', 'ArrowUp');

    canvas.addEventListener('pointerdown', recordInput);
    document.getElementById('attract-overlay').addEventListener('pointerdown', recordInput);
    document.getElementById('overlay').addEventListener('pointerdown', () => {
        if (state.lander.dead || state.lander.landed) initGame();
    });
};

// --- Terrain Generation ---
let seed = 1;
const random = () => {
    const x = Math.sin(seed++) * 10000;
    return x - Math.floor(x);
};

const generateLevel = (lvl) => {
    seed = lvl * 555;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const segments = 45;
    const step = w / segments;
    const points = [];
    state.pads = [];
    state.astronauts = [];

    let curY = h * 0.75 + (random() - 0.5) * 100;
    const minPads = Math.max(1, 4 - lvl);

    for (let i = 0; i <= segments; i++) {
        let x = i * step;
        const isPadArea = i > 4 && i < segments - 4 && random() < 0.15 && state.pads.length < minPads;

        if (isPadArea) {
            const padW = Math.max(40, 100 - lvl * 8);
            state.pads.push({ x: x, x2: x + padW, y: curY });
            points.push({ x: x, y: curY });
            points.push({ x: x + padW, y: curY });
            state.astronauts.push({ x: x + padW / 2, y: curY - 5, rescued: false });
            i += Math.ceil(padW / step);
        } else {
            curY += (random() - 0.5) * 70;
            curY = Math.min(h * 0.95, Math.max(h * 0.4, curY));
            points.push({ x: x, y: curY });
        }
    }
    state.terrain = points;
};

// --- Physics Engine ---
const updatePhysics = (dt) => {
    const l = state.lander;
    if (l.dead || l.landed) return;

    // 1. Rotation
    let rotateInput = 0;
    if (state.keys['ArrowLeft']) rotateInput -= 1;
    if (state.keys['ArrowRight']) rotateInput += 1;

    l.angle += rotateInput * CONFIG.ROTATE_SPEED * dt;

    // Subtle stabilization
    if (rotateInput === 0) {
        if (Math.abs(l.angle) < 0.01) l.angle = 0;
        else l.angle *= (1 - 0.5 * dt);
    }

    // 2. Thrust and Integration
    let ax = 0, ay = CONFIG.GRAVITY;
    if (state.keys['ArrowUp'] && l.fuel > 0) {
        ax = Math.sin(l.angle) * CONFIG.THRUST;
        ay -= Math.cos(l.angle) * CONFIG.THRUST;
        l.fuel -= CONFIG.FUEL_RATE * dt;
        spawnThrustParticles(dt);
    }

    // Semi-implicit Euler
    l.vx += ax * dt;
    l.vy += ay * dt;
    l.x += l.vx * dt;
    l.y += l.vy * dt;

    // Wrap-around
    if (l.x < 0) l.x = window.innerWidth;
    if (l.x > window.innerWidth) l.x = 0;

    checkCollisions();
};

const checkCollisions = () => {
    const l = state.lander;
    const feetY = l.y + 18;
    const bodyX = l.x;

    // Find ground under lander
    let groundY = window.innerHeight;
    let groundSegment = null;

    for (let i = 0; i < state.terrain.length - 1; i++) {
        const p1 = state.terrain[i];
        const p2 = state.terrain[i + 1];
        if (bodyX >= p1.x && bodyX <= p2.x) {
            const t = (bodyX - p1.x) / (p2.x - p1.x);
            groundY = p1.y + t * (p2.y - p1.y);
            groundSegment = state.pads.find(p => p1.x >= p.x && p2.x <= p.x2 && p1.y === p.y);
            break;
        }
    }

    // Contact Test
    if (feetY >= groundY - 2) {
        if (groundSegment) {
            // Check landing conditions
            const speedV = l.vy;
            const speedH = Math.abs(l.vx);
            const ang = Math.abs(l.angle % (Math.PI * 2));
            const safeAng = (ang <= CONFIG.SAFE_ANGLE || ang >= Math.PI * 2 - CONFIG.SAFE_ANGLE);

            if (speedV <= CONFIG.SAFE_V && speedH <= CONFIG.SAFE_H && safeAng) {
                l.landed = true;
                l.y = groundY - 18;
                l.vx = 0; l.vy = 0; l.angle = 0;
                handleLanding();
            } else {
                crash();
            }
        } else {
            // Instant crash on uneven terrain if significant impact
            if (l.vy > 10 || feetY > groundY + 5) crash();
        }
    }
};

// --- Game Logic ---
const handleLanding = () => {
    let bonus = 0;
    state.astronauts.forEach(a => {
        if (!a.rescued && Math.abs(a.x - state.lander.x) < 50) {
            a.rescued = true;
            state.rescued++;
            bonus += 500;
        }
    });

    state.score += 100 + Math.floor(state.lander.fuel / 5) + bonus;
    updateHiscore();

    setTimeout(() => {
        if (state.lander.landed) {
            state.level++;
            state.lander.fuel += 300;
            initGame(false);
        }
    }, 2000);
};

const crash = () => {
    if (state.lander.dead) return;
    state.lander.dead = true;
    state.lander.crashTime = Date.now();
    for (let i = 0; i < 30; i++) {
        state.particles.push({
            x: state.lander.x, y: state.lander.y,
            vx: (random() - 0.5) * 400, vy: (random() - 0.5) * 400,
            life: 1.0
        });
    }
    showOverlay("CRASHED", "IMPACT DETECTED. PRESS 'R' TO RETRY");
};

const initGame = (fullReset = true) => {
    if (fullReset) {
        state.score = 0;
        state.rescued = 0;
        state.level = 1;
        state.lander.fuel = CONFIG.INITIAL_FUEL;
    }
    state.lander.x = window.innerWidth / 2;
    state.lander.y = 80;
    state.lander.vx = 60 + random() * 40;
    state.lander.vy = 0;
    state.lander.angle = 0;
    state.lander.dead = false;
    state.lander.landed = false;
    state.particles = [];
    generateLevel(state.level);
    document.getElementById('overlay').classList.add('hidden');
    document.getElementById('attract-overlay').classList.add('hidden');
    state.isAttractMode = false;
};

// --- Attract Mode AI ---
const updateAttract = (dt) => {
    if (Date.now() - state.lastInputTime > CONFIG.IDLE_TIMEOUT && !state.isAttractMode) {
        startAttractMode();
    }

    if (state.isAttractMode) {
        const l = state.lander;
        if (l.dead || l.landed) {
            if (Date.now() - (l.crashTime || state.lastInputTime) > 3000) {
                initGame(true);
                state.isAttractMode = true;
                document.getElementById('attract-overlay').classList.remove('hidden');
            }
            return;
        }

        // Simple AI: Head for first pad
        const targetPad = state.pads[0] || { x: window.innerWidth / 2 };
        const targetX = (targetPad.x + (targetPad.x2 || targetPad.x)) / 2;

        // Horizontal Control
        const dx = targetX - l.x;
        const desiredAng = Math.min(0.4, Math.max(-0.4, dx / 200));
        if (l.angle < desiredAng - 0.05) state.keys['ArrowRight'] = true, state.keys['ArrowLeft'] = false;
        else if (l.angle > desiredAng + 0.05) state.keys['ArrowLeft'] = true, state.keys['ArrowRight'] = false;
        else state.keys['ArrowLeft'] = state.keys['ArrowRight'] = false;

        // Vertical Control (Try to kill vy near ground)
        const groundDist = window.innerHeight * 0.8 - l.y;
        if (l.vy > 40 && groundDist < 150) state.keys['ArrowUp'] = true;
        else state.keys['ArrowUp'] = false;
    }
};

const startAttractMode = () => {
    state.isAttractMode = true;
    initGame(true);
    state.isAttractMode = true; // reset again because init sets to false
    document.getElementById('attract-overlay').classList.remove('hidden');
};

const exitAttractMode = () => {
    state.isAttractMode = false;
    initGame(true);
};

// --- Rendering ---
const draw = () => {
    // Vector Afterglow - Pure black with alpha
    ctx.fillStyle = `rgba(0,0,0,${CONFIG.PERSISTENCE})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#e8ffe8';   // Soft phosphor white
    ctx.lineWidth = 1.5 * (window.devicePixelRatio || 1);
    ctx.shadowBlur = CONFIG.GLOW;
    ctx.shadowColor = '#88ff88';   // Soft phosphor green glow

    drawTerrain();
    drawAstronauts();
    if (!state.lander.dead) drawLander();
    drawParticles();

    updateUI();
};

const drawTerrain = () => {
    ctx.beginPath();
    ctx.moveTo(state.terrain[0].x, state.terrain[0].y);
    state.terrain.forEach(p => ctx.lineTo(p.x, p.y));
    ctx.stroke();

    ctx.lineWidth = 3;
    state.pads.forEach(p => {
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x2, p.y);
        ctx.stroke();
    });
    ctx.lineWidth = 1.5;
};

const drawLander = () => {
    const l = state.lander;
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate(l.angle);

    ctx.beginPath();
    // Pod
    ctx.moveTo(-10, -8); ctx.lineTo(10, -8); ctx.lineTo(14, 0); ctx.lineTo(10, 8); ctx.lineTo(-10, 8); ctx.lineTo(-14, 0); ctx.closePath();
    // Legs
    ctx.moveTo(-8, 8); ctx.lineTo(-14, 18); ctx.moveTo(8, 8); ctx.lineTo(14, 18);
    // Skids
    ctx.moveTo(-18, 18); ctx.lineTo(-10, 18); ctx.moveTo(10, 18); ctx.lineTo(18, 18);
    ctx.stroke();

    if (state.keys['ArrowUp'] && l.fuel > 0) {
        ctx.beginPath(); ctx.strokeStyle = '#fff'; // Thrust is hotter white
        ctx.moveTo(-4, 8); ctx.lineTo(0, 8 + Math.random() * 20); ctx.lineTo(4, 8);
        ctx.stroke();
        ctx.strokeStyle = '#e8ffe8';
    }
    ctx.restore();
};

const drawAstronauts = () => {
    state.astronauts.forEach(a => {
        if (a.rescued) return;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y); ctx.lineTo(a.x, a.y - 8); // body
        ctx.moveTo(a.x - 3, a.y - 5); ctx.lineTo(a.x + 3, a.y - 5); // arms
        ctx.stroke();
    });
};

const drawParticles = () => {
    state.particles.forEach((p, i) => {
        ctx.globalAlpha = p.life;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.02, p.y - p.vy * 0.02);
        ctx.stroke();
        p.x += p.vx * 0.016; p.y += p.vy * 0.016;
        p.life -= 0.03;
        if (p.life <= 0) state.particles.splice(i, 1);
    });
    ctx.globalAlpha = 1.0;
};

const spawnThrustParticles = (dt) => {
    const l = state.lander;
    if (Math.random() > 0.3) {
        state.particles.push({
            x: l.x - Math.sin(l.angle) * 15,
            y: l.y + Math.cos(l.angle) * 15,
            vx: (random() - 0.5) * 50 - Math.sin(l.angle) * 200,
            vy: (random() - 0.5) * 50 + Math.cos(l.angle) * 200,
            life: 0.8
        });
    }
};

// --- Utils ---
const updateUI = () => {
    document.getElementById('fuel-display').innerText = `FUEL: ${Math.max(0, Math.floor(state.lander.fuel))}`;
    document.getElementById('velocity-display').innerText = `V: ${state.lander.vy.toFixed(0)} H: ${Math.abs(state.lander.vx).toFixed(0)}`;
    document.getElementById('score-display').innerText = `SCORE: ${state.score}`;
    document.getElementById('high-score-display').innerText = `HI-SCORE: ${state.hiScore}`;
    document.getElementById('rescue-display').innerText = `RESCUED: ${state.rescued}`;
};

const updateHiscore = () => {
    if (state.score > state.hiScore) {
        state.hiScore = state.score;
        localStorage.setItem('ll_hiscore', state.hiScore);
    }
};

const showOverlay = (title, subtitle) => {
    document.getElementById('message-title').innerText = title;
    document.getElementById('message-subtitle').innerText = subtitle;
    document.getElementById('overlay').classList.remove('hidden');
};

const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    ctx.scale(dpr, dpr);
};

// --- Loop ---
const loop = (ts) => {
    let dt = (ts - state.lastTime) / 1000;
    state.lastTime = ts;
    if (isNaN(dt)) dt = 0;
    dt = Math.min(dt, 0.033);

    updatePhysics(dt);
    updateAttract(dt);
    draw();
    requestAnimationFrame(loop);
};

window.addEventListener('resize', resize);
setupInput();
resize();
startAttractMode();
requestAnimationFrame(loop);
