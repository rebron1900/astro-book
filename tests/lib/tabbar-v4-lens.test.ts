import { existsSync, readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindLenses, bindTabLens, easeTabGlide, getTabBaseItems, supportsSvgBackdropFilter } from '../../src/lib/client/lens';

const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
const SAFARI_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const CRIOS_IOS =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.134 Mobile/15E148 Safari/604.1';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

function createTabEnv(options: { lite?: boolean; idle?: boolean; reducedMotion?: boolean; activeIndex?: number } = {}) {
    const activeIndex = options.idle ? -1 : (options.activeIndex ?? 0);
    const tabs = [
        { label: '首页', path: '/' },
        { label: '说说', path: '/timeline/memo/' },
        { label: '运动', path: '/activity/' },
        { label: '豆瓣', path: '/douban/' }
    ];
    const baseHtml =
        tabs
            .map(
                (t, i) =>
                    `<a class="bk-tab${i === activeIndex ? ' is-active' : ''}" data-nav="${t.path}" href="${t.path}"><span class="bk-tab-icon"></span><span class="bk-tab-label">${t.label}</span></a>`
            )
            .join('') +
        `<button type="button" class="bk-tab bk-tab-more${activeIndex === 4 ? ' is-active' : ''}" data-bk-more-open><span class="bk-tab-icon"></span><span class="bk-tab-label">更多</span></button>`;
    const cloneHtml =
        tabs.map((t) => `<div class="bk-lens-item"><span class="bk-tab-icon"></span><span class="bk-tab-label">${t.label}</span></div>`).join('') +
        `<div class="bk-lens-item"><span class="bk-tab-icon"></span><span class="bk-tab-label">更多</span></div>`;

    const htmlAttr = options.lite ? ' data-bk-lite="on"' : '';
    const navClass = options.idle ? 'bk-tabs is-idle' : 'bk-tabs';
    const { document, window } = parseHTML(
        `<!doctype html><html${htmlAttr}><body><nav class="${navClass}" data-bk-tabs data-bk-index="${activeIndex}" style="--bk-index:${Math.max(activeIndex, 0)};--bk-count:5"><div class="bk-tab-base">${baseHtml}</div><div class="bk-lens" aria-hidden="true"><div class="bk-lens-track">${cloneHtml}</div></div></nav></body></html>`
    );

    const nav = document.querySelector<HTMLElement>('[data-bk-tabs]') as unknown as HTMLElement;
    const lens = nav.querySelector<HTMLElement>('.bk-lens') as HTMLElement;
    const barLeft = 12;
    const barW = 366; // pad=4, 5 slots * 71.6px
    nav.getBoundingClientRect = () =>
        ({ left: barLeft, top: 760, right: barLeft + barW, bottom: 822, width: barW, height: 62, x: barLeft, y: 760, toJSON: () => ({}) }) as DOMRect;
    Object.defineProperty(nav, 'offsetWidth', { value: barW, configurable: true });
    Object.defineProperty(nav, 'hasPointerCapture', { value: () => false, configurable: true });
    Object.defineProperty(nav, 'setPointerCapture', { value: () => {}, configurable: true });
    Object.defineProperty(nav, 'releasePointerCapture', { value: () => {}, configurable: true });

    let nowMs = 1000;
    let rafId = 0;
    const rafQueue = new Map<number, FrameRequestCallback>();
    const fakePerf = { now: () => nowMs };

    window.matchMedia = ((q: string) => ({
        matches: Boolean(options.reducedMotion && q.includes('prefers-reduced-motion'))
    })) as unknown as typeof window.matchMedia;

    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    vi.stubGlobal('Element', (window as unknown as { Element: typeof Element }).Element);
    vi.stubGlobal('Node', (window as unknown as { Node: typeof Node }).Node);
    vi.stubGlobal('performance', fakePerf);
    vi.stubGlobal('CSS', { supports: () => true });
    vi.stubGlobal('navigator', { userAgent: SAFARI_IOS, maxTouchPoints: 5 });
    vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: '4px', transform: 'none', getPropertyValue: () => '' }));
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        rafId += 1;
        rafQueue.set(rafId, cb);
        return rafId;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
        rafQueue.delete(id);
    });

    const flushRaf = (dtMs: number) => {
        nowMs += dtMs;
        const batch = [...rafQueue.values()];
        rafQueue.clear();
        for (const cb of batch) cb(nowMs);
    };

    const pointerEvent = (type: string, target: EventTarget, clientX: number, clientY = 790) => {
        const ev = new window.Event(type, { bubbles: true, cancelable: true }) as Event & {
            isPrimary: boolean;
            button: number;
            pointerId: number;
            clientX: number;
            clientY: number;
            metaKey: boolean;
            ctrlKey: boolean;
            shiftKey: boolean;
            altKey: boolean;
        };
        ev.isPrimary = true;
        ev.button = 0;
        ev.pointerId = 1;
        ev.clientX = clientX;
        ev.clientY = clientY;
        ev.metaKey = false;
        ev.ctrlKey = false;
        ev.shiftKey = false;
        ev.altKey = false;
        target.dispatchEvent(ev);
        return ev;
    };

    const slotCenterX = (i: number) => barLeft + 4 + (i + 0.5) * ((barW - 8) / 5);

    return { document, window, nav, lens, flushRaf, pointerEvent, slotCenterX, barW };
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('v4 结构、红线与 WebGL2 彻底移除契约', () => {
    it('已删除 tabbar-webgl.ts / tabbar-webgl.test.ts / LICENSES/liquid-glass-MIT.txt，样式与代码零 WebGL 残留', () => {
        expect(existsSync('src/lib/client/tabbar-webgl.ts')).toBe(false);
        expect(existsSync('tests/lib/tabbar-webgl.test.ts')).toBe(false);
        expect(existsSync('LICENSES/liquid-glass-MIT.txt')).toBe(false);

        const tabbarAstro = readFileSync('src/components/layout/TabBar.astro', 'utf8');
        expect(tabbarAstro).toContain('transition:persist="bk-tabs"');
        expect(tabbarAstro).toContain('class="bk-tab-base"');
        expect(tabbarAstro).toContain('class="bk-lens"');
        expect(tabbarAstro).toContain('class="bk-lens-track"');
        expect(tabbarAstro).toContain('class="bk-lens-item"');
        expect(tabbarAstro).not.toContain('bk-glide');
        expect(tabbarAstro).not.toContain('<canvas');

        const tabScss = readFileSync('src/styles/_tabbar.scss', 'utf8');
        expect(tabScss).not.toContain('bk-tab-gl');
        expect(tabScss).not.toContain('is-gl-active');
        expect(tabScss).not.toContain('is-gl-lost');
        expect(tabScss).not.toContain('bk-glide');
        const tabScssNoComments = tabScss.replace(/\/\*[\s\S]*?\*\//g, '');
        expect(tabScssNoComments).not.toContain('.bk-tabs::after');
        expect(tabScss).toContain('mask-image: var(--bk-cut);');
        expect(tabScss).toContain("html:not([data-bk-lite='on']) .bk-tabs:is(.is-lifted, .is-dragging, .is-gliding) .bk-tab-base");
        expect(tabScss).toContain('blur(0.8px) saturate(1.9) brightness(1.06)');
        expect(tabScss).toContain('drop-shadow(-0.6px 0 0 rgb(56 189 248 / 0.32))');
        expect(tabScss).toContain("html[data-astro-transition]:not([data-bk-tab-switch='on'])");

        const drawerScss = readFileSync('src/styles/main/_drawer-responsive.scss', 'utf8');
        expect(drawerScss).toContain('.bk-tabs::before');
        expect(drawerScss).toContain('.bk-lens::before');

        const lensScss = readFileSync('src/styles/_lens.scss', 'utf8');
        expect(lensScss).toContain('.bk-btn:active svg');
        expect(lensScss).toContain('.bk-btn.is-lens-pressed svg');
        expect(lensScss).toContain('scale(1.18)');

        const christmas = readFileSync('src/styles/seasonal/_christmas.scss', 'utf8');
        expect(christmas).toContain('.bk-tabs::after');
        expect(christmas).toContain('.bk-pill,');

        const tocSrc = readFileSync('src/lib/client/toc.ts', 'utf8');
        expect(tocSrc).toMatch(/function teardown\(\)[\s\S]*?pendingThumbDefer\?\.\(\);[\s\S]*?pendingThumbDefer = null;/);
    });

    it('supportsSvgBackdropFilter：Chromium/Edge 放行，Safari/iOS/Firefox 拒绝', () => {
        vi.stubGlobal('CSS', { supports: () => true });
        expect(supportsSvgBackdropFilter(CHROME_WIN, 0)).toBe(true);
        expect(supportsSvgBackdropFilter(CHROME_ANDROID, 5)).toBe(true);
        expect(supportsSvgBackdropFilter(`${CHROME_WIN} Edg/131.0.0.0`, 0)).toBe(true);
        expect(supportsSvgBackdropFilter(SAFARI_MAC, 0)).toBe(false);
        expect(supportsSvgBackdropFilter(SAFARI_IOS, 5)).toBe(false);
        expect(supportsSvgBackdropFilter(CRIOS_IOS, 5)).toBe(false);
        expect(supportsSvgBackdropFilter(FIREFOX, 0)).toBe(false);
        expect(supportsSvgBackdropFilter(SAFARI_MAC, 5)).toBe(false);
    });

    it('easeTabGlide（cubic-bezier(0.22, 1, 0.36, 1)）严格单调、0 过冲、0 回拉', () => {
        let prev = 0;
        for (let i = 0; i <= 50; i += 1) {
            const val = easeTabGlide(i / 50);
            expect(val).toBeGreaterThanOrEqual(prev - 1e-9);
            expect(val).toBeLessThanOrEqual(1);
            prev = val;
        }
        expect(easeTabGlide(0)).toBe(0);
        expect(easeTabGlide(1)).toBe(1);
    });

    it('getTabBaseItems 只返回 .bk-tab-base > .bk-tab 的 5 个真实项，忽略克隆行', () => {
        const env = createTabEnv();
        const items = getTabBaseItems(env.nav);
        expect(items).toHaveLength(5);
        expect(items.every((el) => el.closest('.bk-tab-base') !== null)).toBe(true);
    });

    it('顶栏圆按钮按压只写 class 与 CSS 变量，松手彻底清理残留行内 backdrop-filter', () => {
        const { document, window } = parseHTML('<!doctype html><html><body><label class="bk-btn" id="btn">menu</label></body></html>');
        const button = document.getElementById('btn') as unknown as HTMLElement;
        button.getBoundingClientRect = () => ({ width: 44, height: 44, left: 10, top: 10, right: 54, bottom: 54, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
        button.style.setProperty('--bk-bend', 'url("#stale")');
        button.style.setProperty('backdrop-filter', 'url("#stale")');
        button.style.setProperty('-webkit-backdrop-filter', 'url("#stale")');

        vi.stubGlobal('document', document);
        vi.stubGlobal('window', window);
        vi.stubGlobal('CSS', { supports: () => true });
        vi.stubGlobal('navigator', { userAgent: SAFARI_IOS, maxTouchPoints: 5 });

        const stop = bindLenses();
        const down = new window.Event('pointerdown', { bubbles: true }) as Event & { isPrimary: boolean; button: number; clientX: number; clientY: number };
        down.isPrimary = true;
        down.button = 0;
        down.clientX = 32;
        down.clientY = 32;
        button.dispatchEvent(down);
        expect(button.classList.contains('is-lens-pressed')).toBe(true);
        expect(button.style.getPropertyValue('backdrop-filter')).toBe('url("#stale")');

        button.dispatchEvent(new window.Event('pointerup', { bubbles: true }));
        expect(button.classList.contains('is-lens-pressed')).toBe(false);
        expect(button.style.getPropertyValue('--bk-bend') || '').toBe('');
        expect(button.style.getPropertyValue('backdrop-filter') || '').toBe('');
        expect(button.style.getPropertyValue('-webkit-backdrop-filter') || '').toBe('');
        stop();
    });
});

describe('v4 双层映射放大透镜交互与降级回归', () => {
    it('静止测量写入 --bar-w / --lens-w / --lens-x / --lens-mag=1 并标记 is-lens-ready', () => {
        const env = createTabEnv({ activeIndex: 0 });
        const ctrl = bindTabLens(env.nav);
        const slotW = (env.barW - 8) / 5;
        expect(env.nav.classList.contains('is-lens-ready')).toBe(true);
        expect(env.nav.style.getPropertyValue('--bar-w')).toBe(`${env.barW}px`);
        expect(Number.parseFloat(env.nav.style.getPropertyValue('--lens-w'))).toBeCloseTo(slotW, 2);
        expect(Number.parseFloat(env.nav.style.getPropertyValue('--lens-x'))).toBeCloseTo(4 + 0.5 * slotW, 2);
        expect(env.nav.style.getPropertyValue('--lens-mag')).toBe('1');
        ctrl.destroy();
    });

    it('glideTo 跨格滑行单调无过冲、无回拉；反向连点从当前实时 pos 顺滑转向', () => {
        const env = createTabEnv({ activeIndex: 0 });
        const ctrl = bindTabLens(env.nav);
        ctrl.glideTo(3);
        expect(env.nav.classList.contains('is-gliding')).toBe(true);

        const samples: number[] = [];
        for (let i = 0; i < 6; i += 1) {
            env.flushRaf(30);
            samples.push(Number.parseFloat(env.nav.dataset.lensPos ?? '0'));
        }
        for (let i = 1; i < samples.length; i += 1) {
            expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1]);
            expect(samples[i]).toBeLessThanOrEqual(3);
        }
        const mid = samples.at(-1)!;
        expect(mid).toBeGreaterThan(0.5);
        expect(mid).toBeLessThan(3);

        // 反向连点：从 mid 顺滑回落到 1，不先跳到 3 再回弹
        ctrl.glideTo(1);
        const reverseSamples: number[] = [];
        for (let i = 0; i < 20; i += 1) {
            env.flushRaf(25);
            reverseSamples.push(Number.parseFloat(env.nav.dataset.lensPos ?? '0'));
        }
        if (mid > 1) {
            for (let i = 1; i < reverseSamples.length; i += 1) {
                expect(reverseSamples[i]).toBeLessThanOrEqual(reverseSamples[i - 1] + 1e-6);
            }
        }
        expect(Number.parseFloat(env.nav.dataset.lensPos ?? '0')).toBeCloseTo(1, 3);
        expect(env.nav.classList.contains('is-gliding')).toBe(false);
        ctrl.destroy();
    });

    it('按住激活格抬起 1.24×（1.44× 宽）；拖动跨格实时更新 --lens-x，松手导航并收起放大', () => {
        const env = createTabEnv({ activeIndex: 0 });
        const items = getTabBaseItems(env.nav);
        const clicked: number[] = [];
        items.forEach((el, i) => el.addEventListener('click', (e) => {
            e.preventDefault();
            clicked.push(i);
        }));
        const ctrl = bindTabLens(env.nav);
        const slotW = (env.barW - 8) / 5;

        env.pointerEvent('pointerdown', items[0], env.slotCenterX(0));
        expect(env.nav.classList.contains('is-lifted')).toBe(true);
        expect(env.nav.style.getPropertyValue('--lens-mag')).toBe('1.24');
        expect(Number.parseFloat(env.nav.style.getPropertyValue('--lens-w'))).toBeCloseTo(slotW * 1.44, 2);

        // 拖到第 2 格附近（中间跨格 pos≈1.18 → 放大态保留）
        env.pointerEvent('pointermove', env.window, env.slotCenterX(1) + slotW * 0.18);
        expect(env.nav.classList.contains('is-dragging')).toBe(true);
        expect(Number.parseFloat(env.nav.dataset.lensPos ?? '0')).toBeCloseTo(1.18, 2);

        // 继续拖到第 2 格中心并松手
        env.pointerEvent('pointermove', env.window, env.slotCenterX(2));
        env.pointerEvent('pointerup', env.window, env.slotCenterX(2));
        expect(env.nav.classList.contains('is-dragging')).toBe(false);
        expect(env.nav.classList.contains('is-lifted')).toBe(false);
        expect(env.nav.style.getPropertyValue('--lens-mag')).toBe('1');
        expect(clicked).toEqual([2]);
        ctrl.destroy();
    });

    it('文章页 .is-idle 态：按下不抬起多余胶囊，横向拖动显形抬起，松手未跳转后收回', () => {
        vi.useFakeTimers();
        const env = createTabEnv({ idle: true });
        const items = getTabBaseItems(env.nav);
        const ctrl = bindTabLens(env.nav);

        env.pointerEvent('pointerdown', items[0], env.slotCenterX(0));
        expect(env.nav.classList.contains('is-idle')).toBe(true);
        expect(env.nav.classList.contains('is-lifted')).toBe(false);

        vi.advanceTimersByTime(150);
        expect(env.nav.classList.contains('is-lifted')).toBe(true);
        expect(env.nav.style.getPropertyValue('--lens-mag')).toBe('1.24');

        env.pointerEvent('pointerup', env.window, env.slotCenterX(0));
        expect(env.nav.classList.contains('is-lifted')).toBe(false);
        expect(env.nav.style.getPropertyValue('--lens-mag')).toBe('1');
        ctrl.destroy();
    });

    it('P2-1：data-bk-lite="on" 起拖取消运行中非 CSSTransition Web Animation，不误杀 CSSTransition', () => {
        const env = createTabEnv({ lite: true, activeIndex: 0 });
        const items = getTabBaseItems(env.nav);
        let waapiAlive = true;
        const waapiCancel = vi.fn(() => {
            waapiAlive = false;
        });
        const cssTransitionCancel = vi.fn();
        Object.defineProperty(env.lens, 'getAnimations', {
            configurable: true,
            value: () => [
                ...(waapiAlive ? [{ cancel: waapiCancel }] : []),
                { transitionProperty: 'transform', cancel: cssTransitionCancel }
            ]
        });

        const ctrl = bindTabLens(env.nav);
        env.pointerEvent('pointerdown', items[0], env.slotCenterX(0));
        env.pointerEvent('pointermove', env.window, env.slotCenterX(0) + 80);

        expect(waapiCancel).toHaveBeenCalledTimes(1);
        expect(cssTransitionCancel).not.toHaveBeenCalled();
        expect(env.nav.classList.contains('is-dragging')).toBe(true);
        expect(env.nav.style.getPropertyValue('--lens-mag')).toBe('1');
        expect(Number.parseFloat(env.nav.style.getPropertyValue('--bk-drag'))).toBeCloseTo(80, 4);
        ctrl.destroy();
    });

    it('P2：长按非激活格后直上/移出锚点矩形松手取消，立即回弹至原激活格且不留错位', () => {
        vi.useFakeTimers();
        const env = createTabEnv({ activeIndex: 0 });
        const items = getTabBaseItems(env.nav);
        const slotW = (env.barW - 8) / 5;
        items[1].getBoundingClientRect = () =>
            ({
                left: 12 + 4 + slotW,
                top: 764,
                right: 12 + 4 + slotW * 2,
                bottom: 818,
                width: slotW,
                height: 54,
                x: 12 + 4 + slotW,
                y: 764,
                toJSON: () => ({})
            }) as DOMRect;

        const ctrl = bindTabLens(env.nav);
        env.pointerEvent('pointerdown', items[1], env.slotCenterX(1), 790);
        vi.advanceTimersByTime(150);
        expect(env.nav.classList.contains('is-lifted')).toBe(true);
        expect(Number.parseFloat(env.nav.dataset.lensPos ?? '0')).toBeCloseTo(1, 3);

        // 情形 1：直上滑出底栏（dx=0, dy=-120px, outside=true）
        env.pointerEvent('pointermove', env.window, env.slotCenterX(1), 670);
        env.pointerEvent('pointerup', env.window, env.slotCenterX(1), 670);
        expect(env.nav.classList.contains('is-lifted')).toBe(false);
        expect(env.nav.classList.contains('is-gliding')).toBe(true);
        for (let i = 0; i < 20; i += 1) env.flushRaf(30);
        expect(Number.parseFloat(env.nav.dataset.lensPos ?? '1')).toBeCloseTo(0, 3);
        expect(env.nav.classList.contains('is-gliding')).toBe(false);

        // 情形 2：仅移出锚点顶部（top=764 -> clientY=750，仍在 box.top-28=732 内但超出 anchor）
        env.pointerEvent('pointerdown', items[1], env.slotCenterX(1), 790);
        vi.advanceTimersByTime(150);
        expect(Number.parseFloat(env.nav.dataset.lensPos ?? '0')).toBeCloseTo(1, 3);
        env.pointerEvent('pointermove', env.window, env.slotCenterX(1), 750);
        env.pointerEvent('pointerup', env.window, env.slotCenterX(1), 750);
        expect(env.nav.classList.contains('is-gliding')).toBe(true);
        for (let i = 0; i < 20; i += 1) env.flushRaf(30);
        expect(Number.parseFloat(env.nav.dataset.lensPos ?? '1')).toBeCloseTo(0, 3);

        // 情形 3：仍在锚点内松手不强行回弹（允许原生 click 跳转）
        env.pointerEvent('pointerdown', items[1], env.slotCenterX(1), 790);
        vi.advanceTimersByTime(150);
        env.pointerEvent('pointerup', env.window, env.slotCenterX(1), 790);
        expect(env.nav.classList.contains('is-gliding')).toBe(false);
        expect(Number.parseFloat(env.nav.dataset.lensPos ?? '0')).toBeCloseTo(1, 3);
        ctrl.destroy();
    });

    it('P2-lite：data-bk-lite="on" 长按/移出取消时写回 --bk-index', () => {
        const env = createTabEnv({ lite: true, activeIndex: 0 });
        const items = getTabBaseItems(env.nav);
        const ctrl = bindTabLens(env.nav);
        env.nav.style.setProperty('--bk-index', '1');
        env.pointerEvent('pointerdown', items[1], env.slotCenterX(1), 790);
        env.pointerEvent('pointerup', env.window, env.slotCenterX(1), 670);
        expect(env.nav.style.getPropertyValue('--bk-index')).toBe('0');
        ctrl.destroy();
    });

    it('P3-2：拖至「更多」先武装抑制再派发合成点击——合成点击放行，紧随其后的二次点击被拦截', () => {
        const env = createTabEnv({ activeIndex: 0 });
        const items = getTabBaseItems(env.nav);
        const moreBtn = items[4];
        const clicks: string[] = [];
        moreBtn.addEventListener('click', () => {
            clicks.push('more-click');
        });
        const base = env.nav.querySelector('.bk-tab-base') as HTMLElement;
        base.addEventListener('click', () => {
            clicks.push('base-bubble');
        });

        const ctrl = bindTabLens(env.nav);
        env.pointerEvent('pointerdown', items[0], env.slotCenterX(0));
        env.pointerEvent('pointermove', env.window, env.slotCenterX(4));
        env.pointerEvent('pointerup', env.window, env.slotCenterX(4));

        // 合成点击已成功触发一次
        expect(clicks).toEqual(['more-click', 'base-bubble']);

        // 模拟紧随 pointerup 到达的原生 click（落在 .bk-tab-base 或按钮上）
        // 注：linkedom 不严格阻断子元素 bubble，故 spy stopPropagation 并校验 defaultPrevented（真实浏览器已由 CDP 实测）
        const nativeClick = new env.window.Event('click', { bubbles: true, cancelable: true });
        const stopSpy = vi.spyOn(nativeClick, 'stopPropagation');
        base.dispatchEvent(nativeClick);
        expect(nativeClick.defaultPrevented).toBe(true);
        expect(stopSpy).toHaveBeenCalledTimes(1);

        // 抑制已被消费，后续正常点击放行
        const nextClick = new env.window.Event('click', { bubbles: true, cancelable: true });
        moreBtn.dispatchEvent(nextClick);
        expect(nextClick.defaultPrevented).toBe(false);
        expect(clicks.filter((c) => c === 'more-click')).toHaveLength(2);
        ctrl.destroy();
    });
});
