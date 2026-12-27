/**
 * 驯鹿雪橇弧线飞行调度器（单实例、防闪、SMIL 按需启停、bob 合入 WAAPI 关键帧）。
 */
import { sxChristmasMath } from '../christmas-motion.js';
import { isChristmas, type SleighLaunchOptions } from './shared';

const SX_MATH = sxChristmasMath();
const SLEIGH_ASPECT_RATIO = 681 / 193.5;

export interface SleighController {
    launch(opts?: SleighLaunchOptions): void;
    schedule(delayMs: number): void;
    stopRunning(): void;
    resetIdle(): void;
    syncVisibility(): void;
    onRouteLoad(): void;
    isRunning(): boolean;
    hasTimer(): boolean;
}

export function createSleighController(opts: {
    reducedMotion: MediaQueryList;
    isHintPhase: () => boolean;
}): SleighController {
    const { reducedMotion, isHintPhase } = opts;
    let timer = 0;
    let running: Animation | null = null;

    function getSleigh(): HTMLElement | null {
        return document.getElementById('sx-sleigh');
    }

    function clearTimer(): void {
        if (timer) window.clearTimeout(timer);
        timer = 0;
    }

    function getSleighSvg(el: HTMLElement | null): SVGSVGElement | null {
        return el ? el.querySelector<SVGSVGElement>('svg') : null;
    }

    function pauseSleighSmil(el?: HTMLElement | null): void {
        const svg = getSleighSvg(el ?? getSleigh());
        if (svg && typeof svg.pauseAnimations === 'function') {
            svg.pauseAnimations();
        }
    }

    function resumeSleighSmil(el?: HTMLElement | null): void {
        const svg = getSleighSvg(el ?? getSleigh());
        if (svg && typeof svg.unpauseAnimations === 'function') {
            svg.unpauseAnimations();
        }
    }

    function stopRunning(): void {
        clearTimer();
        if (running) {
            running.onfinish = null;
            running.oncancel = null;
            running.cancel();
            running = null;
        }
        const el = getSleigh();
        if (el) el.classList.remove('is-flying');
        pauseSleighSmil(el);
    }

    function nextDelay(): number {
        // 已开始给彩蛋提示且还没点满时，下一趟来得更快些（4.5–9s），方便继续点；前 5 下前保持正常节奏
        return isHintPhase() ? 4500 + Math.random() * 4500 : 18000 + Math.random() * 24000;
    }

    function schedule(delayMs: number): void {
        clearTimer();
        if (!isChristmas()) return;
        timer = window.setTimeout(() => {
            timer = 0;
            launch();
        }, delayMs);
    }

    function launch(launchOpts?: SleighLaunchOptions): void {
        const el = getSleigh();
        if (!el || !isChristmas() || reducedMotion.matches) {
            pauseSleighSmil(el);
            if (isChristmas()) schedule(9000);
            return;
        }
        if (document.hidden) {
            schedule(7000);
            return;
        }
        if (running) {
            if (launchOpts?.force) stopRunning();
            else {
                schedule(8000);
                return;
            }
        }

        const ltr =
            launchOpts?.rtl === true ? false : launchOpts?.rtl === false ? true : Math.random() < 0.5;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const baseW = el.offsetWidth || 250;
        const scale = (vw < 768 ? 0.62 : 0.52) + Math.random() * 0.24;
        const rw = baseW * scale;
        const rh = rw / SLEIGH_ASPECT_RATIO;

        const y0 = vh * (0.13 + Math.random() * 0.38);
        const y1 = vh * (0.12 + Math.random() * 0.4);
        const cy = Math.max(16, Math.min(y0, y1) - (50 + Math.random() * 120));

        const x0 = ltr ? -rw - 40 : vw + rw + 40;
        const x1 = ltr ? vw + rw + 40 : -rw - 40;
        const cx = (x0 + x1) / 2;

        const distance = Math.abs(x1 - x0);
        const speed = 105 + Math.random() * 35;
        const durSec = launchOpts?.durSec ? launchOpts.durSec : Math.max(8, Math.min(20, distance / speed));

        // 把 .sx-sleigh-bob 的 3.2s 往返上下浮动 + 俯仰（-2~3px / -1.2~1.4deg）合成进父层弧线关键帧，
        // 由单个合成器 transform 动画承载，避免 SVG 子节点每帧因子层 transform 重算样式。
        const steps = Math.max(60, Math.ceil(durSec * 60));
        const frames: Keyframe[] = [];
        for (let k = 0; k <= steps; k++) {
            const t = k / steps;
            const x = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cx + t * t * x1;
            const y = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * cy + t * t * y1;
            const bob = SX_MATH.sleighBobScreen(t * durSec, ltr);
            const bobY = bob.dy;
            const bobDeg = bob.rotDeg;
            const dy = 2 * (1 - t) * (cy - y0) + 2 * t * (y1 - cy);
            const dx = x1 - x0;
            const slopeDeg = (Math.atan2(dy, Math.abs(dx)) * 180) / Math.PI;
            const angle = (ltr ? slopeDeg : -slopeDeg) + bobDeg;
            frames.push({
                transform: `translate3d(${(x - rw / 2).toFixed(1)}px, ${(y - rh / 2 + bobY).toFixed(2)}px, 0) rotate(${angle.toFixed(2)}deg) scale(${scale.toFixed(3)})`
            });
        }

        el.classList.toggle('is-rtl', !ltr);
        el.classList.add('is-flying');
        resumeSleighSmil(el);

        running = el.animate(frames, { duration: durSec * 1000, easing: 'linear', fill: 'forwards' });
        running.onfinish = () => {
            running = null;
            el.classList.remove('is-flying');
            pauseSleighSmil(el);
            schedule(nextDelay());
        };
        running.oncancel = () => {
            running = null;
        };
    }

    function resetIdle(): void {
        if (!running) {
            const el = getSleigh();
            if (el) el.classList.remove('is-flying');
            pauseSleighSmil(el);
        }
    }

    function syncVisibility(): void {
        const el = getSleigh();
        if (!el || !el.classList.contains('is-flying') || !isChristmas() || reducedMotion.matches) {
            pauseSleighSmil(el);
            return;
        }
        if (document.hidden) pauseSleighSmil(el);
        else resumeSleighSmil(el);
    }

    function onRouteLoad(): void {
        if (!isChristmas()) stopRunning();
        else if (!running && !timer) schedule(6000);
    }

    // 初始即暂停隐藏雪橇的 SMIL 奔跑与发光闪烁
    pauseSleighSmil();

    return {
        launch,
        schedule,
        stopRunning,
        resetIdle,
        syncVisibility,
        onRouteLoad,
        isRunning: () => running !== null,
        hasTimer: () => timer !== 0
    };
}
