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
