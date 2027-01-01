/**
 * 全局鼠标滚轮页面滚动阻尼（零依赖，驱动真实 window.scrollTo）。
 *
 * 设计要点：
 * - 仅对判定为「离散鼠标滚轮」的 wheel 事件 preventDefault 并用 rAF 指数衰减逼近目标位置；
 *   用 `behavior: 'instant'` 绕开 `html { scroll-behavior: smooth }`，避免 CSS smooth 与 rAF 二次插值。
 * - 触控板（像素模式下的非整数或微小步长、连续动量衰减流）一旦识别即进入锁定期并放行原生惯性，
 *   避免 macOS / Windows 精密触控板出现「原生惯性 + 页面阻尼」的双重阻尼。
 * - 嵌套可滚动容器（侧栏、预览卡、下拉面板等）在滚动方向未到边界时透传，到边界后自然交还页面阻尼；
 *   输入框、地图/画布、对话框浮层、`position: fixed` 子树及背景滚动锁定态一律放行原生。
 * - 键盘翻页、拖拽滚动条/点击页面、触摸开始、外部程序化 scrollTo / 锚点跳转（经 scroll 位置偏差检测）
 *   立即打断当前惯性并同步到真实 scrollY，绝不「往回拉」。
 * - `prefers-reduced-motion: reduce` 完全关闭阻尼；通过 `onPageLoad` 挂接，ClientRouter 换页时完整清理。
 */
import { onPageLoad } from './mount';

export interface SmoothScrollOptions {
    /** 指数衰减时间常数（ms），越小越跟手、越大越柔；默认 95ms（60Hz 下单帧系数约 0.16） */
    tauMs?: number;
    /** 滚轮步长倍率，默认 1 */
    wheelMultiplier?: number;
    /** 单个 wheel 事件最大折算像素，防止一次猛滚跨半页；默认 240 */
    maxDeltaPerEvent?: number;
    /** deltaMode 为行模式时的单行像素换算，默认 33 */
    lineHeightPx?: number;
    /** 像素模式下小于该绝对值视为触控板微步，默认 40（鼠标 notch 通常为 100/120，Linux 常见 53） */
    mouseMinDelta?: number;
    /** 识别为触控板后的原生放行锁定窗口（ms），默认 500 */
    trackpadIdleMs?: number;
}

export interface SmoothScrollDeps {
    window: Window;
    document: Document;
    requestAnimationFrame: (cb: (time: number) => void) => number;
    cancelAnimationFrame: (id: number) => void;
    now: () => number;
    getComputedStyle: (el: Element) => CSSStyleDeclaration;
}

/** 根节点带以下 class 时表示浮层/抽屉/画布模式锁定背景滚动，不拦截滚轮 */
const SCROLL_LOCK_ROOT_CLASSES = [
    'lb-open',
    'plb-open',
    'drawer-open',
    'garden-graph-lock',
    'photos-canvas-active'
];

const INTERACTIVE_SELECTOR = [
    'input',
    'textarea',
    'select',
    '[contenteditable=""]',
    '[contenteditable="true"]',
    '.mapboxgl-map',
    '.maplibregl-map',
    '[data-photo-map]',
    'canvas',
    '[role="dialog"]',
    'dialog',
    '.atk-layer-wrap',
    '.tippy-box'
].join(', ');

const INTERRUPT_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);

export interface SmoothScrollController {
    stop: (syncToActual?: boolean) => void;
    cancel: (markProgrammatic?: boolean) => void;
    destroy: () => void;
    /** 仅供调试/测试读取当前状态 */
    isRunning: () => boolean;
}

/** 当前挂载的控制器实例（供悬浮工具栏等外部平滑滚动调用 cancelSmoothScroll） */
let activeController: SmoothScrollController | null = null;

/**
 * 外部程序化平滑滚动（如回到顶部 / 跳评论区）前调用：立即停掉阻尼 rAF 并同步到真实位置，
 * markProgrammatic 为 true 时标记一段短窗口，避免随后的原生平滑滚动或滚轮接管互相打架。
 */
export function cancelSmoothScroll(markProgrammatic = false): void {
    activeController?.cancel(markProgrammatic);
}

export function createSmoothScrollController(
    deps: SmoothScrollDeps,
    options: SmoothScrollOptions = {}
): SmoothScrollController {
    const { window: win, document: doc } = deps;
    const tauMs = options.tauMs ?? 95;
    const wheelMultiplier = options.wheelMultiplier ?? 1;
    const maxDeltaPerEvent = options.maxDeltaPerEvent ?? 240;
    const lineHeightPx = options.lineHeightPx ?? 33;
    const mouseMinDelta = options.mouseMinDelta ?? 40;
    const trackpadIdleMs = options.trackpadIdleMs ?? 500;

    const root = doc.documentElement;
    const mql = typeof win.matchMedia === 'function' ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;

    let running = false;
    let rafId: number | null = null;
    let current = win.scrollY;
    let target = win.scrollY;
    let lastApplied = win.scrollY;
    let lastFrameTime = deps.now();
    let trackpadUntil = 0;
    let lastWheelAt = 0;
    let lastWheelDelta = 0;
    let writing = false;
    let programmaticActive = false;
    let programmaticUntil = 0;
    let absorbNativeDriftUntil = 0;
    let destroyed = false;

    const getMaxScroll = (): number => {
        const bodyH = doc.body?.scrollHeight ?? 0;
        const docH = Math.max(root.scrollHeight, bodyH);
        return Math.max(0, docH - win.innerHeight);
    };

    const isReducedMotion = (): boolean => Boolean(mql?.matches);

    const isTypingTarget = (targetNode: EventTarget | null): boolean => {
        const el = targetNode as HTMLElement | null;
        if (!el || typeof el.closest !== 'function') return false;
        return Boolean(el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
    };

    /** 判断事件链是否应直接走原生滚动（不透传拦截） */
    const shouldPassThroughWheel = (event: WheelEvent, dy: number): boolean => {
        const now = deps.now();
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return true;
        if (Math.abs(event.deltaX) > Math.abs(dy)) return true; // 横向滚动（代码块等）交给原生

        // 触控板识别（仅在 deltaMode=0 像素模式下用步长与衰减节奏判断）
        if (event.deltaMode === 0) {
            const abs = Math.abs(dy);
            const fractional = !Number.isInteger(dy);
            // 上一次鼠标事件后极短间隔内幅度明显回落，或当前为微小/非整数步长 → 触控板动量流
            const decayingStream = now - lastWheelAt < 32 && Math.abs(lastWheelDelta) > 0 && abs < Math.abs(lastWheelDelta) * 0.85;
            if (fractional || abs < mouseMinDelta || decayingStream) {
                trackpadUntil = now + trackpadIdleMs;
                return true;
            }
            if (now < trackpadUntil) {
                // 锁定期内：只有明显的大步长离散值（>=80 且整数）才允许切回鼠标，否则继续放行原生并续期
                if (!(Number.isInteger(dy) && abs >= 80)) {
                    trackpadUntil = now + trackpadIdleMs;
                    return true;
                }
            }
        }

        // 页面处于浮层/抽屉/画布锁滚态
        if (SCROLL_LOCK_ROOT_CLASSES.some((cls) => root.classList.contains(cls))) return true;
        if (deps.getComputedStyle(root).overflowY === 'hidden') return true;
        if (doc.body && deps.getComputedStyle(doc.body).overflowY === 'hidden') return true;

        // 沿 composedPath（兼容 Shadow DOM）向上找嵌套滚动容器与交互元素
        const rawPath = typeof event.composedPath === 'function' ? event.composedPath() : [];
        const path = rawPath.length ? rawPath : (() => {
            const chain: EventTarget[] = [];
            let cur = event.target as Node | null;
            while (cur) {
                chain.push(cur);
                cur = cur.parentNode;
            }
            return chain;
        })();

        for (const node of path) {
            if (!node || (node as Node).nodeType !== 1) continue;
            const el = node as HTMLElement;
            if (el === root || el === doc.body) continue;
            if (el.matches?.(INTERACTIVE_SELECTOR)) return true;

            const style = deps.getComputedStyle(el);
            if (!style) continue;
            // 固定定位侧栏/遮罩不驱动主文档阻尼；悬浮工具栏（28px 小按钮）本身放行页面阻尼，避免指针停在上面时绕过阻尼
            if (style.position === 'fixed' && !el.closest?.('[data-floating-rail]')) return true;

            const oy = style.overflowY;
            const oby = style.overscrollBehaviorY;
            const verticallyScrollable = oy === 'auto' || oy === 'scroll' || oy === 'overlay';
            if (oby === 'contain' || oby === 'none') {
                // overscroll  containment 容器：未到边界必原生，内部确实不可滚时也不强吸页面惯性
                return true;
            }
            if (verticallyScrollable && el.scrollHeight > el.clientHeight + 1) {
                const st = el.scrollTop;
                const canScrollMore = dy > 0 ? st + el.clientHeight < el.scrollHeight - 1 : st > 1;
                if (canScrollMore) return true;
            }
        }
        return false;
    };

    const stop = (syncToActual = true): void => {
        running = false;
        if (rafId !== null) {
            deps.cancelAnimationFrame(rafId);
            rafId = null;
        }
        if (syncToActual) {
            current = target = lastApplied = win.scrollY;
        }
    };

    const tick = (time: number): void => {
        rafId = null;
        if (!running || destroyed) return;
        if (isReducedMotion()) {
            stop(true);
            return;
        }

        const dt = clamp(time - lastFrameTime, 1, 64);
        lastFrameTime = time;
        const maxScroll = getMaxScroll();
        target = clamp(target, 0, maxScroll);

        const alpha = 1 - Math.exp(-dt / tauMs);
        let next = current + (target - current) * alpha;
        if (Math.abs(target - next) < 0.5) {
            next = target;
            running = false;
        }

        writing = true;
        try {
            win.scrollTo({ top: next, left: win.scrollX, behavior: 'instant' });
        } finally {
            writing = false;
        }
        current = next;
        lastApplied = win.scrollY;

        if (running) {
            rafId = deps.requestAnimationFrame(tick);
        }
    };

    const onWheel = (event: WheelEvent): void => {
        if (destroyed) return;
        if (isReducedMotion()) {
            if (running) stop(true);
            return;
        }

        const dy = event.deltaMode === 1 ? event.deltaY * lineHeightPx : event.deltaY;
        if (event.deltaY === 0 || shouldPassThroughWheel(event, event.deltaY)) {
            // 原生接管的滚轮（触控板、嵌套容器、修饰键等）若赶上页面惯性，立即把控制权交还原生
            if (running) stop(true);
            lastWheelAt = deps.now();
            lastWheelDelta = event.deltaY;
            return;
        }

        const maxScroll = getMaxScroll();
        const currentY = running ? target : win.scrollY;
        const pushingPastBoundary = (dy < 0 && currentY <= 0 && win.scrollY <= 0) || (dy > 0 && currentY >= maxScroll && win.scrollY >= maxScroll);
        if (pushingPastBoundary && !running) {
            return; // 顶部/底部继续外推交给原生橡皮筋，不 preventDefault
        }

        event.preventDefault();
        const now = deps.now();
        if (programmaticActive) {
            programmaticActive = false;
            if (now < programmaticUntil) {
                // 原生平滑滚动途中用户滚轮接管：先发 instant 终止在途原生动画，避免下一帧 onScroll 误判外部跳转掐断阻尼
                writing = true;
                try {
                    win.scrollTo({ top: win.scrollY, left: win.scrollX, behavior: 'instant' });
                } finally {
                    writing = false;
                }
                // 浏览器取消原生平滑后仍可能提交 1 帧残余合成位置，留短窗口由 onScroll 吸收偏移而非停掉阻尼
                absorbNativeDriftUntil = now + 120;
            }
        }
        if (!running) {
            running = true;
            current = win.scrollY;
            target = current;
            lastApplied = current;
            lastFrameTime = now;
            rafId = deps.requestAnimationFrame(tick);
        }
        const scaled = clamp(dy, -maxDeltaPerEvent, maxDeltaPerEvent) * wheelMultiplier;
        target = clamp(target + scaled, 0, maxScroll);

        lastWheelAt = now;
        lastWheelDelta = event.deltaY;
    };

    const onScroll = (): void => {
        if (writing) return;
        if (programmaticActive) {
            programmaticUntil = deps.now() + 180;
        }
        if (!running) {
            current = target = lastApplied = win.scrollY;
            return;
        }
        // 与上一帧自己写入的位置不一致 → 外部 scrollTo / 锚点平滑滚动 / 拖滚动条等，立即让位
        if (Math.abs(win.scrollY - lastApplied) > 2) {
            if (deps.now() < absorbNativeDriftUntil) {
                // 刚终止原生平滑滚动后的残余提交帧：把漂移量平移进 current/target，保持相对步长不变、不回拉也不停帧
                const drift = win.scrollY - lastApplied;
                current += drift;
                target = clamp(target + drift, 0, getMaxScroll());
                lastApplied = win.scrollY;
                return;
            }
            stop(true);
        }
    };

    const onKeyDown = (event: KeyboardEvent): void => {
        if (!INTERRUPT_KEYS.has(event.key)) return;
        if (isTypingTarget(event.target)) return;
        programmaticActive = false;
        if (running) stop(true);
    };

    const onPointerDown = (): void => {
        programmaticActive = false;
        if (running) stop(true);
    };

    const onTouchStart = (): void => {
        programmaticActive = false;
        if (running) stop(true);
    };

    const onResize = (): void => {
        const maxScroll = getMaxScroll();
        target = clamp(target, 0, maxScroll);
        if (!running) current = target = win.scrollY;
    };

    const onMotionChange = (): void => {
        if (isReducedMotion()) stop(true);
    };

    win.addEventListener('wheel', onWheel, { passive: false });
    win.addEventListener('scroll', onScroll, { passive: true });
    win.addEventListener('keydown', onKeyDown);
    win.addEventListener('pointerdown', onPointerDown, { passive: true });
    win.addEventListener('touchstart', onTouchStart, { passive: true });
    win.addEventListener('resize', onResize, { passive: true });
    mql?.addEventListener?.('change', onMotionChange);

    return {
        stop,
        cancel: (markProgrammatic = false) => {
            stop(true);
            if (markProgrammatic) {
                programmaticActive = true;
                programmaticUntil = deps.now() + 180;
            } else {
                programmaticActive = false;
            }
        },
        isRunning: () => running,
        destroy: () => {
            destroyed = true;
            programmaticActive = false;
            stop(true);
            win.removeEventListener('wheel', onWheel);
            win.removeEventListener('scroll', onScroll);
            win.removeEventListener('keydown', onKeyDown);
            win.removeEventListener('pointerdown', onPointerDown);
            win.removeEventListener('touchstart', onTouchStart);
            win.removeEventListener('resize', onResize);
            mql?.removeEventListener?.('change', onMotionChange);
        }
    };
}

/** onPageLoad 入口：返回清理函数，ClientRouter astro:before-swap 时由 mount.ts 调用 */
export function initSmoothScroll(): () => void {
    const win = window;
    const controller = createSmoothScrollController({
        window: win,
        document,
        requestAnimationFrame: (cb) => win.requestAnimationFrame(cb),
        cancelAnimationFrame: (id) => win.cancelAnimationFrame(id),
        now: () => win.performance.now(),
        getComputedStyle: (el) => win.getComputedStyle(el)
    });
    activeController = controller;
    return () => {
        controller.destroy();
        if (activeController === controller) {
            activeController = null;
        }
    };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    onPageLoad(initSmoothScroll);
}
