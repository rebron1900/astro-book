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
