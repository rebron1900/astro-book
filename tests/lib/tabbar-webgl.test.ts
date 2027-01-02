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
        getUniformLocation: () => ({}),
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
        uniform2f: noop,
        uniform1f: noop,
        uniform4f: noop,
        drawArrays: noop,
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
        const state: FakeGlState = { contextLost: false, compileOk: options.compileOk ?? true, programsCreated: 0 };
        const fakeGl = createFakeWebgl2(state);
        const fake2d = createFake2d();
        const tabsHtml = ['首页', '运动', '豆瓣', 'Now', '更多']
            .map((label, i) => `<a class="bk-tab${i === 0 ? ' is-active' : ''}"><span class="bk-tab-label">${label}</span></a>`)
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
        vi.stubGlobal('requestAnimationFrame', () => 1);
        vi.stubGlobal('cancelAnimationFrame', () => {});
        window.requestAnimationFrame = () => 1;
        window.cancelAnimationFrame = () => {};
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
});
