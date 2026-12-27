import { parseHTML } from 'linkedom';

export interface OGData {
    title: string;
    description: string;
    image: string;
    siteName: string;
    url: string;
    starCount: number;
}

export interface FetchOGDeps {
    fetchImpl?: typeof fetch;
    getCached?: (url: string) => unknown;
    setCached?: (url: string, data: unknown) => void;
    warn?: (...args: unknown[]) => void;
}

/** 仅允许站内支持渲染卡片的外部站点，避免任意链接被抓取。 */
export function isAllowedOGUrl(raw: string): boolean {
    try {
        const u = new URL(raw);

        if (u.hostname.includes('neodb.social')) {
            return /\/(?:tv|movie|book|game|podcast)\/[^/?#]+(?:[/?#]|$)/.test(u.pathname + u.search + u.hash);
        }
        if (u.hostname.includes('github.com')) {
            const [, owner, repo] = u.pathname.split('/');
            return !!(owner && repo && !owner.includes('/') && !repo.includes('/'));
        }
        if (u.hostname.includes('bilibili.com') && u.pathname.startsWith('/video/')) {
            const bvid = u.pathname.split('/')[2];
            return !!(bvid && /^[\w-]+$/.test(bvid));
        }
        const mastodonMatch = u.pathname.match(/^\/@[^/]+\/(\d+|[\w-]+)$/);
        if (mastodonMatch) return true;

        return false;
    } catch {
        return false;
    }
}

/** 从 href 或自由文本中提取、清洗并去重待渲染的 OG 链接列表。 */
export function extractOGLinks({ href, text }: { href?: string; text?: string }): string[] {
    if (href) {
        const trimmed = href.trim();
        return trimmed ? [trimmed] : [];
    }
    if (!text) return [];

    const candidates = text.match(/https?:\/\/[^\s<>\]]+/gi) ?? [];
    return [
        ...new Set(
            candidates
                .filter(isAllowedOGUrl)
                .map((u) => u.replace(/^RE：/i, ''))
                .map((u) => u.replace(/[.,;:!?'"`<>\]]+$/, ''))
        )
    ];
}

/** 日志脱敏：仅保留 origin + pathname，不输出 query / hash，防止带参链接泄漏敏感信息。 */
export function sanitizeUrlForLog(raw: string): string {
    try {
        const u = new URL(raw);
        return `${u.origin}${u.pathname}`;
    } catch {
        return raw.split(/[?#]/, 1)[0] || '(invalid-url)';
    }
}

/** 使用 linkedom 解析目标页面 HTML 的 Open Graph 元数据。 */
export function parseOGHtml(html: string, url: string): OGData {
    const { document } = parseHTML(html);
    const parsedUrl = new URL(url);

    const getMeta = (prop: string) =>
        document.querySelector(`meta[property="${prop}"]`)?.getAttribute('content') ||
        document.querySelector(`meta[name="${prop}"]`)?.getAttribute('content') ||
        '';

    const title = getMeta('og:title') || getMeta('og:site_name') || parsedUrl.hostname;
    const description = getMeta('og:description') || getMeta('description');

    let image = getMeta('og:image') || document.querySelector('.account__avatar')?.getAttribute('src') || '';

    if (url.includes('bilibili.com')) {
        image = 'https://images.weserv.nl/?url=' + image.replace('@100w_100h', '@500w_500h');
    }

    let starCount = 0;
    if (url.includes('neodb.social')) {
        try {
            const scriptTag = document.querySelector('script[type="application/ld+json"]');
            const raw = scriptTag?.textContent?.trim();
            if (raw) {
                const parsed = JSON.parse(raw) as {
                    '@context'?: unknown;
                    '@type'?: unknown;
                    aggregateRating?: { ratingValue?: number };
                };
                if (parsed && typeof parsed === 'object' && parsed['@context'] && parsed['@type']) {
                    starCount = parsed.aggregateRating?.ratingValue ?? 0;
                }
            }
        } catch {
            // JSON-LD 格式异常时降级为无评分，不影响卡片主信息渲染
        }
        image = 'https://images.weserv.nl/?url=' + image;
    }

    let siteName = getMeta('og:site_name') || parsedUrl.hostname;
    if (/\/@[^/]+\/(?:statuses?|s)?\/[\w-]+/.test(url)) {
        siteName = `${parsedUrl.hostname} (Fediverse)`;
    }

    return { title, description, image, siteName, url, starCount };
}

/** 抓取并解析单个链接的 OG 元数据（带缓存与安全降级告警）。 */
export async function fetchOGData(url: string, deps: FetchOGDeps = {}): Promise<OGData | null> {
    const { fetchImpl = globalThis.fetch, getCached, setCached, warn = console.warn } = deps;

    const cached = getCached?.(url);
    if (cached) {
        return cached as OGData;
    }

    try {
        const response = await fetchImpl(url, {
            headers: { 'User-Agent': 'Astro-OGCard/1.0' }
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        const html = await response.text();
        const ogData = parseOGHtml(html, url);
        setCached?.(url, ogData);
        return ogData;
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        warn(`[OGCard] 获取 OG 元数据失败 (${sanitizeUrlForLog(url)}): ${detail}`);
        return null;
    }
}
