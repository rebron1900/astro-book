import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    PRIMARY_PREFETCH_CACHE_MAX,
    PRIMARY_PREFETCH_TTL_MS,
    buildCachedDocument,
    getCachedPrimaryHtml,
    isCleanPrimaryPrefetchUrl,
    pickPrefetchTargets,
    prefetchDocument,
    prefetchPrimaryHtml,
    resetPrefetchCache,
    setCachedPrimaryHtml,
    shouldPrefetch
} from '../../src/lib/client/tabbar-prefetch';

afterEach(() => {
    vi.unstubAllGlobals();
    resetPrefetchCache();
});

describe('底栏预取：网络判断', () => {
    it('没有 connection API（Safari/Firefox）时允许预取', () => {
        expect(shouldPrefetch(undefined)).toBe(true);
        expect(shouldPrefetch(null)).toBe(true);
    });

    it('开了省流量就一个都不取', () => {
        expect(shouldPrefetch({ saveData: true, effectiveType: '4g' })).toBe(false);
        expect(shouldPrefetch({ saveData: false, effectiveType: '4g' })).toBe(true);
    });

    it('2g / slow-2g 跳过，3g 及以上允许', () => {
        expect(shouldPrefetch({ effectiveType: 'slow-2g' })).toBe(false);
        expect(shouldPrefetch({ effectiveType: '2g' })).toBe(false);
        expect(shouldPrefetch({ effectiveType: '3g' })).toBe(true);
        expect(shouldPrefetch({ effectiveType: '4g' })).toBe(true);
        expect(shouldPrefetch({ effectiveType: 'SLOW-2G' })).toBe(false);
    });

    it('没有 effectiveType 但有 connection 对象时按允许处理', () => {
        expect(shouldPrefetch({})).toBe(true);
    });
});

describe('底栏预取：挑地址', () => {
    const tabs = ['/', '/timeline/memo/', '/activity/', '/douban/'];

    it('跳过当前页，其余按原顺序返回', () => {
        expect(pickPrefetchTargets('/activity/', tabs)).toEqual(['/', '/timeline/memo/', '/douban/']);
        expect(pickPrefetchTargets('/', tabs)).toEqual(['/timeline/memo/', '/activity/', '/douban/']);
    });

    it('尾斜杠不同视为同一页', () => {
        expect(pickPrefetchTargets('/activity', tabs)).toEqual(['/', '/timeline/memo/', '/douban/']);
    });

    it('站外地址、空值与重复项都不取', () => {
        expect(pickPrefetchTargets('/x/', ['/', 'https://example.com/a', '', '/', undefined, null, '//evil.test/b', '/activity/'])).toEqual([
            '/',
            '/activity/'
        ]);
    });

    it('已经取过的地址不重复取', () => {
        expect(pickPrefetchTargets('/activity/', tabs, new Set(['/']))).toEqual(['/timeline/memo/', '/douban/']);
    });

    it('保留查询与 hash 之前的路径（导航地址本身不带参数）', () => {
        expect(pickPrefetchTargets('/now/', ['/timeline/memo/?x=1', '/activity/#top'])).toEqual(['/timeline/memo/', '/activity/']);
    });

    it('解析不了的地址直接跳过', () => {
        expect(pickPrefetchTargets('/x/', ['http://[bad', '/'])).toEqual(['/']);
    });

    it('全是当前页时返回空数组', () => {
        expect(pickPrefetchTargets('/douban/', ['/douban/', '/douban'])).toEqual([]);
    });
});

describe('底栏预取：插入 link', () => {
    it('保留原始尾斜杠，同地址只插一次', () => {
        const links: { rel?: string; as?: string; href?: string }[] = [];
        (globalThis as { document?: unknown }).document = {
            createElement: () => ({}) as unknown,
            head: { append: (el: unknown) => links.push(el as { href?: string }) }
        };
        try {
            resetPrefetchCache();
            expect(prefetchDocument('/activity/')).toBe(true);
            expect(prefetchDocument('/activity')).toBe(false); // 去掉尾斜杠视为同一个地址
            expect(links.map((link) => link.href)).toEqual(['/activity/']);
            expect(links[0].rel).toBe('prefetch');
            expect(links[0].as).toBe('document');
        } finally {
            delete (globalThis as { document?: unknown }).document;
            resetPrefetchCache();
        }
    });
});

describe('底栏预取：门与 DOM 去重', () => {
    type FakeLink = { rel?: string; as?: string; href?: string };
    const ORIGIN = 'https://example.test';

    /** 只实现 prefetchDocument 用到的三样：createElement、head.append、head.querySelectorAll。 */
    const mountFakeDom = (pathname: string) => {
        const links: FakeLink[] = [];
        const created: FakeLink[] = [];
        const head = {
            append: (el: FakeLink) => links.push(el),
            querySelectorAll: () => links.filter((link) => link.rel === 'prefetch' && link.as === 'document')
        };
        (globalThis as { document?: unknown }).document = {
            createElement: () => {
                const el: FakeLink = {};
                created.push(el);
                return el;
            },
            head
        };
        (globalThis as { window?: unknown }).window = { location: { pathname, href: `${ORIGIN}${pathname}` } };
        return {
            links,
            created,
            /** 模拟 ClientRouter 换页：head 重建，之前插的 link 全没了 */
            rebuildHead: () => links.splice(0, links.length)
        };
    };

    const unmountFakeDom = () => {
        delete (globalThis as { document?: unknown }).document;
        delete (globalThis as { window?: unknown }).window;
        resetPrefetchCache();
    };

    it('当前页永不预取（点自己这一格、浮层里含当前页都走这里）', () => {
        const dom = mountFakeDom('/activity/');
        try {
            resetPrefetchCache();
            expect(prefetchDocument('/activity/')).toBe(false);
            expect(prefetchDocument('/activity')).toBe(false); // 尾斜杠不同也是同一页
            expect(dom.created).toHaveLength(0);
            expect(dom.links).toHaveLength(0);
            // 别的页照常取
            expect(prefetchDocument('/douban/')).toBe(true);
            expect(dom.links).toHaveLength(1);
        } finally {
            unmountFakeDom();
        }
    });

    it('换页后 head 被重建时补插，不因内存记过就跳过', () => {
        const dom = mountFakeDom('/activity/');
        try {
            resetPrefetchCache();
            expect(prefetchDocument('/douban/')).toBe(true);
            expect(prefetchDocument('/douban/')).toBe(false); // 同一页里不重复
            dom.rebuildHead();
            expect(prefetchDocument('/douban/')).toBe(true); // 换页后补回来
            expect(dom.links.map((link) => link.href)).toEqual(['/douban/']);
            expect(dom.created).toHaveLength(2);
        } finally {
            unmountFakeDom();
        }
    });
});

describe('主 Tab HTML 内存预取（兼容 iOS Safari）', () => {
    const ORIGIN = 'https://example.test';
    const ALLOWED = new Set(['/', '/timeline/memo', '/activity', '/douban']);
    const SAMPLE_HTML = '<!doctype html><html><head><meta name="astro-view-transitions-enabled" content="true"></head><body><noscript>nojs</noscript><main>ok</main></body></html>';

    it('仅允许干净同源主 Tab URL，严格拒绝 ?query / #hash / 外链 / 非主 Tab', () => {
        expect(isCleanPrimaryPrefetchUrl('/activity/', ORIGIN, ALLOWED)).toBe('/activity');
        expect(isCleanPrimaryPrefetchUrl(`${ORIGIN}/timeline/memo/`, ORIGIN, ALLOWED)).toBe('/timeline/memo');
        expect(isCleanPrimaryPrefetchUrl('/activity/?sport=run', ORIGIN, ALLOWED)).toBeNull();
        expect(isCleanPrimaryPrefetchUrl('/activity/#top', ORIGIN, ALLOWED)).toBeNull();
        expect(isCleanPrimaryPrefetchUrl('/blog/post/', ORIGIN, ALLOWED)).toBeNull();
        expect(isCleanPrimaryPrefetchUrl('https://other.test/activity/', ORIGIN, ALLOWED)).toBeNull();
    });

    it('TTL 过期失效与容量上限淘汰', () => {
        vi.stubGlobal('window', { location: { origin: ORIGIN, pathname: '/', href: `${ORIGIN}/` } });
        resetPrefetchCache();
        expect(setCachedPrimaryHtml('/activity/', SAMPLE_HTML, 1000, ALLOWED)).toBe(true);
        expect(setCachedPrimaryHtml('/activity/?x=1', SAMPLE_HTML, 1000, ALLOWED)).toBe(false);
        expect(getCachedPrimaryHtml('/activity/', ALLOWED, 1000 + PRIMARY_PREFETCH_TTL_MS - 1)).toBe(SAMPLE_HTML);
        expect(getCachedPrimaryHtml('/activity/?x=1', ALLOWED, 1000)).toBeNull();
        expect(getCachedPrimaryHtml('/activity/', ALLOWED, 1000 + PRIMARY_PREFETCH_TTL_MS)).toBeNull();

        // 容量上限：写入超过 MAX 条时淘汰最早一条
        const many = new Set(['/', '/a', '/b', '/c', '/d']);
        for (const [i, path] of ['/a/', '/b/', '/c/', '/d/', '/'].entries()) {
            setCachedPrimaryHtml(path, `<html>${i}</html>`, 2000 + i, many);
        }
        expect(PRIMARY_PREFETCH_CACHE_MAX).toBe(4);
        expect(getCachedPrimaryHtml('/a/', many, 3000)).toBeNull();
        expect(getCachedPrimaryHtml('/', many, 3000)).toBe('<html>4</html>');
    });

    it('低优先级 fetch 并发去重、尊重 saveData/2g 并跳过当前页', async () => {
        let calls = 0;
        let resolveFetch: ((val: unknown) => void) | undefined;
        const fetchMock = vi.fn((_input: string, _init?: RequestInit) => {
            calls += 1;
            return new Promise((resolve) => {
                resolveFetch = resolve;
            });
        });
        vi.stubGlobal('window', { location: { origin: ORIGIN, pathname: '/', href: `${ORIGIN}/` } });
        vi.stubGlobal('navigator', { connection: { saveData: false, effectiveType: '4g' } });
        vi.stubGlobal('fetch', fetchMock);
        resetPrefetchCache();

        // 当前页不取
        expect(await prefetchPrimaryHtml('/', { allowedKeys: ALLOWED })).toBe(false);
        expect(calls).toBe(0);

        // 并发只发 1 次低优先级 fetch
        const p1 = prefetchPrimaryHtml('/activity/', { allowedKeys: ALLOWED });
        const p2 = prefetchPrimaryHtml('/activity/', { allowedKeys: ALLOWED });
        expect(calls).toBe(1);
        expect((fetchMock.mock.calls[0]?.[1] as { priority?: string } | undefined)?.priority).toBe('low');
        resolveFetch!({
            ok: true,
            redirected: false,
            headers: { get: () => 'text/html; charset=utf-8' },
            text: async () => SAMPLE_HTML
        });
        expect(await p1).toBe(true);
        expect(await p2).toBe(true);
        expect(calls).toBe(1);
        expect(getCachedPrimaryHtml('/activity/', ALLOWED)).toBe(SAMPLE_HTML);

        // saveData=true 或 2g 时直接拒绝
        vi.stubGlobal('navigator', { connection: { saveData: true, effectiveType: '4g' } });
        expect(await prefetchPrimaryHtml('/douban/', { allowedKeys: ALLOWED })).toBe(false);
        vi.stubGlobal('navigator', { connection: { saveData: false, effectiveType: '2g' } });
        expect(await prefetchPrimaryHtml('/douban/', { allowedKeys: ALLOWED })).toBe(false);
        expect(calls).toBe(1);
    });

    it('buildCachedDocument 移除 noscript 并校验 astro-view-transitions-enabled', async () => {
        const { parseHTML } = await import('linkedom');
        class FakeDOMParser {
            parseFromString(html: string) {
                return parseHTML(html).document;
            }
        }
        vi.stubGlobal('DOMParser', FakeDOMParser);

        const doc = buildCachedDocument(SAMPLE_HTML);
        expect(doc).not.toBeNull();
        expect(doc?.querySelectorAll('noscript')).toHaveLength(0);
        expect(doc?.querySelector('main')?.textContent).toBe('ok');

        expect(buildCachedDocument('<html><body>plain</body></html>')).toBeNull();
    });
});
