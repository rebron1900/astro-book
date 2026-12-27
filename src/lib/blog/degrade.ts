/**
 * 下游降级：RSS / 搜索数据 / 发嘟摘要等不是完整 Astro 渲染管线的地方，
 * 把博客短代码降级成友好 HTML 或纯文本，绝不漏出 ```gallery 之类的 fenced 语法。
 */
import { getCard } from './cards-index';
import { decodeHtmlAttr, parseTagAttributes } from './block-tags';
import { escapeHtml } from '../utils/format';

interface GalleryImageItem {
    src?: string;
    alt?: string;
}

interface PhotosFilterParams {
    search?: string;
    album?: string;
    year?: string;
    camera?: string;
    lens?: string;
    focal?: string;
    rating?: string;
    tags?: unknown[];
}

interface BookmarkFields {
    url?: string;
    title?: string;
    description?: string;
}

function decodeAttr(raw: string): string {
    return decodeHtmlAttr(raw);
}

/** 按标签名替换整块，属性按名称读取（与属性顺序无关）。 */
function replaceBlocks(html: string, tagName: string, render: (attrs: Record<string, string>, block: string) => string): string {
    const name = String(tagName).replace(/[^a-zA-Z0-9-]/g, '');
    if (!name) return String(html ?? '');
    const re = new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?<\\/${name}>`, 'g');
    return String(html ?? '').replace(re, (block) => render(parseTagAttributes(block.slice(0, block.indexOf('>') + 1)), block));
}

function parseJsonAttr<T>(raw: string, fallback: T): T {
    try {
        return JSON.parse(decodeAttr(raw)) as T;
    } catch {
        try {
            return JSON.parse(raw) as T;
        } catch {
            return fallback;
        }
    }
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
        // photos：围栏正文是 YAML 筛选参数（ids/search/...），直接丢弃，不给纯文本索引漏参数
        if (lang === 'photos') return '';
        return String(body).replace(/\s+/g, ' ').trim();
    });
    // 未闭合的短代码围栏也直接去掉标记行
    output = output.replace(/```(gallery|photos|card|bookmark|embed|video)\b[^\n]*\n?/g, '');
    return output;
}

/** 把博客短代码渲染为降级友好的 HTML（供 RSS、搜索等使用）。 */
export function degradeShortcodesHtml(html: string): string {
    let output = String(html ?? '');
    output = replaceBlocks(output, 'blog-gallery', (attrs) => {
        const images = parseJsonAttr<GalleryImageItem[]>(attrs['data-images'] ?? '', []);
        if (!Array.isArray(images) || !images.length) return '';
        return images
            .map((image) => `<p><img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.alt || '')}"/></p>`)
            .join('');
    });
    output = replaceBlocks(output, 'blog-photos', (attrs) => {
        const params = parseJsonAttr<PhotosFilterParams>(attrs['data-params'] ?? '', {});
        const query = new URLSearchParams();
        for (const key of ['search', 'album', 'year', 'camera', 'lens', 'focal', 'rating'] as const) {
            if (params?.[key]) query.set(key, String(params[key]));
        }
        if (Array.isArray(params?.tags) && params.tags.length) query.set('tags', params.tags.join(','));
        return `<p><a href="${escapeHtml(`/photos/${query.toString() ? `?${query.toString()}` : ''}`)}">查看照片图集</a></p>`;
    });
    output = replaceBlocks(output, 'blog-card', (attrs) => {
        const kind = attrs.kind ?? '';
        const id = attrs.id ?? '';
        const fallback = attrs['data-fallback'] ?? '';
        let label = fallback;
        let href = '';
        try {
            const entry = kind && id ? getCard(kind, id) : null;
            if (entry) {
                if (entry.kind === 'post') {
                    label = entry.data.title || fallback || id;
                    href = `/${entry.data.slug}/`;
                } else if (entry.kind === 'memo') {
                    label = stripTags(entry.data.content || '').slice(0, 80) || fallback || '随记';
                } else if (entry.kind === 'neodb') {
                    label = entry.data.item?.title_cn || entry.data.item?.title || entry.data.item?.display_title || fallback || '书影音';
                } else if (entry.kind === 'strava') {
                    label = entry.data.name || fallback || '运动记录';
                } else if (entry.kind === 'reading') {
                    label = `《${entry.data.book?.title || '阅读'}》` || fallback;
                } else if (entry.kind === 'media') {
                    label = entry.data.title || fallback || '观影记录';
                } else if (entry.kind === 'health') {
                    label = `${entry.data.id} 健康记录`;
                } else if (entry.kind === 'music') {
                    label = `${entry.data.id} 歌单`;
                }
            }
        } catch {
            /* cards-index 未就绪时只用 fallback */
        }
        if (!label) label = `${kind}:${id}`;
        return href ? `<p><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></p>` : `<p>${escapeHtml(label)}</p>`;
    });
    output = replaceBlocks(output, 'blog-bookmark', (attrs) => {
        const fields = parseJsonAttr<BookmarkFields>(attrs['data-fields'] ?? '', {});
        const url = fields.url || '';
        const title = fields.title || url || '书签';
        return `<p><a href="${escapeHtml(url)}">${escapeHtml(title)}</a>${fields.description ? ` — ${escapeHtml(fields.description)}` : ''}</p>`;
    });
    output = replaceBlocks(output, 'blog-embed', (attrs) => {
        const src = attrs.src ?? '';
        const title = attrs.title || '嵌入内容';
        return `<p><a href="${escapeHtml(src)}">${escapeHtml(title)}</a></p>`;
    });
    output = replaceBlocks(output, 'blog-video', (attrs) => {
        const src = attrs.src ?? '';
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
