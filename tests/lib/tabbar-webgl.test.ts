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

    it('TabBar 结构与样式保留 transition:persist、bk-glide VT、圣诞帽 ::after 归属与无拦截画布', () => {
        const astro = readFileSync('src/components/layout/TabBar.astro', 'utf8');
        expect(astro).toContain('transition:persist="bk-tabs"');
        expect(astro).toContain('data-bk-tabs');
        expect(astro).toContain('class="bk-glide"');

        const tabScss = readFileSync('src/styles/_tabbar.scss', 'utf8');
        expect(tabScss).toContain('::view-transition-group(bk-glide)');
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
});
