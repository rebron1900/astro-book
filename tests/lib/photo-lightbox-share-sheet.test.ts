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
    createImageLoader: () => ({ load: () => {}, cancel: () => {} })
}));

import { openPhotoLightbox, resetPhotoLightbox } from '../../src/lib/client/photo-lightbox';
import type { PhotoItem } from '../../src/lib/photos/types';

type Dom = ReturnType<typeof parseHTML>;

const photo = (id: string): PhotoItem =>
    ({
        id,
        albumIds: [],
        albumSlugs: ['leiduomanying'],
        width: 3000,
        height: 4000,
        title: '雪峰云端',
        caption: '蓝天白云下，巍峨的雪山在阳光下闪耀。',
        tags: ['自然风光', '山川'],
        dateTaken: '2025-05-03T10:35:00.000Z',
        originalUrl: `https://cdn.test/${id}/orig.jpg`,
        thumbUrl: `https://cdn.test/${id}/thumb.jpg`,
        exif: { model: '2203121C', focalLength: '22mm', fNumber: 1.4, exposureTime: '1/120s', iso: 50 }
    }) as PhotoItem;

let dom: Dom;

const setup = () => {
    dom = parseHTML('<!doctype html><html><body></body></html>');
    const { document, window } = dom;
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    vi.stubGlobal('HTMLElement', window.HTMLElement);
    if (window.CustomEvent) vi.stubGlobal('CustomEvent', window.CustomEvent);
    (window.HTMLElement.prototype as unknown as { scrollTo: () => void }).scrollTo = () => {};
    vi.stubGlobal('navigator', { clipboard: undefined });
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
            throw new Error('offline');
        })
    );
    vi.stubGlobal(
        'Image',
        class {
            decoding = '';
            loading = '';
            src = '';
            decode = async () => {};
        }
    );
    (window as unknown as { matchMedia: (query: string) => Record<string, unknown> }).matchMedia = (query: string) => ({
        matches: query.includes('58.0625'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {}
    });
};

beforeEach(() => {
    setup();
});

afterEach(() => {
    resetPhotoLightbox();
    vi.unstubAllGlobals();
});

describe('灯箱分享面板', () => {
    it('点击右上角分享按钮打开面板：提供 4 套样式与保存/分享/复制链接动作', () => {
        openPhotoLightbox([photo('p1')], 0, { leiduomanying: '勒多曼因' });
        const root = document.querySelector('.plb')!;
        const shareBtn = root.querySelector<HTMLButtonElement>('.plb-actions button[aria-label="分享"]')!;
        expect(shareBtn).toBeTruthy();
        expect(root.querySelector('.plb-share')).toBeNull();

        shareBtn.click();

        const sheet = root.querySelector<HTMLElement>('.plb-share')!;
        expect(sheet).toBeTruthy();
        expect(sheet.hidden).toBe(false);
        const styles = sheet.querySelectorAll('.plb-share-style');
        expect(styles.length).toBe(4);
        expect(Array.from(styles).map((node) => node.getAttribute('data-style'))).toEqual(['v1', 'v2', 'v3', 'v4']);
        expect(Array.from(styles).map((node) => node.textContent?.trim())).toEqual(['V1 · 极简白底', 'V2 · 暗调毛玻璃', 'V3 · 杂志画报', 'V4 · 全幅沉浸']);
        const actionTexts = Array.from(sheet.querySelectorAll('.plb-share-action')).map((node) => node.textContent?.trim());
        expect(actionTexts).toEqual(['分享图片', '保存图片', '复制链接']);
        // 默认选中 V1
        expect(sheet.querySelector('.plb-share-style[data-style="v1"]')?.getAttribute('aria-checked')).toBe('true');
    });

    it('切换样式会更新选中态；关闭后再次打开保留上次选择', () => {
        openPhotoLightbox([photo('p1')], 0, { leiduomanying: '勒多曼因' });
        const root = document.querySelector('.plb')!;
        const shareBtn = root.querySelector<HTMLButtonElement>('.plb-actions button[aria-label="分享"]')!;
        shareBtn.click();
        const sheet = root.querySelector<HTMLElement>('.plb-share')!;
        (sheet.querySelector('.plb-share-style[data-style="v3"]') as HTMLElement).click();
        expect(sheet.querySelector('.plb-share-style[data-style="v3"]')?.getAttribute('aria-checked')).toBe('true');
        expect(sheet.querySelector('.plb-share-style[data-style="v1"]')?.getAttribute('aria-checked')).toBe('false');

        (sheet.querySelector('.plb-share-close') as HTMLElement).click();
        expect(sheet.hidden).toBe(true);

        shareBtn.click();
        expect(sheet.hidden).toBe(false);
        expect(sheet.querySelector('.plb-share-style[data-style="v3"]')?.getAttribute('aria-checked')).toBe('true');
    });

    it('关闭灯箱时收起分享面板', () => {
        openPhotoLightbox([photo('p1'), photo('p2')], 0, { leiduomanying: '勒多曼因' });
        const root = document.querySelector('.plb')!;
        const shareBtn = root.querySelector<HTMLButtonElement>('.plb-actions button[aria-label="分享"]')!;
        shareBtn.click();
        const sheet = root.querySelector<HTMLElement>('.plb-share')!;
        expect(sheet.hidden).toBe(false);

        (root.querySelector('.plb-glass.is-close') as HTMLElement).click();
        expect(sheet.hidden).toBe(true);
    });
});
