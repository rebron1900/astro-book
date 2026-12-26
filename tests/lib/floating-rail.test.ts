import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import initBackToTop, { syncFloatingRailPosition, syncFloatingRailState } from '../../src/lib/client/back-to-top';

function makeBtn(attrs: Record<string, string> = {}) {
    const attrMap = new Map<string, string>(Object.entries(attrs));
    const classSet = new Set<string>();
    const ringFg = { style: { strokeDashoffset: '' } };
    return {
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
        ringFg
    };
}

function setupDom(options: {
    hasToc?: boolean;
    tocLeft?: number;
    tocRight?: number;
    tocDisplay?: string;
    tocWidth?: number;
    treeRect?: { left: number; right: number; top: number; bottom: number; width: number; height: number } | null;
    treeDisplay?: string;
    hasComments?: boolean;
    scrollY?: number;
    scrollHeight?: number;
    innerWidth?: number;
    innerHeight?: number;
}) {
    const topBtn = makeBtn();
    const commentBtn = makeBtn();
    const cssVars = new Map<string, string>();
    const rail = {
        dataset: { mode: 'edge', empty: 'true' } as Record<string, string>,
        style: {
            left: '',
            setProperty: (k: string, v: string) => cssVars.set(k, v),
            removeProperty: (k: string) => cssVars.delete(k),
            getPropertyValue: (k: string) => cssVars.get(k) ?? ''
        },
        querySelector: (sel: string) => {
            if (sel === '[data-scroll-to-top]') return topBtn;
            if (sel === '[data-jump-comments]') return commentBtn;
            return null;
        }
    };
    const tocWidth = options.tocWidth ?? 256;
    const tocLeft = options.tocLeft ?? 1024;
    const tocRight = options.tocRight ?? tocLeft + tocWidth;
    const toc = options.hasToc
        ? {
              offsetWidth: tocWidth,
              classList: { contains: () => false },
              getBoundingClientRect: () => ({ left: tocLeft, right: tocRight })
          }
        : null;
    const tree = options.treeRect
        ? {
              getBoundingClientRect: () => options.treeRect!
          }
        : null;
    const pageEl = { offsetWidth: 720 };
    const commentAnchor = options.hasComments ? { scrollIntoView: vi.fn() } : null;

    const listeners: Record<string, Array<(e: any) => void>> = {};
    const doc = {
        documentElement: {
            clientWidth: options.innerWidth ?? 1440,
            scrollTop: options.scrollY ?? 0,
            scrollHeight: options.scrollHeight ?? 2400
        },
        body: { scrollTop: 0 },
        querySelector: (sel: string) => {
            if (sel === '[data-floating-rail]') return rail;
            if (sel === '.book-toc') return toc;
            if (sel === '.book-page') return pageEl;
            if (sel === '.sx-tree') return tree;
            return null;
        },
        getElementById: (id: string) => (id === 'join-comments' ? commentAnchor : null),
        addEventListener: (type: string, cb: (e: any) => void) => {
            (listeners[type] ||= []).push(cb);
        }
    };
    const win = {
        scrollY: options.scrollY ?? 0,
        innerWidth: options.innerWidth ?? 1440,
        innerHeight: options.innerHeight ?? 900,
        scrollTo: vi.fn(),
        getComputedStyle: (el: any) => {
            if (el === tree) return { display: options.treeDisplay ?? 'block', visibility: 'visible' };
            return { display: options.tocDisplay ?? 'block', visibility: 'visible' };
        },
        addEventListener: vi.fn(),
        setTimeout: vi.fn(() => 1)
    };

    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', win);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
    });

    return { rail, topBtn, commentBtn, commentAnchor, win, listeners };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('全局竖排圆形悬浮工具栏（FloatingRail）', () => {
    it('样式与结构锁死 28px 独立正圆按钮、右侧栏外侧与全宽/移动断点规则', () => {
        const astro = readFileSync('src/components/layout/FloatingRail.astro', 'utf8');
        const scss = readFileSync('src/styles/blocks/_floating-rail.scss', 'utf8');
        const layout = readFileSync('src/layouts/BaseLayout.astro', 'utf8');
        const printScss = readFileSync('src/styles/_print.scss', 'utf8');

        expect(layout).toContain('<FloatingRail />');
        expect(astro).toContain('data-floating-rail');
        expect(astro).toContain('data-scroll-to-top');
        expect(astro).toContain('data-jump-comments');
        expect(astro).toContain('frail-ring-fg');

        expect(scss).toContain('--frail-size: 28px');
        expect(scss).toContain("--frail-gap: 8px");
        expect(scss).toContain("border-radius: 50%");
        expect(scss).toContain('inset-block-end: 2.25rem;');
        expect(scss).toContain('inset-block-end: calc(var(--bk-tab-space, 0px) + 0.75rem);');
        expect(scss).not.toContain('--frail-bottom');
        expect(scss).toContain(".floating-rail[data-mode='outside']");
        expect(scss).not.toContain(".floating-rail[data-mode='seam']");
        expect(scss).toContain(".floating-rail[data-mode='edge']");
        expect(scss).toContain('max-width: $mobile-breakpoint');
        expect(scss).toContain('--bk-tab-space');
        expect(scss).toContain('prefers-reduced-motion: reduce');
        expect(printScss).toContain('.floating-rail');
    });

    it('三栏宽屏停靠 .book-toc 右侧外沿 +16px；窄桌面/全宽/无侧栏切至视口右侧边距模式', () => {
        // 1440px 视口，.book-toc 右缘 1360px -> 外侧 1376px，距右缘还有 36px 足够放下 28px 按钮
        const wideThreeCol = setupDom({ hasToc: true, tocRight: 1360.4, innerWidth: 1440 });
        syncFloatingRailPosition();
        expect(wideThreeCol.rail.dataset.mode).toBe('outside');
        expect(wideThreeCol.rail.style.left).toBe('1376px');

        // 1280px 窄桌面，.book-toc 贴近视口右缘 -> 回退 edge 模式，不超出视口
        const tightThreeCol = setupDom({ hasToc: true, tocRight: 1280, innerWidth: 1280 });
        syncFloatingRailPosition();
        expect(tightThreeCol.rail.dataset.mode).toBe('edge');
        expect(tightThreeCol.rail.style.left).toBe('');

        const fullWidth = setupDom({ hasToc: false });
        syncFloatingRailPosition();
        expect(fullWidth.rail.dataset.mode).toBe('edge');
        expect(fullWidth.rail.style.left).toBe('');

        const hiddenToc = setupDom({ hasToc: true, tocDisplay: 'none', tocWidth: 0 });
        syncFloatingRailPosition();
        expect(hiddenToc.rail.dataset.mode).toBe('edge');
        expect(hiddenToc.rail.style.left).toBe('');
    });

    it('存在圣诞树（.sx-tree）时不改写悬浮工具栏坐标，仅通过 z-index 覆盖在圣诞树之上', () => {
        const plainDesktop = setupDom({
            hasToc: true,
            tocRight: 1360,
            innerWidth: 1440,
            innerHeight: 900,
            treeRect: null
        });
        syncFloatingRailPosition();

        const christmasDesktop = setupDom({
            hasToc: true,
            tocRight: 1360,
            innerWidth: 1440,
            innerHeight: 900,
            treeRect: { left: 1285, right: 1423, top: 712, bottom: 891, width: 138, height: 179 }
        });
        syncFloatingRailPosition();

        expect(christmasDesktop.rail.dataset.mode).toBe(plainDesktop.rail.dataset.mode);
        expect(christmasDesktop.rail.style.left).toBe(plainDesktop.rail.style.left);
        expect(christmasDesktop.rail.style.getPropertyValue('--frail-bottom')).toBe('');

        const christmasMobile = setupDom({
            hasToc: false,
            innerWidth: 375,
            innerHeight: 812,
            treeRect: { left: 279, right: 355, top: 640, bottom: 738, width: 76, height: 98 }
        });
        syncFloatingRailPosition();

        expect(christmasMobile.rail.dataset.mode).toBe('edge');
        expect(christmasMobile.rail.style.left).toBe('');
        expect(christmasMobile.rail.style.getPropertyValue('--frail-bottom')).toBe('');

        // 校验 .floating-rail 层级高于桌面与移动端 .sx-tree，且 .sx-tree 不拦截点击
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
        // 无评论页、未滚动：整组隐藏
        const homeTop = setupDom({ hasComments: false, scrollY: 0 });
        syncFloatingRailState();
        expect(homeTop.commentBtn.hidden).toBe(true);
        expect(homeTop.topBtn.dataset.visible).toBe('false');
        expect(homeTop.topBtn.tabIndex).toBe(-1);
        expect(homeTop.rail.dataset.empty).toBe('true');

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

    it('点击 TOP 平滑回顶，点击评论平滑滚动到 #join-comments', () => {
        const env = setupDom({ hasToc: true, tocLeft: 980, hasComments: true, scrollY: 400 });
        initBackToTop();

        const clickHandler = env.listeners.click?.[0];
        expect(typeof clickHandler).toBe('function');

        clickHandler!({
            preventDefault: vi.fn(),
            target: { closest: (sel: string) => (sel === '[data-scroll-to-top]' ? env.topBtn : null) }
        });
        expect(env.win.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
        expect(env.topBtn.classList.contains('is-firing')).toBe(true);

        clickHandler!({
            preventDefault: vi.fn(),
            target: { closest: (sel: string) => (sel === '[data-jump-comments]' ? env.commentBtn : null) }
        });
        expect(env.commentAnchor!.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
        expect(env.commentBtn.classList.contains('is-firing')).toBe(true);
    });
});
