import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compile } from 'sass';
import { describe, expect, it } from 'vitest';
import {
    SOFT_TILT_PATTERN,
    STRIP_HEIGHT_DESKTOP,
    STRIP_HEIGHT_MOBILE,
    computePhotoGalleryLayout,
    computeSinglePhotoLayout,
    computeStripItemLayout,
    getMemoImageSize,
    getSoftTiltDeg,
    hasMemoText,
    isShortMemoText,
    normalizeMemoMediaUrl
} from '../../src/lib/memo-media';

const root = resolve(import.meta.dirname, '../..');

describe('memo-media text helpers', () => {
    it('识别空字符串、空白与空 <p></p> 为无正文', () => {
        expect(hasMemoText('')).toBe(false);
        expect(hasMemoText('   \n\t ')).toBe(false);
        expect(hasMemoText('<p></p>')).toBe(false);
        expect(hasMemoText('<p>&nbsp; </p>')).toBe(false);
        expect(hasMemoText(null)).toBe(false);
        expect(hasMemoText('<p>你好</p>')).toBe(true);
        expect(hasMemoText('<p><img src="/a.jpg" /></p>')).toBe(true);
    });

    it('仅纯文字且短于阈值的单段内容视为短句', () => {
        expect(isShortMemoText('<p>周末停车也太困难了🫠</p>', false)).toBe(true);
        expect(isShortMemoText('<p>早</p>', true)).toBe(false);
        expect(isShortMemoText('<p>第一段</p><p>第二段</p>', false)).toBe(false);
        expect(isShortMemoText('<p>第一行<br>第二行</p>', false)).toBe(false);
        expect(isShortMemoText('<p>这是一段明显超过二十二个字的随记正文内容，不应当套用短句紧凑样式。</p>', false)).toBe(false);
        expect(isShortMemoText('<p></p>', false)).toBe(false);
    });
});

describe('memo-media size normalization', () => {
    it('改写 Memos 文件服务前缀并去掉 !<n>w 后缀', () => {
        expect(
            normalizeMemoMediaUrl('https://social.1900.live/fileserver/abc/1.jpg!1200w')
        ).toBe('https://s3.996288.xyz/abc/1.jpg');
        expect(normalizeMemoMediaUrl(undefined)).toBeNull();
    });

    it('从 imageMeta 查真实尺寸，缺尺寸或视频返回 null', () => {
        const meta = {
            'size_https://s3.996288.xyz/abc/1.jpg': { width: 1200, height: 800 },
            'size_https://s3.996288.xyz/abc/bad.jpg': { width: 0, height: 100 }
        };
        expect(
            getMemoImageSize(
                { type: 'image', externalLink: 'https://social.1900.live/fileserver/abc/1.jpg!800w' },
                meta
            )
        ).toEqual({ width: 1200, height: 800 });
        expect(
            getMemoImageSize(
                { type: 'video', externalLink: 'https://s3.996288.xyz/abc/1.jpg' },
                meta
            )
        ).toBeNull();
        expect(
            getMemoImageSize(
                { type: 'image', externalLink: 'https://s3.996288.xyz/abc/bad.jpg' },
                meta
            )
        ).toBeNull();
    });
});

describe('computeSinglePhotoLayout (方案 B 单图归正分桶)', () => {
    it('超宽图（极端扁长）保底 108px 高并带超宽角标', () => {
        const res = computeSinglePhotoLayout({ width: 767, height: 135 }, false);
        expect(res.bucket).toBe('ultrawide');
        expect(res.isSized).toBe(true);
        expect(res.style).toContain('inline-size:448px;max-inline-size:100%;');
        expect(res.style).toContain('block-size:108px;');
        expect(res.chip).toBe('超宽 5.7:1 · 点击看全');
    });

    it('轻度超宽（自然高 >= 108px）按真实比例铺开不加角标', () => {
        const res = computeSinglePhotoLayout({ width: 1200, height: 480 }, false);
        expect(res.bucket).toBe('ultrawide');
        expect(res.style).toContain('inline-size:448px;max-inline-size:100%;');
        expect(res.style).toContain('aspect-ratio:1200 / 480;');
        expect(res.chip).toBeNull();
    });

    it('按实际渲染宽 448px 计算超宽自然高：ar 3.81–4.08 不误压 108px，ar > 4.15 仍保底', () => {
        const ar38 = computeSinglePhotoLayout({ width: 895, height: 235 }, false);
        expect(ar38.bucket).toBe('ultrawide');
        expect(ar38.style).toBe('inline-size:448px;max-inline-size:100%;aspect-ratio:895 / 235;');
        expect(ar38.chip).toBeNull();

        const ar408 = computeSinglePhotoLayout({ width: 946, height: 232 }, false);
        expect(ar408.bucket).toBe('ultrawide');
        expect(ar408.style).toBe('inline-size:448px;max-inline-size:100%;aspect-ratio:946 / 232;');
        expect(ar408.chip).toBeNull();

        const ar439 = computeSinglePhotoLayout({ width: 755, height: 172 }, false);
        expect(ar439.bucket).toBe('ultrawide');
        expect(ar439.style).toBe('inline-size:448px;max-inline-size:100%;block-size:108px;');
        expect(ar439.chip).toBe('超宽 4.4:1 · 点击看全');
    });

    it('常规横图区分图加文（384px）与只有图（416px）', () => {
        const both = computeSinglePhotoLayout({ width: 1600, height: 1200 }, false);
        const only = computeSinglePhotoLayout({ width: 1600, height: 1200 }, true);
        expect(both.bucket).toBe('landscape');
        expect(both.style).toBe('inline-size:384px;max-inline-size:100%;aspect-ratio:1600 / 1200;');
        expect(only.style).toBe('inline-size:416px;max-inline-size:100%;aspect-ratio:1600 / 1200;');
    });

    it('近方图区分图加文（272px）与只有图（320px）', () => {
        const both = computeSinglePhotoLayout({ width: 783, height: 719 }, false);
        const only = computeSinglePhotoLayout({ width: 783, height: 719 }, true);
        expect(both.bucket).toBe('square');
        expect(both.style).toBe('inline-size:272px;max-inline-size:100%;aspect-ratio:783 / 719;');
        expect(only.style).toBe('inline-size:320px;max-inline-size:100%;aspect-ratio:783 / 719;');
    });

    it('常规竖图按最大高（304/352）推导目标宽度', () => {
        const both = computeSinglePhotoLayout({ width: 1055, height: 1491 }, false);
        expect(both.bucket).toBe('portrait');
        expect(both.style).toBe('inline-size:215px;max-inline-size:100%;aspect-ratio:1055 / 1491;max-block-size:304px;');

        const only = computeSinglePhotoLayout({ width: 1024, height: 1536 }, true);
        expect(only.bucket).toBe('portrait');
        expect(only.style).toBe('inline-size:235px;max-inline-size:100%;aspect-ratio:1024 / 1536;max-block-size:352px;');
    });

    it('超长竖图钳制 9:16、顶对齐并带长图角标', () => {
        const res = computeSinglePhotoLayout({ width: 966, height: 2147 }, false);
        expect(res.bucket).toBe('tall');
        expect(res.objectPosition).toBe('top center');
        expect(res.chip).toBe('长图 966×2147');
        expect(res.style).toBe('inline-size:176px;max-inline-size:100%;aspect-ratio:9 / 16;max-block-size:312px;');
    });

    it('缺尺寸兜底为 4:3 且标记未 sized', () => {
        const res = computeSinglePhotoLayout(null, false);
        expect(res.bucket).toBe('unsized');
        expect(res.isSized).toBe(false);
        expect(res.style).toBe('inline-size:384px;max-inline-size:100%;aspect-ratio:4 / 3;');
        expect(res.chip).toBeNull();
    });
});

describe('computeStripItemLayout (方案 B 多图微倾斜叠放，无白底相框)', () => {
    it('getSoftTiltDeg 按预设轻柔角度循环 [-1.8, 1.4, -1.2, 2.0, -1.5]', () => {
        expect(Array.from({ length: 6 }, (_, i) => getSoftTiltDeg(i))).toEqual([
            ...SOFT_TILT_PATTERN,
            SOFT_TILT_PATTERN[0]
        ]);
    });

    it('真实宽高比钳制到 [0.56, 2.2]，输出桌面(128px)/手机(104px)整数宽与轻倾斜 --tilt', () => {
        const tall = computeStripItemLayout({ width: 1216, height: 2640 }, 0);
        expect(tall.bucket).toBe('tall');
        expect(tall.objectPosition).toBe('top center');
        expect(tall.style).toBe(
            `--photo-w-desktop:${Math.round(STRIP_HEIGHT_DESKTOP * 0.56)}px;--photo-w-mobile:${Math.round(STRIP_HEIGHT_MOBILE * 0.56)}px;--tilt:-1.8deg;`
        );

        const ultraWide = computeStripItemLayout({ width: 767, height: 135 }, 1);
        expect(ultraWide.bucket).toBe('ultrawide');
        expect(ultraWide.objectPosition).toBe('center');
        expect(ultraWide.style).toBe(
            `--photo-w-desktop:${Math.round(STRIP_HEIGHT_DESKTOP * 2.2)}px;--photo-w-mobile:${Math.round(STRIP_HEIGHT_MOBILE * 2.2)}px;--tilt:1.4deg;`
        );

        const regular = computeStripItemLayout({ width: 1080, height: 1920 }, 2);
        const ar = 1080 / 1920; // 0.5625 < 0.58 -> top center
        expect(regular.objectPosition).toBe('top center');
        expect(regular.style).toBe(
            `--photo-w-desktop:${Math.round(STRIP_HEIGHT_DESKTOP * ar)}px;--photo-w-mobile:${Math.round(STRIP_HEIGHT_MOBILE * ar)}px;--tilt:-1.2deg;`
        );

        const landscape = computeStripItemLayout({ width: 1920, height: 1080 }, 3);
        const lar = 1920 / 1080;
        expect(landscape.bucket).toBe('landscape');
        expect(landscape.objectPosition).toBe('center');
        expect(landscape.style).toBe(
            `--photo-w-desktop:${Math.round(STRIP_HEIGHT_DESKTOP * lar)}px;--photo-w-mobile:${Math.round(STRIP_HEIGHT_MOBILE * lar)}px;--tilt:2deg;`
        );
    });

    it('缺尺寸兜底 4/3 且标记未 sized；视频按 16/9 保留可操作宽度与倾角', () => {
        const unsized = computeStripItemLayout(null, 4);
        expect(unsized.bucket).toBe('unsized');
        expect(unsized.isSized).toBe(false);
        expect(unsized.objectPosition).toBe('center');
        expect(unsized.style).toBe(
            `--photo-w-desktop:${Math.round(STRIP_HEIGHT_DESKTOP * (4 / 3))}px;--photo-w-mobile:${Math.round(STRIP_HEIGHT_MOBILE * (4 / 3))}px;--tilt:-1.5deg;`
        );

        const video = computeStripItemLayout(null, 0, 'video');
        expect(video.bucket).toBe('video');
        expect(video.isSized).toBe(true);
        expect(video.style).toContain('--photo-w-desktop:228px;');
        expect(video.style).toContain('--photo-w-mobile:185px;');
        expect(video.style).toContain('--tilt:-1.8deg;');
    });
});

describe('computePhotoGalleryLayout (方案 B 画廊模式)', () => {
    it('单视频保持 single-video，单图走 single 归正', () => {
        const v = computePhotoGalleryLayout([{ type: 'video', size: null }], false);
        expect(v.layout).toBe('single-video');
        expect(v.items[0].bucket).toBe('video');
        expect(v.items[0].style).toBe('');

        const s = computePhotoGalleryLayout([{ type: 'image', size: { width: 1024, height: 1536 } }], true);
        expect(s.layout).toBe('single');
        expect(s.items[0].bucket).toBe('portrait');
        expect(s.items[0].style).not.toContain('--tilt');
    });

    it('2–9 张统一走 strip 且上限裁至 9 项，输出 --photo-w-* 与 --tilt', () => {
        const two = computePhotoGalleryLayout([
            { type: 'image', size: { width: 1080, height: 1920 } },
            { type: 'image', size: { width: 1920, height: 1080 } }
        ]);
        expect(two.layout).toBe('strip');
        expect(two.items).toHaveLength(2);
        expect(two.items[0].style).toContain('--photo-w-desktop:');
        expect(two.items[0].style).toContain('--photo-w-mobile:');
        expect(two.items[0].style).toContain('--tilt:-1.8deg;');
        expect(two.items[1].style).toContain('--tilt:1.4deg;');

        const many = computePhotoGalleryLayout(
            Array.from({ length: 11 }, () => ({
                type: 'image' as const,
                size: { width: 1333, height: 903 }
            }))
        );
        expect(many.layout).toBe('strip');
        expect(many.items).toHaveLength(9);
    });
});

describe('方案 B 模板与样式接线', () => {
    it('仅移除拍立得白底相框，保留倾斜/叠压/悬停回正/右侧让位、气泡统一包裹、折叠 10rem、居中胶囊按钮与翻页圆钮', () => {
        const ledgerMemo = readFileSync(resolve(root, 'src/components/islands/LedgerMemo.astro'), 'utf8');
        const timelineJs = readFileSync(resolve(root, 'src/lib/client/timeline/photo-stack.ts'), 'utf8');
        const css = compile('src/styles/pages/timeline.scss', { style: 'expanded', quietDeps: true }).css;

        expect(ledgerMemo).not.toContain('photoTilt');
        expect(ledgerMemo).not.toContain('1.618');
        expect(ledgerMemo).not.toContain('is-grid-');
        expect(ledgerMemo).not.toMatch(/polaroid/i);
        expect(ledgerMemo).toContain('{hasText && (');
        expect(ledgerMemo).toContain('memo-more-bar');
        expect(ledgerMemo).toContain('memo-photo-stack is-${gallery.layout}');
        expect(ledgerMemo).toContain('memo-photo-nav is-prev');
        expect(ledgerMemo).toContain('memo-photo-nav is-next');
        expect(ledgerMemo).toContain('data-photo-nav="prev"');
        expect(ledgerMemo).toContain('data-photo-nav="next"');

        expect(timelineJs).not.toContain('1.618');
        expect(timelineJs).not.toContain('setPhotoSize');
        expect(timelineJs).not.toContain('is-grid-');
        expect(timelineJs).not.toContain('is-flex-2-mix');
        expect(timelineJs).not.toMatch(/polaroid/i);
        expect(timelineJs).toContain('setActive');
        expect(timelineJs).toContain("'is-right'");
        expect(timelineJs).toContain("'is-active'");
        expect(timelineJs).toContain("'is-strip'");
        expect(timelineJs).toContain('syncGalleryNav');
        expect(timelineJs).toContain('data-photo-nav="prev"');
        expect(timelineJs).toContain('galleryReady');
        expect(timelineJs).toContain('loadedmetadata');

        expect(css).not.toMatch(/polaroid/i);
        expect(css).not.toMatch(/\.memo-photo-stack\.is-strip\s*>\s*\.memo-photo\s*\{[^}]*background:\s*#fff/i);
        expect(css).toContain('var(--tilt, 0deg)');
        expect(css).toContain('margin-inline-start: -0.6rem;');
        expect(css).toContain('.is-right');
        // 原有悬停动画必须完整保留：中心点归位 + 抬起 + 回正 + 放大，右侧让位 1.25rem
        expect(css).toContain('transform-origin: center');
        expect(css).toContain('translateX(1.25rem)');
        expect(css).toContain('translateY(-2px) rotate(0deg) scale(1.035)');
        expect(css).toContain('transform: scale(1.015)');
        expect(css).toContain('transition: transform 200ms');
        expect(css).toContain('translateX(0.8rem)');
        expect(css).not.toContain('translateX(0.95rem)');
        expect(css).not.toMatch(/translateY\(-2px\) rotate\(0deg\)(?! scale)/);
        expect(css).toContain('.memo-block::before');
        expect(css).not.toContain('.memo-block.img-only::before');
        expect(css).not.toContain('.memo-block.img-only');
        expect(css).not.toContain(':not(.img-only)');
        // .rx-card--fit 必须与 .memo-block 共享 38rem 上限，避免 .rx-dock 横向飞出气泡
        expect(css).toMatch(/\.rx-card--fit\s*\{[^}]*max-inline-size:\s*min\(100%,\s*38rem\);/);
        expect(css).toMatch(/\.rx-card--fit\s*>\s*\.memo-block\s*\{[^}]*max-inline-size:\s*100%;/);
        expect(css).toContain('gap: 0.625rem;');
        expect(css).toContain('max-block-size: 10rem;');
        expect(css).toContain('.memo-more-bar');
        expect(css).toContain('border-radius: 999px;');
        expect(css).toContain('.memo-photo-nav');
        expect(css).toContain('[data-gallery-ready=true]');
        expect(css).toContain('.memo-photo-stack.is-strip');
        expect(css).toMatch(/\.memo-block:has\(\.memo-photo-stack\.is-strip\)\s*\{[^}]*gap:\s*0;[^}]*padding-block-end:\s*0;/);
        expect(css).toMatch(/\.memo-photo-stack\.is-strip\s*\{[^}]*padding:\s*0\.75rem 1\.25rem 0\.72rem 0\.65rem;/);
        expect(css).toMatch(/@media\s*\(max-width:\s*34rem\)\s*\{[\s\S]*?\.memo-photo-stack\.is-strip\s*\{[^}]*padding:\s*0\.75rem 1rem 0\.72rem 0\.55rem;/);
        expect(css).toMatch(/\.memo-block\s*>\s*\.memo-photo-gallery:first-child\s*>\s*\.memo-photo-stack\.is-strip\s*\{[^}]*padding-block-start:\s*0\.5rem;/);
        expect(css).toContain('--photo-h: 8rem;');
        expect(css).toContain('inline-size: var(--photo-w-desktop);');
        expect(css).toContain('--photo-h: 6.5rem;');
        expect(css).toContain('inline-size: var(--photo-w-mobile);');
        expect(css).toContain('scrollbar-width: thin;');
        expect(css).not.toContain('@media (hover: hover)');
        expect(css).not.toContain('is-grid-4-tall');
        expect(css).not.toContain('is-grid-3-feat');
        expect(css).not.toContain('is-flex-2-mix');
    });
});
