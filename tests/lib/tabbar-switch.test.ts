import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

type MockWindow = Window & {
    scrollY: number;
    scrollTo: (opts: { top?: number; left?: number; behavior?: ScrollBehavior }) => void;
};

function makeSessionStorage() {
    const data = new Map<string, string>();
    return {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, String(v)),
        removeItem: (k: string) => void data.delete(k),
        clear: () => data.clear(),
        get length() {
            return data.size;
        },
        key: (i: number) => [...data.keys()][i] ?? null,
        dump: () => Object.fromEntries(data)
    };
}

async function setupTabBar(initialPath = '/') {
    vi.resetModules();
    vi.useFakeTimers();

    const tabs = [
        { label: '首页', path: '/' },
        { label: 'Now', path: '/timeline/memo/' },
        { label: '运动', path: '/activity/' },
        { label: '书影音', path: '/douban/' }
    ];
    const tabsHtml = tabs
        .map(
            (t) =>
                `<a class="bk-tab" data-nav="${t.path}" href="${t.path}"><span class="bk-tab-label">${t.label}</span></a>`
        )
        .join('');
    const { document, window } = parseHTML(
        `<!doctype html><html data-bk-lite="on"><body><nav class="bk-tabs" data-bk-tabs data-bk-index="0"><div class="bk-tab-base">${tabsHtml}<button type="button" class="bk-tab bk-tab-more" data-bk-more-open>更多</button></div><div class="bk-lens" aria-hidden="true"><div class="bk-lens-track"></div></div></nav><button id="outside">外部</button></body></html>`
    );
    const nav = document.querySelector<HTMLElement>('[data-bk-tabs]') as unknown as HTMLElement;
    // 令 getClientRects 为空：canUseTabWebgl 与 scheduleTabPrefetch 直接走纯 DOM/不预取分支
    (nav as unknown as { getClientRects: () => DOMRect[] }).getClientRects = () => [];

    const origin = 'https://test.local';
    const initialUrl = new URL(initialPath, origin);
    const loc = { href: initialUrl.href, origin, pathname: initialUrl.pathname, hash: initialUrl.hash, search: initialUrl.search };
    let currentScrollY = 0;
    const scrollCalls: Array<{ top: number; left?: number; behavior?: ScrollBehavior }> = [];
    const storage = makeSessionStorage();

    Object.defineProperty(window, 'location', { value: loc, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    Object.defineProperty(window, 'scrollY', { get: () => currentScrollY, configurable: true });
    Object.defineProperty(window, 'sessionStorage', { value: storage, configurable: true });
    Object.defineProperty(window, 'scrollTo', {
        configurable: true,
        value: (opts: { top?: number; left?: number; behavior?: ScrollBehavior } | number, topArg?: number) => {
            const o = typeof opts === 'number' ? { left: opts, top: topArg ?? 0 } : opts;
            if (typeof o.top === 'number') currentScrollY = o.top;
            scrollCalls.push({ top: currentScrollY, left: o.left, behavior: o.behavior });
        }
    });
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    (window as unknown as { requestAnimationFrame: () => number }).requestAnimationFrame = () => 1;
    (window as unknown as { cancelAnimationFrame: () => void }).cancelAnimationFrame = () => {};
    (nav.style as CSSStyleDeclaration).setProperty('--bk-index', '0');

    vi.stubGlobal('window', window);
    vi.stubGlobal('document', document);
    vi.stubGlobal('Element', (window as unknown as { Element: typeof Element }).Element);
    vi.stubGlobal('Node', (window as unknown as { Node: typeof Node }).Node);
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('getComputedStyle', () => ({ display: 'block', getPropertyValue: () => '' }));
    vi.stubGlobal('CSS', { supports: () => false });
    vi.stubGlobal('navigator', { userAgent: CHROME_WIN, maxTouchPoints: 5 });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, headers: { get: () => 'text/html' }, text: async () => '' })));

    const { bindTabBar, isPrimaryTabPath } = await import('../../src/lib/client/tabbar');
    bindTabBar();

    const setPath = (path: string) => {
        const u = new URL(path, origin);
        loc.href = u.href;
        loc.pathname = u.pathname;
        loc.hash = u.hash;
        loc.search = u.search;
    };

    const clickLink = (index: number) => {
        const link = nav.querySelectorAll<HTMLAnchorElement>('.bk-tab')[index] as unknown as HTMLAnchorElement;
        const ev = new window.Event('click', { bubbles: true, cancelable: true }) as Event & {
            button: number;
            metaKey: boolean;
            ctrlKey: boolean;
            shiftKey: boolean;
            altKey: boolean;
        };
        ev.button = 0;
        ev.metaKey = false;
        ev.ctrlKey = false;
        ev.shiftKey = false;
        ev.altKey = false;
        // linkedom 的 closest/href 读取真实属性，这里补齐绝对 href 以便 new URL 解析一致
        Object.defineProperty(link, 'href', { value: `${origin}${link.getAttribute('href') ?? ''}`, configurable: true });
        link.dispatchEvent(ev);
        return ev;
    };

    const navEvent = (type: string, extra: Record<string, unknown> = {}) => {
        const ev = new window.Event(type, { bubbles: false, cancelable: type === 'astro:before-preparation' }) as Event;
        for (const [k, v] of Object.entries(extra)) Object.defineProperty(ev, k, { value: v, configurable: true, writable: true });
        document.dispatchEvent(ev);
        return ev as Event & Record<string, unknown>;
    };

    return {
        document,
        window: window as unknown as MockWindow,
        nav,
        storage,
        setPath,
        clickLink,
        navEvent,
        isPrimaryTabPath,
        scrollCalls,
        setScrollY: (y: number) => {
            currentScrollY = y;
        },
        getScrollY: () => currentScrollY
    };
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('方案 C：底栏单一状态源与立即起滑', () => {
    it('isPrimaryTabPath 只认 4 个常驻路径的归一化键，不吞二级频道页', async () => {
        const env = await setupTabBar('/');
        expect(env.isPrimaryTabPath('/')).toBe(true);
        expect(env.isPrimaryTabPath('/timeline/memo')).toBe(true);
        expect(env.isPrimaryTabPath('/timeline/memo/')).toBe(true);
        expect(env.isPrimaryTabPath('/timeline/reading/')).toBe(false);
        expect(env.isPrimaryTabPath('/posts/hello/')).toBe(false);
    });

    it('即使支持 View Transitions，点击也立刻写入 --bk-index/data-bk-index/aria-current，不扣留也不强切 transition:none', async () => {
        const env = await setupTabBar('/');
        (env.document as Document & { startViewTransition?: () => unknown }).startViewTransition = () => ({});

        const lens = env.nav.querySelector('.bk-lens') as HTMLElement;
        const ev = env.clickLink(1); // 点 Now

        expect(ev.defaultPrevented).toBe(false); // 非重按拦截，放行 ClientRouter
        expect(env.nav.style.getPropertyValue('--bk-index')).toBe('1');
        expect(env.nav.dataset.bkIndex).toBe('1');
        expect(env.nav.classList.contains('is-idle')).toBe(false);
        const items = env.nav.querySelectorAll('.bk-tab-base > .bk-tab');
        expect(items[1].classList.contains('is-active')).toBe(true);
        expect(items[1].getAttribute('aria-current')).toBe('page');
        expect(items[0].classList.contains('is-active')).toBe(false);
        expect(items[0].hasAttribute('aria-current')).toBe(false);
        expect(lens.style.transition || '').not.toBe('none');

        // after-swap 不再 instant 强切，位置保持为同一目标格
        env.setPath('/timeline/memo/');
        env.navEvent('astro:after-swap');
        expect(env.nav.style.getPropertyValue('--bk-index')).toBe('1');
        expect(lens.style.transition || '').not.toBe('none');
        expect(items[1].classList.contains('is-active')).toBe(true);
    });

    it('v4 彻底移除 WebGL2 底栏文件与引用，lens.ts 拖动松手不直接写 --bk-index / dataset.bkIndex', async () => {
        const { existsSync, readFileSync } = await import('node:fs');
        expect(existsSync('src/lib/client/tabbar-webgl.ts')).toBe(false);
        expect(existsSync('LICENSES/liquid-glass-MIT.txt')).toBe(false);
        const tabbarSrc = readFileSync('src/lib/client/tabbar.ts', 'utf8');
        expect(tabbarSrc).not.toContain('tabbar-webgl');
        expect(tabbarSrc).not.toContain('bindTabWebgl');
        expect(tabbarSrc).not.toContain('is-gl-active');
        const lensSrc = readFileSync('src/lib/client/lens.ts', 'utf8');
        expect(lensSrc).not.toContain('dataset.bkIndex =');
        expect(lensSrc).not.toContain("addEventListener('astro:before-preparation'");
    });
});

describe('方案 C：主 Tab 轻切页与再点回顶', () => {
    it('主 Tab ↔ 主 Tab（非 traverse）挂 data-bk-tab-switch 并在 before-swap 跳过 VT；after-swap 清理', async () => {
        const env = await setupTabBar('/');
        env.clickLink(1);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });
        expect(env.document.documentElement.dataset.bkTabSwitch).toBe('on');

        let skipped = false;
        env.navEvent('astro:before-swap', {
            viewTransition: {
                skipTransition: () => {
                    skipped = true;
                }
            }
        });
        expect(skipped).toBe(true);

        env.setPath('/timeline/memo/');
        env.navEvent('astro:after-swap');
        expect(env.document.documentElement.dataset.bkTabSwitch).toBeUndefined();
        expect(env.nav.dataset.bkIndex).toBe('1');
        expect(env.nav.querySelectorAll('.bk-tab')[1].classList.contains('is-active')).toBe(true);
    });

    it('主 Tab 轻切页 skipTransition 时给 viewTransition.ready 挂 catch，不向全局冒泡未捕获拒绝', async () => {
        const env = await setupTabBar('/');
        env.clickLink(1);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });

        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => unhandled.push(reason);
        process.on('unhandledRejection', onUnhandled);
        try {
            const ready = Promise.reject(new DOMException('Transition was skipped', 'AbortError'));
            env.navEvent('astro:before-swap', {
                viewTransition: { ready, skipTransition: () => {} }
            });
            await Promise.resolve();
            await Promise.resolve();
            vi.useRealTimers();
            await new Promise((resolve) => setTimeout(resolve, 30));
            expect(unhandled).toEqual([]);
        } finally {
            process.off('unhandledRejection', onUnhandled);
        }
    });

    it('非主 Tab 进出文章页或 popstate traverse 不触发轻切页；进文章正确进入 is-idle', async () => {
        const env = await setupTabBar('/');
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/2026/hello/'),
            navigationType: 'push',
            sourceElement: null
        });
        expect(env.document.documentElement.dataset.bkTabSwitch).toBeUndefined();
        let skipped = false;
        env.navEvent('astro:before-swap', {
            viewTransition: {
                skipTransition: () => {
                    skipped = true;
                }
            }
        });
        expect(skipped).toBe(false);

        env.setPath('/2026/hello/');
        env.navEvent('astro:after-swap');
        expect(env.nav.classList.contains('is-idle')).toBe(true);
        expect(env.nav.querySelectorAll('.is-active').length).toBe(0);

        // traverse（前进/后退）即使在主 Tab 之间也不走轻切 skip
        env.setPath('/timeline/memo/');
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/douban/'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'traverse',
            sourceElement: null
        });
        expect(env.document.documentElement.dataset.bkTabSwitch).toBeUndefined();
    });

    it('再点当前已激活主 Tab：scrollY>10 平滑回顶并拦截导航；顶部时不重载也不滚', async () => {
        const env = await setupTabBar('/timeline/memo/');
        env.setScrollY(600);
        const ev1 = env.clickLink(1);
        expect(ev1.defaultPrevented).toBe(true);
        expect(env.scrollCalls.at(-1)).toEqual({ top: 0, left: 0, behavior: 'smooth' });

        env.setScrollY(5);
        env.scrollCalls.length = 0;
        const ev2 = env.clickLink(1);
        expect(ev2.defaultPrevented).toBe(true);
        expect(env.scrollCalls.length).toBe(0);
    });

    it('带 ?query 的主 Tab 视图隔离：点底栏纯路径可干净清 query，query 目标不恢复干净路径记忆', async () => {
        // A：停在 /timeline/memo/?mjq=1 点 Now 纯路径链接，不被同路径回顶拦截，正常导航清掉 query
        const env = await setupTabBar('/timeline/memo/?mjq=1');
        env.setScrollY(500);
        const clickEv = env.clickLink(1);
        expect(clickEv.defaultPrevented).toBe(false);
        expect(env.scrollCalls.length).toBe(0);

        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/timeline/memo/?mjq=1'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });
        env.setPath('/timeline/memo/');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');

        // 在干净 Now 页种下记忆 400，再切去首页
        env.setScrollY(400);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/timeline/memo/'),
            to: new URL('https://test.local/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[0]
        });
        env.setPath('/');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');

        // B：带 ?mjq=2 进入 Now，不恢复干净键 400，也不二次跳动
        env.clickLink(1);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/?mjq=2'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });
        env.setPath('/timeline/memo/?mjq=2');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');
        expect(env.getScrollY()).toBe(0);
        await vi.advanceTimersByTimeAsync(200);
        expect(env.getScrollY()).toBe(0);

        // C：离开 query 视图（滚动 777）不污染干净路径已有的 400 记忆
        env.setScrollY(777);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/timeline/memo/?mjq=2'),
            to: new URL('https://test.local/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[0]
        });
        expect(JSON.parse(env.storage.dump()['bk-primary-tab-scroll'])['/timeline/memo']).toBe(400);
    });

    it('traverse 前进/后退不把旧页 scrollY 错写进 popstate 后新地址的滚动记忆键', async () => {
        const env = await setupTabBar('/');
        // 种下首页记忆 600，再进入 Now
        env.setScrollY(600);
        env.clickLink(1);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });
        env.setPath('/timeline/memo/');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');

        // Now 停 300 普通 push 回首页：种下 Now=300，首页恢复 600
        env.setScrollY(300);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/timeline/memo/'),
            to: new URL('https://test.local/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[0]
        });
        env.setPath('/');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');

        // 再进 Now（恢复 300），用户随后滚到 250，此时按浏览器 back
        env.clickLink(1);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });
        env.setPath('/timeline/memo/');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');
        env.setScrollY(250);

        // 浏览器 back：popstate 已把 location.pathname 改成 '/'，但 window.scrollY 仍是 Now 的 250
        env.setPath('/');
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/timeline/memo/'),
            to: new URL('https://test.local/'),
            navigationType: 'traverse',
            sourceElement: null
        });
        env.setScrollY(600); // 原生恢复
        env.navEvent('astro:after-swap');

        // forward 回 Now：location 已变成 '/timeline/memo/'，scrollY 仍是首页恢复后的 600
        env.setPath('/timeline/memo/');
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'traverse',
            sourceElement: null
        });
        env.setScrollY(250);
        env.navEvent('astro:after-swap');

        const persisted = JSON.parse(env.storage.dump()['bk-primary-tab-scroll']) as Record<string, number>;
        expect(persisted['/']).toBe(600);
        expect(persisted['/timeline/memo']).toBe(300);
    });
});

describe('方案 C：4 大主 Tab 独立滚动记忆与隔离规则', () => {
    it('首页 600 → 随记 400 → 回首页恢复 600 → 回随记恢复 400，再点首页回顶；sessionStorage 仅 4 主键', async () => {
        const env = await setupTabBar('/');
        const sourceHome = env.nav.querySelectorAll('.bk-tab')[0];

        // 首页滚到 600，切到随记
        env.setScrollY(600);
        env.clickLink(1);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });
        env.setPath('/timeline/memo/');
        env.setScrollY(0); // ClientRouter moveToLocation 清零
        env.navEvent('astro:after-swap');
        expect(env.getScrollY()).toBe(0); // 随记首次进入从顶部开始

        // 随记滚到 400，切回首页
        env.setScrollY(400);
        env.clickLink(0);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/timeline/memo/'),
            to: new URL('https://test.local/'),
            navigationType: 'push',
            sourceElement: sourceHome
        });
        env.setPath('/');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');
        expect(env.getScrollY()).toBe(600);

        // 首页再切到随记：恢复 400
        env.setScrollY(600);
        env.clickLink(1);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });
        env.setPath('/timeline/memo/');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');
        expect(env.getScrollY()).toBe(400);

        const persisted = JSON.parse(env.storage.dump()['bk-primary-tab-scroll']) as Record<string, number>;
        expect(Object.keys(persisted).sort()).toEqual(['/', '/timeline/memo']);
        for (const k of Object.keys(persisted)) expect(['/', '/timeline/memo', '/activity', '/douban']).toContain(k);
    });

    it('popstate traverse、带 #hash、非底栏来源跳转均不做自定义滚动恢复', async () => {
        const env = await setupTabBar('/');
        // 先种下首页记忆 600
        env.setScrollY(600);
        env.clickLink(1);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });
        env.setPath('/timeline/memo/');
        env.setScrollY(100);
        env.navEvent('astro:after-swap');

        // 1) traverse：保留原生恢复的 123 不被覆盖
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/timeline/memo/'),
            to: new URL('https://test.local/'),
            navigationType: 'traverse',
            sourceElement: null
        });
        env.setPath('/');
        env.setScrollY(123);
        env.navEvent('astro:after-swap');
        expect(env.getScrollY()).toBe(123);

        // 2) 底栏带来 hash 的导航不恢复
        env.setScrollY(50);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/#sec'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });
        env.setPath('/timeline/memo/#sec');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');
        expect(env.getScrollY()).toBe(0);

        // 3) 非底栏来源（例如正文普通链接 href="/"）不恢复主 Tab 记忆
        const articleLink = env.document.createElement('a') as unknown as HTMLAnchorElement;
        articleLink.setAttribute('href', '/');
        Object.defineProperty(articleLink, 'href', { value: 'https://test.local/', configurable: true });
        env.document.body.append(articleLink as unknown as Node);
        const WinEvent = (env.window as unknown as { Event: new (type: string, init?: EventInit) => Event }).Event;
        const clickEv = new WinEvent('click', { bubbles: true, cancelable: true }) as Event & { button: number };
        clickEv.button = 0;
        articleLink.dispatchEvent(clickEv);

        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/timeline/memo/#sec'),
            to: new URL('https://test.local/'),
            navigationType: 'push',
            sourceElement: articleLink
        });
        env.setPath('/');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');
        expect(env.getScrollY()).toBe(0);
    });

    it('恢复后短时防二次跳动对齐，但用户一旦主动滚动立即放手不抢夺', async () => {
        const env = await setupTabBar('/');
        env.setScrollY(600);
        env.clickLink(1);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/timeline/memo/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[1]
        });
        env.setPath('/timeline/memo/');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/timeline/memo/'),
            to: new URL('https://test.local/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[0]
        });
        env.setPath('/');
        env.setScrollY(0);
        env.navEvent('astro:after-swap');
        expect(env.getScrollY()).toBe(600);

        // 模拟异步图片加载后浏览器布局高度变化挤偏到 540：60ms 检查会拉回 600
        env.setScrollY(540);
        await vi.advanceTimersByTimeAsync(70);
        expect(env.getScrollY()).toBe(600);

        // 用户主动 wheel 后再改位置：绝不再拉回
        const WinEvent = (env.window as unknown as { Event: new (type: string) => Event }).Event;
        env.window.dispatchEvent(new WinEvent('wheel'));
        env.setScrollY(720);
        await vi.advanceTimersByTimeAsync(300);
        expect(env.getScrollY()).toBe(720);
    });

    it('降级模式 after-swap 后接续 .bk-lens 位移动画并保留 data-bk-lite，超时兜底清理轻切页属性', async () => {
        const env = await setupTabBar('/');
        const glide = env.nav.querySelector<HTMLElement>('.bk-lens') as HTMLElement;
        vi.stubGlobal('getComputedStyle', () => ({ display: 'block', transform: 'matrix(1, 0, 0, 1, 0, 0)', getPropertyValue: () => '' }));
        glide.getBoundingClientRect = () =>
            ({ width: 72, height: 54, left: 4, top: 704, right: 76, bottom: 758, x: 4, y: 704, toJSON: () => ({}) }) as DOMRect;
        const animateCalls: Array<{ frames: Keyframe[]; opts: KeyframeAnimationOptions }> = [];
        Object.defineProperty(glide, 'animate', {
            configurable: true,
            value: (frames: Keyframe[], opts: KeyframeAnimationOptions) => {
                animateCalls.push({ frames, opts });
                return { cancel: () => {}, addEventListener: () => {} };
            }
        });

        env.clickLink(3);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/douban/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[3]
        });
        expect(env.document.documentElement.dataset.bkTabSwitch).toBe('on');

        const newDoc = parseHTML('<!doctype html><html><body></body></html>').document;
        env.navEvent('astro:before-swap', { newDocument: newDoc });
        expect(newDoc.documentElement.dataset.bkLite).toBe('on');

        env.setPath('/douban/');
        env.navEvent('astro:after-swap');
        expect(animateCalls.length).toBe(1);
        expect(animateCalls[0].frames).toEqual([
            { transform: 'translate3d(0px, 0, 0)' },
            { transform: 'translate3d(216px, 0, 0)' }
        ]);
        expect(animateCalls[0].opts.easing).toBe('cubic-bezier(0.22, 1, 0.36, 1)');

        // 模拟导航开始后永远未触发 swap/page-load：OPTIMISTIC_RESET_MS 超时兜底清理 data-bk-tab-switch
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/douban/'),
            to: new URL('https://test.local/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[0]
        });
        expect(env.document.documentElement.dataset.bkTabSwitch).toBe('on');
        await vi.advanceTimersByTimeAsync(6100);
        expect(env.document.documentElement.dataset.bkTabSwitch).toBeUndefined();
    });

    it('P2-2：降级模式 Web Animation 运行中反向连点从当前 tx 顺滑续滑，cancel 事件清理引用', async () => {
        const env = await setupTabBar('/');
        const glide = env.nav.querySelector<HTMLElement>('.bk-lens') as HTMLElement;
        let currentTx = 0;
        vi.stubGlobal('getComputedStyle', () => ({
            display: 'block',
            transform: `matrix(1, 0, 0, 1, ${currentTx}, 0)`,
            getPropertyValue: () => ''
        }));
        glide.getBoundingClientRect = () =>
            ({ width: 72, height: 54, left: 4, top: 704, right: 76, bottom: 758, x: 4, y: 704, toJSON: () => ({}) }) as DOMRect;
        const animRecords: Array<{
            frames: Keyframe[];
            cancelled: boolean;
            listeners: Map<string, Array<() => void>>;
        }> = [];
        Object.defineProperty(glide, 'animate', {
            configurable: true,
            value: (frames: Keyframe[]) => {
                const listeners = new Map<string, Array<() => void>>();
                const rec = { frames, cancelled: false, listeners };
                animRecords.push(rec);
                return {
                    cancel: () => {
                        rec.cancelled = true;
                        for (const cb of listeners.get('cancel') ?? []) cb();
                    },
                    addEventListener: (type: string, cb: () => void) => {
                        const list = listeners.get(type) ?? [];
                        list.push(cb);
                        listeners.set(type, list);
                    }
                };
            }
        });

        // 第 1 次点击切到第 3 格（216px），after-swap 起 Web Animation
        env.clickLink(3);
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/douban/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab')[3]
        });
        env.navEvent('astro:before-swap', { newDocument: parseHTML('<!doctype html><html><body></body></html>').document });
        env.setPath('/douban/');
        env.navEvent('astro:after-swap');
        expect(animRecords).toHaveLength(1);

        // 滑到一半（tx=120px）反向连点第 1 格（72px）：先取消旧动画，再从 120px 顺滑过渡到 72px
        currentTx = 120;
        env.clickLink(1);
        expect(animRecords[0].cancelled).toBe(true);
        expect(animRecords).toHaveLength(2);
        expect(animRecords[1].frames).toEqual([
            { transform: 'translate3d(120px, 0, 0)' },
            { transform: 'translate3d(72px, 0, 0)' }
        ]);

        // 外部 cancel 清理 activeGlideAnim 后，下一次切换不会再读旧动画续滑
        for (const cb of animRecords[1].listeners.get('cancel') ?? []) cb();
        currentTx = 90;
        env.clickLink(0);
        expect(animRecords).toHaveLength(2);
    });

    it('B：astro:before-preparation 命中主 Tab 内存缓存直接解析 newDocument；?query 与 traverse 不命中缓存', async () => {
        const env = await setupTabBar('/');
        const { setCachedPrimaryHtml, resetPrefetchCache } = await import('../../src/lib/client/tabbar-prefetch');
        const { parseHTML } = await import('linkedom');
        class FakeDOMParser {
            parseFromString(html: string) {
                return parseHTML(html).document;
            }
        }
        vi.stubGlobal('DOMParser', FakeDOMParser);
        resetPrefetchCache();
        setCachedPrimaryHtml(
            '/activity/',
            '<!doctype html><html><head><meta name="astro-view-transitions-enabled" content="true"></head><body><main>cached-activity</main></body></html>'
        );

        let networkLoaderCalls = 0;
        const makePrep = (to: string, navigationType = 'push') => {
            const dispatched = env.navEvent('astro:before-preparation', {
                from: new URL('https://test.local/'),
                to: new URL(to),
                navigationType,
                sourceElement: env.nav.querySelectorAll('.bk-tab')[2],
                newDocument: undefined as Document | undefined,
                loader: async () => {
                    networkLoaderCalls += 1;
                }
            }) as unknown as Event & { loader: () => Promise<void>; newDocument?: Document };
            return dispatched;
        };

        // 1) 干净主 Tab push 命中缓存，不调用原网络 loader
        const hitEv = makePrep('https://test.local/activity/');
        await hitEv.loader();
        expect(networkLoaderCalls).toBe(0);
        expect(hitEv.newDocument?.querySelector('main')?.textContent).toBe('cached-activity');

        // 2) 带 ?query 不命中缓存，回落原 loader
        const queryEv = makePrep('https://test.local/activity/?sport=run');
        await queryEv.loader();
        expect(networkLoaderCalls).toBe(1);

        // 3) traverse 不命中缓存，回落原 loader
        const traverseEv = makePrep('https://test.local/activity/', 'traverse');
        await traverseEv.loader();
        expect(networkLoaderCalls).toBe(2);
    });

    it('v4 回归：click 起滑后紧跟 astro:before-preparation 与 astro:after-swap 不会 snap 打断滑行', async () => {
        const env = await setupTabBar('/');
        env.document.documentElement.dataset.bkLite = 'off';
        const { getTabLensController } = await import('../../src/lib/client/lens');
        const ctrl = getTabLensController();
        expect(ctrl).not.toBeNull();
        const glideSpy = vi.spyOn(ctrl!, 'glideTo');

        // 1) 点击第 3 格 -> 立即以 snap:false 起滑
        env.clickLink(3);
        expect(glideSpy).toHaveBeenCalledTimes(1);
        expect(glideSpy).toHaveBeenLastCalledWith(3, { snap: false });

        // 2) 同帧紧跟 before-preparation -> 不得再调 snap:true 打断滑行
        env.navEvent('astro:before-preparation', {
            from: new URL('https://test.local/'),
            to: new URL('https://test.local/douban/'),
            navigationType: 'push',
            sourceElement: env.nav.querySelectorAll('.bk-tab-base > .bk-tab')[3]
        });
        expect(glideSpy).toHaveBeenCalledTimes(1);

        // 3) after-swap 到达 -> 不得打断滑行
        env.setPath('/douban/');
        env.navEvent('astro:after-swap');
        expect(glideSpy).toHaveBeenCalledTimes(1);

        // 4) 切进文章页再回到主 Tab（enteringFromIdle）-> snap:true 直接落位
        env.setPath('/2026/hello/');
        env.navEvent('astro:after-swap');
        env.setPath('/timeline/memo/');
        env.navEvent('astro:after-swap');
        expect(glideSpy).toHaveBeenLastCalledWith(1, { snap: true });
    });
});
