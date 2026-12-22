import type { APIContext } from 'astro';
import { postsAll } from '../api/stores/ghost-store';
import { normalizeSlug, normalizeData } from '../lib/utils/help';
import { degradeShortcodesText } from '../lib/blog/degrade';

export async function GET(_context: APIContext) {
    const postsdata = postsAll.map((item, index) => {
        // 只剥离一次 HTML 标签，word_count 与 content 复用同一结果
        const text = degradeShortcodesText(item.html ?? '').replace(/\s+/g, '');
        return {
            id: index,
            href: normalizeSlug(item.slug),
            date: normalizeData(item.published_at),
            title: item.title,
            section: (item.tags ?? []).map((tag) => tag.name).join(','),
            published: normalizeData(item.published_at),
            word_count: text.length,
            content: text
        };
    });
    return new Response(JSON.stringify(postsdata));
}
