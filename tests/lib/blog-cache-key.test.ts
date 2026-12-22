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

describe('photos limit 与 cacheKey frontmatter 覆盖', () => {
    it('limit 只接受正整数：NaN/负数/0 回落到不限或默认', async () => {
        const { normalizePhotoLimit } = await import('../../src/lib/blog/cache-key');
        expect(normalizePhotoLimit(3)).toBe(3);
        expect(normalizePhotoLimit('4')).toBe(4);
        expect(normalizePhotoLimit(0)).toBeNull();
        expect(normalizePhotoLimit(-2)).toBeNull();
        expect(normalizePhotoLimit('abc')).toBeNull();
        expect(normalizePhotoLimit(undefined)).toBeNull();
    });

    it('frontmatter（头图/摘要/标签/发布时间）变化会改变 cacheKey', () => {
        const base = {
            slug: 's',
            title: 'T',
            html: '<p>a</p>',
            prevSlug: 'p',
            nextSlug: 'n',
            meta: { feature_image: 'https://x/1.jpg', excerpt: 'e', tags: ['a'], published_at: '2026-01-01' }
        };
        const same = articleCacheKey({ ...base });
        const changedFeature = articleCacheKey({ ...base, meta: { ...base.meta, feature_image: 'https://x/2.jpg' } });
        const changedExcerpt = articleCacheKey({ ...base, meta: { ...base.meta, excerpt: 'e2' } });
        const changedTags = articleCacheKey({ ...base, meta: { ...base.meta, tags: ['a', 'b'] } });
        const changedDate = articleCacheKey({ ...base, meta: { ...base.meta, published_at: '2026-01-02' } });
        for (const changed of [changedFeature, changedExcerpt, changedTags, changedDate]) {
            expect(changed).not.toBe(same);
        }
    });
});
