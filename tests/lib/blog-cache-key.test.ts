import { describe, expect, it } from 'vitest';
import { articleCacheKey, referencedAssetsDigest, resolvePhotoSlice } from '../../src/lib/blog/cache-key';
import { publicPhotos } from '../../src/api/stores/photos';

describe('文章页增量 cacheKey', () => {
    it('包含正文 hash、上下篇 slug 与引用资源切片', () => {
        const a = articleCacheKey({ slug: 's', title: 'T', html: '<p>a</p>', prevSlug: 'p', nextSlug: 'n' });
        const b = articleCacheKey({ slug: 's', title: 'T', html: '<p>b</p>', prevSlug: 'p', nextSlug: 'n' });
        const c = articleCacheKey({ slug: 's', title: 'T', html: '<p>a</p>', prevSlug: 'p2', nextSlug: 'n' });
        expect(a).not.toBe(b);
        expect(a).not.toBe(c);
        expect(a).toContain('s:');
        expect(a).toContain(':p:n:');
    });

    it('photos 短代码引用切片变化会改变指纹', () => {
        const sample = publicPhotos[0];
        if (!sample) return;
        const params = JSON.stringify({ album: sample.albumSlugs[0] || '', limit: 3 });
        const escaped = params.replace(/"/g, '&quot;');
        const one = referencedAssetsDigest(`<blog-photos data-params="${escaped}"></blog-photos>`);
        const two = referencedAssetsDigest(`<blog-photos data-params="${escaped}"></blog-photos><blog-gallery data-images="[]"></blog-gallery>`);
        expect(one).not.toBe(two);
    });

    it('resolvePhotoSlice 支持筛选与静态 ids 锁定，过滤不存在/非公开 id', () => {
        const first = publicPhotos[0];
        if (!first) return;
        const locked = resolvePhotoSlice({ ids: [first.id, 'ph_missing'] });
        expect(locked.map((p) => p.id)).toEqual([first.id]);
        const limited = resolvePhotoSlice({ limit: 2 });
        expect(limited.length).toBeLessThanOrEqual(2);
    });
});
