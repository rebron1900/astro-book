import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { validateDataset } from '../../scripts/lib/ingest/validate.mjs';
import { aggregateDays, collect, genreLabel, mapListen, meta, pickITunesCover, pickITunesGenre, pickNeteaseCover, sourceName } from '../../scripts/lib/sources/listenbrainz.mjs';
import { formatClock, formatTotalDuration, musicCoverColors, musicDaySummary } from '../../src/lib/music';

const quiet = Object.assign(() => {}, { warn() {}, error() {} });

const LISTEN = {
    listened_at: 1797404304,
    recording_msid: 'msid-1',
    track_metadata: {
        additional_info: { duration_ms: 192000, submission_client: 'BitChord' },
        artist_name: 'GAI周延',
        release_name: '我是唱作人2第1期',
        track_name: '烈火战马 (Live)'
    }
};

describe('ListenBrainz 来源：映射与聚合', () => {
    it('只保留页面需要的字段，按北京时间计算日期与时刻', () => {
        const m = mapListen(LISTEN);
        expect(m.title).toBe('烈火战马 (Live)');
        expect(m.artist).toBe('GAI周延');
        expect(m.album).toBe('我是唱作人2第1期');
        expect(m.duration).toBe(192);
        expect(m.date).toBe('2026-12-16');
        expect(m.time).toBe('14:58');
        expect(m.src).toBe('BitChord');
        expect(m.cover).toBeNull();
    });

    it('有 release MBID 时生成 Cover Art Archive 代理封面，非法 MBID 忽略', () => {
        const withMbid = mapListen({ ...LISTEN, mbid_mapping: { caa_release_mbid: '11111111-2222-3333-4444-555555555555' } });
        expect(withMbid.cover).toContain('coverartarchive.org/release/11111111-2222-3333-4444-555555555555/front-250');
        const bad = mapListen({ ...LISTEN, mbid_mapping: { caa_release_mbid: 'not-a-mbid' } });
        expect(bad.cover).toBeNull();
        expect(sourceName('spotify')).toBe('Spotify');
        expect(sourceName('unknown-client')).toBe('unknown-client');
    });

    it('同一天合并同曲播放次数，多天按日期降序，轨迹按播次降序', () => {
        const second = { ...LISTEN, listened_at: LISTEN.listened_at + 600, recording_msid: 'msid-2' };
        const other = {
            listened_at: LISTEN.listened_at - 86400,
            track_metadata: { track_name: '萤火虫', artist_name: 'GAI周延', additional_info: { duration_ms: 172000 } }
        };
        const days = aggregateDays([LISTEN, second, other]);
        expect(days.map((d: { id: string }) => d.id)).toEqual(['2026-12-16', '2026-12-15']);
        expect(days[0].plays).toBe(2);
        expect(days[0].trackCount).toBe(1);
        expect(days[0].tracks[0].plays).toBe(2);
        expect(days[0].durationSecs).toBe(192 * 2);
    });
});

describe('ListenBrainz 来源：失败保护', () => {
    it('空结果拒绝覆盖已有数据', async () => {
        const ctx = { env: {}, fetchJson: async () => ({ payload: { listens: [] } }), log: quiet };
        await expect(collect(ctx)).rejects.toThrow(/0 条/);
    });

    it('返回非数组时报错', async () => {
        const ctx = { env: {}, fetchJson: async () => ({ payload: { listens: 'bad' } }), log: quiet };
        await expect(collect(ctx)).rejects.toThrow(/非数组/);
    });

    it('按 max_ts 向前翻页，并去重同一批记录', async () => {
        const seen: string[] = [];
        const page = Array.from({ length: 1000 }, (_, i) => ({
            ...LISTEN,
            listened_at: 1797404304 - i,
            recording_msid: `msid-${i}`
        }));
        const ctx = {
            env: { LISTENBRAINZ_USER: 'rebron1900' },
            fetchJson: async (url: string) => {
                seen.push(url);
                return { payload: { listens: seen.length === 1 ? page : [] } };
            },
            log: quiet
        };
        const { outputs } = await collect(ctx);
        expect(seen[0]).toContain('/user/rebron1900/listens');
        expect(seen[1]).toContain('max_ts=');
        expect(outputs[0].dataset).toBe('listenbrainz.music');
        expect(outputs[0].data.length).toBeGreaterThan(0);
    });
});

describe('ListenBrainz 产物过契约校验', () => {
    it('src/data/music.json：0 错误、日期降序、键唯一', () => {
        const real = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'src', 'data', 'music.json'), 'utf8'));
        const result = validateDataset('listenbrainz.music', real);
        expect(result.errors).toEqual([]);
        expect(result.count).toBe(real.length);
        expect(real.length).toBeGreaterThan(0);
        for (let i = 1; i < real.length; i += 1) expect(real[i - 1].id > real[i].id).toBe(true);
    });

    it('meta 声明与契约版本一致', () => {
        expect(meta.datasets).toEqual(['listenbrainz.music']);
        expect(meta.datasetVersions['listenbrainz.music']).toBe(1);
    });
});

describe('ListenBrainz 来源：网易云封面匹配', () => {
    it('优先选专辑与艺人一致的版本，避免同名录音室版串到现场版', () => {
        const track = { title: '烈火战马 (Live)', artist: 'GAI周延', album: '我是唱作人2第1期' };
        const songs = [
            { name: '烈火战马', al: { name: '烻', picUrl: 'http://p1.music.126.net/studio.jpg' }, ar: [{ name: 'GAI周延' }] },
            { name: '烈火战马 (Live)', al: { name: '我是唱作人2第1期', picUrl: 'http://p2.music.126.net/live.jpg' }, ar: [{ name: 'GAI周延' }] }
        ];
        expect(pickNeteaseCover(track, songs)).toBe('https://p2.music.126.net/live.jpg?param=240y240');
    });

    it('匹配度过低返回 null，宁可用渐变兜底', () => {
        expect(pickNeteaseCover({ title: 'A', artist: 'B', album: 'C' }, [{ name: '完全无关', al: { name: '另一张', picUrl: 'https://x/y.jpg' }, ar: [{ name: 'Z' }] }])).toBeNull();
        expect(pickNeteaseCover({ title: 'A', artist: 'B', album: 'C' }, [])).toBeNull();
    });

    it('iTunes 兜底要求曲名与艺人同时对得上，并换成 400px 封面', () => {
        const track = { title: '传奇', artist: 'GAI周延', album: '杜康' };
        expect(
            pickITunesCover(track, [
                { trackName: '传奇', artistName: '别人', artworkUrl100: 'https://x/wrong/100x100bb.jpg' },
                { trackName: '传奇', artistName: 'GAI', artworkUrl100: 'https://x/right/100x100bb.jpg' }
            ])
        ).toBe('https://x/right/400x400bb.jpg');
        expect(pickITunesCover(track, [{ trackName: '别的歌', artistName: 'GAI', artworkUrl100: 'https://x/a/100x100bb.jpg' }])).toBeNull();
    });
    it('iTunes 曲风匹配：支持中英双语艺人名与外文译名兜底，并翻译为中文曲风', () => {
        expect(
            pickITunesGenre('GAI周延', [
                { artistId: 1, artistName: 'GAI', trackName: '朝天门', primaryGenreName: 'Chinese Hip-Hop' },
                { artistId: 1, artistName: 'GAI', trackName: '长河', primaryGenreName: 'Chinese Hip-Hop' },
                { artistId: 2, artistName: 'Other', trackName: 'X', primaryGenreName: 'Rock' }
            ])
        ).toBe('Chinese Hip-Hop');
        expect(genreLabel('Chinese Hip-Hop')).toBe('说唱');
        expect(genreLabel('Mandopop')).toBe('华语流行');
        // 外文译名（李宗盛 → Jonathan Lee）通过已知曲名或主 artistId 命中
        expect(
            pickITunesGenre(
                '李宗盛',
                [
                    { artistId: 100, artistName: 'Jonathan Lee', trackName: '山丘', primaryGenreName: 'Mandopop' },
                    { artistId: 100, artistName: 'Jonathan Lee', trackName: '凡人歌', primaryGenreName: 'Mandopop' },
                    { artistId: 100, artistName: 'Jonathan Lee', trackName: '鬼迷心窍', primaryGenreName: 'Mandopop' }
                ],
                ['山丘']
            )
        ).toBe('Mandopop');
        // 离散杂项不乱猜
        expect(
            pickITunesGenre('无名氏', [
                { artistId: 1, artistName: 'A', trackName: 'X', primaryGenreName: 'Rock' },
                { artistId: 2, artistName: 'B', trackName: 'Y', primaryGenreName: 'Pop' },
                { artistId: 3, artistName: 'C', trackName: 'Z', primaryGenreName: 'Jazz' },
                { artistId: 4, artistName: 'D', trackName: 'W', primaryGenreName: 'Folk' }
            ])
        ).toBe('');
    });
});

describe('音乐纯函数', () => {
    it('时长 / 汇总 / 兜底色相', () => {
        expect(formatClock(192)).toBe('3:12');
        expect(formatTotalDuration(6856)).toBe('1h 54m');
        expect(formatTotalDuration(1800)).toBe('30m');
        expect(musicCoverColors(400)).toEqual(musicCoverColors(40));
        const summary = musicDaySummary({
            id: '2026-12-16',
            plays: 2,
            trackCount: 1,
            artists: 1,
            durationSecs: 384,
            tracks: [{ title: 'A', artist: 'B', album: '', plays: 2, duration: 192, lastPlayedAt: 1, time: '14:58', src: 'BitChord', cover: null, hue: 100 }]
        });
        expect(summary.plays).toBe(2);
        expect(summary.durationLabel).toBe('6m');
        expect(summary.top?.title).toBe('A');
    });
});
