import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindLenses, supportsSvgBackdropFilter } from '../../src/lib/client/lens';
import {
    FROSTED,
    TAB_BAR,
    TAB_LENS_FRAG,
    TAB_LENS_VERT,
    canUseTabWebgl,
    posFromClientX,
    restPillColor,
    softEdge,
    springFromHang,
    stepSpring
} from '../../src/lib/client/tabbar-webgl';

const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
const SAFARI_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const CRIOS_IOS =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.134 Mobile/15E148 Safari/604.1';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('lens.ts 的 SVG backdrop-filter 能力分级', () => {
    it('Chromium / Edge 桌面与安卓放行；Safari、iOS 全内核、Firefox 一律拒绝', () => {
        vi.stubGlobal('CSS', { supports: () => true });
        expect(supportsSvgBackdropFilter(CHROME_WIN, 0)).toBe(true);
        expect(supportsSvgBackdropFilter(CHROME_ANDROID, 5)).toBe(true);
        expect(supportsSvgBackdropFilter(`${CHROME_WIN} Edg/131.0.0.0`, 0)).toBe(true);

        expect(supportsSvgBackdropFilter(SAFARI_MAC, 0)).toBe(false);
        expect(supportsSvgBackdropFilter(SAFARI_IOS, 5)).toBe(false);
        expect(supportsSvgBackdropFilter(CRIOS_IOS, 5)).toBe(false);
        expect(supportsSvgBackdropFilter(FIREFOX, 0)).toBe(false);
        // iPadOS 桌面模式伪装 Macintosh + 多点触控
        expect(supportsSvgBackdropFilter(SAFARI_MAC, 5)).toBe(false);
    });

    it('浏览器不支持 backdrop-filter 或 url() 引用时直接拒绝', () => {
        vi.stubGlobal('CSS', { supports: (prop: string, val: string) => !(prop === 'backdrop-filter' && val.includes('url(')) });
        expect(supportsSvgBackdropFilter(CHROME_WIN, 0)).toBe(false);
    });

    it('按压按钮只走 class 与 CSS 变量，松手彻底清理行内 backdrop-filter 与 --bk-bend 残留', () => {
        const { document, window } = parseHTML('<!doctype html><html><body><label class="bk-btn" id="btn">menu</label></body></html>');
        const button = document.getElementById('btn') as unknown as HTMLElement;
        button.getBoundingClientRect = () => ({ width: 44, height: 44, left: 10, top: 10, right: 54, bottom: 54, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
        // 模拟历史遗留的行内样式残留，release 后必须清干净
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
        // 按压本身绝不新写行内 backdrop-filter
        expect(button.style.getPropertyValue('backdrop-filter')).toBe('url("#stale")');

        const up = new window.Event('pointerup', { bubbles: true });
        button.dispatchEvent(up);
        expect(button.classList.contains('is-lens-pressed')).toBe(false);
        expect(button.style.getPropertyValue('--bk-bend') || '').toBe('');
        expect(button.style.getPropertyValue('backdrop-filter') || '').toBe('');
        expect(button.style.getPropertyValue('-webkit-backdrop-filter') || '').toBe('');

        stop();
    });
});

describe('底部工具栏 WebGL2 光学与物理契约', () => {
    it('TAB_BAR 与 FROSTED 常数与 liquidglass.onemorethink.dev 原版一致', () => {
        expect(TAB_BAR).toEqual({ lift: 16, magnify: 0.16, hang: 0.22, near: 8, pull: 32 });
        expect(FROSTED.light.faceLight).toEqual([0.198, 0.099, 0.38, 0.3]);
        expect(FROSTED.dark.faceLight).toEqual([0.275, 0.0825, 0.46, 0.0]);
        expect(restPillColor(false)).toBe('rgba(0, 0, 0, 0.065)');
        expect(restPillColor(true)).toBe('rgba(255, 255, 255, 0.14)');
    });

    it('两端橡皮筋 softEdge：区间内线性、区间外 tanh 收敛压缩', () => {
        expect(softEdge(2.4, 4)).toBe(2.4);
        expect(softEdge(-0.2, 4)).toBeLessThan(0);
        expect(softEdge(-0.2, 4)).toBeGreaterThan(-0.35);
        expect(softEdge(5.5, 4)).toBeGreaterThan(4);
        expect(softEdge(5.5, 4)).toBeLessThan(4.35);
        expect(softEdge(3, 0)).toBe(0);
    });

    it('posFromClientX 支持任意格数（5 格或裁减后的 4 格），槽中心映射精确到整数', () => {
        // 宽 362px，左右内边距各 4px，5 格每格 70.8px：第 i 格中心在 left + 4 + (i + 0.5) * 70.8
        const left = 14;
        const width = 362;
        for (let i = 0; i < 5; i += 1) {
            const x = left + 4 + (i + 0.5) * ((width - 8) / 5);
            expect(posFromClientX(x, left, width, 5)).toBeCloseTo(i, 6);
        }
        for (let i = 0; i < 4; i += 1) {
            const x = left + 4 + (i + 0.5) * ((width - 8) / 4);
            expect(posFromClientX(x, left, width, 4)).toBeCloseTo(i, 6);
        }
    });

    it('阻尼弹簧稳定收敛到目标且无发散/NaN', () => {
        const spec = springFromHang(TAB_BAR.hang, 0.85);
        let x = 0;
        let v = 0;
        for (let i = 0; i < 120; i += 1) [x, v] = stepSpring(x, v, 3, spec, 1 / 60);
        expect(Number.isFinite(x)).toBe(true);
        expect(x).toBeCloseTo(3, 2);
        expect(Math.abs(v)).toBeLessThan(0.01);
    });

    it('GLSL 保留双层独立纹理、15° 七重光谱色散与静止胶囊分支；uBack 路径不含图标绘制', () => {
        expect(TAB_LENS_VERT).toContain('#version 300 es');
        expect(TAB_LENS_FRAG).toContain('uniform sampler2D uBack, uFront;');
        expect(TAB_LENS_FRAG).toContain('mat2(-0.258819, 0.965926');
        expect(TAB_LENS_FRAG).toContain('uTab.z');
        expect(TAB_LENS_FRAG).toContain('0.065');

        const source = readFileSync('src/lib/client/tabbar-webgl.ts', 'utf8');
        expect(source).toContain('unzoid/liquid-glass');
        expect(source).toContain('bilalgursen/liquid-glass');
        expect(source).not.toMatch(/from\s+['"]react/);
        expect(source).not.toMatch(/from\s+['"]@ui-sdk\//);
        expect(source).not.toContain('drawIcon');
        const paintBackBody = source.slice(source.indexOf('function paintBack('), source.indexOf('function paintFront('));
        expect(paintBackBody).toContain('ctx.drawImage(blurC'); // 只用独立离屏 canvas 模糊，不自绘自身、不画跨域 img
        expect(paintBackBody).not.toMatch(/drawImage\(\s*(?:image|img|document\.images)/);
    });

    it('降级开关：data-bk-lite=on、减少透明度或减少动效时不启用 WebGL2', () => {
        const { document, window } = parseHTML('<!doctype html><html data-bk-lite="on"><body></body></html>');
        vi.stubGlobal('document', document);
        vi.stubGlobal('window', window);
        window.matchMedia = () => ({ matches: false }) as unknown as MediaQueryList;
        expect(canUseTabWebgl()).toBe(false);

        document.documentElement.dataset.bkLite = 'off';
        window.matchMedia = ((q: string) => ({ matches: q.includes('reduced-transparency') })) as unknown as typeof window.matchMedia;
        expect(canUseTabWebgl()).toBe(false);

        window.matchMedia = ((q: string) => ({ matches: q.includes('reduced-motion') })) as unknown as typeof window.matchMedia;
        expect(canUseTabWebgl()).toBe(false);
    });

    it('TabBar 结构与样式保留 transition:persist、底栏无 bk-glide 快照嵌套、临界阻尼曲线与圣诞帽归属', () => {
        const astro = readFileSync('src/components/layout/TabBar.astro', 'utf8');
        expect(astro).toContain('transition:persist="bk-tabs"');
        expect(astro).toContain('data-bk-tabs');
        expect(astro).toContain('class="bk-glide"');

        const tabScss = readFileSync('src/styles/_tabbar.scss', 'utf8');
        expect(tabScss).not.toContain('view-transition-name: bk-glide');
        expect(tabScss).not.toContain('::view-transition-group(bk-glide)');
        expect(tabScss).toContain('var(--ease-tab-glide)');
        expect(tabScss).not.toContain('--ease-spring)');
        expect(tabScss).toContain("html[data-astro-transition]:not([data-bk-tab-switch='on'])");
        expect(tabScss).toContain('transition-duration: 0ms;');
        expect(tabScss).toContain('transition-duration: var(--motion-glide), 0ms;');
        expect(tabScss).not.toMatch(/html\[data-astro-transition\]\s*\{\s*\.bk-bar/);
        expect(tabScss).toContain('pointer-events: none;');
        expect(tabScss).toContain('rgb(0 0 0 / 0.065)');
        expect(tabScss).toContain('rgb(255 255 255 / 0.14)');

        const drawerScss = readFileSync('src/styles/main/_drawer-responsive.scss', 'utf8');
        expect(drawerScss).toContain('.bk-btn::before');
        expect(drawerScss).toContain('.bk-pill::before');
        expect(drawerScss).toContain('transform: scale(1.14, 1.18)');
        expect(drawerScss).not.toMatch(/\.bk-pill::after/);

        const christmas = readFileSync('src/styles/seasonal/_christmas.scss', 'utf8');
        expect(christmas).toContain('.bk-pill,');
        expect(christmas).toContain('.bk-tabs::after');
    });

    it('LICENSES/liquid-glass-MIT.txt 含两个上游逐字版权行与 MIT 授权正文', () => {
        const license = readFileSync('LICENSES/liquid-glass-MIT.txt', 'utf8');
        for (const line of [
            'Copyright (c) 2026 Bilal Abdullah Gürşen',
            'Copyright (c) 2026 Glass HQ',
            'Copyright (c) 2026 unzoid',
            'Copyright (c) 2026 ktiays (UiUi)',
            'Copyright (c) 2025-2026 ktiays (IPR)',
            'Copyright (c) 2024-Present ktiays (Respring)',
            'Permission is hereby granted, free of charge, to any person obtaining a copy',
            'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND'
        ]) {
            expect(license).toContain(line);
        }
        const source = readFileSync('src/lib/client/tabbar-webgl.ts', 'utf8');
        expect(source).toContain('LICENSES/liquid-glass-MIT.txt');
        expect(source).toContain('https://github.com/unzoid/liquid-glass');
        expect(source).toContain('https://github.com/bilalgursen/liquid-glass');

        const tabScss = readFileSync('src/styles/_tabbar.scss', 'utf8');
        expect(tabScss).toContain('.bk-tabs.is-gl-lost .bk-tab-gl');
    });
});

interface FakeGlState {
    contextLost: boolean;
    compileOk: boolean;
    programsCreated: number;
    drawCalls: number;
    uCenter: Array<{ cx: number; cy: number }>;
    uLift: number[];
}

function createFakeWebgl2(state: FakeGlState) {
    const noop = () => {};
    return {
        VERTEX_SHADER: 0x8b31,
        FRAGMENT_SHADER: 0x8b30,
        COMPILE_STATUS: 0x8b81,
        LINK_STATUS: 0x8b82,
        TEXTURE_2D: 0x0de1,
        TEXTURE_WRAP_S: 0x2802,
        TEXTURE_WRAP_T: 0x2803,
        CLAMP_TO_EDGE: 0x812f,
        TEXTURE_MIN_FILTER: 0x2801,
        TEXTURE_MAG_FILTER: 0x2800,
        LINEAR: 0x2601,
        UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
        COLOR_BUFFER_BIT: 0x4000,
        TEXTURE0: 0x84c0,
        TEXTURE1: 0x84c1,
        TRIANGLES: 0x0004,
        RGBA: 0x1908,
        UNSIGNED_BYTE: 0x1401,
        createShader: () => ({}),
        shaderSource: noop,
        compileShader: noop,
        getShaderParameter: () => state.compileOk,
        getShaderInfoLog: () => '',
        deleteShader: noop,
        createProgram: () => {
            state.programsCreated += 1;
            return {};
        },
        attachShader: noop,
        linkProgram: noop,
        getProgramParameter: () => true,
        getProgramInfoLog: () => '',
        deleteProgram: noop,
        useProgram: noop,
        getUniformLocation: (_prog: unknown, name: string) => ({ name }),
        createTexture: () => ({}),
        bindTexture: noop,
        texParameteri: noop,
        createVertexArray: () => ({}),
        bindVertexArray: noop,
        deleteTexture: noop,
        deleteVertexArray: noop,
        viewport: noop,
        clearColor: noop,
        clear: noop,
        activeTexture: noop,
        uniform1i: noop,
        uniform2f: (loc: { name?: string } | null, x: number, y: number) => {
            if (loc?.name === 'uCenter') state.uCenter.push({ cx: x, cy: y });
        },
        uniform1f: noop,
        uniform4f: (loc: { name?: string } | null, x: number) => {
            if (loc?.name === 'uTab') state.uLift.push(x);
        },
        drawArrays: () => {
            state.drawCalls += 1;
        },
        pixelStorei: noop,
        texImage2D: noop,
        isContextLost: () => state.contextLost,
        getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext: noop, restoreContext: noop } : null)
    };
}

function createFake2d() {
    return {
        fillStyle: '',
        filter: 'none',
        globalAlpha: 1,
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'center',
        textBaseline: 'middle',
        setTransform: () => {},
        fillRect: () => {},
        clearRect: () => {},
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        roundRect: () => {},
        clip: () => {},
        stroke: () => {},
        drawImage: () => {},
        fillText: () => {}
    };
}

type EventCtorWindow = { Event: new (type: string, init?: EventInit) => Event };

function makePointerEvent(window: EventCtorWindow, type: string, x: number, y = 700, id = 1): Event {
    const ev = new window.Event(type, { bubbles: true, cancelable: true }) as Event & {
        isPrimary: boolean;
        button: number;
        clientX: number;
        clientY: number;
        pointerId: number;
    };
    ev.isPrimary = true;
    ev.button = 0;
    ev.clientX = x;
    ev.clientY = y;
    ev.pointerId = id;
    return ev;
}

describe('底栏 WebGL2 context 生命周期与降级回归', () => {
    const cleanupTasks: Array<() => void> = [];

    afterEach(() => {
        while (cleanupTasks.length) cleanupTasks.pop()?.();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    async function mountWithFakeGl(options: { compileOk?: boolean } = {}) {
        const { bindTabWebgl } = await import('../../src/lib/client/tabbar-webgl');
        const state: FakeGlState = { contextLost: false, compileOk: options.compileOk ?? true, programsCreated: 0, drawCalls: 0, uCenter: [], uLift: [] };
        const fakeGl = createFakeWebgl2(state);
        const fake2d = createFake2d();
        const tabsHtml = ['首页', '运动', '豆瓣', 'Now', '更多']
            .map((label, i) =>
                i === 4
                    ? `<button type="button" class="bk-tab bk-tab-more" data-bk-more-open><span class="bk-tab-label">${label}</span></button>`
                    : `<a class="bk-tab${i === 0 ? ' is-active' : ''}" href="/tab-${i}/"><span class="bk-tab-label">${label}</span></a>`
            )
            .join('');
        const { document, window } = parseHTML(
            `<!doctype html><html><body><nav class="bk-tabs" data-bk-tabs><div class="bk-glide"></div>${tabsHtml}</nav></body></html>`
        );
        const nav = document.querySelector<HTMLElement>('[data-bk-tabs]') as unknown as HTMLElement;
        const canvasProto = Object.getPrototypeOf(document.createElement('canvas'));
        const origGetContext = canvasProto.getContext;
        canvasProto.getContext = function (this: HTMLCanvasElement, kind: string) {
            if (kind === 'webgl2') return fakeGl;
            if (kind === '2d') return fake2d;
            return null;
        };

        nav.getBoundingClientRect = () => ({ width: 360, height: 62, left: 12, top: 700, right: 372, bottom: 762, x: 12, y: 700, toJSON: () => ({}) }) as DOMRect;
        nav.getClientRects = () => [nav.getBoundingClientRect()] as unknown as DOMRectList;
        for (const item of nav.querySelectorAll<HTMLElement>('.bk-tab')) {
            item.getBoundingClientRect = () => ({ width: 70, height: 54, left: 20, top: 704, right: 90, bottom: 758, x: 20, y: 704, toJSON: () => ({}) }) as DOMRect;
        }
        const lens = nav.querySelector<HTMLElement>('.bk-glide') as HTMLElement;
        Object.defineProperty(lens, 'offsetWidth', { value: 70, configurable: true });
        Object.defineProperty(lens, 'offsetHeight', { value: 54, configurable: true });

        document.elementsFromPoint = () => [];
        let reducedTransparency = false;
        let reducedMotion = false;
        window.matchMedia = ((q: string) => ({
            get matches() {
                if (q.includes('reduced-transparency')) return reducedTransparency;
                if (q.includes('reduced-motion')) return reducedMotion;
                return false;
            }
        })) as unknown as typeof window.matchMedia;

        const fakeWindow = window as unknown as Window;
        vi.stubGlobal('window', fakeWindow);
        vi.stubGlobal('document', document);
        vi.stubGlobal('getComputedStyle', (_el: Element) => ({
            display: 'block',
            backgroundColor: '#ffffff',
            color: '#111111',
            fontWeight: '600',
            fontSize: '12px',
            fontFamily: 'sans-serif',
            paddingLeft: '4px',
            getPropertyValue: (name: string) => (name === '--color-link' ? '#2563eb' : name === '--body-background' ? '#ffffff' : '')
        }));
        vi.stubGlobal('CSS', { supports: () => false });
        vi.stubGlobal('navigator', { userAgent: CHROME_WIN, maxTouchPoints: 5 });
        const rafQueue = new Map<number, FrameRequestCallback>();
        let rafSeq = 0;
        let clockMs = performance.now();
        vi.spyOn(performance, 'now').mockImplementation(() => clockMs);
        const rafImpl = (cb: FrameRequestCallback) => {
            const id = ++rafSeq;
            rafQueue.set(id, cb);
            return id;
        };
        const cancelRafImpl = (id: number) => {
            rafQueue.delete(id);
        };
        vi.stubGlobal('requestAnimationFrame', rafImpl);
        vi.stubGlobal('cancelAnimationFrame', cancelRafImpl);
        window.requestAnimationFrame = rafImpl;
        window.cancelAnimationFrame = cancelRafImpl;
        fakeWindow.getComputedStyle = globalThis.getComputedStyle;

        const cleanupGlobals = () => {
            canvasProto.getContext = origGetContext;
        };
        cleanupTasks.push(cleanupGlobals);
        return {
            nav,
            lens,
            document,
            window: fakeWindow as Window & EventCtorWindow,
            state,
            stepFrames: (frames = 1, dtMs = 16.67) => {
                for (let i = 0; i < frames; i += 1) {
                    clockMs += dtMs;
                    const batch = [...rafQueue.values()];
                    rafQueue.clear();
                    for (const cb of batch) cb(clockMs);
                }
            },
            slotFromCx: (cx: number) => (cx - 36 - 4) / ((360 - 8) / 5) - 0.5,
            cxForSlot: (slot: number) => 36 + 4 + (slot + 0.5) * ((360 - 8) / 5),
            setReduced: (opts: { transparency?: boolean; motion?: boolean }) => {
                if (opts.transparency !== undefined) reducedTransparency = opts.transparency;
                if (opts.motion !== undefined) reducedMotion = opts.motion;
            },
            cleanupGlobals,
            bindTabWebgl
        };
    }

    it('P1-1：webglcontextlost 阻止默认行为、清手势并加 is-gl-lost，期间按压放行 CSS；restore 重建资源恢复', async () => {
        const env = await mountWithFakeGl();
        const handle = env.bindTabWebgl(env.nav);
        expect(handle.supported).toBe(true);
        expect(env.state.programsCreated).toBe(1);
        const canvas = env.nav.querySelector<HTMLElement>('.bk-tab-gl') as HTMLElement;

        // 先进入按压态，再模拟切后台导致 context 丢失
        env.nav.dispatchEvent(makePointerEvent(env.window, 'pointerdown', 45));
        expect(env.nav.classList.contains('is-gl-active')).toBe(true);

        env.state.contextLost = true;
        const lostEvent = new env.window.Event('webglcontextlost', { cancelable: true });
        canvas.dispatchEvent(lostEvent);
        expect(lostEvent.defaultPrevented).toBe(true);
        expect(env.nav.classList.contains('is-gl-lost')).toBe(true);
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);
        expect(env.nav.classList.contains('is-lifted')).toBe(false);

        // 丢失期间再按压：不再挂载 is-gl-active，原生 click 不被拦截
        env.nav.dispatchEvent(makePointerEvent(env.window, 'pointerdown', 120, 700, 2));
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);
        let clicked = false;
        env.nav.addEventListener('click', (e) => {
            clicked = true;
            expect(e.defaultPrevented).toBe(false);
        });
        env.nav.querySelector('.bk-tab')?.dispatchEvent(new env.window.Event('click', { bubbles: true, cancelable: true }));
        expect(clicked).toBe(true);

        // 恢复上下文：重建 GL program、去掉 is-gl-lost，按压重新启用透镜
        env.state.contextLost = false;
        canvas.dispatchEvent(new env.window.Event('webglcontextrestored'));
        expect(env.nav.classList.contains('is-gl-lost')).toBe(false);
        expect(env.state.programsCreated).toBe(2);

        env.nav.dispatchEvent(makePointerEvent(env.window, 'pointerdown', 45, 700, 3));
        expect(env.nav.classList.contains('is-gl-active')).toBe(true);

        handle.destroy();
        expect(env.nav.querySelector('.bk-tab-gl')).toBeNull();
        expect(env.nav.dataset.bkGlTabs).toBeUndefined();
        env.cleanupGlobals();
    });

    it('P2-1：WebGL 着色器编译失败时不设 bkGlTabs，旧 SVG 拖动降级正常绑定（即使 canUseTabWebgl 为 true）', async () => {
        const env = await mountWithFakeGl({ compileOk: false });
        const handle = env.bindTabWebgl(env.nav);
        expect(handle.supported).toBe(false);
        expect(env.nav.dataset.bkGlTabs).toBeUndefined();
        expect(canUseTabWebgl(env.nav)).toBe(true); // 探测层支持 WebGL2，但真实挂载失败

        const { bindLenses } = await import('../../src/lib/client/lens');
        const stop = bindLenses();
        const firstTab = env.nav.querySelector<HTMLElement>('.bk-tab') as HTMLElement;
        firstTab.dispatchEvent(makePointerEvent(env.window, 'pointerdown', 45));
        expect(env.nav.classList.contains('is-lifted')).toBe(true);
        env.window.dispatchEvent(makePointerEvent(env.window, 'pointermove', 72));
        expect(env.nav.classList.contains('is-dragging')).toBe(true);
        expect(env.nav.style.getPropertyValue('--bk-sx')).not.toBe('');

        env.window.dispatchEvent(makePointerEvent(env.window, 'pointerup', 72));
        stop();
        env.cleanupGlobals();
    });

    it('P2-3 / P2-2：动态减少透明度与 lite 即时放行 CSS；nav 断连后 resize 或 after-swap 可达 destroy', async () => {
        const env = await mountWithFakeGl();
        const handle = env.bindTabWebgl(env.nav);
        expect(handle.supported).toBe(true);

        env.setReduced({ transparency: true });
        env.nav.dispatchEvent(makePointerEvent(env.window, 'pointerdown', 45));
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);

        env.setReduced({ transparency: false, motion: true });
        env.nav.dispatchEvent(makePointerEvent(env.window, 'pointerdown', 45, 700, 2));
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);

        env.setReduced({ motion: false });
        (env.document.documentElement as HTMLElement).dataset.bkLite = 'on';
        env.nav.dispatchEvent(makePointerEvent(env.window, 'pointerdown', 45, 700, 3));
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);
        delete (env.document.documentElement as HTMLElement).dataset.bkLite;

        // 模拟 before-swap 挂起且 transition:persist 未保留该 nav：after-swap 时 isConnected=false 触发 destroy
        handle.suspend();
        expect(env.nav.isConnected).toBe(true);
        env.nav.remove();
        expect(env.nav.isConnected).toBe(false);
        env.document.dispatchEvent(new env.window.Event('astro:after-swap'));
        expect(env.nav.dataset.bkGlTabs).toBeUndefined();
        expect(env.nav.querySelector('.bk-tab-gl')).toBeNull();

        // 再验证 suspended 状态下 resize 走到 !isConnected 分支 destroy
        (env.document.body as HTMLElement).append(env.nav as unknown as Node);
        const second = env.bindTabWebgl(env.nav);
        expect(second.supported).toBe(true);
        second.suspend();
        env.nav.remove();
        env.window.dispatchEvent(new env.window.Event('resize'));
        expect(env.nav.dataset.bkGlTabs).toBeUndefined();
        expect(env.nav.querySelector('.bk-tab-gl')).toBeNull();
        env.cleanupGlobals();
    });

    it('方案 C：before-preparation 不提前熄灭透镜；拖动松手不抢写 --bk-index / data-bk-index', async () => {
        const env = await mountWithFakeGl();
        const handle = env.bindTabWebgl(env.nav);
        expect(handle.supported).toBe(true);
        env.nav.style.setProperty('--bk-index', '0');

        // 按住第 3 格（x = 12 + 4 + 2.5*70.4 ≈ 192）
        const tab3X = 12 + 4 + 2.5 * ((360 - 8) / 5);
        env.nav.querySelectorAll('.bk-tab')[2].dispatchEvent(makePointerEvent(env.window, 'pointerdown', tab3X));
        expect(env.nav.classList.contains('is-gl-active')).toBe(true);
        expect(env.nav.classList.contains('is-lifted')).toBe(true);

        // 切页开始（astro:before-preparation）不再 finishToRest 熄灭透镜
        env.document.dispatchEvent(new env.window.Event('astro:before-preparation'));
        expect(env.nav.classList.contains('is-gl-active')).toBe(true);

        // 横向拖动到第 4 格后松手：--bk-index 与 data-bk-index 保持外部传入原值（由 tabbar.ts click 接管）
        env.window.dispatchEvent(makePointerEvent(env.window, 'pointermove', tab3X + 75, 700, 1));
        env.window.dispatchEvent(makePointerEvent(env.window, 'pointerup', tab3X + 75, 700, 1));
        expect(env.nav.style.getPropertyValue('--bk-index')).toBe('0');
        expect(env.nav.dataset.bkIndex).toBeUndefined();

        // suspend 时透镜仍在按住/上浮过程，不立即砍掉 is-gl-active；resume 后可恢复
        handle.suspend();
        expect(env.nav.classList.contains('is-gl-active')).toBe(true);
        handle.resume();
        handle.destroy();
        env.cleanupGlobals();
    });

    const clientXForSlot = (slot: number) => 12 + 4 + (slot + 0.5) * ((360 - 8) / 5);

    const activateItem = (nav: HTMLElement, index: number) => {
        nav.querySelectorAll('.bk-tab').forEach((el, i) => el.classList.toggle('is-active', i === index));
    };

    const assertMonotonicNoOvershoot = (slots: number[], from: number, to: number) => {
        const dir = Math.sign(to - from);
        for (const s of slots) {
            if (dir > 0) expect(s).toBeLessThanOrEqual(to + 1e-3);
            else expect(s).toBeGreaterThanOrEqual(to - 1e-3);
        }
        for (let i = 1; i < slots.length; i += 1) {
            expect((slots[i] - slots[i - 1]) * dir).toBeGreaterThanOrEqual(-1e-6);
        }
    };

    it('方案 C 透镜可见轨迹：点按跨 1 格从旧格起步单调滑到新格，滑动途中不提前熄灭', async () => {
        const env = await mountWithFakeGl();
        const handle = env.bindTabWebgl(env.nav);
        expect(handle.supported).toBe(true);

        env.nav.querySelectorAll('.bk-tab')[1].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(1), 700, 1));
        expect(env.nav.classList.contains('is-gl-active')).toBe(true);
        env.stepFrames(1);
        // 第一帧仍从第 0 格附近起步（不瞬移到按压点）
        expect(env.slotFromCx(env.state.uCenter[0].cx)).toBeGreaterThanOrEqual(-0.01);
        expect(env.slotFromCx(env.state.uCenter[0].cx)).toBeLessThan(0.12);

        // 快速松手（按住共约 33ms）→ tabbar.ts 乐观更新激活格
        env.window.dispatchEvent(makePointerEvent(env.window, 'pointerup', clientXForSlot(1), 700, 1));
        activateItem(env.nav, 1);
        env.stepFrames(80);

        const slots = env.state.uCenter.map((p) => env.slotFromCx(p.cx));
        assertMonotonicNoOvershoot(slots, 0, 1);
        expect(slots[slots.length - 1]).toBeCloseTo(1, 2);
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);

        // 横移中段透镜抬起量保持可见，未先熄灭
        const midLift = env.state.uLift.filter((_, i) => slots[i] > 0.25 && slots[i] < 0.75);
        expect(midLift.length).toBeGreaterThan(2);
        for (const u of midLift) expect(u).toBeGreaterThan(0.4);

        handle.destroy();
        env.cleanupGlobals();
    });

    it('方案 C 透镜可见轨迹：点按跨 3 格快点快松仍完整从第 0 格滑到第 3 格、0 过冲 0 回拉', async () => {
        const env = await mountWithFakeGl();
        const handle = env.bindTabWebgl(env.nav);

        env.nav.querySelectorAll('.bk-tab')[3].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(3), 700, 2));
        env.stepFrames(2); // 仅按住 33ms 即松手
        expect(env.slotFromCx(env.state.uCenter[0].cx)).toBeLessThan(0.25);

        env.window.dispatchEvent(makePointerEvent(env.window, 'pointerup', clientXForSlot(3), 700, 2));
        activateItem(env.nav, 3);
        env.stepFrames(90);

        const slots = env.state.uCenter.map((p) => env.slotFromCx(p.cx));
        assertMonotonicNoOvershoot(slots, 0, 3);
        expect(slots[0]).toBeLessThan(0.25);
        expect(slots[slots.length - 1]).toBeCloseTo(3, 2);
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);

        // 跨过中间第 1、2 格时透镜仍保持高抬起可见（lift > 0.5），不是原地亮起或提前消失
        const crossingLift = env.state.uLift.filter((_, i) => slots[i] > 0.4 && slots[i] < 2.6);
        expect(crossingLift.length).toBeGreaterThan(5);

        handle.destroy();
        env.cleanupGlobals();
    });

    it('审查修复回归：suspend 滑行中不灭 targetLift；resume 同尺寸不重赋 canvas.width 且同步绘首帧', async () => {
        const env = await mountWithFakeGl();
        const handle = env.bindTabWebgl(env.nav);
        const canvas = env.nav.querySelector('.bk-tab-gl') as HTMLCanvasElement;

        let widthSets = 0;
        let currentW = canvas.width;
        Object.defineProperty(canvas, 'width', {
            configurable: true,
            get: () => currentW,
            set: (v: number) => {
                widthSets += 1;
                currentW = v;
            }
        });

        env.nav.querySelectorAll('.bk-tab')[3].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(3), 700, 10));
        // onPointerDown 在挂 is-gl-active 前已同步绘出首帧
        expect(env.state.drawCalls).toBe(1);
        expect(env.slotFromCx(env.state.uCenter[0].cx)).toBeCloseTo(0, 4);

        env.stepFrames(2);
        env.window.dispatchEvent(makePointerEvent(env.window, 'pointerup', clientXForSlot(3), 700, 10));
        activateItem(env.nav, 3);
        env.stepFrames(2);
        const midSlotBeforeSuspend = env.slotFromCx(env.state.uCenter.at(-1)!.cx);
        expect(midSlotBeforeSuspend).toBeLessThan(1.5);

        // 切页 before-swap 触发 suspend，随后同尺寸 resume
        const drawsBeforeResume = env.state.drawCalls;
        handle.suspend();
        handle.resume();
        expect(widthSets).toBe(0);
        expect(env.state.drawCalls).toBe(drawsBeforeResume + 1); // 同步补绘首帧防闪屏

        // resume 后透镜继续抬高横飞而不是提前塌陷熄灭
        const liftAtResume = env.state.uLift.at(-1)!;
        env.stepFrames(6);
        const liftAfterResume = env.state.uLift.at(-1)!;
        expect(liftAfterResume).toBeGreaterThanOrEqual(liftAtResume);

        env.stepFrames(90);
        expect(env.slotFromCx(env.state.uCenter.at(-1)!.cx)).toBeCloseTo(3, 2);
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);

        handle.destroy();
        env.cleanupGlobals();
    });

    it('审查修复回归：长按 300ms 松手后 click 延迟 50ms 到达时不回跳旧格', async () => {
        const env = await mountWithFakeGl();
        const handle = env.bindTabWebgl(env.nav);

        // 长按第 2 格 20 帧（~333ms），pos 已滑至第 2 格附近
        env.nav.querySelectorAll('.bk-tab')[2].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(2), 700, 11));
        env.stepFrames(20);
        expect(env.slotFromCx(env.state.uCenter.at(-1)!.cx)).toBeGreaterThan(1.85);

        // 松手但 click 延迟 3 帧（~50ms）才到达：期间 activeIndex 仍是旧格 0，但透镜绝不往回跳
        env.state.uCenter.length = 0;
        env.window.dispatchEvent(makePointerEvent(env.window, 'pointerup', clientXForSlot(2), 700, 11));
        env.stepFrames(3);
        for (const pt of env.state.uCenter) {
            expect(env.slotFromCx(pt.cx)).toBeGreaterThan(1.85);
        }

        // 50ms 后 click 到达并更新激活格
        activateItem(env.nav, 2);
        env.nav.querySelectorAll('.bk-tab')[2].dispatchEvent(new env.window.Event('click', { bubbles: true, cancelable: true }));
        env.stepFrames(60);
        expect(env.slotFromCx(env.state.uCenter.at(-1)!.cx)).toBeCloseTo(2, 2);
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);

        handle.destroy();
        env.cleanupGlobals();
    });

    it('审查修复回归：快速连点从半空 pos 顺势转向新目标；点非激活「更多」不横移回旋镖', async () => {
        const env = await mountWithFakeGl();
        const handle = env.bindTabWebgl(env.nav);

        // 快速连点：第 0 格 → 第 1 格，滑到半途直接再点第 3 格
        env.nav.querySelectorAll('.bk-tab')[1].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(1), 700, 12));
        env.stepFrames(4);
        env.window.dispatchEvent(makePointerEvent(env.window, 'pointerup', clientXForSlot(1), 700, 12));
        activateItem(env.nav, 1);
        env.stepFrames(2);
        const posAtRedirect = env.slotFromCx(env.state.uCenter.at(-1)!.cx);
        expect(posAtRedirect).toBeGreaterThan(0.1);
        expect(posAtRedirect).toBeLessThan(1);

        env.state.uCenter.length = 0;
        env.nav.querySelectorAll('.bk-tab')[3].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(3), 700, 13));
        const firstAfterRedirect = env.slotFromCx(env.state.uCenter[0].cx);
        // 紧接着上一击的半空 pos 继续向前，不瞬移也不折返
        expect(firstAfterRedirect).toBeGreaterThanOrEqual(posAtRedirect - 1e-3);
        env.window.dispatchEvent(makePointerEvent(env.window, 'pointerup', clientXForSlot(3), 700, 13));
        activateItem(env.nav, 3);
        env.stepFrames(90);

        const redirectSlots = env.state.uCenter.map((p) => env.slotFromCx(p.cx));
        assertMonotonicNoOvershoot(redirectSlots, posAtRedirect, 3);
        expect(redirectSlots.at(-1)!).toBeCloseTo(3, 2);

        // 当前在「书影音」(3)，点按「更多」(4)：不启用 WebGL 透镜横移
        env.state.drawCalls = 0;
        env.nav.querySelectorAll('.bk-tab')[4].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(4), 700, 14));
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);
        expect(env.state.drawCalls).toBe(0);

        // 若当前本身已在「更多」子页（active=4），则正常允许点按交互
        activateItem(env.nav, 4);
        env.nav.querySelectorAll('.bk-tab')[4].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(4), 700, 15));
        expect(env.nav.classList.contains('is-gl-active')).toBe(true);

        handle.destroy();
        env.cleanupGlobals();
    });

    it('审查修复回归：降级模式 lens.ts before-preparation 不写 transition:none 砍断滑动，拖动不抢写 --bk-index', async () => {
        const { bindLenses } = await import('../../src/lib/client/lens');
        const { document, window } = parseHTML(
            `<!doctype html><html data-bk-lite="on"><body><nav class="bk-tabs" data-bk-tabs><div class="bk-glide"></div><a class="bk-tab is-active" href="/">首页</a><a class="bk-tab" href="/timeline/memo/">Now</a><a class="bk-tab" href="/activity/">运动</a><button type="button" class="bk-tab" data-bk-more-open>更多</button></nav></body></html>`
        );
        const nav = document.querySelector<HTMLElement>('[data-bk-tabs]') as unknown as HTMLElement;
        const glide = nav.querySelector<HTMLElement>('.bk-glide') as HTMLElement;
        nav.style.setProperty('--bk-index', '0');
        nav.getBoundingClientRect = () => ({ width: 320, height: 60, left: 0, top: 700, right: 320, bottom: 760, x: 0, y: 700, toJSON: () => ({}) }) as DOMRect;
        Object.defineProperty(glide, 'offsetWidth', {
            configurable: true,
            get: () => {
                offsetWidthReads += 1;
                return 78;
            }
        });
        Object.defineProperty(glide, 'offsetHeight', { value: 52, configurable: true });
        let offsetWidthReads = 0;

        vi.stubGlobal('document', document);
        vi.stubGlobal('window', window);
        vi.stubGlobal('CSS', { supports: () => false });
        vi.stubGlobal('navigator', { userAgent: CHROME_WIN, maxTouchPoints: 0 });
        vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: '4px' }));
        window.matchMedia = () => ({ matches: false }) as unknown as MediaQueryList;

        const stop = bindLenses();
        offsetWidthReads = 0;

        // 切页开始（before-preparation）：不能写 transition='none'，也不得强读 offsetWidth 触发回流砍断动画
        document.dispatchEvent(new window.Event('astro:before-preparation'));
        expect(glide.style.transition || '').not.toBe('none');
        expect(offsetWidthReads).toBe(0);

        // 拖动到第 2 格（链接）：不抢写 --bk-index，交给 target.click() → tabbar.ts
        let targetClicked = 0;
        nav.querySelectorAll('.bk-tab')[2].addEventListener('click', () => {
            targetClicked += 1;
        });
        nav.querySelectorAll('.bk-tab')[0].dispatchEvent(makePointerEvent(window as unknown as EventCtorWindow, 'pointerdown', 40, 720, 21));
        window.dispatchEvent(makePointerEvent(window as unknown as EventCtorWindow, 'pointermove', 200, 720, 21));
        window.dispatchEvent(makePointerEvent(window as unknown as EventCtorWindow, 'pointerup', 200, 720, 21));
        expect(targetClicked).toBe(1);
        expect(nav.style.getPropertyValue('--bk-index')).toBe('0');

        // 拖动到「更多」：退回 previous (0) 并点击「更多」
        let moreClicked = 0;
        nav.querySelectorAll('.bk-tab')[3].addEventListener('click', () => {
            moreClicked += 1;
        });
        nav.querySelectorAll('.bk-tab')[0].dispatchEvent(makePointerEvent(window as unknown as EventCtorWindow, 'pointerdown', 40, 720, 22));
        window.dispatchEvent(makePointerEvent(window as unknown as EventCtorWindow, 'pointermove', 290, 720, 22));
        window.dispatchEvent(makePointerEvent(window as unknown as EventCtorWindow, 'pointerup', 290, 720, 22));
        expect(moreClicked).toBe(1);
        expect(nav.style.getPropertyValue('--bk-index')).toBe('0');

        stop();
    });

    it('方案 C 透镜可见轨迹：点按当前格原地轻抬落回无横向位移；横向拖动恢复 1:1 跟手', async () => {
        const env = await mountWithFakeGl();
        const handle = env.bindTabWebgl(env.nav);

        // 点当前激活格（第 0 格）
        env.nav.querySelectorAll('.bk-tab')[0].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(0), 700, 3));
        env.window.dispatchEvent(makePointerEvent(env.window, 'pointerup', clientXForSlot(0), 700, 3));
        env.stepFrames(80);
        const sameTabSlots = env.state.uCenter.map((p) => env.slotFromCx(p.cx));
        for (const s of sameTabSlots) expect(Math.abs(s)).toBeLessThan(1e-3);
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);

        // 横向拖动：超过阈值后 pos 1:1 跟手
        env.state.uCenter.length = 0;
        env.nav.querySelectorAll('.bk-tab')[0].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(0), 700, 4));
        const dragX = clientXForSlot(0) + 95; // 约滑到第 1.35 格
        env.window.dispatchEvent(makePointerEvent(env.window, 'pointermove', dragX, 700, 4));
        env.stepFrames(2);
        const expectedDragPos = posFromClientX(dragX, 12, 360, 5, 4);
        expect(env.slotFromCx(env.state.uCenter[env.state.uCenter.length - 1].cx)).toBeCloseTo(expectedDragPos, 4);

        env.window.dispatchEvent(makePointerEvent(env.window, 'pointerup', clientXForSlot(2), 700, 4));
        activateItem(env.nav, 2);
        env.stepFrames(90);
        expect(env.slotFromCx(env.state.uCenter[env.state.uCenter.length - 1].cx)).toBeCloseTo(2, 2);
        expect(env.nav.classList.contains('is-gl-active')).toBe(false);

        handle.destroy();
        env.cleanupGlobals();
    });

    it('A：themeObserver 移除 class 监听、paintBack 轻量化采样 <=12 次且过滤 swap 瞬态空主题、真实主题变化仍立即重采', async () => {
        const env = await mountWithFakeGl();
        let hitCalls = 0;
        env.document.elementsFromPoint = () => {
            hitCalls += 1;
            return [];
        };

        const observerOptions: Array<MutationObserverInit | undefined> = [];
        const observerState: { cb: MutationCallback | null } = { cb: null };
        class FakeMutationObserver {
            constructor(cb: MutationCallback) {
                observerState.cb = cb;
            }
            observe(_target: Node, opts?: MutationObserverInit) {
                observerOptions.push(opts);
            }
            disconnect() {}
        }
        vi.stubGlobal('MutationObserver', FakeMutationObserver);
        env.document.documentElement.dataset.theme = 'light';
        env.document.documentElement.dataset.themeType = 'light';

        const handle = env.bindTabWebgl(env.nav);
        expect(observerOptions[0]?.attributeFilter).toEqual(['data-theme', 'data-theme-type']);
        expect(observerOptions[0]?.attributeFilter).not.toContain('class');

        // 单次按下：paintBack 轻量网格最多 6x2 = 12 次命中测试
        env.nav.querySelectorAll('.bk-tab')[1].dispatchEvent(makePointerEvent(env.window, 'pointerdown', clientXForSlot(1), 700, 10));
        expect(hitCalls).toBe(12);

        // Astro ClientRouter swap 瞬时清空 data-theme / data-theme-type 后又写回同值：不得误重采
        delete env.document.documentElement.dataset.theme;
        delete env.document.documentElement.dataset.themeType;
        observerState.cb?.([], {} as MutationObserver);
        expect(hitCalls).toBe(12);
        env.document.documentElement.dataset.theme = 'light';
        env.document.documentElement.dataset.themeType = 'light';
        observerState.cb?.([], {} as MutationObserver);
        expect(hitCalls).toBe(12);

        // 同值重复触发 MutationObserver（如 Head.astro changeTheme 幂等回写）：不得重采
        observerState.cb?.([], {} as MutationObserver);
        expect(hitCalls).toBe(12);

        // 真实切换为 dark 主题（手势/抬起中）：立即穿透冷却重采
        env.document.documentElement.dataset.theme = 'dark';
        env.document.documentElement.dataset.themeType = 'dark';
        observerState.cb?.([], {} as MutationObserver);
        expect(hitCalls).toBe(24);

        // 同一主题/尺寸下立即 suspend + resume（模拟切页中途恢复）：不得二次重采
        handle.suspend();
        handle.resume();
        expect(hitCalls).toBe(24);

        handle.destroy();
        env.cleanupGlobals();
    });

    it('P2-1：降级模式起拖/按住时取消 .bk-glide 上运行中的非 CSSTransition Web Animation，不误杀 CSSTransition', () => {
        const { document, window } = parseHTML(
            `<!doctype html><html data-bk-lite="on"><body><nav class="bk-tabs" data-bk-tabs><div class="bk-glide"></div><a class="bk-tab is-active" href="/">首页</a><a class="bk-tab" href="/timeline/memo/">Now</a></nav></body></html>`
        );
        const nav = document.querySelector<HTMLElement>('[data-bk-tabs]') as unknown as HTMLElement;
        const glide = nav.querySelector<HTMLElement>('.bk-glide') as HTMLElement;
        nav.style.setProperty('--bk-index', '0');
        nav.getBoundingClientRect = () => ({ width: 200, height: 60, left: 0, top: 700, right: 200, bottom: 760, x: 0, y: 700, toJSON: () => ({}) }) as DOMRect;
        Object.defineProperty(glide, 'offsetWidth', { value: 96, configurable: true });
        Object.defineProperty(glide, 'offsetHeight', { value: 52, configurable: true });

        let waapiCancelled = 0;
        let cssTransitionCancelled = 0;
        Object.defineProperty(glide, 'getAnimations', {
            configurable: true,
            value: () => [
                { cancel: () => { waapiCancelled += 1; } },
                { transitionProperty: 'transform', cancel: () => { cssTransitionCancelled += 1; } }
            ]
        });

        vi.stubGlobal('document', document);
        vi.stubGlobal('window', window);
        vi.stubGlobal('CSS', { supports: () => false });
        vi.stubGlobal('navigator', { userAgent: CHROME_WIN, maxTouchPoints: 0 });
        vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: '4px' }));
        window.matchMedia = () => ({ matches: false }) as unknown as MediaQueryList;

        const stop = bindLenses();
        nav.querySelectorAll('.bk-tab')[0].dispatchEvent(makePointerEvent(window as unknown as EventCtorWindow, 'pointerdown', 40, 720, 31));
        expect(waapiCancelled).toBe(1);
        expect(cssTransitionCancelled).toBe(0);

        // 拖动越过阈值再次确认不会误杀 CSSTransition
        window.dispatchEvent(makePointerEvent(window as unknown as EventCtorWindow, 'pointermove', 120, 720, 31));
        expect(waapiCancelled).toBe(2);
        expect(cssTransitionCancelled).toBe(0);

        stop();
    });
});
