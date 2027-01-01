import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cancelSmoothScroll } from '../../src/lib/client/smooth-scroll';
import initBackToTop, {
    clearFloatingRailHoverSuppression,
    syncFloatingRailState
} from '../../src/lib/client/back-to-top';

vi.mock('../../src/lib/client/smooth-scroll', () => ({
    cancelSmoothScroll: vi.fn()
}));

function makeBtn(attrs: Record<string, string> = {}) {
    const attrMap = new Map<string, string>(Object.entries(attrs));
    const classSet = new Set<string>();
    const ringFg = { style: { strokeDashoffset: '' } };
    const btn = {
        dataset: {} as Record<string, string>,
        style: {} as Record<string, string>,
        hidden: false,
        tabIndex: 0,
        offsetWidth: 28,
        classList: {
            add: (c: string) => classSet.add(c),
            remove: (c: string) => classSet.delete(c),
            contains: (c: string) => classSet.has(c)
        },
        setAttribute: (k: string, v: string) => attrMap.set(k, v),
        getAttribute: (k: string) => attrMap.get(k) ?? null,
        querySelector: (sel: string) => (sel === '.frail-ring-fg' ? ringFg : null),
        blur: vi.fn(),
        ringFg
    };
    return btn;
}

function setupDom(options: { hasComments?: boolean; scrollY?: number; scrollHeight?: number; innerWidth?: number; innerHeight?: number }) {
    const topBtn = makeBtn();
    const commentBtn = makeBtn();
    const rail = {
        dataset: { empty: 'true' } as Record<string, string>,
        style: {} as Record<string, string>,
        querySelector: (sel: string) => {
            if (sel === '[data-scroll-to-top]') return topBtn;
            if (sel === '[data-jump-comments]') return commentBtn;
            return null;
        }
    };

    let activeElement: unknown = { tagName: 'BODY' };
    topBtn.blur.mockImplementation(() => {
        if (activeElement === topBtn) activeElement = { tagName: 'BODY' };
    });

    const listeners: Record<string, Array<(e: any) => void>> = {};
    const doc = {
        documentElement: {
            scrollTop: options.scrollY ?? 0,
            scrollHeight: options.scrollHeight ?? 2400
        },
        body: { scrollTop: 0 },
        get activeElement() {
            return activeElement;
        },
        setActiveElement(el: unknown) {
            activeElement = el;
        },
        querySelector: (sel: string) => (sel === '[data-floating-rail]' ? rail : null),
        getElementById: (id: string) => (id === 'join-comments' && options.hasComments ? { scrollIntoView: vi.fn() } : null),
        addEventListener: (type: string, cb: (e: any) => void) => {
            (listeners[type] ||= []).push(cb);
        }
    };
    const win = {
        scrollY: options.scrollY ?? 0,
        innerWidth: options.innerWidth ?? 1440,
        innerHeight: options.innerHeight ?? 900,
        scrollTo: vi.fn(),
        addEventListener: vi.fn(),
        setTimeout: vi.fn(() => 1),
        clearTimeout: vi.fn()
    };

    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', win);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
    });

    return { rail, topBtn, commentBtn, doc, win, listeners };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('全局竖排圆形悬浮工具栏（FloatingRail）', () => {
    it('样式与结构锁死 28px 磨砂玻璃正圆按钮、PC 右/下边距一致与移动端避开 TabBar', () => {
        const astro = readFileSync('src/components/layout/FloatingRail.astro', 'utf8');
        const scss = readFileSync('src/styles/blocks/_floating-rail.scss', 'utf8');
        const layout = readFileSync('src/layouts/BaseLayout.astro', 'utf8');
        const printScss = readFileSync('src/styles/_print.scss', 'utf8');

        expect(layout).toContain('<FloatingRail />');
        expect(astro).toContain('data-floating-rail');
        expect(astro).toContain('data-scroll-to-top');
        expect(astro).toContain('data-jump-comments');
        expect(astro).toContain('frail-ring-fg');
        expect(astro).toContain('data-suppress-hover="true"');
        expect(astro).not.toContain('data-mode=');

        expect(scss).toContain('--frail-size: 28px');
        expect(scss).toContain('--frail-gap: 8px');
        expect(scss).toContain('border-radius: 50%');
        // PC 右、下边距统一为同一个变量（1.5rem / 24px），不再使用 outside / edge 双模式与 2.25rem 底距
        expect(scss).toContain('--frail-edge-offset: 1.5rem;');
        expect(scss).toContain('inset-inline-end: var(--frail-edge-offset);');
        expect(scss).toContain('inset-block-end: var(--frail-edge-offset);');
        expect(scss).not.toContain('2.25rem');
        expect(scss).not.toContain("data-mode='outside'");
        expect(scss).not.toContain("data-mode='edge'");

        // 磨砂玻璃：半透明底色、backdrop blur/saturate、内高光与 hover 半透明保持
        expect(scss).toContain('color-mix(in srgb, var(--body-background) 58%, transparent)');
        expect(scss).toContain('backdrop-filter: blur(14px) saturate(1.6);');
        expect(scss).toContain('inset 0 1px 0 var(--frail-glass-hi)');
        expect(scss).toContain('background: var(--frail-bg-hover);');
        expect(scss).toContain('html[data-bk-lite=\'on\'] .frail-btn');
        expect(scss).toContain('prefers-reduced-transparency: reduce');

        // hover 抑制与移动端 TabBar 避让
        expect(scss).toContain(".frail-btn:where([data-suppress-hover='true']):hover");
        expect(scss).toContain('inset-block-end: calc(var(--bk-tab-space, 0px) + 0.75rem);');
        expect(scss).toContain('--bk-tab-space');
        expect(scss).toContain('max-width: $mobile-breakpoint');
        expect(scss).toContain('prefers-reduced-motion: reduce');
        expect(printScss).toContain('.floating-rail');
    });

    it('存在圣诞树（.sx-tree）时不影响工具栏定位，仅通过 z-index 覆盖在圣诞树之上', () => {
        setupDom({ hasComments: false, scrollY: 500, innerWidth: 1440, innerHeight: 900 });
        syncFloatingRailState();

        const railScss = readFileSync('src/styles/blocks/_floating-rail.scss', 'utf8');
        const christmasScss = readFileSync('src/styles/seasonal/_christmas.scss', 'utf8');

        const railZMatch = railScss.match(/\.floating-rail\s*\{[\s\S]*?z-index:\s*(\d+)/);
        expect(railZMatch).not.toBeNull();
        const railZ = Number(railZMatch![1]);
        expect(railZ).toBe(94);

        const treeBlocks = [...christmasScss.matchAll(/\.sx-tree\s*\{([\s\S]*?)\}/g)].map((m) => m[1]);
        expect(treeBlocks.length).toBeGreaterThanOrEqual(2);
        const treeZs = treeBlocks
            .map((block) => block.match(/^\s*z-index:\s*(\d+)\s*;/m)?.[1])
            .filter((v): v is string => Boolean(v))
            .map(Number);
        expect(treeZs).toEqual(expect.arrayContaining([46, 56]));
        for (const treeZ of treeZs) {
            expect(railZ).toBeGreaterThan(treeZ);
        }
        expect(treeBlocks[0]).toContain('pointer-events: none;');
    });

    it('按滚动位置与 #join-comments 存在性动态显隐按钮并更新进度环', () => {
        // 无评论页、未滚动：整组隐藏、进度环完全清空（dashoffset = 周长 79.17）
        const homeTop = setupDom({ hasComments: false, scrollY: 0 });
        syncFloatingRailState();
        expect(homeTop.commentBtn.hidden).toBe(true);
        expect(homeTop.topBtn.dataset.visible).toBe('false');
        expect(homeTop.topBtn.tabIndex).toBe(-1);
        expect(homeTop.rail.dataset.empty).toBe('true');
        expect(Number(homeTop.topBtn.ringFg.style.strokeDashoffset)).toBeCloseTo(79.17, 1);

        // 无评论页、已向下滚动：仅显示 TOP，进度环非空
        const homeScrolled = setupDom({ hasComments: false, scrollY: 750, scrollHeight: 2400, innerHeight: 900 });
        syncFloatingRailState();
        expect(homeScrolled.commentBtn.hidden).toBe(true);
        expect(homeScrolled.topBtn.dataset.visible).toBe('true');
        expect(homeScrolled.topBtn.tabIndex).toBe(0);
        expect(homeScrolled.rail.dataset.empty).toBe('false');
        expect(Number(homeScrolled.topBtn.ringFg.style.strokeDashoffset)).toBeCloseTo(39.58, 1);

        // 有评论页、未滚动：显示评论按钮、隐藏 TOP
        const articleTop = setupDom({ hasComments: true, scrollY: 0 });
        syncFloatingRailState();
        expect(articleTop.commentBtn.hidden).toBe(false);
        expect(articleTop.topBtn.dataset.visible).toBe('false');
        expect(articleTop.rail.dataset.empty).toBe('false');
    });

    it('回到顶部隐藏时清理 is-firing、残留焦点、进度环并抑制 hover；重新下拉保持干净初始态直到鼠标移动', () => {
        const env = setupDom({ hasComments: true, scrollY: 200, scrollHeight: 2400, innerHeight: 900 });

        // 模拟刚点击 TOP（短距离平滑滚动 <650ms，is-firing 尚未自然结束）且按钮持有焦点
        env.topBtn.classList.add('is-firing');
        env.doc.setActiveElement(env.topBtn);
        syncFloatingRailState();
        expect(env.topBtn.dataset.visible).toBe('true');

        // 滚回顶部（scrollY <= 120）
        env.win.scrollY = 0;
        env.doc.documentElement.scrollTop = 0;
        syncFloatingRailState();
        expect(env.topBtn.dataset.visible).toBe('false');
        expect(env.topBtn.tabIndex).toBe(-1);
        expect(env.topBtn.getAttribute('aria-hidden')).toBe('true');
        expect(env.topBtn.classList.contains('is-firing')).toBe(false);
        expect(env.topBtn.blur).toHaveBeenCalled();
        expect(env.doc.activeElement).not.toBe(env.topBtn);
        expect(env.topBtn.dataset.suppressHover).toBe('true');
        expect(env.topBtn.ringFg.style.strokeDashoffset).toBe('79.17');

        // 重新下拉出现：仍保持干净初始态（无 hover 残留、无 firing），进度环重新驱动
        env.win.scrollY = 900;
        env.doc.documentElement.scrollTop = 900;
        syncFloatingRailState();
        expect(env.topBtn.dataset.visible).toBe('true');
        expect(env.topBtn.dataset.suppressHover).toBe('true');
        expect(env.topBtn.classList.contains('is-firing')).toBe(false);

        // 未移动鼠标前反复滚轮同步不会解除抑制
        syncFloatingRailState();
        expect(env.topBtn.dataset.suppressHover).toBe('true');

        // 鼠标真实移动后解除抑制，恢复 hover / 点击反馈
        clearFloatingRailHoverSuppression(1330, 800);
        expect(env.topBtn.dataset.suppressHover).toBeUndefined();
    });

    it('clearFloatingRailHoverSuppression 忽略坐标不变的合成事件', () => {
        const env = setupDom({ hasComments: false, scrollY: 0 });
        syncFloatingRailState();
        expect(env.topBtn.dataset.suppressHover).toBe('true');

        // 首次记录一个独立坐标点（确保解除），再手动置回抑制测试同坐标不解除
        clearFloatingRailHoverSuppression(880, 512);
        expect(env.topBtn.dataset.suppressHover).toBeUndefined();

        env.topBtn.dataset.suppressHover = 'true';
        clearFloatingRailHoverSuppression(880, 512);
        expect(env.topBtn.dataset.suppressHover).toBe('true');

        clearFloatingRailHoverSuppression(881, 512);
        expect(env.topBtn.dataset.suppressHover).toBeUndefined();
    });

    it('点击 TOP 平滑回顶并挂 is-firing，pointermove 真实移动时清理 hover 抑制，点击评论平滑滚动', () => {
        const env = setupDom({ hasComments: true, scrollY: 400 });
        env.topBtn.dataset.suppressHover = 'true';
        initBackToTop();

        const clickHandler = env.listeners.click?.[0];
        expect(typeof clickHandler).toBe('function');

        clickHandler!({
            preventDefault: vi.fn(),
            target: { closest: (sel: string) => (sel === '[data-scroll-to-top]' ? env.topBtn : null) }
        });
        expect(vi.mocked(cancelSmoothScroll)).toHaveBeenLastCalledWith(true);
        const cancelOrder = vi.mocked(cancelSmoothScroll).mock.invocationCallOrder.at(-1)!;
        const topScrollOrder = env.win.scrollTo.mock.invocationCallOrder.at(-1)!;
        expect(cancelOrder).toBeLessThan(topScrollOrder);
        expect(env.win.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
        expect(env.topBtn.classList.contains('is-firing')).toBe(true);

        // initBackToTop 绑定的 document pointermove 事件处理器
        const pointerHandler = env.listeners.pointermove?.[0];
        expect(typeof pointerHandler).toBe('function');
        pointerHandler!({ clientX: 321, clientY: 654 });
        expect(env.topBtn.dataset.suppressHover).toBeUndefined();

        vi.mocked(cancelSmoothScroll).mockClear();
        const commentHandler = env.listeners.click?.[0]!;
        commentHandler({
            preventDefault: vi.fn(),
            target: { closest: (sel: string) => (sel === '[data-jump-comments]' ? env.commentBtn : null) }
        });
        expect(env.commentBtn.classList.contains('is-firing')).toBe(true);
        expect(cancelSmoothScroll).toHaveBeenCalledTimes(1);
        expect(vi.mocked(cancelSmoothScroll)).toHaveBeenLastCalledWith(true);

        // 无 #join-comments 锚点时不触发 programmatic 标记
        vi.mocked(cancelSmoothScroll).mockClear();
        (env.doc as any).getElementById = () => null;
        commentHandler({
            preventDefault: vi.fn(),
            target: { closest: (sel: string) => (sel === '[data-jump-comments]' ? env.commentBtn : null) }
        });
        expect(cancelSmoothScroll).not.toHaveBeenCalled();
    });
});
