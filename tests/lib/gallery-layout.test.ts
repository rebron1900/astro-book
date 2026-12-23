import { describe, expect, it } from 'vitest';
import { chunkGalleryRows, getGalleryImageSize, getGalleryItemLayout, normalizeGallerySrc, type GallerySize } from '../../src/lib/blog/gallery-layout';

const meta: Record<string, GallerySize | undefined> = {
    'size_https://cdn.example/land.jpg': { width: 2000, height: 1000 }, // 2:1
    'size_https://cdn.example/port.jpg': { width: 1080, height: 1920 }, // 9:16
    'size_https://cdn.example/square.jpg': { width: 800, height: 800 },
    'size_https://s3.996288.xyz/a.jpg': { width: 1200, height: 800 },
    'size_https://cdn.example/broken.jpg': { width: 0, height: 100 }
};

describe('chunkGalleryRows：每行最多 3 张 + 防孤图', () => {
    const n = (count: number) => Array.from({ length: count }, (_, i) => i);

    it('4 张 → 2+2（不再出现 3+1 孤图）', () => {
        expect(chunkGalleryRows(n(4)).map((row) => row.length)).toEqual([2, 2]);
    });

    it('7 张 → 3+2+2', () => {
        expect(chunkGalleryRows(n(7)).map((row) => row.length)).toEqual([3, 2, 2]);
    });

    it('10 张 → 3+3+2+2', () => {
        expect(chunkGalleryRows(n(10)).map((row) => row.length)).toEqual([3, 3, 2, 2]);
    });

    it('1/2/3/5/6/8/9 张保持自然切分', () => {
        expect(chunkGalleryRows(n(1)).map((r) => r.length)).toEqual([1]);
        expect(chunkGalleryRows(n(2)).map((r) => r.length)).toEqual([2]);
        expect(chunkGalleryRows(n(3)).map((r) => r.length)).toEqual([3]);
        expect(chunkGalleryRows(n(5)).map((r) => r.length)).toEqual([3, 2]);
        expect(chunkGalleryRows(n(6)).map((r) => r.length)).toEqual([3, 3]);
        expect(chunkGalleryRows(n(8)).map((r) => r.length)).toEqual([3, 3, 2]);
        expect(chunkGalleryRows(n(9)).map((r) => r.length)).toEqual([3, 3, 3]);
    });

    it('不丢项、不改顺序', () => {
        const items = n(11);
        expect(chunkGalleryRows(items).flat()).toEqual(items);
    });

    it('空数组与非法 maxPerRow', () => {
        expect(chunkGalleryRows([])).toEqual([]);
        expect(() => chunkGalleryRows(n(3), 0)).toThrow();
    });
});

describe('gallery 尺寸与比例', () => {
    it('按 image-meta 取真实比例', () => {
        expect(getGalleryImageSize('https://cdn.example/land.jpg', meta)).toEqual({ width: 2000, height: 1000 });
        expect(getGalleryItemLayout('https://cdn.example/port.jpg', meta)).toEqual({
            ratio: 1080 / 1920,
            fallback: false,
            size: { width: 1080, height: 1920 }
        });
    });

    it('去掉 cdn 的 !<n>w 后缀后仍能命中', () => {
        expect(getGalleryImageSize('https://cdn.example/land.jpg!640w', meta)).toEqual({ width: 2000, height: 1000 });
    });

    it('memos 旧域名映射到对象存储后再查', () => {
        expect(getGalleryImageSize('https://social.1900.live/fileserver/a.jpg', meta)).toEqual({ width: 1200, height: 800 });
    });

    it('缺元数据或尺寸非法 → 回退 1 并标记 fallback', () => {
        expect(getGalleryItemLayout('https://cdn.example/missing.jpg', meta)).toEqual({ ratio: 1, fallback: true });
        expect(getGalleryItemLayout('https://cdn.example/broken.jpg', meta)).toEqual({ ratio: 1, fallback: true });
        expect(getGalleryItemLayout('', meta)).toEqual({ ratio: 1, fallback: true });
    });

    it('normalizeGallerySrc 空值安全', () => {
        expect(normalizeGallerySrc(undefined)).toBe('');
        expect(normalizeGallerySrc('https://cdn.example/a.jpg!1280w')).toBe('https://cdn.example/a.jpg');
    });

    it('真实 image-meta.json 能命中线上相册图片（抽样）', () => {
        const size = getGalleryImageSize('https://cdn.1900.live/assets/2025/06/5mmexport1748795208556_compressed.jpeg');
        expect(size).toEqual({ width: 1707, height: 1280 });
    });
});
