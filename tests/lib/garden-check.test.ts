import { describe, expect, it } from 'vitest';
import { gardenConfig } from '../../src/config/garden';
import {
    diffPublishedSnapshot,
    gardenConfigProblems,
    isAllowedDynamicFolder,
    isAllowedDynamicNote,
    isAllowedDynamicTag,
    isSafeDynamicGardenPath
} from '../../src/lib/garden/core';

const ROUTE = gardenConfig.route;
const DYNAMIC = gardenConfig.dynamicPublished;

const basePublished = {
    notes: [`${ROUTE}/`, `${ROUTE}/22-knowledge/sample/`, `${ROUTE}/55-blog/hello/`],
    folders: [`${ROUTE}/22-knowledge/`, `${ROUTE}/55-blog/`],
    tags: [`${ROUTE}/tags/`, `${ROUTE}/tags/ai/`],
    assets: [] as string[],
    pages: [] as string[],
    endpoints: ['/garden-meta.json', '/garden-graph.json', '/garden-search-data.json']
};

describe('gardenConfig 方案 A 配置合法性', () => {
    it('当前 gardenConfig 通过配置校验，且动态白名单仅覆盖 34-Bases/Books 及其配套页', () => {
        expect(gardenConfigProblems(gardenConfig)).toEqual([]);
        expect(DYNAMIC.notePrefixes).toEqual(['/garden/34-bases/books/']);
        expect(DYNAMIC.folders).toEqual(['/garden/34-bases/', '/garden/34-bases/books/']);
        expect(DYNAMIC.tags).toEqual(['/garden/tags/book/']);
    });

    it('dynamicPublished 配置含非法前缀/路径/标签时报错', () => {
        const base = { exclude: [], excludeExtra: [], include: ['22-Knowledge'], publishMode: 'include' as const, route: '/garden' };
        expect(gardenConfigProblems({ ...base, dynamicPublished: { notePrefixes: [''], folders: [], tags: [] } }).length).toBe(1);
        expect(gardenConfigProblems({ ...base, dynamicPublished: { notePrefixes: ['/garden/'], folders: [], tags: [] } }).length).toBe(1);
        expect(gardenConfigProblems({ ...base, dynamicPublished: { notePrefixes: ['/garden/34-Bases/Books/'], folders: [], tags: [] } }).length).toBe(1);
        expect(gardenConfigProblems({ ...base, dynamicPublished: { notePrefixes: ['/garden/34-bases/../x/'], folders: [], tags: [] } }).length).toBe(1);
        expect(gardenConfigProblems({ ...base, dynamicPublished: { notePrefixes: [], folders: ['/garden/34-bases/bad?x/'], tags: [] } }).length).toBe(1);
        expect(gardenConfigProblems({ ...base, dynamicPublished: { notePrefixes: [], folders: [], tags: ['/garden/tags/'] } }).length).toBe(1);
        expect(gardenConfigProblems({ ...base, dynamicPublished: { notePrefixes: [], folders: [], tags: ['/garden/book/'] } }).length).toBe(1);
    });
});

describe('isSafeDynamicGardenPath 边界校验', () => {
    it('放行合规小写路径（含 CJK 与标题内省略号）', () => {
        expect(isSafeDynamicGardenPath('/garden/34-bases/books/三体/', ROUTE)).toBe(true);
        expect(isSafeDynamicGardenPath('/garden/34-bases/books/stevejobsinexile史蒂夫乔布斯流放记/', ROUTE)).toBe(true);
        expect(isSafeDynamicGardenPath('/garden/34-bases/books/活着.../', ROUTE)).toBe(true);
    });

    it('拦截空值、大写、缺少斜杠、保留字符、控制字符与目录穿越', () => {
        const bad = [
            '',
            '/garden/',
            '/garden/34-bases/books',
            '34-bases/books/x/',
            '/garden/34-Bases/books/x/',
            '/garden/34-bases/books/X/',
            '/garden/34-bases/books//x/',
            '/garden/34-bases/books/./x/',
            '/garden/34-bases/books/../secret/',
            '/garden/34-bases/books/..',
            '/garden/34-bases/books/a b/',
            '/garden/34-bases/books/a?b/',
            '/garden/34-bases/books/a#b/',
            '/garden/34-bases/books/a&b/',
            '/garden/34-bases/books/a%20b/',
            '/garden/34-bases/books/%2e%2e/',
            '/garden/34-bases/books/a\\b/',
            '/garden/34-bases/books/a\nb/'
        ];
        for (const item of bad) {
            expect(isSafeDynamicGardenPath(item, ROUTE), item).toBe(false);
        }
    });
});

describe('动态白名单匹配范围', () => {
    it('isAllowedDynamicNote 仅放行单段书目笔记', () => {
        expect(isAllowedDynamicNote('/garden/34-bases/books/三体/', ROUTE, DYNAMIC)).toBe(true);
        expect(isAllowedDynamicNote('/garden/34-bases/books/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicNote('/garden/34-bases/books/sub/三体/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicNote('/garden/34-bases/other/x/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicNote('/garden/34-bases/books-old/x/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicNote('/garden/22-knowledge/x/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicNote('/garden/55-blog/x/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicNote('/garden/34-bases/books/../secret/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicNote('/garden/34-bases/books/Upper/', ROUTE, DYNAMIC)).toBe(false);
    });

    it('isAllowedDynamicFolder / isAllowedDynamicTag 仅精确匹配', () => {
        expect(isAllowedDynamicFolder('/garden/34-bases/', ROUTE, DYNAMIC)).toBe(true);
        expect(isAllowedDynamicFolder('/garden/34-bases/books/', ROUTE, DYNAMIC)).toBe(true);
        expect(isAllowedDynamicFolder('/garden/34-bases/other/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicFolder('/garden/34-bases/books/sub/', ROUTE, DYNAMIC)).toBe(false);

        expect(isAllowedDynamicTag('/garden/tags/book/', ROUTE, DYNAMIC)).toBe(true);
        expect(isAllowedDynamicTag('/garden/tags/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicTag('/garden/tags/books/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicTag('/garden/tags/book/fiction/', ROUTE, DYNAMIC)).toBe(false);
        expect(isAllowedDynamicTag('/garden/tags/private/', ROUTE, DYNAMIC)).toBe(false);
    });
});

describe('diffPublishedSnapshot 方案 A 闸门', () => {
    it('0 本书或新增 27/30+ 本书及配套目录与 #book 标签均放行', () => {
        expect(diffPublishedSnapshot(basePublished, basePublished, ROUTE, DYNAMIC)).toEqual({
            added: [],
            dynamicAdded: [],
            removed: []
        });

        const books = Array.from({ length: 30 }, (_, i) => `/garden/34-bases/books/book-${i + 1}/`);
        const current = {
            ...basePublished,
            notes: [...basePublished.notes, ...books],
            folders: [...basePublished.folders, '/garden/34-bases/', '/garden/34-bases/books/'],
            tags: [...basePublished.tags, '/garden/tags/book/']
        };
        const diff = diffPublishedSnapshot(basePublished, current, ROUTE, DYNAMIC);
        expect(diff.added).toEqual([]);
        expect(diff.removed).toEqual([]);
        expect(diff.dynamicAdded.length).toBe(33);
    });

    it('人工目录（22-Knowledge / 55-Blog）及 34-Bases/Other 新增一律拦截', () => {
        const current = {
            ...basePublished,
            notes: [
                ...basePublished.notes,
                '/garden/22-knowledge/unlisted/',
                '/garden/55-blog/unlisted/',
                '/garden/34-bases/other/secret/',
                '/garden/34-bases/books/nested/deep/'
            ],
            folders: [...basePublished.folders, '/garden/34-bases/other/'],
            tags: [...basePublished.tags, '/garden/tags/private/', '/garden/tags/book/sub/']
        };
        const diff = diffPublishedSnapshot(basePublished, current, ROUTE, DYNAMIC);
        expect(diff.added).toEqual([
            '/garden/22-knowledge/unlisted/',
            '/garden/34-bases/books/nested/deep/',
            '/garden/34-bases/other/',
            '/garden/34-bases/other/secret/',
            '/garden/55-blog/unlisted/',
            '/garden/tags/book/sub/',
            '/garden/tags/private/'
        ]);
        expect(diff.dynamicAdded).toEqual([]);
    });

    it('书目路径含大写、空格、保留字符或目录穿越时拦截', () => {
        const current = {
            ...basePublished,
            notes: [
                ...basePublished.notes,
                '/garden/34-bases/books/Upper/',
                '/garden/34-bases/books/has space/',
                '/garden/34-bases/books/a%20b/',
                '/garden/34-bases/books/../secret/'
            ]
        };
        const diff = diffPublishedSnapshot(basePublished, current, ROUTE, DYNAMIC);
        expect(diff.added).toHaveLength(4);
        expect(diff.dynamicAdded).toEqual([]);
    });

    it('跨桶伪造（将动态笔记路径放进 folders/tags/assets/endpoints）一律拦截', () => {
        const fakeBookUrl = '/garden/34-bases/books/spoof/';
        const current = {
            ...basePublished,
            folders: [...basePublished.folders, fakeBookUrl],
            tags: [...basePublished.tags, fakeBookUrl],
            assets: [fakeBookUrl],
            endpoints: [...basePublished.endpoints, fakeBookUrl]
        };
        const diff = diffPublishedSnapshot(basePublished, current, ROUTE, DYNAMIC);
        expect(diff.added).toEqual([fakeBookUrl, fakeBookUrl, fakeBookUrl, fakeBookUrl]);
        expect(diff.dynamicAdded).toEqual([]);
    });

    it('既有清单路径消失（含静态登记的人工或书籍路径）一律阻断', () => {
        const publishedWithBook = {
            ...basePublished,
            notes: [...basePublished.notes, '/garden/34-bases/books/pinned-book/']
        };
        const current = {
            ...basePublished,
            notes: ['/garden/', '/garden/22-knowledge/sample/']
        };
        const diff = diffPublishedSnapshot(publishedWithBook, current, ROUTE, DYNAMIC);
        expect(diff.removed).toEqual(['/garden/34-bases/books/pinned-book/', '/garden/55-blog/hello/']);
    });
});
