import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    NOW_WATCHING_CACHE_KEY,
    NOW_WATCHING_CACHE_TTL_MS,
    formatSeasonEpisode,
    formatWatchClock,
    hasFreshListenCache,
    parseNowWatchingResponse,
    readNowWatchingCache,
    watchProgressSnapshot,
    watchSubLine,
    writeNowWatchingCache
} from '../../src/lib/brand-now-watching';

function makeStorage(initial?: Record<string, string>) {
    const map = new Map<string, string>(Object.entries(initial || {}));
    return {
        map,
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
            map.set(k, v);
        },
        removeItem: (k: string) => {
            map.delete(k);
        }
    };
}

describe('正在看纯函数：接口解析与隐私边界', () => {
    it('active:false → inactive；非布尔 active / 数组 / null / 空对象 → invalid', () => {
        expect(parseNowWatchingResponse({ active: false }, 1000)).toEqual({ kind: 'inactive' });
        for (const bad of [null, undefined, [], {}, { active: 'false' }, { active: 0 }]) {
            expect(parseNowWatchingResponse(bad, 1000).kind).toBe('invalid');
        }
    });

    it('仅放行 Movie / Episode，Series/Photo 等其它类型即便 active:true 也判 invalid（前端不展示）', () => {
        for (const type of ['Series', 'Photo', 'Audio', 'Video', '', undefined]) {
            const r = parseNowWatchingResponse({ active: true, type, title: '测试', updatedAt: 1000 }, 2000);
            expect(r.kind).toBe('invalid');
        }
    });

    it('剧集解析：主标题用剧名 seriesTitle，单集名放副标题，SxxExx 补零，季集负数丢弃', () => {
        const r = parseNowWatchingResponse(
            {
                active: true,
                type: 'Episode',
                title: '第1期下：出发！森林大冒险',
                seriesTitle: '现在就出发',
                season: 1,
                episode: 2,
                positionSeconds: 600.8,
                durationSeconds: 4920,
                paused: false,
                coverUrl: '/emby-cover/42830.jpg',
                updatedAt: 1700000000000
            },
            1700000001000
        );
        expect(r.kind).toBe('active');
        if (r.kind !== 'active') return;
        expect(r.data.title).toBe('现在就出发');
        expect(r.data.episodeTitle).toBe('第1期下：出发！森林大冒险');
        expect(watchSubLine(r.data)).toBe('S01E02 · 第1期下：出发！森林大冒险');
        expect(r.data.positionSeconds).toBe(600);
        expect(r.data.durationSeconds).toBe(4920);
        expect(r.data.coverUrl).toBe('/emby-cover/42830.jpg');

        // 后端在单集名缺失时会把 title 回退成 seriesTitle，此时副标题不重复显示剧名
        const fallback = parseNowWatchingResponse({ active: true, type: 'Episode', title: '某剧', seriesTitle: '某剧', episode: 5, updatedAt: 1000 }, 1000);
        expect(fallback.kind === 'active' && fallback.data.episodeTitle).toBe('');
        expect(fallback.kind === 'active' && watchSubLine(fallback.data)).toBe('E05');
    });

    it('Movie 解析与字段清洗：控制字符去除、超长截断、非法 season/position/duration 兜底', () => {
        const longTitle = '片\u0000名  ' + '长'.repeat(200);
        const r = parseNowWatchingResponse(
            {
                active: true,
                type: 'Movie',
                title: longTitle,
                positionSeconds: -50,
                durationSeconds: 0,
                paused: true,
                season: 3,
                episode: 9,
                updatedAt: -5
            },
            7777
        );
        expect(r.kind).toBe('active');
        if (r.kind !== 'active') return;
        expect(r.data.title.startsWith('片名 ')).toBe(true);
        expect(r.data.title).not.toContain('\u0000');
        expect(r.data.title.length).toBeLessThanOrEqual(160);
        expect(r.data.positionSeconds).toBe(0);
        expect(r.data.durationSeconds).toBeUndefined();
        expect(r.data.paused).toBe(true);
        expect(r.data.season).toBeUndefined();
        expect(r.data.episode).toBeUndefined();
        expect(r.data.updatedAt).toBe(7777);
        expect(watchSubLine(r.data)).toBe('电影');

        expect(parseNowWatchingResponse({ active: true, type: 'Movie', title: '  ', seriesTitle: '', updatedAt: 1 }, 10).kind).toBe('invalid');
    });

    it('coverUrl 放行兼容站内 /emby-cover 与精确白名单 https 外链，伪造域名/伪协议一律丢弃', () => {
        for (const cover of [
            'https://emby.internal:8096/emby/Items/1/Images/Primary?api_key=secret',
            'http://192.168.1.2/cover.jpg',
            'http://image.tmdb.org/t/p/w342/a.jpg',
            'https://image.tmdb.org.evil.com/t/p/w342/a.jpg',
            'https://image.tmdb.org@evil.com/t/p/w342/a.jpg',
            'https://user:pass@image.tmdb.org/t/p/w342/a.jpg',
            'https://image.tmdb.org:8443/t/p/w342/a.jpg',
            'https://music.126.net.evil.com/a.jpg',
            'https://notmusic.126.net.evil.com/a.jpg',
            'https://evil-mzstatic.com/a.jpg',
            'https://wsrv.nl.evil.com/?url=x',
            '//evil.example.com/a.jpg',
            'javascript:alert(1)',
            '/emby-cover/../../secret.jpg',
            '/emby-cover/abc.png'
        ]) {
            const r = parseNowWatchingResponse({ active: true, type: 'Movie', title: 'M', coverUrl: cover, updatedAt: 1000 }, 1000);
            expect(r.kind === 'active' && r.data.coverUrl, cover).toBe('');
        }
        for (const cover of [
            '/emby-cover/Ab_12-9.jpg',
            'https://image.tmdb.org/t/p/w342/abcXYZ.jpg',
            'https://p2.music.126.net/abc==/1099.jpg?param=240y240',
            'https://music.126.net/a.jpg',
            'https://is1-ssl.mzstatic.com/image/thumb/Music/a/300x300bb.jpg',
            'https://wsrv.nl/?url=coverartarchive.org/release/x/front-250'
        ]) {
            const ok = parseNowWatchingResponse({ active: true, type: 'Movie', title: 'M', coverUrl: cover, updatedAt: 1000 }, 1000);
            expect(ok.kind === 'active' && ok.data.coverUrl, cover).toBe(cover);
        }
    });
});

describe('正在看纯函数：进度本地补秒与时间格式', () => {
    const base = {
        type: 'Movie' as const,
        title: '沙丘2',
        episodeTitle: '',
        seriesTitle: '',
        positionSeconds: 3600,
        durationSeconds: 7200,
        paused: false,
        coverUrl: '',
        updatedAt: 1_000_000,
        hue: 20
    };

    it('播放中按 Date.now() - updatedAt 补秒，封顶 durationSeconds；时钟回拨不产生负补秒', () => {
        const s1 = watchProgressSnapshot(base, 1_030_000);
        expect(s1.positionSeconds).toBe(3630);
        expect(s1.percent).toBe(50);
        expect(s1.timeText).toBe('1:00:30 / 2:00:00');

        const capped = watchProgressSnapshot(base, 1_000_000 + 9999 * 1000);
        expect(capped.positionSeconds).toBe(7200);
        expect(capped.percent).toBe(100);

        const skew = watchProgressSnapshot(base, 999_000);
        expect(skew.positionSeconds).toBe(3600);
    });

    it('暂停时不补秒；无 durationSeconds 时隐藏进度条轨道并显示已看文本', () => {
        const paused = watchProgressSnapshot({ ...base, paused: true }, 1_300_000);
        expect(paused.positionSeconds).toBe(3600);
        expect(paused.timeText).toBe('1:00:00 / 2:00:00');

        const noDur = watchProgressSnapshot({ ...base, durationSeconds: undefined }, 1_030_000);
        expect(noDur.percent).toBeNull();
        expect(noDur.timeText).toBe('已看 1:00:30');
    });

    it('时间码与季集格式化', () => {
        expect(formatWatchClock(65)).toBe('1:05');
        expect(formatWatchClock(3661)).toBe('1:01:01');
        expect(formatWatchClock(-5)).toBe('0:00');
        expect(formatSeasonEpisode(3, 4)).toBe('S03E04');
        expect(formatSeasonEpisode(undefined, 12)).toBe('E12');
        expect(formatSeasonEpisode(2, undefined)).toBe('S02');
        expect(formatSeasonEpisode()).toBe('');
    });
});

describe('正在看缓存与防闪烁一致性', () => {
    it('缓存写入/读取/TTL 过期/篡改封面字段清洗', () => {
        const s = makeStorage();
        const r = parseNowWatchingResponse(
            { active: true, type: 'Movie', title: '星际穿越', positionSeconds: 100, durationSeconds: 5000, updatedAt: 10_000 },
            10_000
        );
        if (r.kind !== 'active') throw new Error('expected active');
        writeNowWatchingCache(s, r.data, 20_000);
        expect(s.map.has(NOW_WATCHING_CACHE_KEY)).toBe(true);
        expect(readNowWatchingCache(s, 20_000 + NOW_WATCHING_CACHE_TTL_MS - 1)?.data.title).toBe('星际穿越');
        expect(readNowWatchingCache(s, 20_000 + NOW_WATCHING_CACHE_TTL_MS)).toBeNull();

        // 缓存被篡改成外链封面或非白名单类型时读出即清洗/拒绝
        s.map.set(NOW_WATCHING_CACHE_KEY, JSON.stringify({ data: { ...r.data, coverUrl: 'https://evil/x.jpg' }, savedAt: 20_000 }));
        expect(readNowWatchingCache(s, 21_000)?.data.coverUrl).toBe('');
        s.map.set(NOW_WATCHING_CACHE_KEY, JSON.stringify({ data: { ...r.data, type: 'Series' }, savedAt: 20_000 }));
        expect(readNowWatchingCache(s, 21_000)).toBeNull();

        writeNowWatchingCache(s, null, 22_000);
        expect(readNowWatchingCache(s, 22_000)).toBeNull();

        const throwing = {
            getItem: () => {
                throw new Error('denied');
            },
            setItem: () => {
                throw new Error('denied');
            },
            removeItem: () => {
                throw new Error('denied');
            }
        };
        expect(readNowWatchingCache(throwing, 1)).toBeNull();
        expect(() => writeNowWatchingCache(throwing, r.data, 1)).not.toThrow();
    });

    it('BaseLayout 内联预读同时覆盖听歌与正在看缓存，TTL 与模块常量一致', () => {
        const layout = readFileSync('src/layouts/BaseLayout.astro', 'utf8');
        expect(layout).toContain("sessionStorage.getItem('brand-watch:last-watch')");
        expect(layout).toContain("sessionStorage.getItem('brand-listen:last-play')");
        expect(layout).toContain("classList.add('brand-watching')");
        expect(layout).toContain("classList.add('brand-listening')");
        expect(layout).toContain('< 120000');

        const listenStore = makeStorage({
            'brand-listen:last-play': JSON.stringify({ track: { title: '歌' }, savedAt: 1000 })
        });
        expect(hasFreshListenCache(listenStore, 120_999)).toBe(true);
        expect(hasFreshListenCache(listenStore, 121_000)).toBe(false);
    });
});
