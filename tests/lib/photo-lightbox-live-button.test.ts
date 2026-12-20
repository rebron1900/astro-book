import { compile } from 'sass';
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createTippyMock = vi.hoisted(() => vi.fn((_target: Element, _opts?: Record<string, unknown>) => []));

vi.mock('../../src/lib/client/tippy', () => ({
    createTippy: createTippyMock
}));

vi.mock('../../src/lib/client/photo-ratings', () => ({
    loadAllRatings: async () => ({}),
    getCachedRating: () => null,
    getCachedMyScore: () => null,
    submitPhotoRating: async () => ({}),
    RATING_CHANGE_EVENT: 'photo-rating-change'
}));

vi.mock('../../src/lib/client/lightbox/image-loader', () => ({
    createImageLoader: () => ({
        load: () => {},
        cancel: () => {}
    })
}));

import { openPhotoLightbox, resetPhotoLightbox } from '../../src/lib/client/photo-lightbox';
import type { PhotoItem } from '../../src/lib/photos/types';

type Dom = ReturnType<typeof parseHTML>;

const photo = (id: string, video?: PhotoItem['video']): PhotoItem =>
    ({
        id,
        albumIds: [],
        albumSlugs: [],
        width: 1200,
        height: 1600,
        title: '测试照片',
        originalUrl: `https://cdn.test/${id}/orig.jpg`,
        thumbUrl: `https://cdn.test/${id}/thumb.jpg`,
        ...(video ? { video } : {})
    }) as PhotoItem;

let dom: Dom;
let desktop = true;

const setup = () => {
    dom = parseHTML('<!doctype html><html><body></body></html>');
    const { document, window } = dom;
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    vi.stubGlobal('HTMLElement', window.HTMLElement);
    (window.HTMLElement.prototype as unknown as { scrollTo: () => void }).scrollTo = () => {};
    vi.stubGlobal('navigator', { clipboard: undefined });
    (window as unknown as { matchMedia: (query: string) => Record<string, unknown> }).matchMedia = (
        query: string
    ) => ({
        matches: query.includes('58.0625') ? desktop : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {}
    });
};

beforeEach(() => {
    desktop = true;
    createTippyMock.mockClear();
    setup();
});

afterEach(() => {
    resetPhotoLightbox();
    vi.unstubAllGlobals();
});

const ruleBodies = (css: string, selectorTest: (selector: string) => boolean) => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const bodies: Array<{ selector: string; body: string }> = [];
    for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = match[1].trim();
        if (selectorTest(selector)) bodies.push({ selector, body: match[2] });
    }
    return bodies;
};

const assertLiveButtonInTopActionGroup = () => {
    const root = document.querySelector('.plb');
    expect(root).toBeTruthy();
    const actions = root!.querySelector('.plb-actions');
    expect(actions).toBeTruthy();
    const liveButtons = root!.querySelectorAll('.plb-live-btn');
    expect(liveButtons.length).toBe(1);
    const liveBadge = liveButtons[0] as HTMLElement;
    // 与分享 / 关闭 / 侧栏折叠同一行，且在最左侧
    expect(liveBadge.parentElement).toBe(actions);
    expect(actions!.firstElementChild).toBe(liveBadge);
    const order = Array.from(actions!.children).map((node) => (node as HTMLElement).className);
    // 打开动态照片会立即进入自动播放加载态，首个按钮可能带 is-loading
    expect(order[0].split(/\s+/)).toContain('plb-live-btn');
    expect(order.slice(1)).toEqual(['plb-glass', 'plb-glass is-close', 'plb-glass is-side-toggle']);
    // 底部旧位置已移除
    expect(root!.querySelector('.plb-stage > .plb-live-btn')).toBeNull();
    expect(liveBadge.getAttribute('aria-label')).toBe('播放实况');
    // tooltip 走 tippyjs，不再用原生 title
    expect(liveBadge.hasAttribute('title')).toBe(false);
    expect(
        createTippyMock.mock.calls.some(
            ([target, opts]) =>
                target === liveBadge &&
                (opts as { content?: string } | undefined)?.content === '播放实况'
        )
    ).toBe(true);
    // 只保留实况图标，不带文字
    expect(liveBadge.textContent?.trim()).toBe('');
    const iconSvg = liveBadge.querySelector('.plb-live-icon-wrap > svg.plb-live-icon');
    expect(iconSvg).toBeTruthy();
    expect(iconSvg!.getAttribute('width')).toBe('20');
    expect(iconSvg!.getAttribute('height')).toBe('20');
    // 使用原项目（Afilmory）同款实况图标 MingCute live-photo-line
    const iconPath = iconSvg!.querySelector('path');
    expect(iconPath?.getAttribute('d')?.startsWith('M12.421 20.019')).toBe(true);
    expect(iconPath?.getAttribute('fill')).toBe('currentColor');
};

describe('灯箱实况按钮位置：DOM 与断点', () => {
    it('桌面端（PC）把实况按钮放在右上角功能按钮组最左侧', () => {
        desktop = true;
        openPhotoLightbox([photo('live', { type: 'live-photo', videoUrl: 'https://cdn.test/a.mov' })], 0);
        expect(document.querySelector('.plb')!.classList.contains('is-card-open')).toBe(true);
        assertLiveButtonInTopActionGroup();
    });

    it('移动端把实况按钮放在同一组最左侧，DOM 位置与桌面端一致', () => {
        desktop = false;
        openPhotoLightbox([photo('live', { type: 'live-photo', videoUrl: 'https://cdn.test/a.mov' })], 0);
        expect(document.querySelector('.plb')!.classList.contains('is-card-open')).toBe(false);
        assertLiveButtonInTopActionGroup();
    });

    it('带视频照片就绪时按钮在按钮组内显示，普通照片保持隐藏', () => {
        desktop = true;
        openPhotoLightbox([photo('live', { type: 'live-photo', videoUrl: 'https://cdn.test/a.mov' })], 0);
        let liveBadge = document.querySelector('.plb-live-btn') as HTMLElement;
        expect(liveBadge.hidden).toBe(false);
        expect(liveBadge.parentElement).toBe(document.querySelector('.plb-actions'));

        resetPhotoLightbox();
        openPhotoLightbox([photo('plain')], 0);
        liveBadge = document.querySelector('.plb-live-btn') as HTMLElement;
        expect(liveBadge.hidden).toBe(true);
        expect(liveBadge.parentElement).toBe(document.querySelector('.plb-actions'));
    });
});

describe('灯箱实况按钮位置：样式约束', () => {
    const css = compile('src/styles/pages/photos.scss', { style: 'expanded', quietDeps: true }).css;
    const liveRules = ruleBodies(css, (selector) => selector.includes('.plb-live-btn'));

    it('不再使用底部绝对定位，也不在任何断点里单独定位覆盖', () => {
        expect(liveRules.length).toBeGreaterThan(0);
        for (const rule of liveRules) {
            if (rule.selector.includes('::before') || rule.selector.includes('::after')) {
                // 玻璃底伪元素只允许铺满按钮自身，不能绝对定位到别处
                expect(rule.body).not.toMatch(/(^|[;\s])position\s*:\s*(fixed|sticky)/);
                continue;
            }
            expect(rule.body).not.toMatch(/(^|[;\s])position\s*:\s*(absolute|fixed)/);
            expect(rule.body).not.toMatch(/inset-(inline-start|inline-end|block-start|block-end)\s*:/);
            expect(rule.body).not.toContain('inset:');
            expect(rule.body).not.toMatch(/(^|[;\s])z-index\s*:/);
        }
    });

    it('与功能按钮组其他按钮同高（36px 偶数整像素），保持胶囊外观', () => {
        const base = liveRules.find((rule) => rule.selector === '.plb-live-btn');
        expect(base).toBeTruthy();
        expect(base!.body).toContain('block-size: 36px');
        expect(base!.body).toContain('border-radius: 999px');
        expect(base!.body).toContain('appearance: none');
        const glass = ruleBodies(css, (selector) => selector === '.plb-glass')[0];
        expect(glass).toBeTruthy();
        expect(glass.body).toContain('block-size: 36px');
        const pseudoGlass = ruleBodies(css, (selector) => selector === '.plb-live-btn::before')[0];
        expect(pseudoGlass).toBeTruthy();
        expect(pseudoGlass.body).toContain('box-sizing: border-box');
    });

    it('纯图标样式：与同组按钮同宽高（36px / 20px 偶数整像素对齐），不含文字字号样式', () => {
        const base = liveRules.find((rule) => rule.selector === '.plb-live-btn');
        expect(base).toBeTruthy();
        expect(base!.body).toContain('inline-size: 36px');
        expect(base!.body).not.toMatch(/font-size\s*:/);
        const wrapRule = ruleBodies(css, (selector) => selector === '.plb-live-icon-wrap')[0];
        expect(wrapRule).toBeTruthy();
        expect(wrapRule!.body).toContain('inline-size: 20px');
        expect(wrapRule!.body).toContain('block-size: 20px');
        const iconRule = ruleBodies(css, (selector) => selector === '.plb-live-icon')[0];
        expect(iconRule).toBeTruthy();
        expect(iconRule!.body).toContain('inline-size: 20px');
        expect(iconRule!.body).toContain('block-size: 20px');
    });
});
