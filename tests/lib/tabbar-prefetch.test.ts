import { describe, expect, it } from 'vitest';
import { pickPrefetchTargets, prefetchDocument, resetPrefetchCache, shouldPrefetch } from '../../src/lib/client/tabbar-prefetch';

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
