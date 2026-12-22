/**
 * 站点自有页面的兜底元数据（标题/摘要/日期）。
 *
 * now / links / douban / map 等页面过去从 Ghost pages 取标题与摘要；
 * 切换到 Obsidian 内容源后不再迁移这些 Ghost page，所以在这里给出稳定兜底，
 * 页面代码用 `pages.find(...) ?? fallbackPage('slug')`，缺 Ghost page 也不会 throw。
 */
export interface FallbackPage {
    id: string;
    slug: string;
    title: string;
    excerpt: string;
    html: string;
    feature_image: string | null;
    feature_image_alt: string | null;
    feature_image_caption: string | null;
    published_at: string;
    updated_at: string;
    tags: Array<{ id?: string; slug: string; name: string; visibility: string }>;
    type: string;
}

const PAGE_DEFS: Record<string, { title: string; excerpt: string; fullwidth?: boolean }> = {
    now: { title: 'Now 🚩', excerpt: '最近在做的事与碎碎念' },
    links: { title: '左邻', excerpt: '毕竟，世界这么大，有趣的灵魂能碰到的机会实在是太少了。', fullwidth: true },
    douban: { title: '书影音游', excerpt: '书影音游记录', fullwidth: true },
    map: { title: '足迹', excerpt: '世界那么大，我才看了这点地方....', fullwidth: true },
    archives: { title: '归档', excerpt: '时间沉淀下的往事总是铺满灰尘，不过却不妨碍我们抹去灰尘重新品味。' },
    tags: { title: '标签集', excerpt: '' },
    activity: { title: '运动&足迹', excerpt: '运动与足迹记录' }
};

export function fallbackPage(slug: string): FallbackPage {
    const def = PAGE_DEFS[slug] ?? { title: slug, excerpt: '' };
    return {
        id: `site-page:${slug}`,
        slug,
        title: def.title,
        excerpt: def.excerpt,
        html: '',
        feature_image: null,
        feature_image_alt: null,
        feature_image_caption: null,
        published_at: '2026-12-11T00:00:00.000Z',
        updated_at: '2026-12-11T00:00:00.000Z',
        tags: def.fullwidth ? [{ slug: 'hash-page-fullwidth', name: '#page-fullwidth', visibility: 'internal' }] : [],
        type: 'page'
    };
}
