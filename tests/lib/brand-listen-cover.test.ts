import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('tippy.js', () => ({
    default: () => ({ state: { isVisible: false }, destroy: vi.fn(), setContent: vi.fn() })
}));

import { COVER_MUSIC_API, lookupClientCover } from '../../src/lib/client/brand-listen';

const jsonResponse = (body: unknown, ok = true) => ({ ok, json: async () => body });

describe('brand-listen 在播封面：优先 less /cover/music，失败回退 iTunes', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('less 返回 163 外链封面时直接采用，不再请求 iTunes，并透传 album', async () => {
        const fetchMock = vi.fn(async (url: string) => {
            if (String(url).startsWith(COVER_MUSIC_API)) {
                return jsonResponse({ ok: true, cover: 'https://p2.music.126.net/abc/123.jpg?param=240y240', source: 'netease' });
            }
            throw new Error('不应调用 iTunes 兜底');
        });
        vi.stubGlobal('fetch', fetchMock);
        const url = await lookupClientCover('封面测试曲A', '歌手甲', '专辑甲', new AbortController().signal);
        expect(url).toBe('https://p2.music.126.net/abc/123.jpg?param=240y240');
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const called = new URL(String(fetchMock.mock.calls[0][0]));
        expect(called.searchParams.get('title')).toBe('封面测试曲A');
        expect(called.searchParams.get('artist')).toBe('歌手甲');
        expect(called.searchParams.get('album')).toBe('专辑甲');
    });

    it('less 查空（cover:null）时回退 iTunes US，并升级 300x300 尺寸', async () => {
        const fetchMock = vi.fn(async (url: string) => {
            if (String(url).startsWith(COVER_MUSIC_API)) return jsonResponse({ ok: true, cover: null });
            return jsonResponse({ results: [{ trackName: '封面测试曲B', artistName: '歌手乙', artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music/c/100x100bb.jpg' }] });
        });
        vi.stubGlobal('fetch', fetchMock);
        const url = await lookupClientCover('封面测试曲B', '歌手乙', '', new AbortController().signal);
        expect(url).toBe('https://is1-ssl.mzstatic.com/image/thumb/Music/c/300x300bb.jpg');
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(String(fetchMock.mock.calls[1][0])).toContain('itunes.apple.com/search');
    });

    it('less 抛错或返回非白名单域名时忽略并回退 iTunes；缓存命中不重复请求', async () => {
        let calls = 0;
        const fetchMock = vi.fn(async (url: string) => {
            calls += 1;
            const text = String(url);
            if (text.startsWith(COVER_MUSIC_API)) {
                if (new URL(text).searchParams.get('title') === '封面测试曲C') throw new Error('network down');
                return jsonResponse({ ok: true, cover: 'https://music.126.net.evil.com/bad.jpg' });
            }
            const term = new URL(text).searchParams.get('term') || '';
            const title = term.includes('封面测试曲C') ? '封面测试曲C' : '封面测试曲D';
            return jsonResponse({ results: [{ trackName: title, artistName: '歌手', artworkUrl100: 'https://is2-ssl.mzstatic.com/image/thumb/Music/d/100x100bb.jpg' }] });
        });
        vi.stubGlobal('fetch', fetchMock);

        const sig = new AbortController().signal;
        const c = await lookupClientCover('封面测试曲C', '歌手', '', sig);
        expect(c).toContain('mzstatic.com');
        const afterFirst = calls;
        expect(await lookupClientCover('封面测试曲C', '歌手', '', sig)).toBe(c);
        expect(calls).toBe(afterFirst);

        // evil 域名被前端白名单拦截，落到 iTunes 正常封面
        const d = await lookupClientCover('封面测试曲D', '歌手', '', sig);
        expect(d).toContain('mzstatic.com');
        expect(d).not.toContain('evil.com');
    });
});
