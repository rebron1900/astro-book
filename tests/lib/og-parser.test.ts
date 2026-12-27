import { describe, expect, it, vi } from 'vitest';
import { extractOGLinks, fetchOGData, isAllowedOGUrl, parseOGHtml, sanitizeUrlForLog, type OGData } from '../../src/lib/og-parser';

describe('OGCard 链接白名单与提取（extractOGLinks）', () => {
    it('允许 neodb / github / bilibili / Mastodon 链接并拒绝普通站点', () => {
        expect(isAllowedOGUrl('https://neodb.social/movie/abc123')).toBe(true);
        expect(isAllowedOGUrl('https://github.com/rebron1900/astro-book')).toBe(true);
        expect(isAllowedOGUrl('https://www.bilibili.com/video/BV1xx411c7mD')).toBe(true);
        expect(isAllowedOGUrl('https://social.1900.live/@1900/1122334455')).toBe(true);
        expect(isAllowedOGUrl('https://example.com/blog/post')).toBe(false);
        expect(isAllowedOGUrl('not-a-url')).toBe(false);
    });

    it('从文本提取时去重并清理尾随标点', () => {
        const links = extractOGLinks({
            text: '推荐看 https://neodb.social/movie/abc123, 还有 https://neodb.social/movie/abc123 和 https://example.com/nope'
        });
        expect(links).toEqual(['https://neodb.social/movie/abc123']);
    });
});

describe('OGCard linkedom HTML 解析（parseOGHtml）', () => {
    it('解析标准 og:* 元数据并在缺失 og:description 时回退 meta[name=description]', () => {
        const html = `
            <!doctype html>
            <html>
                <head>
                    <meta property="og:title" content="Astro Book" />
                    <meta name="description" content="个人博客与数字花园" />
                    <meta property="og:image" content="https://cdn.example.com/cover.png" />
                    <meta property="og:site_name" content="GitHub" />
                </head>
                <body></body>
            </html>
        `;
        const data = parseOGHtml(html, 'https://github.com/rebron1900/astro-book');
        expect(data).toEqual({
            title: 'Astro Book',
            description: '个人博客与数字花园',
            image: 'https://cdn.example.com/cover.png',
            siteName: 'GitHub',
            url: 'https://github.com/rebron1900/astro-book',
            starCount: 0
        });
    });

    it('解析 NeoDB JSON-LD 评分并走 weserv 代理图片', () => {
        const html = `
            <html>
                <head>
                    <meta property="og:title" content="指环王" />
                    <meta property="og:description" content="史诗奇幻电影" />
                    <meta property="og:image" content="https://neodb.social/m/cover.jpg" />
                    <script type="application/ld+json">
                        {"@context":"https://schema.org","@type":"Movie","aggregateRating":{"ratingValue":9.2}}
                    </script>
                </head>
            </html>
        `;
        const data = parseOGHtml(html, 'https://neodb.social/movie/lotr');
        expect(data.starCount).toBe(9.2);
        expect(data.image).toBe('https://images.weserv.nl/?url=https://neodb.social/m/cover.jpg');
    });

    it('NeoDB JSON-LD 损坏时安全降级为 0 分且不抛错', () => {
        const html = `
            <html>
                <head>
                    <meta property="og:title" content="坏数据电影" />
                    <script type="application/ld+json">{broken json</script>
                </head>
            </html>
        `;
        const data = parseOGHtml(html, 'https://neodb.social/movie/broken');
        expect(data.title).toBe('坏数据电影');
        expect(data.starCount).toBe(0);
    });

    it('Bilibili 封面尺寸替换为 @500w_500h，Fediverse 识别头像回退与站点后缀', () => {
        const bili = parseOGHtml(
            `<meta property="og:title" content="B站视频" /><meta property="og:image" content="https://i0.hdslb.com/a.jpg@100w_100h" />`,
            'https://www.bilibili.com/video/BV1xx411c7mD'
        );
        expect(bili.image).toBe('https://images.weserv.nl/?url=https://i0.hdslb.com/a.jpg@500w_500h');

        const fedi = parseOGHtml(
            `<meta property="og:title" content="一条嘟文" /><img class="account__avatar" src="https://social.1900.live/avatar.png" />`,
            'https://social.1900.live/@1900/statuses/1122334455'
        );
        expect(fedi.image).toBe('https://social.1900.live/avatar.png');
        expect(fedi.siteName).toBe('social.1900.live (Fediverse)');
    });
});

describe('OGCard 抓取与异常降级（fetchOGData）', () => {
    it('命中缓存时直接返回，不发起网络请求', async () => {
        const cached: OGData = {
            title: 'Cached',
            description: 'From cache',
            image: '',
            siteName: 'GitHub',
            url: 'https://github.com/rebron1900/astro-book',
            starCount: 0
        };
        const fetchImpl = vi.fn();
        const result = await fetchOGData(cached.url, {
            fetchImpl: fetchImpl as unknown as typeof fetch,
            getCached: () => cached
        });
        expect(result).toEqual(cached);
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('抓取成功时写入缓存；网络异常或非 2xx 时降级返回 null 并输出脱敏告警', async () => {
        const setCached = vi.fn();
        const warn = vi.fn();
        const okFetch = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            text: async () => `<meta property="og:title" content="Hello" />`
        });

        const ok = await fetchOGData('https://github.com/rebron1900/astro-book', {
            fetchImpl: okFetch as unknown as typeof fetch,
            getCached: () => null,
            setCached,
            warn
        });
        expect(ok?.title).toBe('Hello');
        expect(setCached).toHaveBeenCalledTimes(1);
        expect(warn).not.toHaveBeenCalled();

        const failFetch = vi.fn().mockRejectedValue(new Error('ETIMEDOUT'));
        const failed = await fetchOGData('https://neodb.social/movie/abc?token=secret#frag', {
            fetchImpl: failFetch as unknown as typeof fetch,
            getCached: () => null,
            setCached,
            warn
        });
        expect(failed).toBeNull();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toContain('https://neodb.social/movie/abc');
        expect(String(warn.mock.calls[0][0])).not.toContain('token=secret');
        expect(sanitizeUrlForLog('https://neodb.social/movie/abc?a=1#b')).toBe('https://neodb.social/movie/abc');
    });
});
