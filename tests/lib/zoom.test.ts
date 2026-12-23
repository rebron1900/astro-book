import { readFileSync } from 'node:fs';
import { compile } from 'sass';
import { describe, expect, it } from 'vitest';
import {
    ZOOM_DOUBLE_CLICK_SCALE,
    clampPanOffset,
    computeFlipTransform,
    computeZoomAnchorOffset,
    extractWidthHint,
    fitBox,
    isRectVisibleInViewport,
    selectBestCandidate
} from '../../src/lib/client/lightbox';

function getLastNumericDeclaration(css: string, selector: string, property: string) {
    const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rule = new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`, 'g');
    const declaration = new RegExp(`${property}\\s*:\\s*(-?\\d+)`);
    let value: number | null = null;

    for (const match of css.matchAll(rule)) {
        const propertyMatch = match[1].match(declaration);
        if (propertyMatch) value = Number(propertyMatch[1]);
    }

    return value;
}

describe('图片缩放全局样式', () => {
    const css = compile('src/styles/book.scss', { style: 'expanded', quietDeps: true }).css;
    const lightboxScss = readFileSync('src/styles/blocks/_lightbox.scss', 'utf8');

    it('放大图片的层级高于遮罩', () => {
        const overlayZIndex = getLastNumericDeclaration(css, '.lb', 'z-index');
        const imageZIndex = getLastNumericDeclaration(css, '.lb-img', 'z-index');

        expect(overlayZIndex).not.toBeNull();
        expect(imageZIndex).not.toBeNull();
        expect(imageZIndex!).toBeGreaterThan(overlayZIndex!);
    });

    it('灯箱动效仅走 GPU 合成属性，并支持开关双向过渡与减弱动态偏好', () => {
        expect(lightboxScss).not.toContain('will-change: width');
        expect(lightboxScss).toContain('will-change: transform, clip-path');
        expect(lightboxScss).toContain('.lb.is-open .lb-overlay');
        expect(lightboxScss).toContain('.lb.is-closing .lb-overlay');
        expect(lightboxScss).toContain('prefers-reduced-motion: reduce');
    });
});

describe('图片灯箱核心几何与候选逻辑', () => {
    it('extractWidthHint 兼容 R2、CDN !Nw、Unsplash w= 与 NeoDB 尺寸后缀', () => {
        expect(extractWidthHint('https://s3.996288.xyz/cdn-cgi/image/width=1280%2Cquality=80/a.jpg')).toBe(1280);
        expect(extractWidthHint('https://cdn.1900.live/photo.jpg!1800w')).toBe(1800);
        expect(extractWidthHint('https://images.unsplash.com/photo-1?auto=format&w=1400')).toBe(1400);
        expect(extractWidthHint('https://neodb.social/m/item/200x200_q80.jpg')).toBe(200);
        expect(extractWidthHint('https://example.com/plain.jpg')).toBe(0);
    });

    it('selectBestCandidate 在 Retina 屏下挑选不低于视口密度的最小高清图', () => {
        const r2Srcset = [240, 480, 960, 1280, 1920]
            .map((w) => `https://s3.996288.xyz/cdn-cgi/image/width=${w}%2Cquality=80/p.jpg ${w}w`)
            .join(', ');

        // 390px × 2dpr = 780px → 选 960w，而不是偏糊的 480w
        expect(selectBestCandidate(r2Srcset, 'fallback.jpg', 390, 2)).toEqual({
            url: 'https://s3.996288.xyz/cdn-cgi/image/width=960%2Cquality=80/p.jpg',
            width: 960
        });

        // 1440px × 2dpr（封顶 2048px）→ 选最大 1920w
        expect(selectBestCandidate(r2Srcset, 'fallback.jpg', 1440, 2)).toEqual({
            url: 'https://s3.996288.xyz/cdn-cgi/image/width=1920%2Cquality=80/p.jpg',
            width: 1920
        });
    });

    it('fitBox 限制在视口 92%×90% 内且不把小图硬拉超原宽', () => {
        const small = fitBox(1, 200, 1280, 800);
        expect(small.width).toBe(200);
        expect(small.height).toBe(200);
        expect(small.left).toBe(540);
        expect(small.top).toBe(300);

        const tall = fitBox(0.5, 1600, 1280, 800);
        expect(tall.height).toBeCloseTo(720, 1);
        expect(tall.width).toBeCloseTo(360, 1);
    });

    it('computeFlipTransform 为裁切方形缩略图生成无拉伸等比缩放与对称 clip-path', () => {
        const target = { width: 800, height: 400, left: 240, top: 200 };
        const croppedSquareThumb = { width: 100, height: 100, left: 50, top: 100 };
        const flip = computeFlipTransform(croppedSquareThumb, target, 8);

        // 高比 100/400 = 0.25 > 宽比 100/800 = 0.125 → 等比 scale 0.25，左右各裁 (800 - 100/0.25)/2 = 200px
        expect(flip.scale).toBeCloseTo(0.25, 4);
        expect(flip.transform).toBe('translate3d(-540.00px, -250.00px, 0) scale(0.2500)');
        expect(flip.clipPath).toBe('inset(0.00px 200.00px 0.00px 200.00px round 32.00px)');
    });

    it('isRectVisibleInViewport 准确区分视口内缩略图与滚出视口的缩略图', () => {
        expect(isRectVisibleInViewport({ left: 100, top: 100, width: 200, height: 150 }, 1280, 800)).toBe(true);
        expect(isRectVisibleInViewport({ left: 100, top: -200, width: 200, height: 150 }, 1280, 800)).toBe(false);
        expect(isRectVisibleInViewport({ left: 1300, top: 100, width: 200, height: 150 }, 1280, 800)).toBe(false);
        expect(isRectVisibleInViewport({ left: 100, top: 100, width: 0, height: 0 }, 1280, 800)).toBe(false);
    });

    it('clampPanOffset 与 computeZoomAnchorOffset 保证双击锚点静止且不拖出空白', () => {
        expect(ZOOM_DOUBLE_CLICK_SCALE).toBe(2.5);
        expect(clampPanOffset(120, 600, 1280)).toBe(0);
        expect(clampPanOffset(720, 2000, 1000)).toBe(500);
        expect(clampPanOffset(-720, 2000, 1000)).toBe(-500);
        expect(computeZoomAnchorOffset(600, 500, 0, 1, 2.5)).toBeCloseTo(-150, 4);
        expect(computeZoomAnchorOffset(500, 500, 0, 1, 2.5)).toBeCloseTo(0, 4);
    });
});
