import { describe, expect, it, vi } from 'vitest';
import {
    buildTimeline,
    compareTimelineEntries,
    countTimeline,
    dedupeTimeline,
    paginateTimeline,
    isDateOnlyEntry,
    readingDayTime,
    readingEntryTime,
    timelineEntryId,
    isFingerprintId,
    timelineKey,
    timelineForKind,
    timelineTimeLabel,
    cnClockLabel
} from '../../src/lib/timeline';
import { cnDateKey } from '../../src/lib/utils/help';
import type { TimelineEntry } from '../../src/api/store';

/**
 * M3 时间线规范校验（docs/specs/2026-11-26-timeline-spec.md）：
 * 全序排序、source+id 去重、同日不跨页、北京时区分日、计数单一来源。
 */

const memo = (id: string, time: number): TimelineEntry => ({ kind: 'memo', time, data: { id, type: 'memo', content: id, createdTs: time / 1000, updatedTs: time / 1000, creatorName: 't', resourceList: [] } });
const post = (id: string, time: number): TimelineEntry => ({ kind: 'post', time, data: { id, slug: id, type: 'post' } as TimelineEntry extends { data: infer D } ? D : never } as TimelineEntry);
const media = (id: string, time: number, playedPercent = 50): TimelineEntry =>
    ({ kind: 'media', time, data: { id, type: 'episode', title: 't', played: false, playedPercent, lastPlayedAt: time } }) as TimelineEntry;
const reading = (date: string): TimelineEntry => ({ kind: 'reading', time: readingDayTime(date), data: { date } }) as TimelineEntry;
const music = (date: string, plays = 3): TimelineEntry =>
    ({
        kind: 'music',
        time: new Date(`${date}T00:00:00+08:00`).getTime(),
        data: { id: date, plays, trackCount: 1, artists: 1, durationSecs: 180, tracks: [{ title: 't', artist: 'a', album: '', plays, duration: 180, lastPlayedAt: 0, time: '09:00', src: 'ListenBrainz', cover: '', hue: 210 }] }
    }) as TimelineEntry;
const health = (date: string): TimelineEntry =>
    ({ kind: 'health', time: readingDayTime(date), data: { id: date, restingHR: 55, hrv: 30, sleepSecs: 25200, sleepScore: 80, sleepQuality: 3, steps: 8000, weight: null, ctl: 10, atl: 3, ctlLoad: 0 } }) as TimelineEntry;

describe('稳定全序排序', () => {
    it('time 相同按 kind 固定序、再按 id 字典序，不依赖输入顺序', () => {
        const time = 1_700_000_000_000;
        const entries = [media('m2', time), memo('b', time), memo('a', time), post('z', time)];
        const sorted = buildTimeline(entries, { now: time });
        expect(sorted.map((entry) => `${entry.kind}:${timelineEntryId(entry)}`)).toEqual(['post:z', 'memo:a', 'memo:b', 'media:m2']);

        // 输入顺序打乱，输出必须一致
        const shuffled = buildTimeline([...entries].reverse(), { now: time });
        expect(shuffled.map(timelineKey)).toEqual(sorted.map(timelineKey));
    });

    it('时间线：只有日期的条目（当日阅读）排在同一天最后，跨天顺序不变', () => {
        const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`).getTime();
        const entries = [
            memo('m', at('2026-11-20', '09:30')),
            reading('2026-11-20'),
            memo('n', at('2026-11-19', '23:00'))
        ];
        const sorted = buildTimeline(entries, { now: at('2026-11-22', '00:00') });
        expect(sorted.map((entry) => `${entry.kind}:${timelineEntryId(entry)}`)).toEqual([
            'memo:m',
            'reading:2026-11-20',
            'memo:n'
        ]);
    });

    it('比较器是全序：只有同一 key 才返回 0', () => {
        expect(compareTimelineEntries(memo('a', 10), memo('a', 10))).toBe(0);
        expect(compareTimelineEntries(memo('a', 10), memo('b', 10))).toBeLessThan(0);
        expect(compareTimelineEntries(memo('b', 10), memo('a', 10))).toBeGreaterThan(0);
        expect(compareTimelineEntries(memo('a', 11), memo('a', 10))).toBeLessThan(0);
    });

    it('未来超过 5 分钟丢弃，5 分钟内保留', () => {
        const now = 1_700_000_000_000;
        const entries = [memo('past', now - 1000), memo('near', now + 4 * 60 * 1000), memo('future', now + 6 * 60 * 1000)];
        expect(buildTimeline(entries, { now }).map((entry) => timelineEntryId(entry))).toEqual(['near', 'past']);
    });
});

describe('图标下方的时刻标签', () => {
    it('精确时刻显示北京时间 HH:mm（跨 UTC 日界也按北京时区）', () => {
        expect(cnClockLabel(new Date('2026-12-20T15:42:00Z').getTime())).toBe('23:42');
        expect(cnClockLabel(new Date('2026-12-20T16:05:00Z').getTime())).toBe('00:05');
        expect(timelineTimeLabel(memo('m', new Date('2026-12-20T15:42:00Z').getTime()))).toBe('23:42');
        expect(timelineTimeLabel(media('m', new Date('2026-12-20T15:42:00Z').getTime()))).toBe('23:42');
    });

    it('只有日期的健康 / 音乐 / 旧版阅读显示「全天」，新版阅读有 lastReadAt 时显示时刻', () => {
        expect(timelineTimeLabel(health('2026-12-17'))).toBe('全天');
        expect(timelineTimeLabel(music('2026-12-17'))).toBe('全天');
        expect(timelineTimeLabel(reading('2026-12-17'))).toBe('全天');
        const timedReading = {
            kind: 'reading',
            time: new Date('2026-12-17T15:42:00Z').getTime(),
            data: { date: '2026-12-17', seconds: 600, lastReadAt: new Date('2026-12-17T15:42:00Z').getTime(), books: [] }
        } as unknown as TimelineEntry;
        expect(timelineTimeLabel(timedReading)).toBe('23:42');
    });
});

describe('source + id 去重', () => {
    it('同一记录重复出现只保留一条', () => {
        const entries = [memo('a', 100), memo('a', 100), memo('b', 100)];
        expect(dedupeTimeline(entries)).toHaveLength(2);
        expect(dedupeTimeline(entries).map(timelineKey)).toEqual(['memos:a', 'memos:b']);
    });

    it('不同 kind 下同名 id 不算重复（键带来源）', () => {
        const entries = [memo('x', 100), post('x', 100)];
        expect(dedupeTimeline(entries)).toHaveLength(2);
    });

    it('影视重复：取较新观看时间、进度取较大值', () => {
        const entries = [media('m1', 100, 30), media('m1', 200, 70)];
        const [merged] = dedupeTimeline(entries);
        expect(merged.kind).toBe('media');
        if (merged.kind === 'media') {
            expect(merged.time).toBe(200);
            expect(merged.data.playedPercent).toBe(70);
        }
    });
});

describe('同日不跨页 + 北京时区分日', () => {
    const day = (date: string) => new Date(`${date}T10:00:00+08:00`).getTime();

    it('页内满 10 条但下一条仍是同一天时，继续留在本页', () => {
        const entries = Array.from({ length: 12 }, (_, i) => memo(`a${i}`, day('2026-11-20') - i));
        const pages = paginateTimeline(entries, 10);
        expect(pages).toHaveLength(1);
        expect(pages[0]).toHaveLength(12);
    });

    it('跨天才开新页，且同一天的多条记录不会被拆开', () => {
        const entries = [
            ...Array.from({ length: 10 }, (_, i) => memo(`a${i}`, day('2026-11-20') - i)),
            ...Array.from({ length: 3 }, (_, i) => memo(`b${i}`, day('2026-11-19') - i))
        ];
        const pages = paginateTimeline(entries, 10);
        expect(pages).toHaveLength(2);
        expect(pages[0]).toHaveLength(10);
        expect(pages[1]).toHaveLength(3);
        for (const page of pages) {
            const days = new Set(page.map((entry) => cnDateKey(entry.time)));
            expect(days.size).toBeLessThanOrEqual(1);
        }
    });

    it('北京时间 00:30 的记录归当天，不被算到前一天', () => {
        const time = new Date('2026-11-26T00:30:00+08:00').getTime();
        expect(cnDateKey(time)).toBe('2026-11-26');
        // UTC 下这一天还是 11-25 16:30，用本地时间会错位；这里必须按北京时区
        expect(new Date(time).toISOString().slice(0, 10)).toBe('2026-11-25');

        const entries = [memo('late-night', time), memo('same-day-morning', new Date('2026-11-26T09:00:00+08:00').getTime())];
        const pages = paginateTimeline(entries, 1);
        expect(pages).toHaveLength(1);
    });

    it('同日连续多条 media 合成 1 行计费，不会吃光整页行数', () => {
        const day1 = Date.parse('2026-11-26T20:00:00+08:00');
        const day2 = Date.parse('2026-11-25T20:00:00+08:00');
        const day3 = Date.parse('2026-11-24T20:00:00+08:00');
        const entries = [
            media('ep-1', day1),
            media('ep-2', day1 - 1000),
            media('ep-3', day1 - 2000),
            media('ep-4', day1 - 3000),
            media('ep-5', day2),
            media('ep-6', day3)
        ];
        // pageSize=2 按展示行数切：day1（4集=1行）+ day2（1行）= 第 1 页，day3 = 第 2 页
        const pages = paginateTimeline(entries, 2);
        expect(pages).toHaveLength(2);
        expect(pages[0]).toHaveLength(5);
        expect(pages[1]).toHaveLength(1);
    });

    it('阅读日期型：北京时间当天 00:00 的 epoch，日键一致；有 lastReadAt 时按真实时刻排', () => {
        expect(readingDayTime('2026-11-26')).toBe(Date.UTC(2026, 10, 25, 16, 0, 0));
        expect(cnDateKey(readingDayTime('2026-11-26'))).toBe('2026-11-26');

        const ts = Date.parse('2026-11-26T21:30:00+08:00');
        expect(readingEntryTime({ date: '2026-11-26' })).toBe(readingDayTime('2026-11-26'));
        expect(readingEntryTime({ date: '2026-11-26', lastReadAt: ts })).toBe(ts);

        const legacyReading = reading('2026-11-26');
        const timedReading: TimelineEntry = { kind: 'reading', time: ts, data: { date: '2026-11-26', seconds: 1200, lastReadAt: ts, books: [] } };
        expect(isDateOnlyEntry(legacyReading)).toBe(true);
        expect(isDateOnlyEntry(timedReading)).toBe(false);

        const morningMemo = memo('m-am', Date.parse('2026-11-26T09:00:00+08:00'));
        const nightMemo = memo('m-pm', Date.parse('2026-11-26T22:30:00+08:00'));
        const built = buildTimeline([morningMemo, timedReading, nightMemo], { now: Date.parse('2026-11-27T00:00:00+08:00') });
        expect(built.map((e) => e.kind)).toEqual(['memo', 'reading', 'memo']);
    });
});

describe('音乐（listenbrainz.music）时间线口径', () => {
    it('日期型：按北京时间天键排序，同日垫底；跨天按日期倒序', () => {
        const t16 = Date.parse('2026-12-16T20:30:00+08:00');
        const entries = [music('2026-12-15'), music('2026-12-16'), memo('晚间的动态', t16)];
        const built = buildTimeline(entries, { now: Date.parse('2026-12-17T12:00:00+08:00') });
        // music 是日期型条目，即使当天 00:00，也要排在当天有具体时刻的 memo 后面；跨天按日期降序
        expect(built.map((e) => `${e.kind}:${timelineEntryId(e)}`)).toEqual([
            'memo:晚间的动态',
            'music:2026-12-16',
            'music:2026-12-15'
        ]);
        // 日期型 epoch 固定为北京时间当天 00:00，天键一致
        expect(cnDateKey(built[1].time)).toBe('2026-12-16');
        expect(built[1].time).toBe(Date.UTC(2026, 11, 15, 16, 0, 0));
        expect(isDateOnlyEntry(built[1])).toBe(true);
    });

    it('同日多条音乐与其他日期型按 kind 固定序稳定排列，不依赖输入顺序', () => {
        const entries = [music('2026-12-16'), health('2026-12-16'), reading('2026-12-16')];
        const sorted = buildTimeline(entries, { now: Date.parse('2026-12-17T12:00:00+08:00') });
        expect(sorted.map((e) => e.kind)).toEqual(['reading', 'health', 'music']);
        const shuffled = buildTimeline([...entries].reverse(), { now: Date.parse('2026-12-17T12:00:00+08:00') });
        expect(shuffled.map(timelineKey)).toEqual(sorted.map(timelineKey));
    });

    it('去重键为 source + id：同一天两条合并为一条，不同天各留一条', () => {
        const entries = [music('2026-12-16'), music('2026-12-16', 9), music('2026-12-15')];
        const deduped = dedupeTimeline(entries);
        expect(deduped).toHaveLength(2);
        expect(deduped.map(timelineKey).sort()).toEqual(['listenbrainz.music:2026-12-15', 'listenbrainz.music:2026-12-16']);
    });

    it('分页同日不拆：跨天前把同一天的条目留在同一页', () => {
        const day1 = Array.from({ length: 3 }, (_, i) => music('2026-12-16', i + 1));
        const day2 = [music('2026-12-15')];
        const pages = paginateTimeline([...day1, ...day2], 3);
        expect(pages).toHaveLength(2);
        expect(pages[0].every((e) => cnDateKey(e.time) === '2026-12-16')).toBe(true);
        expect(pages[1].every((e) => cnDateKey(e.time) === '2026-12-15')).toBe(true);
    });

    it('计数与筛选：music 单独计数并进入 /timeline/music/ 栏目', () => {
        const entries = [post('p', 3), music('2026-12-15'), music('2026-12-16')];
        expect(countTimeline(entries)).toMatchObject({ all: 3, post: 1, music: 2 });
        expect(timelineForKind(entries, 'music').map((e) => timelineEntryId(e))).toEqual(['2026-12-15', '2026-12-16']);
    });
});

describe('栏目映射与计数口径', () => {
    const entries = [post('p', 3), memo('m', 2), reading('2026-11-20'), media('e', 1), health('2026-11-20')];

    it('/timeline/reading/ 只有阅读，/timeline/media/ 只有观影', () => {
        expect(timelineForKind(entries, 'reading').map((entry) => entry.kind)).toEqual(['reading']);
        expect(timelineForKind(entries, 'media').map((entry) => entry.kind)).toEqual(['media']);
        expect(timelineForKind(entries, 'health').map((entry) => entry.kind)).toEqual(['health']);
        expect(timelineForKind(entries, 'post').map((entry) => entry.kind)).toEqual(['post']);
    });

    it('计数 = 事件数，阅读与观影各算各的（readingAndMedia 仍给总览用）', () => {
        const counts = countTimeline(entries);
        expect(counts).toMatchObject({ all: 5, post: 1, memo: 1, reading: 1, media: 1, health: 1, readingAndMedia: 2 });
        // 与分页 total 同源：总条数就是事件数组长度
        expect(paginateTimeline(entries, 10)[0]).toHaveLength(counts.all);
    });
});

/**
 * 缺 id 的键退化：旧实现 timelineEntryId 返回空串，键固定成 `memos:`，
 * 两条不同记录会被合成一条（明鉴实测 2→1）。改为「内容 + 时间」确定性指纹。
 */
describe('缺 id 的记录不共用同一个键', () => {
    const bareMemo = (content: string, time: number): TimelineEntry =>
        ({ kind: 'memo', time, data: { type: 'memo', content, createdTs: time / 1000, updatedTs: time / 1000, creatorName: 't', resourceList: [] } }) as unknown as TimelineEntry;

    it('两条无 id、内容不同的记录进时间线后仍是 2 条，且键互不相同', () => {
        const entries = [bareMemo('<p>第一条无 id 的记录</p>', 1_700_000_000_000), bareMemo('<p>第二条无 id 的记录</p>', 1_700_000_100_000)];
        const built = buildTimeline(entries, { now: 1_700_000_200_000 });
        expect(built).toHaveLength(2);
        const keys = built.map(timelineKey);
        expect(new Set(keys).size).toBe(2);
        // 键带 `~` 指纹前缀，不再退化成 `memos:`
        expect(keys.every((key) => key.startsWith('memos:~'))).toBe(true);
        expect(keys).not.toContain('memos:');
    });

    it('指纹与输入顺序无关、重跑稳定', () => {
        const a = bareMemo('<p>甲</p>', 1_700_000_000_000);
        const b = bareMemo('<p>乙</p>', 1_700_000_000_000); // 时间相同，只有内容不同
        const first = buildTimeline([a, b], { now: 1_700_000_100_000 });
        const second = buildTimeline([b, a], { now: 1_700_000_100_000 });
        expect(first.map(timelineKey)).toEqual(second.map(timelineKey));
        expect(first).toHaveLength(2);
        // 同一份内容重建一条记录，指纹必须一致
        expect(timelineEntryId(bareMemo('<p>甲</p>', 1_700_000_000_000))).toBe(timelineEntryId(a));
    });

    it('内容与时间都相同（真重复）只留一条，并 warn 一次（不打印正文）', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const entries = [bareMemo('<p>同一条</p>', 1_700_000_000_000), bareMemo('<p>同一条</p>', 1_700_000_000_000)];
            expect(dedupeTimeline(entries)).toHaveLength(1);
            expect(warn).toHaveBeenCalledTimes(1);
            const message = String(warn.mock.calls[0][0]);
            expect(message).toContain('指纹相同');
            expect(message).not.toContain('同一条'); // 不泄露正文
        } finally {
            warn.mockRestore();
        }
    });

    it('有 id 的 memo 行为不变：id 原样当键，不套指纹', () => {
        expect(timelineEntryId(memo('a', 100))).toBe('a');
        expect(timelineKey(memo('a', 100))).toBe('memos:a');
        expect(isFingerprintId(memo('a', 100))).toBe(false);
        expect(isFingerprintId(bareMemo('<p>x</p>', 100))).toBe(true);
    });

    it('其它类型缺 id 同样不会共用空键（post 无 id 无 slug）', () => {
        const barePost = { kind: 'post' as const, time: 1_700_000_000_000, data: { type: 'post', title: '甲' } } as unknown as TimelineEntry;
        const barePost2 = { kind: 'post' as const, time: 1_700_000_000_000, data: { type: 'post', title: '乙' } } as unknown as TimelineEntry;
        expect(timelineKey(barePost)).not.toBe(timelineKey(barePost2));
        expect(dedupeTimeline([barePost, barePost2])).toHaveLength(2);
    });
});
