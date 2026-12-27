/**
 * OffscreenCanvas Worker 飘雪 + 灯泡呼吸光晕引擎（不支持时自动降级为主线程画布 + CSS 伪元素光晕）。
 *
 * 雪花物理与精灵参考 MIT 开源 cahilfoley/react-snowfall（许可证见 public/seasonal/christmas/LICENSE-react-snowfall.txt）。
 */
import { sxChristmasMath } from '../christmas-motion.js';
import { getSeasonalLayer, isChristmas, type SnowStats } from './shared';

interface BulbMeta {
    x: number;
    y: number;
    s: number;
    c: string;
    d: number;
    l: number;
}

interface BulbConfigPayload {
    top: BulbMeta[];
    tree: BulbMeta[];
}

interface SnowLayout {
    w: number;
    h: number;
    dpr: number;
    glowDpr: number;
    topW: number;
    topH: number;
    treeW: number;
    treeH: number;
    topBulbs: BulbMeta[];
    treeBulbs: BulbMeta[];
}

interface Flake {
    x: number;
    y: number;
    r: number;
    speed: number;
    nextSpeed: number;
    wind: number;
    nextWind: number;
    opacity: number;
    changeIn: number;
}

type WorkerInboundMessage =
    | ({ type: 'init'; snow: OffscreenCanvas; topGlow: OffscreenCanvas | null; treeGlow: OffscreenCanvas | null } & SnowLayout)
    | ({ type: 'resize' } & SnowLayout)
    | ({ type: 'glow-size' } & SnowLayout)
    | { type: 'start' }
    | { type: 'stop' }
    | { type: 'magic'; ms: number };

interface WorkerScopeLike {
    onmessage: ((event: MessageEvent<WorkerInboundMessage>) => void) | null;
    postMessage: (message: { type: 'sx-frames'; frames: number }) => void;
}

const SNOW_DPR_CAP = 1;

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * Math.min(1, Math.max(0, t));
}

/**
 * Worker 入口函数（完全自包含，不依赖模块闭包，序列化后与 sxChristmasMath 一起注入 Blob Worker）。
 */
export function snowAndGlowWorkerMain(mathFactory: typeof sxChristmasMath): void {
    const scope = self as unknown as WorkerScopeLike;
    const M = mathFactory();
    let snowCv: OffscreenCanvas | null = null;
    let snowCtx: OffscreenCanvasRenderingContext2D | null = null;
    let topCv: OffscreenCanvas | null = null;
    let topCtx: OffscreenCanvasRenderingContext2D | null = null;
    let treeCv: OffscreenCanvas | null = null;
    let treeCtx: OffscreenCanvasRenderingContext2D | null = null;
    let w = 0;
    let h = 0;
    let dpr = 1;
    let glowDpr = 1;
    let topW = 0;
    let topH = 56;
    let treeW = 0;
    let treeH = 0;
    const flakes: Flake[] = [];
    let running = false;
    let rafId = 0;
    let lastTime = 0;
    let magicUntil = 0;
    let workerFramesTotal = 0;
    let topBulbs: BulbMeta[] = [];
    let treeBulbs: BulbMeta[] = [];
    let spriteWhite: OffscreenCanvas | null = null;
    let spriteGold: OffscreenCanvas | null = null;
    const bulbSprites: Record<string, OffscreenCanvas> = {};
    const haloLutCache: Record<string, Float32Array> = {};

    // 光晕拟合原版 CSS box-shadow：0 0 (3+5k)px (0.5+1.5k)px currentColor，元素 opacity = 0.38+0.62k
    const K_STEPS = 48;
    const WORLD_D = 36;
    const SPRITE_PX = 144;
    const LUT_N = 512;
    const UNIT_PX = SPRITE_PX / WORLD_D;

    function makeFlakeSprite(stops: Array<[number, string]>): OffscreenCanvas {
        const c = new OffscreenCanvas(64, 64);
        const g = c.getContext('2d');
        if (!g) return c;
        const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        for (let i = 0; i < stops.length; i++) grad.addColorStop(stops[i][0], stops[i][1]);
        g.fillStyle = grad;
        g.fillRect(0, 0, 64, 64);
        return c;
    }

    function hexRgbTuple(hex: string): [number, number, number] {
        const n = parseInt(hex.slice(1), 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    function getHaloLut(r: number, kIdx: number): Float32Array {
        const key = `${r.toFixed(2)}:${kIdx}`;
        if (haloLutCache[key]) return haloLutCache[key];
        const kb = kIdx / K_STEPS;
        const blur = 3 + 5 * kb;
        const spread = 0.5 + 1.5 * kb;
        const outerR = r + spread;
        const sigma = blur / 2;
        const lut = new Float32Array(LUT_N);
        const maxR = WORLD_D / 2;
        for (let i = 0; i < LUT_N; i++) {
            const rho = (i / (LUT_N - 1)) * maxR;
            lut[i] = M.blurredDiscAlpha(rho, outerR, sigma);
        }
        haloLutCache[key] = lut;
        return lut;
    }

    function getComposedBulbSprite(color: string, s: number, kIdx: number): OffscreenCanvas {
        const key = `${color}:${s.toFixed(2)}:${kIdx}`;
        if (bulbSprites[key]) return bulbSprites[key];
        const r = s / 2;
        const kb = kIdx / K_STEPS;
        const alpha = 0.38 + 0.62 * kb;
        const lut = getHaloLut(r, kIdx);
        const rgb = hexRgbTuple(color);
        const sprite = new OffscreenCanvas(SPRITE_PX, SPRITE_PX);
        const g = sprite.getContext('2d');
        if (!g) {
            bulbSprites[key] = sprite;
            return sprite;
        }
        const img = g.createImageData(SPRITE_PX, SPRITE_PX);
        const data = img.data;
        const half = WORLD_D / 2;
        const AA_CSS = 0.38;
        const farR = Math.sqrt(2) * 0.65 * s;
        const stopR = 0.65 * farR;

        for (let py = 0; py < SPRITE_PX; py++) {
            const oy = (py + 0.5) / UNIT_PX - half;
            for (let px = 0; px < SPRITE_PX; px++) {
                const ox = (px + 0.5) / UNIT_PX - half;
                const rho = Math.sqrt(ox * ox + oy * oy);
                const pos = (rho / half) * (LUT_N - 1);
                let shA = 0;
                if (pos < LUT_N - 1) {
                    const i0 = Math.floor(pos);
                    const frac = pos - i0;
                    shA = lut[i0] * (1 - frac) + lut[i0 + 1] * frac;
                }
                let cov = (r - rho) / AA_CSS + 0.5;
                if (cov < 0) cov = 0;
                else if (cov > 1) cov = 1;
                const dh = Math.sqrt((ox + 0.15 * s) * (ox + 0.15 * s) + (oy + 0.15 * s) * (oy + 0.15 * s));
                const wA = dh < stopR ? 0.9 * (1 - dh / stopR) : 0;
                const cr = rgb[0] + (255 - rgb[0]) * wA;
                const cg = rgb[1] + (255 - rgb[1]) * wA;
                const cb = rgb[2] + (255 - rgb[2]) * wA;
                const rem = 1 - cov;
                const outA = cov + shA * rem;
                const pr = (cr * cov + rgb[0] * shA * rem) / Math.max(1e-6, outA);
                const pg = (cg * cov + rgb[1] * shA * rem) / Math.max(1e-6, outA);
                const pb = (cb * cov + rgb[2] * shA * rem) / Math.max(1e-6, outA);
                const idx = (py * SPRITE_PX + px) * 4;
                data[idx] = Math.round(pr);
                data[idx + 1] = Math.round(pg);
                data[idx + 2] = Math.round(pb);
                data[idx + 3] = Math.round(Math.min(1, Math.max(0, outA * alpha)) * 255);
            }
        }
        g.putImageData(img, 0, 0);
        bulbSprites[key] = sprite;
        return sprite;
    }

    function lerpW(a: number, b: number, t: number): number {
        return a + (b - a) * Math.min(1, Math.max(0, t));
    }

    function createFlakeW(randomY: boolean): Flake {
        return {
            x: Math.random() * w,
            y: randomY ? Math.random() * h : -8 - Math.random() * 24,
            r: 1.5 + Math.random() * 2.6,
            speed: 0.55 + Math.random() * 0.95,
            nextSpeed: 0.55 + Math.random() * 0.95,
            wind: (Math.random() - 0.5) * 0.5,
            nextWind: (Math.random() - 0.5) * 0.8,
            opacity: 0.3 + Math.random() * 0.55,
            changeIn: 120 + Math.floor(Math.random() * 180)
        };
    }

    function drawSnowW(framesPassed: number): void {
        if (!snowCtx || !spriteWhite || !spriteGold) return;
        snowCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        snowCtx.clearRect(0, 0, w, h);
        const sprite = performance.now() < magicUntil ? spriteGold : spriteWhite;
        for (let i = 0; i < flakes.length; i++) {
            const f = flakes[i];
            f.changeIn -= framesPassed;
            if (f.changeIn <= 0) {
                f.nextWind = (Math.random() - 0.5) * 0.85;
                f.nextSpeed = 0.55 + Math.random() * 0.95;
                f.changeIn = 160 + Math.random() * 200;
            }
            f.speed = lerpW(f.speed, f.nextSpeed, 0.02 * framesPassed);
            f.wind = lerpW(f.wind, f.nextWind, 0.02 * framesPassed);
            f.x += f.wind * framesPassed;
            f.y += f.speed * framesPassed;
            if (f.y > h + 10) {
                f.y = -10;
                f.x = Math.random() * w;
            }
            if (f.x < -14) f.x = w + 12;
            else if (f.x > w + 14) f.x = -12;

            const d = f.r * 2.8;
            snowCtx.globalAlpha = f.opacity;
            snowCtx.drawImage(sprite, f.x - d / 2, f.y - d / 2, d, d);
        }
        snowCtx.globalAlpha = 1;
    }

    function drawGlowSet(
        ctx: OffscreenCanvasRenderingContext2D,
        bulbs: BulbMeta[],
        cw: number,
        ch: number,
        isTop: boolean,
        nowSec: number
    ): void {
        ctx.setTransform(glowDpr, 0, 0, glowDpr, 0, 0);
        ctx.clearRect(0, 0, cw, ch);
        ctx.globalAlpha = 1;
        for (let i = 0; i < bulbs.length; i++) {
            const b = bulbs[i];
            const k = M.twinkleK(nowSec, b.d || 3, b.l || 0);
            const kIdx = Math.max(0, Math.min(K_STEPS, Math.round(k * K_STEPS)));
            const cx = b.x * cw;
            const cy = isTop ? b.y : b.y * ch;
            const sp = getComposedBulbSprite(b.c, b.s, kIdx);
            ctx.drawImage(sp, cx - WORLD_D / 2, cy - WORLD_D / 2, WORLD_D, WORLD_D);
        }
        ctx.globalAlpha = 1;
    }

    function drawAllGlows(nowSec: number): void {
        if (topCtx) drawGlowSet(topCtx, topBulbs, topW, topH, true, nowSec);
        if (treeCtx) drawGlowSet(treeCtx, treeBulbs, treeW, treeH, false, nowSec);
    }

    function resizeGlowCanvases(): void {
        if (topCv) {
            const tw = Math.round(topW * glowDpr);
            const th = Math.round(topH * glowDpr);
            if (topCv.width !== tw || topCv.height !== th) {
                topCv.width = tw;
                topCv.height = th;
            }
        }
        if (treeCv && treeW > 0 && treeH > 0) {
            const trw = Math.round(treeW * glowDpr);
            const trh = Math.round(treeH * glowDpr);
            if (treeCv.width !== trw || treeCv.height !== trh) {
                treeCv.width = trw;
                treeCv.height = trh;
            }
        }
    }

    function resizeW(m: SnowLayout): void {
        w = m.w;
        h = m.h;
        dpr = m.dpr;
        if (m.glowDpr) glowDpr = m.glowDpr;
        if (m.topW) topW = m.topW;
        if (m.topH) topH = m.topH;
        if (m.treeW && m.treeH) {
            treeW = m.treeW;
            treeH = m.treeH;
        }
        if (m.topBulbs && m.topBulbs.length) topBulbs = m.topBulbs;
        if (m.treeBulbs && m.treeBulbs.length) treeBulbs = m.treeBulbs;
        if (snowCv) {
            const sw = Math.round(w * dpr);
            const sh = Math.round(h * dpr);
            if (snowCv.width !== sw || snowCv.height !== sh) {
                snowCv.width = sw;
                snowCv.height = sh;
            }
        }
        resizeGlowCanvases();
        const targetCount = w < 768 ? 32 : 54;
        while (flakes.length < targetCount) flakes.push(createFlakeW(true));
        if (flakes.length > targetCount) flakes.length = targetCount;
        for (let i = 0; i < flakes.length; i++) {
            if (flakes[i].x > w) flakes[i].x = Math.random() * w;
            if (flakes[i].y > h) flakes[i].y = Math.random() * h;
        }
        drawSnowW(0);
        drawAllGlows(performance.now() / 1000);
    }

    function stopW(): void {
        running = false;
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
        const contexts = [snowCtx, topCtx, treeCtx];
        for (let i = 0; i < contexts.length; i++) {
            const ctx = contexts[i];
            if (ctx) {
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
            }
        }
    }

    function loopW(now: number): void {
        if (!running) return;
        const ms = now - lastTime;
        lastTime = now;
        const framesPassed = Math.min(Math.max(ms / 16.667, 0.1), 4);
        drawSnowW(framesPassed);
        drawAllGlows(now / 1000);
        workerFramesTotal++;
        if (workerFramesTotal % 10 === 0) scope.postMessage({ type: 'sx-frames', frames: workerFramesTotal });
        rafId = requestAnimationFrame(loopW);
    }

    scope.onmessage = (e: MessageEvent<WorkerInboundMessage>) => {
        const m = e.data;
        if (m.type === 'init') {
            snowCv = m.snow;
            snowCtx = snowCv.getContext('2d');
            topCv = m.topGlow;
            topCtx = topCv ? topCv.getContext('2d') : null;
            treeCv = m.treeGlow;
            treeCtx = treeCv ? treeCv.getContext('2d') : null;
            topBulbs = m.topBulbs || [];
            treeBulbs = m.treeBulbs || [];
            spriteWhite = makeFlakeSprite([
                [0, 'rgba(255,255,255,1)'],
                [0.42, 'rgba(248,252,255,0.95)'],
                [0.75, 'rgba(234,243,245,0.32)'],
                [1, 'rgba(234,243,245,0)']
            ]);
            spriteGold = makeFlakeSprite([
                [0, 'rgba(255,248,220,1)'],
                [0.42, 'rgba(255,217,142,0.95)'],
                [0.75, 'rgba(233,195,124,0.36)'],
                [1, 'rgba(233,195,124,0)']
            ]);
            resizeW(m);
        } else if (m.type === 'resize') {
            resizeW(m);
        } else if (m.type === 'glow-size') {
            if (m.topW) topW = m.topW;
            if (m.topH) topH = m.topH;
            if (m.treeW > 0 && m.treeH > 0) {
                treeW = m.treeW;
                treeH = m.treeH;
            }
            if (m.glowDpr) glowDpr = m.glowDpr;
            if (m.topBulbs && m.topBulbs.length) topBulbs = m.topBulbs;
            if (m.treeBulbs && m.treeBulbs.length) treeBulbs = m.treeBulbs;
            resizeGlowCanvases();
            drawAllGlows(performance.now() / 1000);
        } else if (m.type === 'start') {
            if (running) return;
            running = true;
            lastTime = performance.now();
            drawSnowW(0);
            drawAllGlows(lastTime / 1000);
            scope.postMessage({ type: 'sx-frames', frames: workerFramesTotal });
            rafId = requestAnimationFrame(loopW);
        } else if (m.type === 'stop') {
            stopW();
            scope.postMessage({ type: 'sx-frames', frames: workerFramesTotal });
        } else if (m.type === 'magic') {
            magicUntil = m.ms > 0 ? performance.now() + m.ms : 0;
        }
    };
}

export function glowDprNow(): number {
    return Math.min(window.devicePixelRatio || 1, 2);
}

export interface SnowEngineController {
    activate(): void;
    deactivate(): void;
    sync(): void;
    stop(): void;
    triggerMagicSnow(ms: number): void;
    getStats(): SnowStats;
}

export function createSnowEngine(reducedMotion: MediaQueryList): SnowEngineController {
    let snowWorker: Worker | null = null;
    let snowUseWorker = false;
    let snowRunning = false;
    let snowFlakeCount = window.innerWidth < 768 ? 32 : 54;
    let workerFramesSynced = 0;
    let fallbackFramesTotal = 0;
    let magicSnowUntil = 0;
    let magicTimer = 0;
    let initialized = false;

    let snowCanvas = document.getElementById('sx-snow-canvas') as HTMLCanvasElement | null;
    let snowCtx: CanvasRenderingContext2D | null = null;
    let snowDpr = 1;
    const snowFlakes: Flake[] = [];
    let snowRaf = 0;
    let snowLastTime = 0;
    let spriteWhite: HTMLCanvasElement | null = null;
    let spriteGold: HTMLCanvasElement | null = null;
    let bulbCfgCache: BulbConfigPayload | null = null;
    let glowSizeObserver: ResizeObserver | null = null;
    let snowResizeTimer = 0;
    let resizeListening = false;

    function getBulbCfg(): BulbConfigPayload {
        if (!bulbCfgCache) {
            const cfgEl = document.getElementById('sx-bulb-glow-config');
            try {
                const parsed = cfgEl ? (JSON.parse(cfgEl.textContent || '{}') as Partial<BulbConfigPayload>) : {};
                bulbCfgCache = { top: parsed.top ?? [], tree: parsed.tree ?? [] };
            } catch {
                bulbCfgCache = { top: [], tree: [] };
            }
        }
        return bulbCfgCache;
    }

    function readSnowLayout(): SnowLayout {
        const treeGlowCanvas = document.getElementById('sx-tree-glow-canvas');
        const topGlowCanvas = document.getElementById('sx-top-glow-canvas');
        const tr = treeGlowCanvas ? treeGlowCanvas.getBoundingClientRect() : { width: 0, height: 0 };
        const tpr = topGlowCanvas ? topGlowCanvas.getBoundingClientRect() : { width: window.innerWidth, height: 56 };
        const cfg = getBulbCfg();
        const topEls = document.querySelectorAll('.sx-lbulb');
        const treeEls = document.querySelectorAll('.sx-tlight');
        const topList: BulbMeta[] = cfg.top.map((meta, i) => {
            const sz = topEls[i]?.getBoundingClientRect().width || meta.s;
            return { x: meta.x, y: meta.y, s: sz, c: meta.c, d: meta.d, l: meta.l };
        });
        const treeList: BulbMeta[] = cfg.tree.map((tmeta, j) => {
            const sz = treeEls[j]?.getBoundingClientRect().width || tmeta.s;
            return { x: tmeta.x, y: tmeta.y, s: sz, c: tmeta.c, d: tmeta.d, l: tmeta.l };
        });
        return {
            w: window.innerWidth,
            h: window.innerHeight,
            dpr: Math.min(window.devicePixelRatio || 1, SNOW_DPR_CAP),
            glowDpr: glowDprNow(),
            topW: tpr.width > 0 ? tpr.width : window.innerWidth,
            topH: tpr.height > 0 ? tpr.height : 56,
            treeW: tr.width,
            treeH: tr.height,
            topBulbs: topList,
            treeBulbs: treeList
        };
    }

    function observeGlowContainers(): void {
        if (glowSizeObserver || typeof ResizeObserver === 'undefined') return;
        glowSizeObserver = new ResizeObserver(() => {
            if (!snowUseWorker || !snowWorker || !isChristmas()) return;
            snowWorker.postMessage({ type: 'glow-size', ...readSnowLayout() });
        });
        const treeLights = document.querySelector('.sx-tree-lights');
        const topLights = document.querySelector('.sx-lights');
        if (treeLights) glowSizeObserver.observe(treeLights);
        if (topLights) glowSizeObserver.observe(topLights);
    }

    function disconnectGlowContainers(): void {
        if (!glowSizeObserver) return;
        glowSizeObserver.disconnect();
        glowSizeObserver = null;
    }

    function makeFallbackSprite(stops: Array<[number, string]>): HTMLCanvasElement {
        const c = document.createElement('canvas');
        c.width = 64;
        c.height = 64;
        const g = c.getContext('2d');
        if (!g) return c;
        const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        for (const [offset, color] of stops) grad.addColorStop(offset, color);
        g.fillStyle = grad;
        g.fillRect(0, 0, 64, 64);
        return c;
    }

    function activateFallbackSnow(replaceCanvas: boolean): void {
        snowUseWorker = false;
        if (replaceCanvas || !snowCanvas || !snowCtx) {
            if (snowCanvas && snowCanvas.parentNode && (replaceCanvas || snowCtx === null)) {
                const fresh = snowCanvas.cloneNode(false) as HTMLCanvasElement;
                snowCanvas.parentNode.replaceChild(fresh, snowCanvas);
                snowCanvas = fresh;
            }
        }
        const layer = getSeasonalLayer();
        if (layer) layer.classList.add('sx-fallback-lights');
        snowCtx = snowCanvas ? snowCanvas.getContext('2d') : null;
        snowDpr = Math.min(window.devicePixelRatio || 1, SNOW_DPR_CAP);
        spriteWhite = makeFallbackSprite([
            [0, 'rgba(255,255,255,1)'],
            [0.42, 'rgba(248,252,255,0.95)'],
            [0.75, 'rgba(234,243,245,0.32)'],
            [1, 'rgba(234,243,245,0)']
        ]);
        spriteGold = makeFallbackSprite([
            [0, 'rgba(255,248,220,1)'],
            [0.42, 'rgba(255,217,142,0.95)'],
            [0.75, 'rgba(233,195,124,0.36)'],
            [1, 'rgba(233,195,124,0)']
        ]);
    }

    function createFallbackFlake(randomY: boolean): Flake {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        return {
            x: Math.random() * vw,
            y: randomY ? Math.random() * vh : -8 - Math.random() * 24,
            r: 1.5 + Math.random() * 2.6,
            speed: 0.55 + Math.random() * 0.95,
            nextSpeed: 0.55 + Math.random() * 0.95,
            wind: (Math.random() - 0.5) * 0.5,
            nextWind: (Math.random() - 0.5) * 0.8,
            opacity: 0.3 + Math.random() * 0.55,
            changeIn: 120 + Math.floor(Math.random() * 180)
        };
    }

    function drawFallbackFrame(framesPassed: number): void {
        if (!snowCtx || !spriteWhite || !spriteGold) return;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        snowCtx.setTransform(snowDpr, 0, 0, snowDpr, 0, 0);
        snowCtx.clearRect(0, 0, vw, vh);
        const sprite = performance.now() < magicSnowUntil ? spriteGold : spriteWhite;
        for (const f of snowFlakes) {
            f.changeIn -= framesPassed;
            if (f.changeIn <= 0) {
                f.nextWind = (Math.random() - 0.5) * 0.85;
                f.nextSpeed = 0.55 + Math.random() * 0.95;
                f.changeIn = 160 + Math.random() * 200;
            }
            f.speed = lerp(f.speed, f.nextSpeed, 0.02 * framesPassed);
            f.wind = lerp(f.wind, f.nextWind, 0.02 * framesPassed);
            f.x += f.wind * framesPassed;
            f.y += f.speed * framesPassed;
            if (f.y > vh + 10) {
                f.y = -10;
                f.x = Math.random() * vw;
            }
            if (f.x < -14) f.x = vw + 12;
            else if (f.x > vw + 14) f.x = -12;
            const d = f.r * 2.8;
            snowCtx.globalAlpha = f.opacity;
            snowCtx.drawImage(sprite, f.x - d / 2, f.y - d / 2, d, d);
        }
        snowCtx.globalAlpha = 1;
    }

    function resizeFallbackSnow(): void {
        if (!snowCanvas || !snowCtx) return;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        snowDpr = Math.min(window.devicePixelRatio || 1, SNOW_DPR_CAP);
        snowCanvas.width = Math.round(vw * snowDpr);
        snowCanvas.height = Math.round(vh * snowDpr);
        const targetCount = vw < 768 ? 32 : 54;
        while (snowFlakes.length < targetCount) snowFlakes.push(createFallbackFlake(true));
        if (snowFlakes.length > targetCount) snowFlakes.length = targetCount;
        snowFlakeCount = snowFlakes.length;
        for (const f of snowFlakes) {
            if (f.x > vw) f.x = Math.random() * vw;
            if (f.y > vh) f.y = Math.random() * vh;
        }
        drawFallbackFrame(0);
    }

    function snowFallbackLoop(now: number): void {
        if (!isChristmas() || reducedMotion.matches || document.hidden || snowUseWorker) {
            stopSnowLoop();
            return;
        }
        const ms = now - snowLastTime;
        snowLastTime = now;
        const framesPassed = Math.min(Math.max(ms / 16.667, 0.1), 4);
        fallbackFramesTotal++;
        drawFallbackFrame(framesPassed);
        snowRaf = window.requestAnimationFrame(snowFallbackLoop);
    }

    function currentSnowFrames(): number {
        return Math.max(0, Math.floor(workerFramesSynced + fallbackFramesTotal));
    }

    function startSnowLoop(): void {
        if (snowRunning || !snowCanvas || !isChristmas() || reducedMotion.matches || document.hidden) return;
        snowFlakeCount = window.innerWidth < 768 ? 32 : 54;
        if (snowUseWorker && snowWorker) {
            snowRunning = true;
            snowWorker.postMessage({ type: 'resize', ...readSnowLayout() });
            snowWorker.postMessage({ type: 'start' });
        } else if (snowCtx) {
            resizeFallbackSnow();
            snowLastTime = performance.now();
            snowRaf = window.requestAnimationFrame(snowFallbackLoop);
            snowRunning = true;
        }
    }

    function stopSnowLoop(): void {
        if (snowRaf) window.cancelAnimationFrame(snowRaf);
        snowRaf = 0;
        snowRunning = false;
        if (snowUseWorker && snowWorker) {
            snowWorker.postMessage({ type: 'stop' });
        } else if (snowCtx && snowCanvas) {
            snowCtx.setTransform(1, 0, 0, 1, 0, 0);
            snowCtx.clearRect(0, 0, snowCanvas.width, snowCanvas.height);
        }
    }

    function syncSnowLoop(): void {
        if (isChristmas() && !reducedMotion.matches && !document.hidden) startSnowLoop();
        else stopSnowLoop();
    }

    function initSnowEngine(): void {
        if (initialized) return;
        snowCanvas = document.getElementById('sx-snow-canvas') as HTMLCanvasElement | null;
        if (!snowCanvas) return;
        initialized = true;

        const offscreenOk =
            typeof Worker !== 'undefined' &&
            typeof OffscreenCanvas !== 'undefined' &&
            typeof snowCanvas.transferControlToOffscreen === 'function';
        if (offscreenOk) {
            try {
                const topGlowEl = document.getElementById('sx-top-glow-canvas') as HTMLCanvasElement | null;
                const treeGlowEl = document.getElementById('sx-tree-glow-canvas') as HTMLCanvasElement | null;
                const workerSrc = `(${snowAndGlowWorkerMain.toString()})(${sxChristmasMath.toString()});`;
                const blobUrl = URL.createObjectURL(new Blob([workerSrc], { type: 'application/javascript' }));
                snowWorker = new Worker(blobUrl);
                window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);

                const offSnow = snowCanvas.transferControlToOffscreen();
                const offTop = topGlowEl?.transferControlToOffscreen ? topGlowEl.transferControlToOffscreen() : null;
                const offTree = treeGlowEl?.transferControlToOffscreen ? treeGlowEl.transferControlToOffscreen() : null;
                const transferList: Transferable[] = [offSnow];
                if (offTop) transferList.push(offTop);
                if (offTree) transferList.push(offTree);

                const layout = readSnowLayout();
                snowWorker.postMessage(
                    {
                        type: 'init',
                        snow: offSnow,
                        topGlow: offTop,
                        treeGlow: offTree,
                        ...layout
                    },
                    transferList
                );
                snowUseWorker = true;
                const workerRef = snowWorker;
                workerRef.addEventListener('message', (e: MessageEvent<{ type?: string; frames?: number }>) => {
                    const d = e.data;
                    if (d && d.type === 'sx-frames' && typeof d.frames === 'number' && d.frames > workerFramesSynced) {
                        workerFramesSynced = Math.floor(d.frames);
                    }
                });
                workerRef.onerror = (ev) => {
                    if (snowWorker !== workerRef) return;
                    if (ev?.preventDefault) ev.preventDefault();
                    if (snowRaf) {
                        window.cancelAnimationFrame(snowRaf);
                        snowRaf = 0;
                    }
                    snowRunning = false;
                    snowUseWorker = false;
                    snowWorker = null;
                    workerRef.terminate();
                    activateFallbackSnow(true);
                    syncSnowLoop();
                };
                observeGlowContainers();
                return;
            } catch {
                if (snowWorker) snowWorker.terminate();
                snowWorker = null;
                snowUseWorker = false;
                activateFallbackSnow(true);
                return;
            }
        }
        activateFallbackSnow(false);
    }

    const handleResize = (): void => {
        window.clearTimeout(snowResizeTimer);
        snowResizeTimer = window.setTimeout(() => {
            if (!snowRunning) return;
            snowFlakeCount = window.innerWidth < 768 ? 32 : 54;
            if (snowUseWorker && snowWorker) snowWorker.postMessage({ type: 'resize', ...readSnowLayout() });
            else resizeFallbackSnow();
        }, 120);
    };

    function activate(): void {
        initSnowEngine();
        if (snowUseWorker) observeGlowContainers();
        if (!resizeListening) {
            resizeListening = true;
            window.addEventListener('resize', handleResize);
        }
        syncSnowLoop();
    }

    function deactivate(): void {
        stopSnowLoop();
        disconnectGlowContainers();
        if (resizeListening) {
            resizeListening = false;
            window.removeEventListener('resize', handleResize);
        }
        window.clearTimeout(snowResizeTimer);
        window.clearTimeout(magicTimer);
        snowResizeTimer = 0;
        magicTimer = 0;
        magicSnowUntil = 0;
    }

    function triggerMagicSnow(ms: number): void {
        magicSnowUntil = performance.now() + ms;
        if (snowWorker) snowWorker.postMessage({ type: 'magic', ms });
        window.clearTimeout(magicTimer);
        magicTimer = window.setTimeout(() => {
            magicSnowUntil = 0;
            magicTimer = 0;
        }, ms);
    }

    return {
        activate,
        deactivate,
        sync: syncSnowLoop,
        stop: stopSnowLoop,
        triggerMagicSnow,
        getStats: () => ({ running: snowRunning, frames: currentSnowFrames(), flakes: snowFlakeCount })
    };
}
