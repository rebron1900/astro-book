import { describe, expect, it } from 'vitest';
import { validateBlogIntegrity } from '../../scripts/lib/blog-integrity.mjs';
import photosJson from '../../src/data/photos.json';

describe('构建期 fail-closed 隐私校验', () => {
    const publicPhoto = (photosJson as any).photos.find((p: any) => p.visibility === 'public');

    it('引用公开照片 / 已索引卡片通过', () => {
        const result = validateBlogIntegrity(
            {
                posts: [
                    {
                        slug: 'ok',
                        html: `<blog-photos data-params="${JSON.stringify({ ids: [publicPhoto.id] }).replace(/"/g, '&quot;')}"></blog-photos><blog-card kind="memo" id="m1"></blog-card>`
                    }
                ],
                pages: []
            },
            { cards: { memo: { m1: { rid: 'memo:m1', data: {} } } } }
        );
        expect(result.ok).toBe(true);
    });

    it('引用不存在或非公开照片 / 卡片直接报错', () => {
        const missingPhoto = validateBlogIntegrity({
            posts: [{ slug: 'bad', html: '<blog-photos data-params="{&quot;ids&quot;:[&quot;ph_nonexistent&quot;]}"></blog-photos>' }],
            pages: []
        });
        expect(missingPhoto.ok).toBe(false);
        expect(missingPhoto.errors.join()).toContain('photos 短代码');

        const missingCard = validateBlogIntegrity(
            { posts: [{ slug: 'bad2', html: '<blog-card kind="memo" id="m_private"></blog-card>' }], pages: [] },
            { cards: { memo: {} } }
        );
        expect(missingCard.ok).toBe(false);
        expect(missingCard.errors.join()).toContain('card 短代码');
    });
});

describe('构建期 fail-closed：属性顺序不再是契约', () => {
    it('kind/id 重排、data-fallback 前置/缺失都仍能拦截非公开卡片', () => {
        const variants = [
            '<blog-card id="m_private" kind="memo"></blog-card>',
            '<blog-card data-fallback="兜底" id="m_private" kind="memo"></blog-card>',
            "<blog-card id='m_private' kind='memo'></blog-card>"
        ];
        for (const html of variants) {
            const result = validateBlogIntegrity({ posts: [{ slug: 'bad', html }], pages: [] }, { cards: { memo: {} } });
            expect(result.ok).toBe(false);
            expect(result.errors.join()).toContain('card 短代码');
        }
    });

    it('缺少 kind/id 的卡片标签同样报错（不会静默放过）', () => {
        const result = validateBlogIntegrity({ posts: [{ slug: 'bad', html: '<blog-card data-fallback="x"></blog-card>' }], pages: [] });
        expect(result.ok).toBe(false);
        expect(result.errors.join()).toContain('缺少 kind/id');
    });
});
