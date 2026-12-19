import { describe, expect, it } from 'vitest';
import type { PhotoItem } from '../../src/lib/photos/types';
import {
    SHARE_CARD_STYLES,
    shareCameraModel,
    shareCardDimensions,
    shareCardOutputScale,
    shareDateLabel,
    shareExpoLine,
    shareFullExifParts,
    shareMetaLine,
    wrapShareText
} from '../../src/lib/client/lightbox/share-card';

const photo = (patch: Partial<PhotoItem> = {}): PhotoItem =>
    ({
        id: 'ph_test',
        albumIds: [],
        albumSlugs: ['leiduomanying'],
        width: 3000,
        height: 4000,
        title: '雪峰云端',
        caption: '蓝天白云下，巍峨的雪山在阳光下闪耀。',
        tags: ['自然风光', '山川', '晴天'],
        dateTaken: '2025-05-03T10:35:00.000Z',
        originalUrl: 'https://photos.test/orig.jpg',
        thumbUrl: 'https://photos.test/thumb.webp',
        exif: { make: 'Xiaomi', model: '2203121C', exposureTime: '1/120s', focalLength: '22mm', fNumber: 1.4, iso: 50 },
        ...patch
    }) as PhotoItem;

describe('分享图数据口径', () => {
    it('四套样式与样张编号一致', () => {
        expect(SHARE_CARD_STYLES.map((style) => style.id)).toEqual(['v1', 'v2', 'v3', 'v4']);
        expect(SHARE_CARD_STYLES.map((style) => style.name)).toEqual(['极简白底', '暗调毛玻璃', '杂志画报', '全幅沉浸']);
    });

    it('机型映射：2203121C 显示为 Xiaomi 12S Ultra，其余保留原值', () => {
        expect(shareCameraModel(photo())).toBe('Xiaomi 12S Ultra');
        expect(shareCameraModel(photo({ exif: { model: 'iPhone 15 Pro' } }))).toBe('iPhone 15 Pro');
        expect(shareCameraModel(photo({ exif: {} }))).toBe('');
    });

    it('日期按上海时区格式化为 YYYY.MM.DD', () => {
        expect(shareDateLabel(photo())).toBe('2025.05.03');
        // 18:30 UTC 在上海已是次日 02:30
        expect(shareDateLabel(photo({ dateTaken: '2025-05-03T18:30:00.000Z' }))).toBe('2025.05.04');
        // 无时区日期按本地/UTC 解析后仍是同一天
        expect(shareDateLabel(photo({ dateTaken: '2026-12-16' }))).toBe('2026.12.16');
        expect(shareDateLabel(photo({ dateTaken: null }))).toBe('');
    });

    it('V1 两行参数与 V4 参数分段', () => {
        expect(shareMetaLine(photo())).toBe('Xiaomi 12S Ultra · 22mm · f/1.4');
        expect(shareExpoLine(photo())).toBe('1/120s · ISO 50');
        expect(shareFullExifParts(photo())).toEqual(['22mm', 'f/1.4', '1/120s', 'ISO 50']);
        expect(shareMetaLine(photo({ exif: {} }))).toBe('');
        expect(shareExpoLine(photo({ exif: {} }))).toBe('');
        expect(shareFullExifParts(photo({ exif: {} }))).toEqual([]);
    });

    it('V1–V3 固定 1200×630，V4 高度随照片比例伸缩', () => {
        expect(shareCardDimensions('v1', 3000, 4000)).toEqual({ width: 1200, height: 630 });
        expect(shareCardDimensions('v2', 4000, 3000)).toEqual({ width: 1200, height: 630 });
        expect(shareCardDimensions('v3', 1000, 1000)).toEqual({ width: 1200, height: 630 });
        expect(shareCardDimensions('v4', 9, 16)).toEqual({ width: 1200, height: 2133 });
        expect(shareCardDimensions('v4', 4, 3)).toEqual({ width: 1200, height: 900 });
        expect(shareCardDimensions('v4', 16, 9)).toEqual({ width: 1200, height: 675 });
        // 全景 3.16:1
        expect(shareCardDimensions('v4', 316, 100)).toEqual({ width: 1200, height: 380 });
    });

    it('输出倍率 2× 封顶且总像素不超过 ~6MP', () => {
        expect(shareCardOutputScale(1200, 630)).toBe(2);
        const tallScale = shareCardOutputScale(1200, 2133);
        expect(tallScale).toBeLessThan(2);
        expect(1200 * tallScale * 2133 * tallScale).toBeLessThanOrEqual(6_000_000.1);
    });
});

describe('分享图文本折行', () => {
    const measure = (text: string) => Array.from(text).length * 10;

    it('按宽度折行，空文本返回空数组', () => {
        expect(wrapShareText('', 40, 2, measure)).toEqual([]);
        expect(wrapShareText('一二三四五六七八', 40, 2, measure)).toEqual(['一二三四', '五六七八']);
        expect(wrapShareText('第一段\n第二段', 100, 3, measure)).toEqual(['第一段', '第二段']);
    });

    it('超出最大行数时最后一行加省略号并保留在宽度内', () => {
        const lines = wrapShareText('一二三四五六七八', 40, 1, measure);
        expect(lines).toEqual(['一二三…']);
        expect(measure(lines[0])).toBeLessThanOrEqual(40);
    });

    it('拉丁单词按词折行，超长无空格 token 按字符硬断', () => {
        expect(wrapShareText('hello world', 60, 3, measure)).toEqual(['hello', 'world']);
        expect(wrapShareText('abcdefghij', 40, 3, measure)).toEqual(['abcd', 'efgh', 'ij']);
    });
});
