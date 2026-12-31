import { describe, expect, it, vi } from 'vitest';
import { createSmoothScrollController, type SmoothScrollDeps } from '../../src/lib/client/smooth-scroll';

type MockEl = {
    nodeType: number;
    tagName: string;
    parentNode: MockEl | null;
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    classList: { contains: (cls: string) => boolean };
    matches: (sel: string) => boolean;
};

function makeHarness(opts: { maxScroll?: number; initialScroll?: number; reducedMotion?: boolean } = {}) {
    const maxScroll = opts.maxScroll ?? 4000;
    let clock = 1000;
    let nextRafId = 1;
    const rafQueue = new Map<number, (t: number) => void>();
    const listeners = new Map<string, Set<(e: any) => void>>();
    const mqlListeners = new Set<() => void>();
    const scrollCalls: Array<{ top: number; behavior: string }> = [];
    const classes = new Set<string>();

    const docEl: MockEl = {
        nodeType: 1,
        tagName: 'HTML',
        parentNode: null,
        scrollTop: 0,
        scrollHeight: maxScroll + 800,
        clientHeight: 800,
        classList: { contains: (c) => classes.has(c) },
        matches: () => false
    };
    const body: MockEl = { ...docEl, tagName: 'BODY', parentNode: docEl, matches: () => false };

    let reduced = Boolean(opts.reducedMotion);
    const styles = new WeakMap<MockEl, Record<string, string>>();
    const setStyle = (el: MockEl, s: Record<string, string>) => styles.set(el, s);

    const win: any = {
        scrollY: opts.initialScroll ?? 0,
        scrollX: 0,
        innerHeight: 800,
        addEventListener: (type: string, fn: (e: any) => void) => {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: (e: any) => void) => {
            listeners.get(type)?.delete(fn);
        },
        matchMedia: () => ({
            get matches() {
                return reduced;
            },
            addEventListener: (_t: string, fn: () => void) => mqlListeners.add(fn),
            removeEventListener: (_t: string, fn: () => void) => mqlListeners.delete(fn)
        }),
        scrollTo: (o: { top: number; behavior: string }) => {
            scrollCalls.push({ top: o.top, behavior: o.behavior });
            win.scrollY = Math.max(0, Math.min(maxScroll, o.top));
            // 与真实浏览器一致：scroll 事件异步派发，由 stepFrames 触发
        }
    };

    const doc: any = { documentElement: docEl, body };

    const deps: SmoothScrollDeps = {
        window: win,
        document: doc,
        requestAnimationFrame: (cb) => {
            const id = nextRafId++;
            rafQueue.set(id, cb);
            return id;
        },
        cancelAnimationFrame: (id) => {
            rafQueue.delete(id);
        },
        now: () => clock,
        getComputedStyle: (el) => (styles.get(el as MockEl) ?? { overflowY: 'visible', overscrollBehaviorY: 'auto', position: 'static' }) as any
    };

    const dispatch = (type: string, event: Record<string, unknown>) => {
        const e = {
            preventDefault: vi.fn(),
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            deltaX: 0,
            deltaY: 0,
            deltaMode: 0,
            target: body,
            key: '',
            composedPath: () => (event.target ? [event.target, body, docEl] : [body, docEl]),
            ...event
        };
        for (const fn of [...(listeners.get(type) ?? [])]) fn(e);
        return e;
    };

    const stepFrames = (count: number, dtMs = 16.67): number[] => {
        const positions: number[] = [];
        for (let i = 0; i < count; i++) {
            clock += dtMs;
            // 先派发上一轮 scroll 事件（模拟浏览器在 rAF 前派发 scroll）
            if (scrollCalls.length) {
                for (const fn of [...(listeners.get('scroll') ?? [])]) fn({});
            }
            const entries = [...rafQueue.entries()];
            rafQueue.clear();
            for (const [, cb] of entries) cb(clock);
            positions.push(win.scrollY);
            if (!rafQueue.size) break;
        }
        return positions;
    };

    return {
        win,
        doc,
        docEl,
        body,
        classes,
        setStyle,
        deps,
        dispatch,
        stepFrames,
        scrollCalls,
        pendingRafCount: () => rafQueue.size,
        advanceClock: (ms: number) => {
            clock += ms;
        },
        setReduced: (v: boolean) => {
            reduced = v;
            for (const fn of mqlListeners) fn();
        }
    };
}

function makeChild(h: ReturnType<typeof makeHarness>, tag: string, style: Record<string, string>, extra: Partial<MockEl> = {}): MockEl {
    const el: MockEl = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        parentNode: h.body,
        scrollTop: 0,
        scrollHeight: 0,
        clientHeight: 0,
        classList: { contains: () => false },
        matches: (sel) => sel.split(', ').some((s) => s === tag || (s.startsWith('.') && tag === s.slice(1))),
        ...extra
    };
    h.setStyle(el, style);
    return el;
}

describe('smooth-scroll 页面滚动阻尼', () => {
    it('单次鼠标滚轮渐进减速收敛，且每帧用 behavior:instant 驱动真实 scrollTo', () => {
        const h = makeHarness();
        const c = createSmoothScrollController(h.deps, { tauMs: 95 });

        const ev = h.dispatch('wheel', { deltaY: 120 });
        expect(ev.preventDefault).toHaveBeenCalledTimes(1);
        expect(h.scrollCalls.length).toBe(0); // 不在 wheel 同步跳变，交给 rAF

        const positions = h.stepFrames(60);
        expect(positions.length).toBeGreaterThan(10);
        // 首帧远小于 120，证明是阻尼渐进而非瞬移
        expect(positions[0]).toBeGreaterThan(0);
        expect(positions[0]).toBeLessThan(40);
        // 增量单调递减（减速过程）
        const steps = positions.slice(0, 15).map((p, i) => (i === 0 ? p : +(p - positions[i - 1]).toFixed(4)));
        for (let i = 1; i < steps.length; i++) {
            expect(steps[i]).toBeLessThanOrEqual(steps[i - 1] + 1e-4);
        }
        // 最终收敛到目标 120 并停止 rAF
        expect(positions[positions.length - 1]).toBeCloseTo(120, 0);
        expect(h.win.scrollY).toBeCloseTo(120, 1);
        expect(c.isRunning()).toBe(false);
        expect(h.pendingRafCount()).toBe(0);
        expect(h.scrollCalls.every((c) => c.behavior === 'instant')).toBe(true);
    });

    it('连续滚轮累加目标并 clamp 在 [0, maxScroll] 内，顶/底外推不拦截', () => {
        const h = makeHarness({ maxScroll: 300, initialScroll: 0 });
        createSmoothScrollController(h.deps);

        // 连续 4 次 120 = 480，超过 maxScroll=300 应收敛到 300
        for (let i = 0; i < 4; i++) {
            h.dispatch('wheel', { deltaY: 120 });
            h.advanceClock(20);
        }
        h.stepFrames(80);
        expect(h.win.scrollY).toBe(300);
        expect(h.win.scrollY).toBeLessThanOrEqual(300);

        // 底部继续向下滚：不 preventDefault（放行原生）
        const downAtBottom = h.dispatch('wheel', { deltaY: 120 });
        expect(downAtBottom.preventDefault).not.toHaveBeenCalled();

        // 顶部向上滚：clamp 到 0，不越负值
        h.win.scrollY = 20;
        h.dispatch('wheel', { deltaY: -500 });
        h.stepFrames(80);
        expect(h.win.scrollY).toBe(0);
        const upAtTop = h.dispatch('wheel', { deltaY: -120 });
        expect(upAtTop.preventDefault).not.toHaveBeenCalled();
    });

    it('识别触控板非整数/微小步长并锁定后续动量流放行原生，鼠标离散大步长不被误判', () => {
        const h = makeHarness();
        createSmoothScrollController(h.deps);

        const t1 = h.dispatch('wheel', { deltaY: 6.5 });
        expect(t1.preventDefault).not.toHaveBeenCalled();
        h.advanceClock(30);
        // 触控板加速到 65（<80），仍处于触控板锁定期 → 继续放行
        const t2 = h.dispatch('wheel', { deltaY: 65 });
        expect(t2.preventDefault).not.toHaveBeenCalled();
        expect(h.win.scrollY).toBe(0);

        // 过 600ms 动量已结束后，传统鼠标 notch=100 恢复阻尼
        h.advanceClock(600);
        const m1 = h.dispatch('wheel', { deltaY: 100 });
        expect(m1.preventDefault).toHaveBeenCalledTimes(1);
        h.stepFrames(5);
    });

    it('修饰键（Ctrl/Meta/Alt/Shift）与横向滚动放行原生', () => {
        const h = makeHarness();
        createSmoothScrollController(h.deps);
        for (const key of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey']) {
            const e = h.dispatch('wheel', { deltaY: 120, [key]: true });
            expect(e.preventDefault).not.toHaveBeenCalled();
        }
        const horiz = h.dispatch('wheel', { deltaX: 120, deltaY: 10 });
        expect(horiz.preventDefault).not.toHaveBeenCalled();
    });

    it('嵌套可滚动容器在方向未到底时透传，到底后交还页面阻尼', () => {
        const h = makeHarness();
        createSmoothScrollController(h.deps);
        const inner = makeChild(h, 'div', { overflowY: 'auto', overscrollBehaviorY: 'auto', position: 'relative' }, {
            scrollHeight: 500,
            clientHeight: 200,
            scrollTop: 50
        });

        const e1 = h.dispatch('wheel', { deltaY: 120, target: inner });
        expect(e1.preventDefault).not.toHaveBeenCalled();

        // 滚到底部
        inner.scrollTop = 300; // 300 + 200 = 500 到底
        const e2 = h.dispatch('wheel', { deltaY: 120, target: inner });
        expect(e2.preventDefault).toHaveBeenCalledTimes(1);
        // 反向（向上）仍有内部余量 → 继续透传
        const e3 = h.dispatch('wheel', { deltaY: -120, target: inner });
        expect(e3.preventDefault).not.toHaveBeenCalled();
    });

    it('overscroll-behavior: contain、输入框、画布、fixed 子树与背景锁滚态均透传', () => {
        const h = makeHarness();
        createSmoothScrollController(h.deps);
        const cases: MockEl[] = [
            makeChild(h, 'div', { overflowY: 'auto', overscrollBehaviorY: 'contain', position: 'relative' }, { scrollHeight: 100, clientHeight: 100 }),
            makeChild(h, 'textarea', { overflowY: 'auto', overscrollBehaviorY: 'auto', position: 'relative' }, { matches: (s) => s.includes('textarea') }),
            makeChild(h, 'canvas', { overflowY: 'visible', overscrollBehaviorY: 'auto', position: 'relative' }, { matches: () => true }),
            makeChild(h, 'div', { overflowY: 'visible', overscrollBehaviorY: 'auto', position: 'fixed' })
        ];
        for (const el of cases) {
            expect(h.dispatch('wheel', { deltaY: 120, target: el }).preventDefault).not.toHaveBeenCalled();
        }
        // 根节点浮层锁滚（如 lightbox 打开）
        h.classes.add('lb-open');
        expect(h.dispatch('wheel', { deltaY: 120 }).preventDefault).not.toHaveBeenCalled();
        h.classes.delete('lb-open');
        // 根节点 computed overflow hidden
        h.setStyle(h.docEl, { overflowY: 'hidden' });
        expect(h.dispatch('wheel', { deltaY: 120 }).preventDefault).not.toHaveBeenCalled();
    });

    it('反向滚轮立即修正方向，键盘/指针/外部 scrollTo 随时打断且不往回拉', () => {
        const h = makeHarness();
        const c = createSmoothScrollController(h.deps);

        // 反向滚轮：先向下 240 滚几帧，再向上 -240 抵消
        h.dispatch('wheel', { deltaY: 240 });
        h.stepFrames(4);
        const beforeReverse = h.win.scrollY;
        h.dispatch('wheel', { deltaY: -240 });
        h.stepFrames(80);
        expect(c.isRunning()).toBe(false);
        expect(h.win.scrollY).toBeLessThan(beforeReverse);
        expect(h.win.scrollY).toBeCloseTo(0, 0);

        // 键盘打断（PageDown）：停止 rAF，不回拉
        h.win.scrollY = 500;
        h.dispatch('wheel', { deltaY: 240 });
        h.stepFrames(3);
        const posAtKey = h.win.scrollY;
        h.dispatch('keydown', { key: 'PageDown' });
        expect(c.isRunning()).toBe(false);
        h.stepFrames(10);
        expect(h.win.scrollY).toBe(posAtKey);

        // 输入框内按键不打断页面（输入框原生空格/方向键行为优先），此处先验证点击打断
        h.win.scrollY = 500;
        h.dispatch('wheel', { deltaY: 240 });
        h.stepFrames(3);
        h.dispatch('pointerdown', {});
        expect(c.isRunning()).toBe(false);
        expect(h.pendingRafCount()).toBe(0);

        // 外部程序化 scrollTo / 锚点跳转（scrollY 偏离自写值）→ 立即取消惯性
        h.win.scrollY = 500;
        h.dispatch('wheel', { deltaY: 300 });
        h.stepFrames(2);
        h.win.scrollY = 1800; // 模拟外部平滑滚动跳到目标附近
        h.dispatch('scroll', {});
        expect(c.isRunning()).toBe(false);
        h.stepFrames(20);
        expect(h.win.scrollY).toBe(1800);
    });

    it('prefers-reduced-motion 开启时完全关闭阻尼，运行中切换立即取消', () => {
        const h = makeHarness({ reducedMotion: true });
        createSmoothScrollController(h.deps);
        const e = h.dispatch('wheel', { deltaY: 120 });
        expect(e.preventDefault).not.toHaveBeenCalled();
        expect(h.pendingRafCount()).toBe(0);

        const h2 = makeHarness({ reducedMotion: false });
        const c2 = createSmoothScrollController(h2.deps);
        h2.dispatch('wheel', { deltaY: 240 });
        h2.stepFrames(2);
        expect(c2.isRunning()).toBe(true);
        // 模拟运行中用户开启「减少动态效果」
        h2.setReduced(true);
        expect(c2.isRunning()).toBe(false);
        expect(h2.pendingRafCount()).toBe(0);
        c2.destroy();
        expect(c2.isRunning()).toBe(false);
        expect(h2.pendingRafCount()).toBe(0);
    });

    it('destroy（ClientRouter 换页）取消 rAF 并解绑监听，新页面控制器从当前位置重新开始', () => {
        const h = makeHarness({ initialScroll: 0 });
        const c1 = createSmoothScrollController(h.deps);
        h.dispatch('wheel', { deltaY: 300 });
        h.stepFrames(2);
        expect(c1.isRunning()).toBe(true);

        c1.destroy();
        expect(c1.isRunning()).toBe(false);
        expect(h.pendingRafCount()).toBe(0);
        const y = h.win.scrollY;
        h.stepFrames(10);
        expect(h.win.scrollY).toBe(y);

        // 换页后再派 wheel 不再触发旧控制器
        const oldCalls = h.scrollCalls.length;
        h.dispatch('wheel', { deltaY: 300 });
        h.stepFrames(5);
        expect(h.scrollCalls.length).toBe(oldCalls);

        // 模拟 ClientRouter 换页后新页面 scrollY 被重置为 0，新控制器正常阻尼
        h.win.scrollY = 0;
        const c2 = createSmoothScrollController(h.deps);
        h.dispatch('wheel', { deltaY: 100 });
        h.stepFrames(80);
        expect(h.win.scrollY).toBeCloseTo(100, 0);
        c2.destroy();
    });
});
