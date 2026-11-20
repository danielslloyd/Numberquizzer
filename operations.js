/* ============================================================================
 * operations.js — the Operations tab: which operation is this story?
 *
 * Self-contained plug-in, same shape as clocks.js / patterns.js: one IIFE
 * that injects its own stylesheet, screen and tab, registers into the global
 * TAB_ENTRY / SCREEN_TAB, and touches no other file. Prefix `wp` (word
 * problem) — `op` is taken by the flash cards' `.op-toggle`.
 *
 * A one-line story is read aloud while a little scene acts it out, then the
 * child picks the operation from four expressions over the same two numbers:
 *
 *   ADD  Maya has 4 apples. Sam gives her 3 more.   Sam pours a stack in.
 *   SUB  Maya has 7 apples. Sam takes away 3.       Sam lifts 3 out, leaves.
 *   MUL  3 friends each have 4 apples.              Stacks close into a grid.
 *   DIV  3 friends share 12 apples.                 A ring pulled into wedges.
 *
 * Everything is drawn on the device. Nothing is fetched.
 *
 * ---- the three swappable layers ---------------------------------------------
 *
 * The scene is authored ONCE, in world units, by a director (SCENES). It
 * moves actors and things and never draws. What you see is three registries
 * read at draw time, each entry carrying a flat and a 3D implementation:
 *
 *   STYLES   characters   draw2D(ctx, joints, info) / build3D(THREE, colour)
 *   THINGS   objects      draw2D(ctx, radiusPx)     / build3D(THREE)
 *   VIEWS    renderers    Flat (canvas 2D, oblique) / Solid (three.js r128)
 *
 * Adding a style or a thing is one object literal. A style never animates:
 * it is handed the rig's joints (wpRig) and draws a body on them, so every
 * walk, reach and turn works for a new style for free. The rig is a fixed
 * frame — 2.2 tall, shoulders at ±0.3 / 1.26, hips at ±0.16 / 0.68 — and a
 * style must fit inside 1.0 wide, because the multiplication scene closes
 * people up to 1.15 apart. A thing must fit a circle of radius 0.5: physics
 * treats every thing as that circle.
 *
 * ---- rules worth keeping -----------------------------------------------------
 *
 *   EXACTLY ONE OPTION IS RIGHT. The four options are the same pair under
 *   + − × ÷, and a pair is thrown away if any wrong option evaluates to the
 *   story's result: 2 friends with 2 each is 2 × 2, but 2 + 2 is also 4, and
 *   a child who picks it has not made a mistake. Same for 4 − 2 and 4 ÷ 2.
 *
 *   THE STORY'S NUMBERS ARE THE SCENE'S NUMBERS. Nothing is sampled for
 *   display — the scene builds exactly a, b things and the result is what is
 *   left on screen. The physics can only rearrange a pile, never lose from
 *   it: the tub's walls are unbounded upwards, so nothing can roll out.
 *
 *   THE QUIZ WAITS FOR THE STORY. The options are on screen from the start,
 *   so the layout never jumps, but stay disabled until the scene ends.
 *   Watch-again replays the same problem and never re-locks them.
 *
 *   THE OPTIONS ARE IN A FIXED ORDER (+ − × ÷). The operation is the thing
 *   being chosen; a shuffled row makes position a second puzzle.
 * ==========================================================================*/
(function () {
    'use strict';

    /* ---- small helpers ---------------------------------------------------*/
    const ri = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
    const lerp = (a, b, k) => a + (b - a) * k;
    const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
    const io = (k) => (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k));
    const TAU = Math.PI * 2;
    function shuffle(arr) {
        const a = arr.slice();
        for (let i = a.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
    }
    // k in [-1, 1]: negative darkens toward black, positive lightens toward white.
    function shade(hex, k) {
        const n = parseInt(hex.slice(1), 16);
        const f = (c) => Math.round(k < 0 ? c * (1 + k) : c + (255 - c) * k);
        return '#' + ((1 << 24) | (f(n >> 16) << 16) | (f((n >> 8) & 255) << 8) | f(n & 255))
            .toString(16).slice(1);
    }
    const INK = '#2b2b2b';

    /* ---- operations and problems ----------------------------------------*/
    const OPS = {
        add: { sym: '+', name: 'addition', word: 'plus', f: (p, q) => p + q },
        sub: { sym: '−', name: 'subtraction', word: 'minus', f: (p, q) => p - q },
        mul: { sym: '×', name: 'multiplication', word: 'times', f: (p, q) => p * q },
        div: { sym: '÷', name: 'division', word: 'divided by', f: (p, q) => p / q },
    };
    const OP_ORDER = ['add', 'sub', 'mul', 'div'];

    // [name, object pronoun]. Only the receiver's pronoun is ever used.
    const NAMES = [['Maya', 'her'], ['Leo', 'him'], ['Ava', 'her'], ['Sam', 'him'],
        ['Zoe', 'her'], ['Omar', 'him'], ['Lily', 'her'], ['Ben', 'him'], ['Nia', 'her'],
        ['Raj', 'him'], ['Ella', 'her'], ['Max', 'him'], ['Ivy', 'her'], ['Kai', 'him']];
    const COLORS = ['#e53935', '#1e88e5', '#fdd835', '#43a047', '#8e24aa', '#fb8c00',
        '#00acc1', '#ec407a'];

    /* a and b are the story's numbers in the order the story says them; pair
     * is the order the expression is written in. They differ only for
     * division: "3 friends share 12" is 12 ÷ 3. */
    function wpMake(op, prev) {
        for (let guard = 0; guard < 400; guard++) {
            let a, b, pair;
            if (op === 'add') { a = ri(1, 6); b = ri(1, 4); pair = [a, b]; }
            else if (op === 'sub') { a = ri(3, 10); b = ri(1, Math.min(5, a - 1)); pair = [a, b]; }
            else if (op === 'mul') { a = ri(2, 4); b = ri(2, 5); pair = [a, b]; }
            else { a = ri(2, 4); b = a * ri(2, 4); pair = [b, a]; }
            const result = OPS[op].f(pair[0], pair[1]);
            // Exactly one option may be right — see the header.
            const hits = OP_ORDER.filter((k) => OPS[k].f(pair[0], pair[1]) === result);
            if (hits.length !== 1) continue;
            if (prev && prev.op === op && prev.a === a && prev.b === b) continue;
            const names = shuffle(NAMES).slice(0, 2);
            return { op, a, b, pair, result, names, colors: shuffle(COLORS) };
        }
        throw new Error('wpMake: no valid problem for ' + op);
    }

    function wpLines(p, th) {
        const N = (n) => n + ' ' + (n === 1 ? th.one : th.many);
        const A = p.names[0], B = p.names[1];
        if (p.op === 'add') return [A[0] + ' has ' + N(p.a) + '.', B[0] + ' gives ' + A[1] + ' ' + p.b + ' more.'];
        if (p.op === 'sub') return [A[0] + ' has ' + N(p.a) + '.', B[0] + ' takes away ' + p.b + '.'];
        if (p.op === 'mul') return [p.a + ' friends each have ' + N(p.b) + '.'];
        return [p.a + ' friends share ' + N(p.b) + '.'];
    }

    function wpExplain(p, th) {
        const N = (n) => n + ' ' + (n === 1 ? th.one : th.many);
        const A = p.names[0][0], B = p.names[1][0];
        if (p.op === 'add') return B + ' gave ' + A + ' ' + p.b + ' more, so ' + A + ' has ' + N(p.result) + '.';
        if (p.op === 'sub') return B + ' took ' + p.b + ' away, so ' + p.result + ' ' + (p.result === 1 ? 'is' : 'are') + ' left.';
        if (p.op === 'mul') return p.a + ' groups of ' + p.b + ' make ' + N(p.result) + '.';
        return N(p.b) + ' shared by ' + p.a + ' friends is ' + p.result + ' each.';
    }

    /* ---- the rig ----------------------------------------------------------
     * World: x right, y up, z toward the viewer. yaw 0 faces the viewer;
     * +π/2 faces +x. A character's local frame is (side, up, forward) with
     * side positive to the CHARACTER's right.
     *
     * Hands are posed in local coordinates and are not leaned: the director
     * says where a hand is, and the arm is whatever reaches it. Everything
     * above the hips leans about the hips.
     */
    const RIG = { H: 2.2, head: 1.76, headR: 0.42, neck: 1.38, shoulder: 1.26, shoulderW: 0.3,
        hip: 0.68, hipW: 0.16, step: 0.3, lift: 0.14 };

    const POSE = {
        rest:  [[-0.42, 0.78, 0.1], [0.42, 0.78, 0.1]],
        up:    [[-0.24, 2.3, 0.02], [0.24, 2.3, 0.02]],
        tip:   [[-0.24, 1.95, 0.78], [0.24, 1.95, 0.78]],
        reach: [[-0.22, 0.62, 0.95], [0.22, 0.62, 0.95]],
        waveA: [[-0.42, 0.78, 0.1], [0.5, 2.3, 0.15]],
        waveB: [[-0.42, 0.78, 0.1], [0.78, 2.12, 0.15]],
    };

    function wpActor(color, x, z, yaw) {
        return { color, x, z, yaw, phase: 0, stride: 0, lean: 0, swing: 1,
            hands: [POSE.rest[0].slice(), POSE.rest[1].slice()] };
    }

    function setHands(a, A, B, k) {
        for (let i = 0; i < 2; i++) for (let c = 0; c < 3; c++) a.hands[i][c] = lerp(A[i][c], B[i][c], k);
    }

    function wpRig(a) {
        const cy = Math.cos(a.yaw), sy = Math.sin(a.yaw);
        const f = [sy, 0, cy], rt = [-cy, 0, sy];
        const st = a.stride, ph = a.phase;
        const bob = Math.abs(Math.sin(ph)) * 0.05 * st;
        const cl = Math.cos(a.lean), sl = Math.sin(a.lean);
        const P = (s, u, w) => [a.x + s * rt[0] + w * f[0], u + bob, a.z + s * rt[2] + w * f[2]];
        const T = (s, u, w) => {
            const du = u - RIG.hip;
            return P(s, RIG.hip + du * cl - w * sl, w * cl + du * sl);
        };
        const foot = (s, p) => {
            const q = P(s, Math.max(0, Math.cos(p)) * RIG.lift * st, Math.sin(p) * RIG.step * st);
            q[1] -= bob;            // feet stay on the ground; only the body bobs
            return q;
        };
        const sw = Math.sin(ph) * 0.2 * st * a.swing;
        const hand = (h, sgn) => P(h[0], h[1], h[2] + sgn * sw);
        return {
            f, rt, yaw: a.yaw, lean: a.lean, bob,
            base: [a.x, 0, a.z],
            hip: P(0, RIG.hip, 0),
            hipL: P(-RIG.hipW, RIG.hip, 0), hipR: P(RIG.hipW, RIG.hip, 0),
            footL: foot(-RIG.hipW, ph), footR: foot(RIG.hipW, ph + Math.PI),
            seat: T(0, 0.42, 0), chest: T(0, 1.45, 0), top: T(0, RIG.H - 0.02, 0),
            neck: T(0, RIG.neck, 0), head: T(0, RIG.head, 0),
            crown: T(0, 2.04, 0), ant: T(0, 2.3, 0),
            shL: T(-RIG.shoulderW, RIG.shoulder, 0), shR: T(RIG.shoulderW, RIG.shoulder, 0),
            handL: hand(a.hands[0], 1), handR: hand(a.hands[1], -1),
            tail: T(0, 0.66, -0.44),
        };
    }

    // Where the j-th thing of a held stack sits: on the hands, going up.
    function slot(R, j, gap) {
        return [(R.handL[0] + R.handR[0]) / 2,
            (R.handL[1] + R.handR[1]) / 2 + 0.12 + 0.5 + j * gap,
            (R.handL[2] + R.handR[2]) / 2];
    }

    function walk(a, x0, z0, x1, z1, t, ta, tb) {
        const k = seg(t, ta, tb), e = io(k);
        a.x = lerp(x0, x1, e);
        a.z = lerp(z0, z1, e);
        const dist = Math.hypot(x1 - x0, z1 - z0) * e;
        const ahead = (x1 - x0) * Math.sin(a.yaw) + (z1 - z0) * Math.cos(a.yaw);
        a.phase = dist * 5.2 * (ahead >= 0 ? 1 : -1);
        a.stride = (k > 0 && k < 1) ? Math.min(1, k * 8, (1 - k) * 8) : 0;
    }

    function wave(a, t, ta, tb) {
        const up = Math.min(seg(t, ta, ta + 0.3), 1 - seg(t, tb - 0.3, tb));
        if (up <= 0) { setHands(a, POSE.rest, POSE.rest, 0); return; }
        setHands(a, POSE.waveA, POSE.waveB, 0.5 + 0.5 * Math.sin((t - ta) * 10));
        setHands(a, POSE.rest, [a.hands[0].slice(), a.hands[1].slice()], up);
    }

    /* ---- things in the world ---------------------------------------------*/
    const R0 = 0.5;              // every thing is a circle of this radius
    function thing(x, y, z, mode) {
        return { x, y, z, vx: 0, vy: 0, px: x, py: y, angle: (Math.random() - 0.5) * 0.6,
            mode: mode || 'fixed', bias: 0, shadow: false, holder: -1, slot: 0, gap: 1.02, path: null };
    }

    /* A clear tub. Its physical walls are the inner faces and run up forever,
     * which is the whole of the guarantee that nothing rolls away. */
    const BOX = { x0: -1.8, x1: 2.6, floor: 0.12, h: 1.35, z0: -0.62, z1: 0.62 };

    /* ---- physics ----------------------------------------------------------
     * Position-based: integrate, push overlapping circles apart a few times,
     * clamp to the tub, then take velocity from how far things actually
     * moved. Unconditionally stable at this size, and a pile comes to rest
     * instead of jittering. Only 'dyn' things take part. */
    const PH = 1 / 120;
    function wpPhys(list, box) {
        const G = 28, D = R0 * 2;
        for (const o of list) {
            if (o.mode !== 'dyn') continue;
            o.px = o.x; o.py = o.y;
            o.vy -= G * PH;
            o.x += o.vx * PH; o.y += o.vy * PH;
            o.touch = false;
        }
        for (let it = 0; it < 8; it++) {
            for (let i = 0; i < list.length; i++) {
                const a = list[i];
                if (a.mode !== 'dyn') continue;
                for (let j = i + 1; j < list.length; j++) {
                    const b = list[j];
                    if (b.mode !== 'dyn') continue;
                    let dx = b.x - a.x, dy = b.y - a.y;
                    const d2 = dx * dx + dy * dy;
                    if (d2 >= D * D) continue;
                    let d = Math.sqrt(d2);
                    if (d < 1e-6) { dx = 0.01; dy = 0; d = 0.01; }
                    const push = (D - d) / 2, nx = dx / d, ny = dy / d;
                    a.x -= nx * push; a.y -= ny * push;
                    b.x += nx * push; b.y += ny * push;
                    a.touch = b.touch = true;
                }
                if (a.x < box.x0 + R0) { a.x = box.x0 + R0; a.touch = true; }
                if (a.x > box.x1 - R0) { a.x = box.x1 - R0; a.touch = true; }
                if (a.y < box.floor + R0) { a.y = box.floor + R0; a.touch = true; }
            }
        }
        for (const o of list) {
            if (o.mode !== 'dyn') continue;
            o.vx = (o.x - o.px) / PH; o.vy = (o.y - o.py) / PH;
            // A deep overlap is resolved in one step, and dividing that jump
            // by dt turns it into a launch. Corrections may settle a thing;
            // they may not throw it.
            o.vx = clamp(o.vx, -4, 4);
            if (o.vy > 3) o.vy = 3;
            if (o.touch) {
                o.vx *= 0.97; o.vy *= 0.985;
                if (o.vx * o.vx + o.vy * o.vy < 0.006) { o.vx = 0; o.vy = 0; }
            }
            o.angle += (o.x - o.px) / R0;     // roll
        }
    }

    function wpSeedPile(box, n) {
        const out = [];
        for (let i = 0; i < n; i++) {
            const row = Math.floor(i / 4), col = i % 4;
            const x = clamp(box.x0 + 0.6 + col * 1.05 + (row % 2) * 0.4 + Math.random() * 0.1,
                box.x0 + R0, box.x1 - R0);
            out.push(thing(x, box.floor + 0.55 + row * 1.1 + Math.random() * 0.1, 0, 'dyn'));
        }
        for (let k = 0; k < 480; k++) wpPhys(out, box);
        return out;
    }

    function pileTop(list) {
        let top = BOX.floor;
        for (const o of list) if (o.mode === 'dyn' && o.y + R0 > top) top = o.y + R0;
        return top;
    }

    /* ---- scenes -----------------------------------------------------------
     * Each builder returns the world for one problem plus a `direct(t, t0)`
     * that poses it at time t. It is called every frame with the previous
     * time too, so a beat fires exactly once with `at(T)`. Positions are set
     * from t, not accumulated, so a dropped frame costs smoothness only. */
    const at = (t0, t, T) => t0 < T && t >= T;

    function sceneAdd(p) {
        const alice = wpActor(p.colors[0], -3.4, -0.25, 0.5);
        const bob = wpActor(p.colors[1], 11, 0.35, -Math.PI / 2);
        const pile = wpSeedPile(BOX, p.a);
        const carried = [];
        for (let j = 0; j < p.b; j++) {
            const o = thing(0, 0, 0, 'held');
            o.holder = 1; o.slot = j; o.bias = -0.05;
            carried.push(o);
        }
        const things = pile.concat(carried);
        const sc = {
            pitch: 0.14, box: BOX, actors: [alice, bob], things, lineAt: [0, 1.7], duration: 6.7,
            bounds: { x0: -4.7, x1: 5.3, y0: 0, y1: Math.max(4.2, 2.92 + (p.b - 1) * 1.02 + 0.95), z0: -1, z1: 1 },
        };
        sc.direct = (t, t0) => {
            wave(alice, t, 0.2, 1.5);
            walk(bob, 11, 0.35, 3.9, 0.35, t, 1.7, 3.9);
            bob.swing = 0;
            if (t < 3.9) setHands(bob, POSE.up, POSE.up, 0);
            else if (t < 5.3) setHands(bob, POSE.up, POSE.tip, io(seg(t, 3.9, 4.3)));
            else setHands(bob, POSE.tip, POSE.rest, io(seg(t, 5.3, 5.7)));
            bob.yaw = lerp(-Math.PI / 2, -0.35, io(seg(t, 5.4, 5.9)));
            // Pour from the top of the stack down.
            for (let i = 0; i < p.b; i++) {
                if (!at(t0, t, 4.3 + i * 0.16)) continue;
                const o = carried[p.b - 1 - i];
                // Spread across the tub, so two never land in the same spot.
                const tx = BOX.x0 + 0.6 + (i + 0.25 + Math.random() * 0.5) / p.b * (BOX.x1 - BOX.x0 - 1.2);
                const ty = Math.max(pileTop(things) + 1.1, BOX.floor + BOX.h + 0.6);
                o.mode = 'path'; o.bias = 0;
                o.path = { t0: t, dur: 0.5, s: [o.x, o.y, o.z], to: [tx, ty, 0], lift: 0.9,
                    then: (q) => { q.mode = 'dyn'; q.vx = (tx - q.path.s[0]) * 0.3; q.vy = -3; } };
            }
        };
        return sc;
    }

    function sceneSub(p) {
        const alice = wpActor(p.colors[0], -3.4, -0.25, 0.5);
        const bob = wpActor(p.colors[1], 11, 0.35, -Math.PI / 2);
        const things = wpSeedPile(BOX, p.a);
        const BX = 3.25;
        let reachU = 0.62;
        const sc = {
            pitch: 0.14, box: BOX, actors: [alice, bob], things, lineAt: [0, 1.7], duration: 7.6,
            bounds: { x0: -4.7, x1: 5.3, y0: 0, y1: Math.max(4.2, 2.92 + (p.b - 1) * 1.02 + 0.95), z0: -1, z1: 1 },
        };
        sc.direct = (t, t0) => {
            wave(alice, t, 0.2, 1.5);
            if (at(t0, t, 3.6)) reachU = clamp(pileTop(things) - 0.25, 0.62, 2.0);
            bob.yaw = lerp(-Math.PI / 2, Math.PI / 2, io(seg(t, 5.0, 5.6)));
            if (t < 5.6) walk(bob, 11, 0.35, BX, 0.35, t, 1.7, 3.6);
            else walk(bob, BX, 0.35, 12, 0.35, t, 5.7, 7.5);
            const reach = [[-0.22, reachU, 0.95], [0.22, reachU, 0.95]];
            if (t < 4.1) {
                bob.lean = 0.55 * io(seg(t, 3.6, 4.1));
                setHands(bob, POSE.rest, reach, io(seg(t, 3.6, 4.1)));
                bob.swing = 1;
            } else {
                bob.lean = 0.55 * (1 - io(seg(t, 4.1, 4.8)));
                setHands(bob, reach, POSE.up, io(seg(t, 4.1, 4.8)));
                bob.swing = 0;
            }
            if (at(t0, t, 4.1)) {
                // Take from the top, so nothing is pulled out from under the pile.
                const take = things.filter((o) => o.mode === 'dyn')
                    .sort((u, v) => v.y - u.y).slice(0, p.b)
                    .sort((u, v) => u.y - v.y);
                take.forEach((o, j) => {
                    o.mode = 'path'; o.holder = 1; o.slot = j; o.bias = -0.05;
                    o.path = { t0: t, dur: 0.6 + j * 0.05, s: [o.x, o.y, o.z], to: 'slot', lift: 0.5,
                        then: (q) => { q.mode = 'held'; } };
                });
            }
        };
        return sc;
    }

    function sceneMul(p) {
        const n = p.a, k = p.b, S = 1.15, SPREAD = 3.0;
        const actors = [], things = [], xs = [], xe = [];
        for (let i = 0; i < n; i++) {
            xs.push((i - (n - 1) / 2) * SPREAD);
            xe.push((i - (n - 1) / 2) * S);
            const a = wpActor(p.colors[i], xs[i], 0, 0);
            a.swing = 0;
            setHands(a, POSE.up, POSE.up, 0);
            actors.push(a);
            for (let j = 0; j < k; j++) {
                const o = thing(0, 0, 0, 'held');
                o.holder = i; o.slot = j; o.gap = S; o.bias = -0.05;
                things.push(o);
            }
        }
        const half = (n - 1) / 2 * SPREAD + 0.9;
        const panel = { x0: xe[0] - 0.68, x1: xe[n - 1] + 0.68,
            y0: 2.92 - 0.6, y1: 2.92 + (k - 1) * S + 0.68, z: -0.7, alpha: 0 };
        const sc = {
            pitch: 0.14, actors, things, panel, lineAt: [0], duration: 5.2,
            bounds: { x0: -half, x1: half, y0: 0, y1: panel.y1 + 0.3, z0: -1, z1: 1 },
        };
        sc.direct = (t) => {
            actors.forEach((a, i) => {
                const dir = Math.sign(xe[i] - xs[i]);
                a.yaw = 0;          // walk() reads yaw for the stepping direction
                walk(a, xs[i], 0, xe[i], 0, t, 1.6, 3.8);
                a.yaw = dir * 0.9 * Math.min(1, seg(t, 1.6, 2.0), 1 - seg(t, 3.4, 3.8));
            });
            panel.alpha = io(seg(t, 3.9, 4.5));
        };
        return sc;
    }

    function sceneDiv(p) {
        const n = p.a, total = p.b, k = total / n;
        const R = Math.max(1.7, total * 1.1 / TAU);
        // Even counts straddle the front; odd counts put one friend at the back.
        const th0 = n % 2 === 0 ? -Math.PI / 2 : -Math.PI / 2 - Math.PI / n;
        const actors = [], things = [], wedges = [], home = [];
        for (let w = 0; w < n; w++) {
            const phi = th0 + (w + 0.5) * TAU / n;
            const dir = [Math.cos(phi), Math.sin(phi)];
            const a = wpActor(p.colors[w], dir[0] * (R + 1.7), dir[1] * (R + 1.7),
                Math.atan2(-dir[0], -dir[1]));
            a.dir = dir;
            actors.push(a);
            wedges.push({ dir, d: 0, alpha: 0, color: p.colors[w], r0: R - 0.68, r1: R + 0.68,
                a0: th0 + w * TAU / n + 0.04, a1: th0 + (w + 1) * TAU / n - 0.04 });
        }
        for (let i = 0; i < total; i++) {
            const phi = th0 + (i + 0.5) * TAU / total;
            const o = thing(Math.cos(phi) * R, R0, Math.sin(phi) * R, 'fixed');
            o.wedge = Math.floor(i / k); o.shadow = true;
            home.push([o.x, o.z]);
            things.push(o);
        }
        const E = R + 3.0;
        const sc = {
            pitch: 0.95, actors, things, wedges, lineAt: [0], duration: 4.6,
            bounds: { x0: -E, x1: E, y0: 0, y1: 2.3, z0: -E, z1: E },
        };
        const GRAB = R + 1.0;
        sc.direct = (t) => {
            let rf;
            if (t < 2.3) rf = lerp(R + 1.7, GRAB, io(seg(t, 1.2, 2.0)));
            else rf = lerp(GRAB, R + 2.6, io(seg(t, 2.3, 3.7)));
            actors.forEach((a) => {
                const r0 = t < 2.3 ? R + 1.7 : GRAB, r1 = t < 2.3 ? GRAB : R + 2.6;
                const ta = t < 2.3 ? 1.2 : 2.3, tb = t < 2.3 ? 2.0 : 3.7;
                walk(a, a.dir[0] * r0, a.dir[1] * r0, a.dir[0] * r1, a.dir[1] * r1, t, ta, tb);
                a.lean = t < 2.3 ? 0.5 * io(seg(t, 1.4, 2.0)) : lerp(0.5, 0.22, io(seg(t, 2.3, 3.7)));
                setHands(a, POSE.rest, POSE.reach, io(seg(t, 1.4, 2.0)));
                a.swing = 0;
            });
            // Nothing moves until it is grabbed: a ring already parted into
            // groups would announce the answer before the story got there.
            const d = t < 2.3 ? 0 : Math.max(0, rf - GRAB);
            wedges.forEach((w) => { w.d = d; w.alpha = io(seg(t, 2.0, 2.4)); });
            things.forEach((o, i) => {
                const w = wedges[o.wedge];
                o.x = home[i][0] + w.dir[0] * d;
                o.z = home[i][1] + w.dir[1] * d;
            });
        };
        return sc;
    }

    const SCENES = { add: sceneAdd, sub: sceneSub, mul: sceneMul, div: sceneDiv };

    function wpStep(sc, dt) {
        const t0 = sc.t;
        sc.t += dt;
        sc.direct(sc.t, t0);
        sc.rigs = sc.actors.map(wpRig);
        for (const o of sc.things) {
            if (o.mode === 'held') {
                const q = slot(sc.rigs[o.holder], o.slot, o.gap);
                o.x = q[0]; o.y = q[1]; o.z = q[2];
            } else if (o.mode === 'path') {
                const P = o.path;
                const k = seg(sc.t, P.t0, P.t0 + P.dur);
                const to = P.to === 'slot' ? slot(sc.rigs[o.holder], o.slot, o.gap) : P.to;
                o.x = lerp(P.s[0], to[0], k);
                o.y = lerp(P.s[1], to[1], k) + Math.sin(Math.PI * k) * P.lift;
                o.z = lerp(P.s[2], to[2], k);
                o.angle += dt * 4;
                if (k >= 1) P.then(o);
            }
        }
        if (sc.box) {
            sc.acc = (sc.acc || 0) + dt;
            while (sc.acc >= PH) { wpPhys(sc.things, sc.box); sc.acc -= PH; }
        }
    }

    /* ====================================================================
     * THINGS — every entry draws inside a circle of radius s (pixels, flat)
     * or 0.5 (world, 3D), centred on the origin. `upright` things are drawn
     * without the roll; a rolling cupcake reads as a dropped cupcake.
     * ==================================================================*/
    function M(T, color, extra) {
        return new T.MeshStandardMaterial(Object.assign({ color, roughness: 0.55, metalness: 0 }, extra || {}));
    }
    function mesh(T, geo, mat, x, y, z) {
        const m = new T.Mesh(geo, mat);
        m.position.set(x || 0, y || 0, z || 0);
        return m;
    }
    function circ(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, TAU); }
    function fillStroke(c, fill, s, lw) {
        c.fillStyle = fill; c.fill();
        c.lineWidth = s * (lw || 0.09); c.strokeStyle = INK; c.stroke();
    }

    const THINGS = {
        apple: {
            label: 'Apples', one: 'apple', many: 'apples',
            draw2D(c, s) {
                c.beginPath();
                c.moveTo(0, -0.62 * s);
                c.bezierCurveTo(0.35 * s, -0.95 * s, 1.05 * s, -0.75 * s, 0.95 * s, 0.05 * s);
                c.bezierCurveTo(0.9 * s, 0.7 * s, 0.5 * s, 0.98 * s, 0.25 * s, 0.92 * s);
                c.bezierCurveTo(0.1 * s, 0.88 * s, -0.1 * s, 0.88 * s, -0.25 * s, 0.92 * s);
                c.bezierCurveTo(-0.5 * s, 0.98 * s, -0.9 * s, 0.7 * s, -0.95 * s, 0.05 * s);
                c.bezierCurveTo(-1.05 * s, -0.75 * s, -0.35 * s, -0.95 * s, 0, -0.62 * s);
                fillStroke(c, '#e53935', s);
                c.beginPath(); c.ellipse(-0.42 * s, -0.25 * s, 0.16 * s, 0.26 * s, 0.4, 0, TAU);
                c.fillStyle = 'rgba(255,255,255,.45)'; c.fill();
                c.lineCap = 'round'; c.lineWidth = 0.13 * s; c.strokeStyle = '#6d4c41';
                c.beginPath(); c.moveTo(0, -0.6 * s); c.lineTo(0.08 * s, -1.0 * s); c.stroke();
                c.beginPath(); c.ellipse(0.34 * s, -0.9 * s, 0.28 * s, 0.12 * s, -0.5, 0, TAU);
                fillStroke(c, '#66bb6a', s, 0.06);
            },
            build3D(T) {
                const g = new T.Group();
                const body = mesh(T, new T.SphereGeometry(0.5, 22, 16), M(T, '#e53935', { roughness: 0.4 }));
                body.scale.set(1, 0.92, 1);
                g.add(body);
                g.add(mesh(T, new T.CylinderGeometry(0.035, 0.04, 0.26, 6), M(T, '#6d4c41'), 0.02, 0.52, 0));
                const leaf = mesh(T, new T.SphereGeometry(0.14, 10, 8), M(T, '#66bb6a'), 0.14, 0.56, 0);
                leaf.scale.set(1, 0.3, 0.55); leaf.rotation.z = -0.5;
                g.add(leaf);
                return g;
            },
        },
        orange: {
            label: 'Oranges', one: 'orange', many: 'oranges',
            draw2D(c, s) {
                circ(c, 0, 0, 0.95 * s); fillStroke(c, '#fb8c00', s);
                c.fillStyle = 'rgba(160,70,0,.35)';
                [[0.3, 0.2], [-0.35, 0.35], [0.1, -0.4], [-0.2, -0.05], [0.5, -0.25], [0.05, 0.6]]
                    .forEach(([x, y]) => { circ(c, x * s, y * s, 0.045 * s); c.fill(); });
                c.beginPath(); c.ellipse(-0.4 * s, -0.35 * s, 0.14 * s, 0.24 * s, 0.6, 0, TAU);
                c.fillStyle = 'rgba(255,255,255,.4)'; c.fill();
                c.beginPath(); c.ellipse(0.12 * s, -0.92 * s, 0.24 * s, 0.1 * s, -0.3, 0, TAU);
                fillStroke(c, '#43a047', s, 0.06);
            },
            build3D(T) {
                const g = new T.Group();
                g.add(mesh(T, new T.SphereGeometry(0.49, 22, 16), M(T, '#fb8c00', { roughness: 0.85 })));
                const leaf = mesh(T, new T.SphereGeometry(0.13, 10, 8), M(T, '#43a047'), 0.08, 0.5, 0);
                leaf.scale.set(1, 0.3, 0.6);
                g.add(leaf);
                return g;
            },
        },
        cookie: {
            label: 'Cookies', one: 'cookie', many: 'cookies',
            draw2D(c, s) {
                circ(c, 0, 0, 0.95 * s); fillStroke(c, '#d9a066', s);
                circ(c, 0, 0, 0.72 * s); c.fillStyle = '#e4b47c'; c.fill();
                c.fillStyle = '#5d4037';
                [[0.3, 0.25, 0.13], [-0.35, 0.3, 0.11], [0.05, -0.45, 0.12], [-0.4, -0.25, 0.1],
                    [0.5, -0.2, 0.09], [0.0, 0.05, 0.1], [0.2, 0.6, 0.08]]
                    .forEach(([x, y, r]) => { circ(c, x * s, y * s, r * s); c.fill(); });
            },
            build3D(T) {
                const g = new T.Group();
                const disc = mesh(T, new T.CylinderGeometry(0.5, 0.5, 0.2, 26), M(T, '#d9a066', { roughness: 0.9 }));
                disc.rotation.x = Math.PI / 2;
                g.add(disc);
                const chip = new T.SphereGeometry(0.07, 8, 6), cm = M(T, '#5d4037');
                [[0.2, 0.15], [-0.22, 0.2], [0.03, -0.27], [-0.25, -0.15], [0.3, -0.12], [0.02, 0.03]]
                    .forEach(([x, y]) => { g.add(mesh(T, chip, cm, x, y, 0.1)); g.add(mesh(T, chip, cm, -x, y, -0.1)); });
                return g;
            },
        },
        ball: {
            label: 'Balls', one: 'ball', many: 'balls',
            draw2D(c, s) {
                c.save();
                circ(c, 0, 0, 0.95 * s); c.clip();
                c.fillStyle = '#fdd835'; c.fillRect(-s, -s, 2 * s, 2 * s);
                c.beginPath(); c.ellipse(0, 0, 0.74 * s, 0.95 * s, 0, 0, TAU); c.fillStyle = '#fff'; c.fill();
                c.beginPath(); c.ellipse(0, 0, 0.5 * s, 0.95 * s, 0, 0, TAU); c.fillStyle = '#1e88e5'; c.fill();
                c.beginPath(); c.ellipse(0, 0, 0.24 * s, 0.95 * s, 0, 0, TAU); c.fillStyle = '#e53935'; c.fill();
                c.restore();
                circ(c, 0, 0, 0.95 * s); c.lineWidth = 0.09 * s; c.strokeStyle = INK; c.stroke();
                c.beginPath(); c.ellipse(-0.45 * s, -0.4 * s, 0.12 * s, 0.2 * s, 0.6, 0, TAU);
                c.fillStyle = 'rgba(255,255,255,.55)'; c.fill();
            },
            build3D(T) {
                const g = new T.Group();
                const cols = ['#e53935', '#ffffff', '#1e88e5', '#ffffff', '#fdd835', '#ffffff'];
                cols.forEach((col, i) => g.add(mesh(T,
                    new T.SphereGeometry(0.5, 8, 16, i * Math.PI / 3, Math.PI / 3), M(T, col, { roughness: 0.35 }))));
                return g;
            },
        },
        cupcake: {
            label: 'Cupcakes', one: 'cupcake', many: 'cupcakes', upright: true,
            draw2D(c, s) {
                c.beginPath();
                c.moveTo(-0.66 * s, 0.05 * s); c.lineTo(0.66 * s, 0.05 * s);
                c.lineTo(0.46 * s, 0.95 * s); c.lineTo(-0.46 * s, 0.95 * s); c.closePath();
                fillStroke(c, '#4fc3f7', s, 0.08);
                c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 0.05 * s;
                for (let i = -2; i <= 2; i++) {
                    c.beginPath(); c.moveTo(i * 0.25 * s, 0.1 * s); c.lineTo(i * 0.18 * s, 0.9 * s); c.stroke();
                }
                c.beginPath();
                c.arc(-0.42 * s, -0.02 * s, 0.32 * s, Math.PI * 0.5, Math.PI * 1.5);
                c.arc(0, -0.38 * s, 0.42 * s, Math.PI * 1.05, Math.PI * 1.95);
                c.arc(0.42 * s, -0.02 * s, 0.32 * s, Math.PI * 1.5, Math.PI * 0.5);
                c.closePath();
                fillStroke(c, '#f48fb1', s, 0.08);
                circ(c, 0, -0.9 * s, 0.17 * s); fillStroke(c, '#d32f2f', s, 0.06);
            },
            build3D(T) {
                const g = new T.Group();
                g.add(mesh(T, new T.CylinderGeometry(0.4, 0.3, 0.46, 18), M(T, '#4fc3f7'), 0, -0.24, 0));
                const fr = mesh(T, new T.SphereGeometry(0.44, 20, 10, 0, TAU, 0, Math.PI / 2), M(T, '#f48fb1'), 0, -0.02, 0);
                fr.scale.set(1, 0.8, 1);
                g.add(fr);
                g.add(mesh(T, new T.SphereGeometry(0.2, 14, 10), M(T, '#f48fb1'), 0, 0.3, 0));
                g.add(mesh(T, new T.SphereGeometry(0.1, 12, 8), M(T, '#d32f2f', { roughness: 0.3 }), 0, 0.5, 0));
                return g;
            },
        },
        strawberry: {
            label: 'Strawberries', one: 'strawberry', many: 'strawberries', upright: true,
            draw2D(c, s) {
                c.beginPath();
                c.moveTo(0, 0.98 * s);
                c.bezierCurveTo(-0.55 * s, 0.75 * s, -0.98 * s, 0.1 * s, -0.85 * s, -0.35 * s);
                c.bezierCurveTo(-0.75 * s, -0.75 * s, -0.25 * s, -0.7 * s, 0, -0.6 * s);
                c.bezierCurveTo(0.25 * s, -0.7 * s, 0.75 * s, -0.75 * s, 0.85 * s, -0.35 * s);
                c.bezierCurveTo(0.98 * s, 0.1 * s, 0.55 * s, 0.75 * s, 0, 0.98 * s);
                fillStroke(c, '#e53935', s);
                c.fillStyle = '#ffee58';
                [[-0.45, -0.2], [0, -0.3], [0.45, -0.2], [-0.25, 0.15], [0.25, 0.15], [0, 0.5], [-0.55, 0.1], [0.55, 0.1]]
                    .forEach(([x, y]) => { c.beginPath(); c.ellipse(x * s, y * s, 0.04 * s, 0.07 * s, 0, 0, TAU); c.fill(); });
                c.beginPath();
                for (let i = 0; i < 5; i++) {
                    const a = -Math.PI / 2 + (i - 2) * 0.55;
                    c.moveTo(0, -0.62 * s);
                    c.lineTo(Math.cos(a - 0.2) * 0.25 * s, -0.62 * s + Math.sin(a - 0.2) * 0.25 * s - 0.05 * s);
                    c.lineTo(Math.cos(a) * 0.45 * s, -0.62 * s + Math.sin(a) * 0.35 * s);
                    c.lineTo(Math.cos(a + 0.2) * 0.25 * s, -0.62 * s + Math.sin(a + 0.2) * 0.25 * s - 0.05 * s);
                }
                fillStroke(c, '#43a047', s, 0.05);
            },
            build3D(T) {
                const g = new T.Group();
                const prof = [[0, -0.5], [0.2, -0.4], [0.38, -0.12], [0.45, 0.15], [0.36, 0.36], [0.12, 0.42], [0, 0.42]]
                    .map(([x, y]) => new T.Vector2(x, y));
                g.add(mesh(T, new T.LatheGeometry(prof, 20), M(T, '#e53935', { roughness: 0.45 })));
                const leaves = mesh(T, new T.ConeGeometry(0.34, 0.12, 7), M(T, '#43a047'), 0, 0.44, 0);
                leaves.rotation.x = Math.PI;
                g.add(leaves);
                return g;
            },
        },
        donut: {
            label: 'Donuts', one: 'donut', many: 'donuts',
            draw2D(c, s) {
                c.beginPath(); c.arc(0, 0, 0.95 * s, 0, TAU); c.arc(0, 0, 0.3 * s, TAU, 0, true);
                c.fillStyle = '#e0a96d'; c.fill('evenodd');
                c.lineWidth = 0.09 * s; c.strokeStyle = INK; c.stroke();
                c.beginPath();
                for (let i = 0; i <= 48; i++) {
                    const a = i / 48 * TAU, r = (0.8 + Math.sin(a * 7) * 0.05) * s;
                    if (i) c.lineTo(Math.cos(a) * r, Math.sin(a) * r); else c.moveTo(Math.cos(a) * r, Math.sin(a) * r);
                }
                c.arc(0, 0, 0.38 * s, TAU, 0, true);
                c.fillStyle = '#f06292'; c.fill('evenodd');
                const sp = ['#fff', '#ffee58', '#4fc3f7', '#81c784'];
                c.lineCap = 'round'; c.lineWidth = 0.07 * s;
                for (let i = 0; i < 10; i++) {
                    const a = i * 0.63, r = (i % 2 ? 0.52 : 0.66) * s;
                    c.strokeStyle = sp[i % 4];
                    c.beginPath();
                    c.moveTo(Math.cos(a) * r, Math.sin(a) * r);
                    c.lineTo(Math.cos(a) * r + Math.cos(a * 3) * 0.1 * s, Math.sin(a) * r + Math.sin(a * 3) * 0.1 * s);
                    c.stroke();
                }
            },
            build3D(T) {
                const g = new T.Group();
                g.add(mesh(T, new T.TorusGeometry(0.31, 0.18, 14, 28), M(T, '#e0a96d', { roughness: 0.8 })));
                const ice = mesh(T, new T.TorusGeometry(0.31, 0.165, 14, 28), M(T, '#f06292', { roughness: 0.35 }), 0, 0, 0.035);
                ice.scale.set(1.02, 1.02, 0.85);
                g.add(ice);
                const spg = new T.BoxGeometry(0.1, 0.03, 0.03);
                const sp = ['#ffffff', '#ffee58', '#4fc3f7', '#81c784'];
                for (let i = 0; i < 10; i++) {
                    const a = i * 0.63, r = i % 2 ? 0.24 : 0.38;
                    const m = mesh(T, spg, M(T, sp[i % 4]), Math.cos(a) * r, Math.sin(a) * r, 0.17);
                    m.rotation.z = a * 3;
                    g.add(m);
                }
                return g;
            },
        },
    };

    /* ====================================================================
     * STYLES — characters. draw2D gets the rig's joints projected to the
     * canvas (J) and an info object; build3D returns a kit that the shared
     * pose3D moves. Neither knows what the character is doing.
     *
     *   info.u        pixels per world unit
     *   info.toward   cos(yaw): > 0 means the face is turned to the viewer
     *   info.wide     body width factor, narrower in profile
     *   info.hp(s,u,w) a point in the head's frame → [x, y, visibility]
     *   info.nearRight true when the right arm is the nearer one
     *
     * A kit is { root, torso, head?, legs:[L,R], arms:[L,R], hands:[L,R],
     * feet:[L,R], legR, armR }. torso's origin is the hip pivot; anything put
     * in it leans and turns with the body. Limbs are unit cylinders (or
     * boxes) stretched between joints.
     * ==================================================================*/
    const G2 = {
        line(c, a, b, w, col, cap) {
            c.strokeStyle = col; c.lineWidth = w; c.lineCap = cap || 'round';
            c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
        },
        limb(c, a, b, w, col, ol, cap) { G2.line(c, a, b, w + ol * 2, INK, cap); G2.line(c, a, b, w, col, cap); },
        dot(c, p, r, fill, ol) {
            c.beginPath(); c.arc(p[0], p[1], r, 0, TAU); c.fillStyle = fill; c.fill();
            if (ol) { c.lineWidth = ol; c.strokeStyle = INK; c.stroke(); }
        },
        ell(c, a, b, hw, fill, ol) {
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
            c.beginPath();
            c.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.max(len, 0.1), hw,
                Math.atan2(b[1] - a[1], b[0] - a[0]), 0, TAU);
            c.fillStyle = fill; c.fill();
            if (ol) { c.lineWidth = ol; c.strokeStyle = INK; c.stroke(); }
        },
        box(c, a, b, hw, rad, fill, ol) {
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
            c.save();
            c.translate(a[0], a[1]);
            c.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
            c.beginPath();
            if (c.roundRect) c.roundRect(0, -hw, len, hw * 2, rad); else c.rect(0, -hw, len, hw * 2);
            c.fillStyle = fill; c.fill();
            if (ol) { c.lineWidth = ol; c.strokeStyle = INK; c.stroke(); }
            c.restore();
        },
        arm(c, J, I, side, w, col, handR, handCol) {
            const sh = side ? J.shR : J.shL, h = side ? J.handR : J.handL;
            G2.limb(c, sh, h, w, col, I.ol);
            G2.dot(c, h, handR, handCol || col, I.ol);
        },
        eyes(c, I, sp, u, w, r, white) {
            for (const s of [-sp, sp]) {
                const e = I.hp(s, u, w);
                if (e[2] < 0.12) continue;
                if (white) {
                    G2.dot(c, e, r * 1.8, '#fff', I.ol * 0.6);
                    G2.dot(c, [e[0] + I.side * r * 0.6, e[1]], r, INK);
                } else G2.dot(c, e, r, INK);
            }
        },
        smile(c, I, u, w, half) {
            const m = I.hp(0, u, w);
            if (m[2] < 0.2) return;
            c.beginPath();
            c.ellipse(m[0], m[1], half * I.u * Math.max(0.3, I.toward), half * I.u * 0.55, 0, 0.15 * Math.PI, 0.85 * Math.PI);
            c.lineWidth = I.ol * 1.1; c.strokeStyle = INK; c.lineCap = 'round'; c.stroke();
        },
    };

    // Shared 3D helpers. Created lazily: THREE may be missing entirely.
    let V3 = null;
    function v3() {
        if (!V3) V3 = { a: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0) };
        return V3;
    }
    function limb3(m, a, b, r) {
        const S = v3();
        S.a.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const len = Math.max(S.a.length(), 0.001);
        m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
        m.scale.set(r, len, r);
        m.quaternion.setFromUnitVectors(S.up, S.a.divideScalar(len));
    }
    function kit3(T, o) {
        const root = new T.Group();
        const torso = new T.Group();
        root.add(torso);
        const lg = o.boxLimbs ? new T.BoxGeometry(2, 1, 2) : new T.CylinderGeometry(1, 1, 1, 10);
        const k = { root, torso, legs: [], arms: [], hands: [], feet: [], legR: o.legR, armR: o.armR };
        for (let i = 0; i < 2; i++) {
            k.legs.push(new T.Mesh(lg, o.legMat));
            k.arms.push(new T.Mesh(lg, o.armMat));
            k.hands.push(new T.Mesh(o.handGeo, o.handMat));
            k.feet.push(new T.Mesh(o.footGeo, o.footMat));
            root.add(k.legs[i], k.arms[i], k.hands[i], k.feet[i]);
        }
        return k;
    }
    // Head-frame offsets are relative to the hip pivot in torso space.
    const HY = RIG.head - RIG.hip;

    function pose3D(k, R) {
        k.torso.position.set(R.hip[0], R.hip[1], R.hip[2]);
        k.torso.rotation.set(R.lean, R.yaw, 0, 'YXZ');
        const ank = (p) => [p[0], p[1] + 0.09, p[2]];
        limb3(k.legs[0], R.hipL, ank(R.footL), k.legR);
        limb3(k.legs[1], R.hipR, ank(R.footR), k.legR);
        limb3(k.arms[0], R.shL, R.handL, k.armR);
        limb3(k.arms[1], R.shR, R.handR, k.armR);
        k.hands[0].position.set(R.handL[0], R.handL[1], R.handL[2]);
        k.hands[1].position.set(R.handR[0], R.handR[1], R.handR[2]);
        [R.footL, R.footR].forEach((p, i) => {
            k.feet[i].position.set(p[0] + R.f[0] * 0.06, p[1] + 0.07, p[2] + R.f[2] * 0.06);
            k.feet[i].rotation.set(0, R.yaw, 0);
        });
    }

    const STYLES = {
        bean: {
            label: 'Bean',
            draw2D(c, J, I) {
                const u = I.u, col = I.color, dk = shade(col, -0.4);
                G2.limb(c, J.hipL, J.footL, 0.2 * u, dk, I.ol);
                G2.limb(c, J.hipR, J.footR, 0.2 * u, dk, I.ol);
                const far = I.nearRight ? 0 : 1;
                G2.arm(c, J, I, far, 0.11 * u, col, 0.1 * u);
                G2.ell(c, J.seat, J.top, 0.48 * u * I.wide, col, I.ol);
                if (I.toward > -0.2) {
                    const b = I.hp(0, -0.85, 0.25);
                    c.globalAlpha = clamp(I.toward + 0.2, 0, 1) * 0.5;
                    G2.dot(c, b, 0.26 * u, shade(col, 0.5));
                    c.globalAlpha = 1;
                }
                G2.eyes(c, I, 0.16, 0.12, 0.38, 0.055 * u, true);
                G2.smile(c, I, -0.1, 0.42, 0.13);
                G2.arm(c, J, I, 1 - far, 0.11 * u, col, 0.1 * u);
            },
            build3D(T, col) {
                const mc = M(T, col), md = M(T, shade(col, -0.4));
                const k = kit3(T, { legR: 0.1, armR: 0.055, legMat: md, armMat: mc, handMat: mc, footMat: md,
                    handGeo: new T.SphereGeometry(0.1, 12, 8), footGeo: new T.SphereGeometry(0.13, 12, 8) });
                k.feet.forEach((f) => f.scale.set(1, 0.6, 1.35));
                const body = mesh(T, new T.SphereGeometry(1, 28, 20), mc, 0, 1.3 - RIG.hip, 0);
                body.scale.set(0.47, 0.88, 0.42);
                k.torso.add(body);
                const belly = mesh(T, new T.SphereGeometry(0.27, 16, 12), M(T, shade(col, 0.5)), 0, 0.92 - RIG.hip, 0.26);
                belly.scale.set(1, 1, 0.5);
                k.torso.add(belly);
                const white = M(T, '#ffffff'), ink = M(T, INK, { roughness: 0.3 });
                for (const s of [-0.16, 0.16]) {
                    k.torso.add(mesh(T, new T.SphereGeometry(0.1, 12, 10), white, s, HY + 0.12, 0.33));
                    k.torso.add(mesh(T, new T.SphereGeometry(0.052, 10, 8), ink, s, HY + 0.12, 0.42));
                }
                const smile = mesh(T, new T.TorusGeometry(0.1, 0.022, 6, 14, Math.PI), ink, 0, HY - 0.06, 0.39);
                smile.rotation.z = Math.PI;
                k.torso.add(smile);
                return k;
            },
        },
        stick: {
            label: 'Stick',
            draw2D(c, J, I) {
                const u = I.u, col = I.color, lw = 0.15 * u;
                const hip = J.hip, sh = (s) => [lerp(J.neck[0], s[0], 0.3), lerp(J.neck[1], s[1], 0.3) + 0.08 * u];
                G2.limb(c, hip, J.footL, lw, col, I.ol);
                G2.limb(c, hip, J.footR, lw, col, I.ol);
                const far = I.nearRight ? 0 : 1;
                const armOf = (side) => {
                    const h = side ? J.handR : J.handL;
                    G2.limb(c, sh(side ? J.shR : J.shL), h, lw * 0.85, col, I.ol);
                    G2.dot(c, h, 0.07 * u, col, I.ol);
                };
                armOf(far);
                G2.limb(c, hip, J.neck, lw * 1.1, col, I.ol);
                G2.dot(c, J.head, 0.4 * u, col, I.ol);
                G2.eyes(c, I, 0.14, 0.06, 0.4, 0.05 * u, false);
                G2.smile(c, I, -0.1, 0.41, 0.12);
                armOf(1 - far);
            },
            build3D(T, col) {
                const mc = M(T, col);
                const k = kit3(T, { legR: 0.075, armR: 0.065, legMat: mc, armMat: mc, handMat: mc, footMat: mc,
                    handGeo: new T.SphereGeometry(0.085, 10, 8), footGeo: new T.SphereGeometry(0.09, 10, 8) });
                k.torso.add(mesh(T, new T.CylinderGeometry(0.08, 0.08, RIG.neck - RIG.hip, 10), mc, 0, (RIG.neck - RIG.hip) / 2, 0));
                const sh = mesh(T, new T.CylinderGeometry(0.07, 0.07, RIG.shoulderW * 2, 8), mc, 0, RIG.shoulder - RIG.hip, 0);
                sh.rotation.z = Math.PI / 2;
                k.torso.add(sh);
                k.torso.add(mesh(T, new T.SphereGeometry(0.4, 24, 18), mc, 0, HY, 0));
                const ink = M(T, INK, { roughness: 0.3 });
                for (const s of [-0.14, 0.14]) k.torso.add(mesh(T, new T.SphereGeometry(0.05, 10, 8), ink, s, HY + 0.06, 0.37));
                const smile = mesh(T, new T.TorusGeometry(0.11, 0.022, 6, 14, Math.PI), ink, 0, HY - 0.07, 0.36);
                smile.rotation.z = Math.PI;
                k.torso.add(smile);
                return k;
            },
        },
        robot: {
            label: 'Robot',
            draw2D(c, J, I) {
                const u = I.u, col = I.color, metal = '#b0bec5', dark = '#78909c';
                G2.limb(c, J.hipL, J.footL, 0.17 * u, dark, I.ol, 'butt');
                G2.limb(c, J.hipR, J.footR, 0.17 * u, dark, I.ol, 'butt');
                [J.footL, J.footR].forEach((f) => G2.box(c, [f[0] - 0.17 * u, f[1]], [f[0] + 0.17 * u, f[1]], 0.07 * u, 0.03 * u, dark, I.ol));
                const far = I.nearRight ? 0 : 1;
                G2.arm(c, J, I, far, 0.09 * u, metal, 0.1 * u, col);
                G2.box(c, J.hip, J.neck, 0.4 * u * I.wide, 0.1 * u, col, I.ol);
                if (I.toward > 0.2) {
                    const p = I.hp(0, -0.62, 0.3);
                    c.globalAlpha = Math.min(1, I.toward);
                    G2.box(c, [p[0] - 0.18 * u * I.wide, p[1]], [p[0] + 0.18 * u * I.wide, p[1]], 0.11 * u, 0.04 * u, shade(col, 0.5), I.ol * 0.6);
                    G2.dot(c, [p[0] - 0.07 * u, p[1]], 0.04 * u, '#fff');
                    G2.dot(c, [p[0] + 0.07 * u, p[1]], 0.04 * u, '#ffee58');
                    c.globalAlpha = 1;
                }
                G2.line(c, J.crown, J.ant, 0.05 * u, INK);
                G2.dot(c, J.ant, 0.08 * u, col, I.ol);
                const hw = 0.32 * u * (0.75 + 0.25 * Math.abs(I.toward));
                G2.box(c, [J.head[0] - hw, J.head[1]], [J.head[0] + hw, J.head[1]], 0.28 * u, 0.1 * u, '#cfd8dc', I.ol);
                if (I.toward > -0.1) {
                    const v = I.hp(0, 0.02, 0.34);
                    const vw = 0.22 * u * Math.max(0.35, I.toward);
                    G2.box(c, [v[0] - vw, v[1]], [v[0] + vw, v[1]], 0.1 * u, 0.05 * u, '#263238');
                    for (const s of [-0.11, 0.11]) {
                        const e = I.hp(s, 0.02, 0.36);
                        if (e[2] > 0.1) G2.dot(c, e, 0.045 * u, '#4dd0e1');
                    }
                }
                G2.arm(c, J, I, 1 - far, 0.09 * u, metal, 0.1 * u, col);
            },
            build3D(T, col) {
                const mc = M(T, col), metal = M(T, '#b0bec5', { metalness: 0.3, roughness: 0.4 }),
                    dark = M(T, '#78909c', { metalness: 0.3, roughness: 0.5 });
                const k = kit3(T, { boxLimbs: true, legR: 0.085, armR: 0.05, legMat: dark, armMat: metal, handMat: mc,
                    footMat: dark, handGeo: new T.SphereGeometry(0.1, 12, 8), footGeo: new T.BoxGeometry(0.24, 0.12, 0.36) });
                k.torso.add(mesh(T, new T.BoxGeometry(0.78, 0.72, 0.5), mc, 0, 0.36, 0));
                k.torso.add(mesh(T, new T.BoxGeometry(0.38, 0.22, 0.04), M(T, shade(col, 0.5)), 0, 0.42, 0.26));
                k.torso.add(mesh(T, new T.CylinderGeometry(0.1, 0.1, 0.2, 10), dark, 0, 0.78, 0));
                k.torso.add(mesh(T, new T.BoxGeometry(0.64, 0.54, 0.54), M(T, '#cfd8dc', { metalness: 0.2, roughness: 0.4 }), 0, HY, 0));
                k.torso.add(mesh(T, new T.BoxGeometry(0.48, 0.2, 0.04), M(T, '#263238'), 0, HY + 0.02, 0.28));
                const glow = new T.MeshBasicMaterial({ color: '#4dd0e1' });
                for (const s of [-0.11, 0.11]) k.torso.add(mesh(T, new T.SphereGeometry(0.045, 10, 8), glow, s, HY + 0.02, 0.3));
                k.torso.add(mesh(T, new T.CylinderGeometry(0.02, 0.02, 0.26, 6), dark, 0, HY + 0.4, 0));
                k.torso.add(mesh(T, new T.SphereGeometry(0.08, 12, 8), mc, 0, HY + 0.55, 0));
                return k;
            },
        },
        critter: {
            label: 'Critter',
            draw2D(c, J, I) {
                const u = I.u, fur = I.color, dk = shade(fur, -0.3), lt = shade(fur, 0.6);
                const tailFirst = I.toward > 0;      // tail is behind the body when we see the face
                if (tailFirst) G2.dot(c, J.tail, 0.17 * u, dk, I.ol);
                G2.limb(c, J.hipL, J.footL, 0.22 * u, dk, I.ol);
                G2.limb(c, J.hipR, J.footR, 0.22 * u, dk, I.ol);
                const far = I.nearRight ? 0 : 1;
                G2.arm(c, J, I, far, 0.14 * u, fur, 0.11 * u, dk);
                G2.ell(c, J.seat, J.chest, 0.47 * u * I.wide, fur, I.ol);
                if (I.toward > 0) {
                    c.globalAlpha = Math.min(1, I.toward * 1.5);
                    G2.ell(c, I.hp(0, -1.18, 0.26), I.hp(0, -0.55, 0.26), 0.28 * u * I.wide, lt);
                    c.globalAlpha = 1;
                }
                if (!tailFirst) G2.dot(c, J.tail, 0.17 * u, dk, I.ol);
                for (const s of [-0.27, 0.27]) {
                    const e = I.hp(s, 0.3, -0.04);
                    G2.dot(c, e, 0.16 * u, fur, I.ol);
                    if (I.toward > 0) G2.dot(c, e, 0.08 * u, '#f8bbd0');
                }
                G2.dot(c, J.head, 0.43 * u, fur, I.ol);
                const sn = I.hp(0, -0.1, 0.36);
                if (sn[2] > 0) {
                    c.beginPath();
                    c.ellipse(sn[0], sn[1], 0.2 * u * Math.max(0.5, I.toward), 0.14 * u, 0, 0, TAU);
                    c.fillStyle = lt; c.fill();
                    G2.dot(c, I.hp(0, -0.04, 0.43), 0.065 * u, INK);
                }
                G2.eyes(c, I, 0.16, 0.1, 0.38, 0.055 * u, false);
                G2.arm(c, J, I, 1 - far, 0.14 * u, fur, 0.11 * u, dk);
            },
            build3D(T, fur) {
                const mf = M(T, fur, { roughness: 0.8 }), md = M(T, shade(fur, -0.3), { roughness: 0.8 }),
                    ml = M(T, shade(fur, 0.6), { roughness: 0.8 }), ink = M(T, INK, { roughness: 0.3 });
                const k = kit3(T, { legR: 0.13, armR: 0.09, legMat: md, armMat: mf, handMat: md, footMat: md,
                    handGeo: new T.SphereGeometry(0.11, 12, 8), footGeo: new T.SphereGeometry(0.15, 12, 8) });
                k.feet.forEach((f) => f.scale.set(1, 0.6, 1.25));
                const body = mesh(T, new T.SphereGeometry(0.46, 22, 16), mf, 0, 0.95 - RIG.hip, 0);
                body.scale.set(1, 1.1, 0.95);
                k.torso.add(body);
                const belly = mesh(T, new T.SphereGeometry(0.32, 16, 12), ml, 0, 0.92 - RIG.hip, 0.25);
                belly.scale.set(1, 1.15, 0.5);
                k.torso.add(belly);
                k.torso.add(mesh(T, new T.SphereGeometry(0.17, 12, 10), md, 0, 0.66 - RIG.hip, -0.44));
                k.torso.add(mesh(T, new T.SphereGeometry(0.43, 24, 18), mf, 0, HY, 0));
                for (const s of [-0.27, 0.27]) {
                    k.torso.add(mesh(T, new T.SphereGeometry(0.16, 12, 10), mf, s, HY + 0.3, -0.05));
                    const inner = mesh(T, new T.SphereGeometry(0.085, 10, 8), M(T, '#f8bbd0'), s, HY + 0.3, 0.07);
                    inner.scale.set(1, 1, 0.5);
                    k.torso.add(inner);
                    k.torso.add(mesh(T, new T.SphereGeometry(0.055, 10, 8), ink, s * 0.6, HY + 0.1, 0.37));
                }
                const snout = mesh(T, new T.SphereGeometry(0.19, 16, 12), ml, 0, HY - 0.1, 0.33);
                snout.scale.set(1, 0.75, 0.8);
                k.torso.add(snout);
                k.torso.add(mesh(T, new T.SphereGeometry(0.065, 10, 8), ink, 0, HY - 0.05, 0.48));
                return k;
            },
        },
    };

    /* ====================================================================
     * VIEW: Flat — canvas 2D, oblique projection.
     *
     * Ground positions use the scene's real pitch, heights use at most 0.3
     * of it. One consistent projection, so a hand holding an apple stays on
     * it, but a person seen from high above still stands up instead of
     * squashing to a pancake.
     * ==================================================================*/
    function Flat(canvas) {
        this.c = canvas;
        this.ctx = canvas.getContext('2d');
        this.w = 1; this.h = 1; this.dpr = 1;
        this.u = 40; this.ox = 0; this.oy = 0; this.sp = 0; this.cv = 1; this.cp = 1;
    }
    Flat.prototype.resize = function (w, h, dpr) {
        this.w = w; this.h = h; this.dpr = dpr;
        this.c.width = Math.max(1, Math.round(w * dpr));
        this.c.height = Math.max(1, Math.round(h * dpr));
    };
    Flat.prototype.setPitch = function (p) {
        this.sp = Math.sin(p); this.cp = Math.cos(p); this.cv = Math.cos(Math.min(p, 0.3));
    };
    Flat.prototype.up = function (x, y, z) { return y * this.cv - z * this.sp; };
    Flat.prototype.P = function (q) {
        return [this.ox + q[0] * this.u, this.oy - (q[1] * this.cv - q[2] * this.sp) * this.u];
    };
    Flat.prototype.fit = function (sc) {
        this.setPitch(sc.pitch);
        const b = sc.bounds;
        let y0 = Infinity, y1 = -Infinity;
        for (const y of [b.y0, b.y1]) for (const z of [b.z0, b.z1]) {
            const v = this.up(0, y, z);
            y0 = Math.min(y0, v); y1 = Math.max(y1, v);
        }
        y0 -= 0.3;                                       // room for shadows
        this.u = Math.min(this.w / (b.x1 - b.x0), this.h / (y1 - y0)) * 0.94;
        this.ox = this.w / 2 - (b.x0 + b.x1) / 2 * this.u;
        this.oy = this.h / 2 + (y0 + y1) / 2 * this.u;
        this.horizonZ = b.z0 - 2;
    };

    Flat.prototype.drawActor = function (c, R, style, color) {
        const J = {};
        for (const k in R) if (Array.isArray(R[k]) && R[k].length === 3 && k !== 'f' && k !== 'rt') J[k] = this.P(R[k]);
        const self = this, cy = Math.cos(R.yaw);
        const hp = (s, u, w) => {
            const q = [R.head[0] + s * R.rt[0] + w * R.f[0], R.head[1] + u, R.head[2] + s * R.rt[2] + w * R.f[2]];
            const p = self.P(q);
            const len = Math.hypot(s, w) || 1;
            p.push((s * R.rt[2] + w * R.f[2]) / len);    // how much the feature faces the viewer
            return p;
        };
        const I = { u: this.u, color, toward: cy, side: Math.sin(R.yaw), wide: 0.78 + 0.22 * Math.abs(cy),
            ol: Math.max(1, 0.05 * this.u), hp, nearRight: R.shR[2] > R.shL[2] };
        style.draw2D(c, J, I);
    };

    Flat.prototype.drawThing = function (c, th, o) {
        const p = this.P([o.x, o.y, o.z]);
        c.save();
        c.translate(p[0], p[1]);
        if (!th.upright) c.rotate(o.angle);
        th.draw2D(c, R0 * this.u);
        c.restore();
    };

    Flat.prototype.drawBox = function (c, B, front) {
        const P = (x, y, z) => this.P([x, y, z]);
        const quad = (pts, fill, stroke) => {
            c.beginPath();
            pts.forEach((q, i) => (i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])));
            c.closePath();
            c.fillStyle = fill; c.fill();
            if (stroke) { c.lineWidth = Math.max(1.5, 0.06 * this.u); c.strokeStyle = stroke; c.lineJoin = 'round'; c.stroke(); }
        };
        const x0 = B.x0 - 0.08, x1 = B.x1 + 0.08, y1 = B.floor + B.h;
        const rim = '#1565c0';
        if (!front) {
            quad([P(x0, B.floor, B.z0), P(x1, B.floor, B.z0), P(x1, B.floor, B.z1), P(x0, B.floor, B.z1)], '#64b5f6', rim);
            quad([P(x0, 0, B.z0), P(x1, 0, B.z0), P(x1, y1, B.z0), P(x0, y1, B.z0)], 'rgba(144,202,249,.45)', rim);
            quad([P(x0, 0, B.z0), P(x0, 0, B.z1), P(x0, y1, B.z1), P(x0, y1, B.z0)], 'rgba(100,181,246,.5)', rim);
            quad([P(x1, 0, B.z0), P(x1, 0, B.z1), P(x1, y1, B.z1), P(x1, y1, B.z0)], 'rgba(100,181,246,.5)', rim);
        } else {
            quad([P(x0, 0, B.z1), P(x1, 0, B.z1), P(x1, y1, B.z1), P(x0, y1, B.z1)], 'rgba(187,222,251,.28)', rim);
            const a = P(x0 + 0.25, y1 - 0.25, B.z1), b = P(x0 + 0.25, 0.3, B.z1);
            G2.line(c, a, b, Math.max(2, 0.1 * this.u), 'rgba(255,255,255,.6)');
        }
    };

    Flat.prototype.draw = function (sc, look) {
        const c = this.ctx, u = this.u;
        c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        // Sky and ground.
        const hy = this.oy - this.up(0, 0, this.horizonZ) * u;
        const sky = c.createLinearGradient(0, 0, 0, Math.max(1, hy));
        sky.addColorStop(0, '#9fd8ff'); sky.addColorStop(1, '#e3f4ff');
        c.fillStyle = sky; c.fillRect(0, 0, this.w, this.h);
        if (hy < this.h) {
            c.fillStyle = '#b5e08a';
            c.beginPath(); c.ellipse(this.w * 0.2, hy + 4, this.w * 0.35, Math.min(70, this.h * 0.18), 0, Math.PI, TAU); c.fill();
            c.fillStyle = '#a5d675';
            c.beginPath(); c.ellipse(this.w * 0.78, hy + 4, this.w * 0.4, Math.min(55, this.h * 0.14), 0, Math.PI, TAU); c.fill();
            const g = c.createLinearGradient(0, Math.max(0, hy), 0, this.h);
            g.addColorStop(0, '#9ccc65'); g.addColorStop(1, '#7cb342');
            c.fillStyle = g; c.fillRect(0, Math.max(0, hy), this.w, this.h);
        }
        c.fillStyle = 'rgba(255,255,255,.85)';
        [[0.15, 0.12, 1], [0.62, 0.08, 0.8]].forEach(([x, y, k]) => {
            if (y * this.h > hy - 20) return;
            const cx = x * this.w, cy = y * this.h, r = 18 * k;
            c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.arc(cx + r, cy - r * 0.4, r * 1.1, 0, TAU);
            c.arc(cx + r * 2.1, cy, r * 0.9, 0, TAU); c.fill();
        });

        // Ground layer: shadows, then the division wedges.
        const shadow = (x, z, rx) => {
            const p = this.P([x, 0, z]);
            c.beginPath();
            c.ellipse(p[0], p[1], rx * u, rx * u * Math.max(0.22, this.sp), 0, 0, TAU);
            c.fillStyle = 'rgba(0,0,0,.16)'; c.fill();
        };
        sc.actors.forEach((a) => shadow(a.x, a.z, 0.5));
        sc.things.forEach((o) => { if (o.shadow) shadow(o.x, o.z, 0.42); });
        if (sc.wedges) sc.wedges.forEach((w) => {
            if (w.alpha <= 0) return;
            c.beginPath();
            const N = 18, ox = w.dir[0] * w.d, oz = w.dir[1] * w.d;
            for (let i = 0; i <= N; i++) {
                const a = lerp(w.a0, w.a1, i / N);
                const p = this.P([ox + Math.cos(a) * w.r1, 0, oz + Math.sin(a) * w.r1]);
                i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]);
            }
            for (let i = N; i >= 0; i--) {
                const a = lerp(w.a0, w.a1, i / N);
                const p = this.P([ox + Math.cos(a) * w.r0, 0, oz + Math.sin(a) * w.r0]);
                c.lineTo(p[0], p[1]);
            }
            c.closePath();
            c.globalAlpha = w.alpha * 0.55;
            c.fillStyle = w.color; c.fill();
            c.globalAlpha = w.alpha;
            c.lineWidth = Math.max(1.5, 0.05 * u); c.strokeStyle = shade(w.color, -0.35); c.stroke();
            c.globalAlpha = 1;
        });

        // Everything else, back to front.
        const th = THINGS[look.thing], st = STYLES[look.style];
        const list = [];
        if (sc.box) {
            list.push({ d: sc.box.z0 - 0.001, f: () => this.drawBox(c, sc.box, false) });
            list.push({ d: sc.box.z1, f: () => this.drawBox(c, sc.box, true) });
        }
        if (sc.panel && sc.panel.alpha > 0) {
            const P = sc.panel;
            list.push({ d: P.z, f: () => {
                const a = this.P([P.x0, P.y1, P.z]), b = this.P([P.x1, P.y0, P.z]);
                c.globalAlpha = P.alpha;
                c.beginPath();
                if (c.roundRect) c.roundRect(a[0], a[1], b[0] - a[0], b[1] - a[1], 0.3 * u); else c.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
                c.fillStyle = 'rgba(255,255,255,.55)'; c.fill();
                c.setLineDash([0.25 * u, 0.15 * u]);
                c.lineWidth = Math.max(2, 0.07 * u); c.strokeStyle = '#1565c0'; c.stroke();
                c.setLineDash([]);
                c.globalAlpha = 1;
            } });
        }
        sc.actors.forEach((a, i) => list.push({ d: a.z, f: () => this.drawActor(c, sc.rigs[i], st, a.color) }));
        sc.things.forEach((o) => list.push({ d: o.z + o.bias, f: () => this.drawThing(c, th, o) }));
        list.forEach((e, i) => { e.i = i; });
        list.sort((p, q) => (p.d - q.d) || (p.i - q.i));
        list.forEach((e) => e.f());
    };

    /* ====================================================================
     * VIEW: Solid — three.js r128, the same world in perspective. One
     * WebGL context for the life of the page; each problem rebuilds only
     * the `round` group and disposes what it made.
     * ==================================================================*/
    function Solid(canvas) {
        const T = THREE;
        this.r = new T.WebGLRenderer({ canvas, antialias: true });
        this.scene = new T.Scene();
        this.scene.background = new T.Color('#bfe6ff');
        this.scene.fog = new T.Fog('#d6efff', 40, 90);
        this.cam = new T.PerspectiveCamera(30, 1.6, 0.1, 200);
        this.scene.add(new T.HemisphereLight('#ffffff', '#6d8f3a', 0.55));
        const sun = new T.DirectionalLight('#ffffff', 0.62);
        sun.position.set(-5, 12, 8);
        this.scene.add(sun);
        const ground = new T.Mesh(new T.PlaneGeometry(240, 240), M(T, '#7cb342', { roughness: 1 }));
        ground.rotation.x = -Math.PI / 2;
        this.scene.add(ground);
        [[-14, -30, 13, '#9ccc65'], [10, -34, 16, '#aed581'], [30, -40, 14, '#9ccc65']].forEach(([x, z, r, col]) => {
            this.scene.add(mesh(T, new T.SphereGeometry(r, 24, 12), M(T, col, { roughness: 1 }), x, -r * 0.55, z));
        });
        this.round = new T.Group();
        this.scene.add(this.round);
        this.built = null;
    }
    Solid.prototype.resize = function (w, h, dpr) {
        this.r.setPixelRatio(Math.min(dpr, 2));
        this.r.setSize(w, h, false);
        this.cam.aspect = w / Math.max(1, h);
        this.cam.updateProjectionMatrix();
        if (this.built) this.fit(this.built);
    };
    Solid.prototype.clear = function () {
        const seen = new Set();
        this.round.traverse((o) => {
            if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
            if (o.material && !seen.has(o.material)) { seen.add(o.material); o.material.dispose(); }
        });
        while (this.round.children.length) this.round.remove(this.round.children[0]);
        this.built = null;
    };
    Solid.prototype.fit = function (sc) {
        const b = sc.bounds, p = sc.pitch, cam = this.cam;
        const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, cz = (b.z0 + b.z1) / 2;
        const halfW = (b.x1 - b.x0) / 2;
        const halfH = ((b.y1 - b.y0) * Math.cos(p) + (b.z1 - b.z0) * Math.sin(p)) / 2;
        const tv = Math.tan(cam.fov * Math.PI / 360);
        const d = Math.max(halfH / tv, halfW / (tv * cam.aspect)) * 1.08 + (b.z1 - b.z0) / 2 * Math.cos(p);
        cam.position.set(cx, cy + Math.sin(p) * d, cz + Math.cos(p) * d);
        cam.lookAt(cx, cy, cz);
    };
    Solid.prototype.build = function (sc, look) {
        const T = THREE;
        this.clear();
        this.built = sc;
        const st = STYLES[look.style], th = THINGS[look.thing];
        const blobGeo = new T.CircleGeometry(0.5, 20);
        const blobMat = new T.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.16, depthWrite: false });
        const blob = () => {
            const m = new T.Mesh(blobGeo, blobMat);
            m.rotation.x = -Math.PI / 2;
            this.round.add(m);
            return m;
        };
        this.kits = sc.actors.map((a) => {
            const k = st.build3D(T, a.color);
            this.round.add(k.root);
            k.blob = blob();
            return k;
        });
        this.things = sc.things.map((o) => {
            const g = th.build3D(T);
            this.round.add(g);
            if (o.shadow) { g.blob = blob(); g.blob.scale.setScalar(0.85); }
            return g;
        });
        if (sc.box) {
            const B = sc.box, w = B.x1 - B.x0 + 0.16, d = B.z1 - B.z0, y1 = B.floor + B.h, cx = (B.x0 + B.x1) / 2;
            const wall = M(T, '#90caf9', { transparent: true, opacity: 0.32, depthWrite: false, roughness: 0.2 });
            const rim = M(T, '#1e88e5', { roughness: 0.4 });
            this.round.add(mesh(T, new T.BoxGeometry(w, B.floor, d + 0.16), M(T, '#64b5f6'), cx, B.floor / 2, 0));
            this.round.add(mesh(T, new T.BoxGeometry(w, y1, 0.08), wall, cx, y1 / 2, B.z0 - 0.04));
            this.round.add(mesh(T, new T.BoxGeometry(w, y1, 0.08), wall, cx, y1 / 2, B.z1 + 0.04));
            this.round.add(mesh(T, new T.BoxGeometry(0.08, y1, d + 0.16), wall, B.x0 - 0.04, y1 / 2, 0));
            this.round.add(mesh(T, new T.BoxGeometry(0.08, y1, d + 0.16), wall, B.x1 + 0.04, y1 / 2, 0));
            for (const z of [B.z0 - 0.04, B.z1 + 0.04]) this.round.add(mesh(T, new T.BoxGeometry(w + 0.08, 0.1, 0.12), rim, cx, y1, z));
            for (const x of [B.x0 - 0.04, B.x1 + 0.04]) this.round.add(mesh(T, new T.BoxGeometry(0.12, 0.1, d + 0.16), rim, x, y1, 0));
        }
        if (sc.panel) {
            const P = sc.panel;
            this.panelMat = new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
            this.edgeMat = new T.LineBasicMaterial({ color: '#1565c0', transparent: true, opacity: 0 });
            const plane = new T.PlaneGeometry(P.x1 - P.x0, P.y1 - P.y0);
            const cx = (P.x0 + P.x1) / 2, cy = (P.y0 + P.y1) / 2;
            this.round.add(mesh(T, plane, this.panelMat, cx, cy, P.z));
            const edge = new T.LineSegments(new T.EdgesGeometry(plane), this.edgeMat);
            edge.position.set(cx, cy, P.z + 0.01);
            this.round.add(edge);
        }
        this.wedges = (sc.wedges || []).map((w) => {
            // RingGeometry sweeps in the xy-plane; laid flat, its angle runs the
            // other way round from ours, hence the negated start.
            const m = mesh(T, new T.RingGeometry(w.r0, w.r1, 24, 1, -w.a1, w.a1 - w.a0),
                new T.MeshBasicMaterial({ color: w.color, transparent: true, opacity: 0, depthWrite: false }));
            m.rotation.x = -Math.PI / 2;
            this.round.add(m);
            return m;
        });
        this.fit(sc);
    };
    Solid.prototype.draw = function (sc) {
        sc.actors.forEach((a, i) => {
            const k = this.kits[i], R = sc.rigs[i];
            pose3D(k, R);
            k.blob.position.set(a.x, 0.015, a.z);
        });
        const th = THINGS[this.look.thing];
        sc.things.forEach((o, i) => {
            const g = this.things[i];
            g.position.set(o.x, o.y, o.z);
            g.rotation.z = th.upright ? 0 : -o.angle;
            if (g.blob) g.blob.position.set(o.x, 0.02, o.z);
        });
        if (sc.panel && this.panelMat) {
            this.panelMat.opacity = sc.panel.alpha * 0.55;
            this.edgeMat.opacity = sc.panel.alpha;
        }
        (sc.wedges || []).forEach((w, i) => {
            const m = this.wedges[i];
            m.position.set(w.dir[0] * w.d, 0.03, w.dir[1] * w.d);
            m.material.opacity = w.alpha * 0.6;
        });
        this.r.render(this.scene, this.cam);
    };

    /* ====================================================================
     * State, speech, the loop
     * ==================================================================*/
    const LOOK_DEFAULT = { style: 'bean', thing: 'apple', view: 'flat' };
    const wp = {
        look: Object.assign({}, LOOK_DEFAULT),
        ops: { add: true, sub: true, mul: true, div: true },
        bag: [], prob: null, sc: null,
        flat: null, solid: null, solidFailed: false,
        raf: 0, last: 0, ready: false, answered: false,
        score: 0, streak: 0, spoke: false,
    };
    const $ = (id) => document.getElementById(id);

    function wpLoad() {
        const l = (typeof stJSON === 'function') ? stJSON('ops.look', null) : null;
        if (l) {
            if (STYLES[l.style]) wp.look.style = l.style;
            if (THINGS[l.thing]) wp.look.thing = l.thing;
            if (l.view === 'flat' || l.view === 'solid') wp.look.view = l.view;
        }
        const o = (typeof stJSON === 'function') ? stJSON('ops.enabled', null) : null;
        if (o && OP_ORDER.some((k) => o[k])) OP_ORDER.forEach((k) => { wp.ops[k] = !!o[k]; });
    }
    function wpSave() {
        if (typeof stSetJSON !== 'function') return;
        stSetJSON('ops.look', wp.look);
        stSetJSON('ops.enabled', wp.ops);
    }

    function wpSay(text, cut) {
        if (typeof speechSynthesis === 'undefined') return;
        try {
            if (cut) speechSynthesis.cancel();
            const u = new SpeechSynthesisUtterance(text);
            const voices = speechSynthesis.getVoices();
            const gb = voices.find((v) => /en[-_]GB/i.test(v.lang)) || voices.find((v) => /^en/i.test(v.lang));
            if (gb) u.voice = gb;
            u.lang = gb ? gb.lang : 'en-GB';
            u.rate = 0.92;
            speechSynthesis.speak(u);
            wp.spoke = true;
        } catch (e) { /* speech is an enhancement; never let it break a round */ }
    }
    function wpHush() {
        if (wp.spoke && typeof speechSynthesis !== 'undefined') { try { speechSynthesis.cancel(); } catch (e) { /* */ } }
        wp.spoke = false;
    }

    function wpActive() {
        const s = $('operations-screen');
        return !!s && s.classList.contains('active') && !document.hidden;
    }

    function wpView() {
        if (wp.look.view === 'solid' && !wp.solidFailed) {
            if (!wp.solid) {
                try {
                    if (typeof THREE === 'undefined') throw new Error('three.js missing');
                    wp.solid = new Solid($('wp-solid'));
                    wpResize();
                } catch (e) {
                    console.warn('operations: 3D unavailable, drawing flat', e);
                    wp.solidFailed = true;
                    wp.solid = null;
                    const b = document.querySelector('[data-wp-view="solid"]');
                    if (b) { b.disabled = true; b.title = '3D is not available on this device'; }
                }
            }
            if (wp.solid) return 'solid';
        }
        return 'flat';
    }

    function wpDraw() {
        const sc = wp.sc;
        if (!sc || !wp.flat) return;
        const v = wpView();
        $('wp-flat').classList.toggle('hidden', v !== 'flat');
        $('wp-solid').classList.toggle('hidden', v !== 'solid');
        if (v === 'solid') {
            const S = wp.solid;
            if (S.built !== sc || S.look.style !== wp.look.style || S.look.thing !== wp.look.thing) {
                S.look = Object.assign({}, wp.look);
                S.build(sc, wp.look);
            }
            S.draw(sc);
        } else {
            wp.flat.fit(sc);
            wp.flat.draw(sc, wp.look);
        }
    }

    function wpResize() {
        const stage = $('wp-stage');
        if (!stage) return;
        const r = stage.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const dpr = window.devicePixelRatio || 1;
        if (wp.flat) wp.flat.resize(r.width, r.height, dpr);
        if (wp.solid) wp.solid.resize(r.width, r.height, dpr);
        wpDraw();
    }

    function wpFrame(now) {
        wp.raf = 0;
        const sc = wp.sc;
        if (!sc || !wpActive()) return;
        // A slow tablet still keeps story time; only a stall (tab switch,
        // debugger) is cut short, so the scene never leaps to its end.
        const dt = wp.last ? clamp((now - wp.last) / 1000, 0, 0.1) : 1 / 60;
        wp.last = now;
        wpAdvance(sc, dt);
        wpDraw();
        if (sc.t < sc.duration + 1.5) wp.raf = requestAnimationFrame(wpFrame);
    }

    function wpAdvance(sc, dt) {
        wpStep(sc, dt);
        while (sc.said < sc.lines.length && sc.t >= sc.lineAt[sc.said]) {
            wpSay(sc.lines[sc.said], sc.said === 0);
            const el = $('wp-story').children[sc.said];
            if (el) el.classList.add('is-on');
            sc.said++;
        }
        if (!wp.ready && sc.t >= sc.duration) wpSetReady(true);
    }

    function wpKick() {
        if (wp.raf || !wp.sc || !wpActive()) return;
        wp.last = 0;
        wp.raf = requestAnimationFrame(wpFrame);
    }
    function wpStop() {
        if (wp.raf) cancelAnimationFrame(wp.raf);
        wp.raf = 0;
    }

    /* Build the scene for wp.prob from t = 0. Used by a new problem, by
     * Watch again, and by a change of character or thing. */
    function wpPlay() {
        const p = wp.prob;
        const sc = SCENES[p.op](p);
        sc.t = 0; sc.said = 0;
        sc.lines = wpLines(p, THINGS[wp.look.thing]);
        sc.direct(0, -1);
        sc.rigs = sc.actors.map(wpRig);
        wp.sc = sc;
        $('wp-story').innerHTML = '';
        sc.lines.forEach((line) => {
            const s = document.createElement('span');
            s.className = 'wp-line';
            s.textContent = line + ' ';
            $('wp-story').appendChild(s);
        });
        wpStop();
        wpDraw();
        wpKick();
    }

    function wpNextOp() {
        if (!wp.bag.length) wp.bag = shuffle(OP_ORDER.filter((k) => wp.ops[k]));
        return wp.bag.pop();
    }

    function wpNext(force) {
        wpHush();
        wp.prob = wpMake(OPS[force] ? force : wpNextOp(), wp.prob);
        wp.answered = false;
        wpSetReady(false);
        const p = wp.prob;
        $('wp-choices').innerHTML = OP_ORDER.map((k) =>
            `<button type="button" class="btn wp-choice" data-wp-op="${k}" disabled`
            + ` aria-label="${p.pair[0]} ${OPS[k].word} ${p.pair[1]}">`
            + `<span>${p.pair[0]}</span><b>${OPS[k].sym}</b><span>${p.pair[1]}</span></button>`).join('');
        $('wp-explain').textContent = '';
        $('wp-explain').className = 'wp-explain';
        $('wp-next').classList.add('hidden');
        wpPlay();
    }

    function wpSetReady(on) {
        wp.ready = on;
        document.querySelectorAll('.wp-choice').forEach((b) => { b.disabled = !on || wp.answered; });
        $('wp-choices').classList.toggle('is-ready', on);
    }

    function wpAnswer(op) {
        if (!wp.ready || wp.answered) return;
        wp.answered = true;
        const p = wp.prob, right = op === p.op, name = OPS[p.op].name;
        document.querySelectorAll('.wp-choice').forEach((b) => {
            b.disabled = true;
            if (b.dataset.wpOp === p.op) b.classList.add('is-correct');
            else if (b.dataset.wpOp === op) b.classList.add('is-wrong');
        });
        if (right) { wp.score++; wp.streak++; } else wp.streak = 0;
        $('wp-score').textContent = 'Score: ' + wp.score;
        $('wp-streak').textContent = 'Streak: ' + wp.streak;
        // Always name the right operation, whichever was picked.
        const Name = name[0].toUpperCase() + name.slice(1);
        wpSay(right ? 'Yes! ' + Name + '.' : 'This one is ' + name + '.', true);
        const el = $('wp-explain');
        el.innerHTML = '';
        const head = document.createElement('div');
        head.className = 'wp-eq';
        head.textContent = (right ? '✓ ' : '') + Name + ': ' + p.pair[0] + ' ' + OPS[p.op].sym + ' ' + p.pair[1] + ' = ' + p.result;
        const why = document.createElement('div');
        why.textContent = wpExplain(p, THINGS[wp.look.thing]);
        el.appendChild(head);
        el.appendChild(why);
        el.className = 'wp-explain ' + (right ? 'is-right' : 'is-wrong');
        $('wp-next').classList.remove('hidden');
    }

    /* ---- the look picker --------------------------------------------------
     * Each button carries a little flat drawing of what it picks, made by
     * the same draw2D the scene uses. */
    function wpIcon(canvas, kind, id) {
        const dpr = window.devicePixelRatio || 1, W = 56, H = 56;
        canvas.width = W * dpr; canvas.height = H * dpr;
        const c = canvas.getContext('2d');
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        c.clearRect(0, 0, W, H);
        if (kind === 'thing') {
            c.translate(W / 2, H / 2 + 2);
            THINGS[id].draw2D(c, 19);
            return;
        }
        const F = new Flat(canvas);
        F.w = W; F.h = H; F.dpr = dpr;
        F.setPitch(0.1);
        F.u = H / 2.75; F.ox = W / 2; F.oy = H - 3;
        const a = wpActor(COLORS[{ bean: 0, stick: 1, robot: 5, critter: 2 }[id] || 0], 0, 0, 0.35);
        F.drawActor(c, wpRig(a), STYLES[id], a.color);
    }

    function wpLookHTML() {
        const btn = (group, id, label, active) =>
            `<button type="button" class="wp-pick${active ? ' active' : ''}" data-wp-${group}="${id}" title="${label}">`
            + `<canvas class="wp-icon" data-kind="${group}" data-id="${id}"></canvas><span>${label}</span></button>`;
        return '<div class="wp-look-row"><span class="wp-look-label">Characters</span><div class="wp-picks" id="wp-styles">'
            + Object.keys(STYLES).map((k) => btn('style', k, STYLES[k].label, k === wp.look.style)).join('')
            + '</div></div><div class="wp-look-row"><span class="wp-look-label">Things</span><div class="wp-picks" id="wp-things">'
            + Object.keys(THINGS).map((k) => btn('thing', k, THINGS[k].label, k === wp.look.thing)).join('')
            + '</div></div><div class="wp-look-row"><span class="wp-look-label">View</span><div class="tt-btn-group" id="wp-views">'
            + `<button type="button" class="btn btn-secondary wp-view-btn${wp.look.view === 'flat' ? ' active' : ''}" data-wp-view="flat">Flat</button>`
            + `<button type="button" class="btn btn-secondary wp-view-btn${wp.look.view === 'solid' ? ' active' : ''}" data-wp-view="solid">3D</button>`
            + '</div></div>';
    }

    function wpSyncPicks() {
        document.querySelectorAll('[data-wp-style]').forEach((b) => b.classList.toggle('active', b.dataset.wpStyle === wp.look.style));
        document.querySelectorAll('[data-wp-thing]').forEach((b) => b.classList.toggle('active', b.dataset.wpThing === wp.look.thing));
        document.querySelectorAll('[data-wp-view]').forEach((b) => b.classList.toggle('active', b.dataset.wpView === wp.look.view));
        document.querySelectorAll('[data-wp-op-toggle]').forEach((b) => b.classList.toggle('active', !!wp.ops[b.dataset.wpOpToggle]));
    }

    function wpEnter() {
        showScreen('operations');
        if (!wp.prob) wpNext();
        else { wpResize(); wpKick(); }
    }

    /* ---- screen -----------------------------------------------------------*/
    const SCREEN_HTML = `
        <div class="container wp-container">
            <div class="wp-config">
                <div class="tt-btn-group" id="wp-op-group" aria-label="Operations to practise">
                    ${OP_ORDER.map((k) => `<button class="btn btn-secondary wp-op-btn active" data-wp-op-toggle="${k}" title="${OPS[k].name}">${OPS[k].sym}</button>`).join('')}
                </div>
                <div class="wp-score-bar">
                    <span id="wp-score">Score: 0</span>
                    <span id="wp-streak">Streak: 0</span>
                </div>
            </div>
            <div id="wp-story" class="wp-story" aria-live="polite"></div>
            <div id="wp-stage" class="wp-stage">
                <canvas id="wp-flat" class="wp-canvas"></canvas>
                <canvas id="wp-solid" class="wp-canvas hidden"></canvas>
                <button type="button" id="wp-replay" class="wp-replay" title="Watch again" aria-label="Watch again">↻</button>
            </div>
            <div id="wp-choices" class="wp-choices"></div>
            <div id="wp-explain" class="wp-explain"></div>
            <button id="wp-next" class="btn btn-primary wp-next hidden">Next</button>
            <details class="wp-look" id="wp-look">
                <summary>Look</summary>
                <div id="wp-look-body"></div>
            </details>
        </div>`;

    function injectStylesheet() {
        if (document.querySelector('link[data-wp-css]')) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'operations.css?v=' + (window.ASSET_V || '1');
        link.dataset.wpCss = '1';
        document.head.appendChild(link);
    }

    function injectScreen() {
        if ($('operations-screen')) return;
        const div = document.createElement('div');
        div.id = 'operations-screen';
        div.className = 'screen wp-screen';
        div.innerHTML = SCREEN_HTML;
        const anchor = $('sprite-layer');      // screens are body-level
        if (anchor) document.body.insertBefore(div, anchor);
        else document.body.appendChild(div);
    }

    function injectTab() {
        const bar = $('tab-bar');
        // boot.js pre-creates this so the tab keeps its place while the file
        // is fetched. Don't add a second one.
        if (!bar || bar.querySelector('.tab-btn[data-tab="operations"]')) return;
        const btn = document.createElement('button');
        btn.className = 'tab-btn';
        btn.dataset.tab = 'operations';
        btn.textContent = 'Operations';
        bar.appendChild(btn);
    }

    function wire() {
        $('wp-look-body').innerHTML = wpLookHTML();
        document.querySelectorAll('.wp-icon').forEach((cv) => wpIcon(cv, cv.dataset.kind, cv.dataset.id));
        wpSyncPicks();

        $('wp-op-group').addEventListener('click', (e) => {
            const b = e.target.closest('[data-wp-op-toggle]');
            if (!b) return;
            const k = b.dataset.wpOpToggle;
            if (wp.ops[k] && OP_ORDER.filter((q) => wp.ops[q]).length === 1) return;   // keep one on
            wp.ops[k] = !wp.ops[k];
            wp.bag = [];
            wpSave();
            wpSyncPicks();
            if (!wp.answered && wp.prob && !wp.ops[wp.prob.op]) wpNext();
        });
        $('wp-look-body').addEventListener('click', (e) => {
            const s = e.target.closest('[data-wp-style]'), t = e.target.closest('[data-wp-thing]'),
                v = e.target.closest('[data-wp-view]');
            if (s && s.dataset.wpStyle !== wp.look.style) { wp.look.style = s.dataset.wpStyle; wpSave(); wpSyncPicks(); if (wp.prob) wpPlay(); }
            if (t && t.dataset.wpThing !== wp.look.thing) { wp.look.thing = t.dataset.wpThing; wpSave(); wpSyncPicks(); if (wp.prob) wpPlay(); }
            if (v && !v.disabled && v.dataset.wpView !== wp.look.view) {
                wp.look.view = v.dataset.wpView; wpSave(); wpSyncPicks();
                wpDraw();          // same moment, other renderer
            }
        });
        $('wp-choices').addEventListener('click', (e) => {
            const b = e.target.closest('.wp-choice');
            if (b) wpAnswer(b.dataset.wpOp);
        });
        $('wp-replay').addEventListener('click', () => { if (wp.prob) wpPlay(); });
        $('wp-next').addEventListener('click', () => wpNext());

        new MutationObserver(() => {
            if (wpActive()) { wpResize(); wpKick(); }
            else { wpStop(); wpHush(); }
        }).observe($('operations-screen'), { attributes: true, attributeFilter: ['class'] });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) wpStop(); else wpKick();
        });
        if (typeof ResizeObserver !== 'undefined') new ResizeObserver(wpResize).observe($('wp-stage'));
        else window.addEventListener('resize', wpResize);
    }

    function boot() {
        if (typeof TAB_ENTRY === 'undefined' || typeof SCREEN_TAB === 'undefined') return;
        wpLoad();
        injectStylesheet();
        injectScreen();
        injectTab();
        wp.flat = new Flat($('wp-flat'));
        SCREEN_TAB.operations = 'operations';
        TAB_ENTRY.operations = wpEnter;
        wire();
    }

    // Debug handle for the smoke test, same convention as __CK / __NP.
    // play(op) starts a round of that operation; seek(t) runs the scene to t
    // and draws it, so a test can look at any beat without waiting for it.
    function wpSeek(t) {
        wpStop();
        const sc = wp.sc;
        while (sc.t < t) wpAdvance(sc, Math.min(1 / 60, t - sc.t + 1e-9));
        wpDraw();
    }
    window.__WP = { OPS, OP_ORDER, STYLES, THINGS, SCENES, BOX, wpMake, wpLines, wpRig, wpStep, state: wp,
        play: (op) => wpNext(op), seek: wpSeek, answer: wpAnswer };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
