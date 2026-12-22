/**
 * 下游降级：RSS / 搜索数据 / 发嘟摘要等不是完整 Astro 渲染管线的地方，
 * 把博客短代码降级成友好 HTML 或纯文本，绝不漏出 ```gallery 之类的 fenced 语法。
 */
import { getCard } from './cards-index';

function decodeAttr(raw: string): string {
    return String(raw ?? '')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

function parseJsonAttr(raw: string, fallback: any): any {
    try {
        return JSON.parse(decodeAttr(raw));
    } catch {
        try {
            return JSON.parse(raw);
        } catch {
            return fallback;
        }
    }
}

function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function stripTags(html: string): string {
    return String(html ?? '')
        .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

/** 防御：如果原始 Markdown 的短代码围栏意外进入下游文本，也降级掉。 */
export function stripShortcodeFences(text: string): string {
    let output = String(text ?? '');
    output = output.replace(/```(gallery|photos|card|bookmark|embed|video)[^\n]*\n([\s\S]*?)```/g, (_match, lang, body) => {
        if (lang === 'gallery') {
            return String(body)
                .split(/\r?\n/)
                .map((line) => line.split('|')[0].trim())
                .filter(Boolean)
                .join(' ');
        }
        if (lang === 'card') return `[${String(body).replace(/\s+/g, ' ').trim()}]`;
        if (lang === 'bookmark' || lang === 'embed' || lang === 'video') {
            const url = (String(body).match(/(?:url|src):\s*(\S+)/) || [])[1] || '';
            return url;
        }
        return String(body).replace(/\s+/g, ' ').trim();
    });
    // 未闭合的短代码围栏也直接去掉标记行
    output = output.replace(/```(gallery|photos|card|bookmark|embed|video)\b[^\n]*\n?/g, '');
    return output;
}

/** 把博客短代码渲染为降级友好的 HTML（供 RSS、搜索等使用）。 */
export function degradeShortcodesHtml(html: string): string {
    let output = String(html ?? '');
    output = output.replace(/<blog-gallery\b[^>]*data-images="([^"]*)"[^>]*>[\s\S]*?<\/blog-gallery>/g, (_m, raw) => {
        const images = parseJsonAttr(raw, []);
        if (!Array.isArray(images) || !images.length) return '';
        return images
            .map((image: any) => `<p><img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.alt || '')}"/></p>`)
            .join('');
    });
    output = output.replace(/<blog-photos\b[^>]*data-params="([^"]*)"[^>]*>[\s\S]*?<\/blog-photos>/g, (_m, raw) => {
        const params = parseJsonAttr(raw, {});
        const query = new URLSearchParams();
        for (const key of ['search', 'album', 'year', 'camera', 'lens', 'focal', 'rating']) {
            if (params?.[key]) query.set(key, String(params[key]));
        }
        if (Array.isArray(params?.tags) && params.tags.length) query.set('tags', params.tags.join(','));
        return `<p><a href="${escapeHtml(`/photos/${query.toString() ? `?${query.toString()}` : ''}`)}">查看照片图集</a></p>`;
    });
    output = output.replace(/<blog-card\b[^>]*kind="([^"]+)"[^>]*id="([^"]+)"[^>]*data-fallback="([^"]*)"[^>]*>[\s\S]*?<\/blog-card>/g, (_m, kind, id, fallbackRaw) => {
        const fallback = decodeAttr(fallbackRaw || '');
        let label = fallback;
        let href = '';
        try {
            const entry = getCard(kind, id);
            if (entry) {
                const data = entry.data;
                if (kind === 'post') {
                    label = data.title || fallback || id;
                    href = `/${data.slug}/`;
                } else if (kind === 'memo') {
                    label = stripTags(data.content || '').slice(0, 80) || fallback || '随记';
                } else if (kind === 'neodb') {
                    label = data.item?.title_cn || data.item?.title || data.item?.display_title || fallback || '书影音';
                } else if (kind === 'strava') {
                    label = data.name || fallback || '运动记录';
                } else if (kind === 'reading') {
                    label = `《${data.book?.title || '阅读'}》` || fallback;
                } else if (kind === 'media') {
                    label = data.title || fallback || '观影记录';
                } else if (kind === 'health') {
                    label = `${data.id} 健康记录`;
                } else if (kind === 'music') {
                    label = `${data.id} 歌单`;
                }
            }
        } catch {
            /* cards-index 未就绪时只用 fallback */
        }
        if (!label) label = `${kind}:${id}`;
        return href ? `<p><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></p>` : `<p>${escapeHtml(label)}</p>`;
    });
    output = output.replace(/<blog-bookmark\b[^>]*data-fields="([^"]*)"[^>]*>[\s\S]*?<\/blog-bookmark>/g, (_m, raw) => {
        const fields = parseJsonAttr(raw, {});
        const url = fields.url || '';
        const title = fields.title || url || '书签';
        return `<p><a href="${escapeHtml(url)}">${escapeHtml(title)}</a>${fields.description ? ` — ${escapeHtml(fields.description)}` : ''}</p>`;
    });
    output = output.replace(/<blog-embed\b[^>]*src="([^"]*)"[^>]*title="([^"]*)"[^>]*>[\s\S]*?<\/blog-embed>/g, (_m, srcRaw, titleRaw) => {
        const src = decodeAttr(srcRaw);
        const title = decodeAttr(titleRaw) || '嵌入内容';
        return `<p><a href="${escapeHtml(src)}">${escapeHtml(title)}</a></p>`;
    });
    output = output.replace(/<blog-video\b[^>]*src="([^"]*)"[^>]*>[\s\S]*?<\/blog-video>/g, (_m, srcRaw) => {
        const src = decodeAttr(srcRaw);
        return `<p><a href="${escapeHtml(src)}">视频</a></p>`;
    });
    // 兜底：未匹配到的 blog-* 自定义标签也去掉，不把标签语法漏到下游
    output = output.replace(/<\/?blog-[a-z-]+\b[^>]*>/g, '');
    return stripShortcodeFences(output);
}

/** 把短代码/HTML 降级为纯文本（搜索索引、发嘟摘要等）。 */
export function degradeShortcodesText(html: string): string {
    return stripShortcodeFences(stripTags(degradeShortcodesHtml(html)));
}
