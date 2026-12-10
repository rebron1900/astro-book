import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    LEGACY_ARTALK_SITE,
    STATS_API_BASE,
    SITE_LIKE_STORE_KEY,
    SITE_PV_STORE_KEY,
    clearLikedLocally,
    fetchPageStats,
    hasCountedPvLocally,
    hasLikedLocally,
    legacyLikeKey,
    legacyPvKey,
    markLikedLocally,
    markPvCountedLocally,
    normalizePageKey,
    recordPagePv,
    togglePageLike
} from '../../src/lib/site-stats';
import { okResponse, resetFetch } from '../helpers/mock-fetch';

afterEach(() => {
    resetFetch();
});

describe('normalizePageKey', () => {
    it('与旧 Artalk pageKey 完全一致：末尾只保留一个斜杠', () => {
        expect(normalizePageKey('/foo')).toBe('/foo/');
        expect(normalizePageKey('/foo/')).toBe('/foo/');
        expect(normalizePageKey('/')).toBe('/');
        expect(normalizePageKey('/foo/bar')).toBe('/foo/bar/');
    });
});

describe('localStorage helpers', () => {
    function stubStorage() {
        const store = new Map<string, string>();
        vi.stubGlobal('window', {
            localStorage: {
                getItem: (key: string) => store.get(key) ?? null,
                setItem: (key: string, value: string) => {
                    store.set(key, value);
                },
                removeItem: (key: string) => {
                    store.delete(key);
                }
            }
        });
        return store;
    }

    it('按 page key 记住点赞状态，互不串页', () => {
        stubStorage();

        expect(hasLikedLocally('/foo/')).toBe(false);
        markLikedLocally('/foo/');
        expect(hasLikedLocally('/foo/')).toBe(true);
        expect(hasLikedLocally('/foo')).toBe(false);
        clearLikedLocally('/foo/');
        expect(hasLikedLocally('/foo/')).toBe(false);
        expect(hasLikedLocally('/bar/')).toBe(false);
    });

    it('兼容读取旧 Artalk 点赞标记，取消时新旧 key 一起清', () => {
        const store = stubStorage();
        store.set(legacyLikeKey('/old/'), '1');

        expect(hasLikedLocally('/old/')).toBe(true);
        markLikedLocally('/old/');
        clearLikedLocally('/old/');

        expect(hasLikedLocally('/old/')).toBe(false);
        expect(store.get(legacyLikeKey('/old/'))).toBeUndefined();
        const likeStore = JSON.parse(store.get(SITE_LIKE_STORE_KEY) ?? '{}') as Record<string, unknown>;
        expect(likeStore['/old/']).toBeUndefined();
    });

    it('按 page key 记住已贡献 PV，并兼容旧 Artalk PV 标记', () => {
        const store = stubStorage();

        expect(hasCountedPvLocally('/foo/')).toBe(false);
        markPvCountedLocally('/foo/', 1700000000000);
        expect(hasCountedPvLocally('/foo/')).toBe(true);
        expect(hasCountedPvLocally('/bar/')).toBe(false);
        expect(JSON.parse(store.get(SITE_PV_STORE_KEY) ?? '{}')).toEqual({ '/foo/': 1700000000000 });

        store.set(legacyPvKey('/legacy/'), '1');
        expect(hasCountedPvLocally('/legacy/')).toBe(true);
    });

    it('存储不可用时降级为无状态，不抛错', () => {
        expect(hasLikedLocally('/foo/')).toBe(false);
        expect(hasCountedPvLocally('/foo/')).toBe(false);
        expect(() => markLikedLocally('/foo/')).not.toThrow();
        expect(() => markPvCountedLocally('/foo/')).not.toThrow();
        expect(() => clearLikedLocally('/foo/')).not.toThrow();
    });

    it('旧 key 使用 1900 站点名', () => {
        expect(legacyLikeKey('/foo/')).toBe(`artalk_like:${LEGACY_ARTALK_SITE}:/foo/`);
    });
});

describe('fetchPageStats', () => {
    it('GET /api/stats?key=… 并返回 pv / likes', async () => {
        const fetchMock = vi.fn((url: string | URL | Request) => {
            expect(url.toString()).toBe(`${STATS_API_BASE}/api/stats?key=%2Ffoo%2F`);
            return Promise.resolve(okResponse({ ok: true, key: '/foo/', pv: 123, likes: 7 }));
        });
        vi.stubGlobal('fetch', fetchMock);

        await expect(fetchPageStats('/foo/')).resolves.toEqual({ key: '/foo/', pv: 123, likes: 7 });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('非法计数归零，不发 NaN', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(() => Promise.resolve(okResponse({ ok: true, key: '/foo/', pv: 'x', likes: -3 })))
        );

        await expect(fetchPageStats('/foo/')).resolves.toEqual({ key: '/foo/', pv: 0, likes: 0 });
    });

    it('HTTP 错误或 ok=false 都抛错', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(() => Promise.resolve(new Response(null, { status: 500 })))
        );
        await expect(fetchPageStats('/foo/')).rejects.toThrow('Stats API failed: 500');

        vi.stubGlobal(
            'fetch',
            vi.fn(() => Promise.resolve(okResponse({ ok: false })))
        );
        await expect(fetchPageStats('/foo/')).rejects.toThrow('Stats API bad payload');
    });
});

describe('recordPagePv', () => {
    it('POST { key, op: "pv" } 并带回 counted', async () => {
        const fetchMock = vi.fn(() => Promise.resolve(okResponse({ ok: true, key: '/foo/', pv: 124, likes: 8, counted: true })));
        vi.stubGlobal('fetch', fetchMock);

        await expect(recordPagePv('/foo/')).resolves.toEqual({ key: '/foo/', pv: 124, likes: 8, counted: true });
        expect(fetchMock).toHaveBeenCalledWith(`${STATS_API_BASE}/api/stats`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ key: '/foo/', op: 'pv' })
        });
    });

    it('失败时抛错（调用方据此不写本地 PV 标记）', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(() => Promise.resolve(new Response(null, { status: 503 })))
        );

        await expect(recordPagePv('/foo/')).rejects.toThrow('Stats API failed: 503');
    });
});

describe('togglePageLike', () => {
    it('未赞时发 like，返回 liked=true', async () => {
        const fetchMock = vi.fn(() => Promise.resolve(okResponse({ ok: true, key: '/foo/', pv: 124, likes: 9, liked: true })));
        vi.stubGlobal('fetch', fetchMock);

        await expect(togglePageLike('/foo/', false)).resolves.toEqual({ key: '/foo/', pv: 124, likes: 9, liked: true });
        expect(fetchMock).toHaveBeenCalledWith(`${STATS_API_BASE}/api/stats`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ key: '/foo/', op: 'like' })
        });
    });

    it('已赞时发 unlike，返回 liked=false', async () => {
        const fetchMock = vi.fn(() => Promise.resolve(okResponse({ ok: true, key: '/foo/', pv: 124, likes: 8, liked: false })));
        vi.stubGlobal('fetch', fetchMock);

        await expect(togglePageLike('/foo/', true)).resolves.toEqual({ key: '/foo/', pv: 124, likes: 8, liked: false });
        expect(fetchMock).toHaveBeenCalledWith(`${STATS_API_BASE}/api/stats`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ key: '/foo/', op: 'unlike' })
        });
    });
});
