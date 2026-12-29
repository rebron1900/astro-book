import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { postsAll } from '../../src/api/stores/ghost-store';
import { publicMemos } from '../../src/api/stores/memos-store';
import { embyEntries } from '../../src/api/stores/emby-store';
import { neodbMarks } from '../../src/api/stores/neodb-store';
import { reading } from '../../src/api/stores/reading-store';
import { healthDays } from '../../src/api/stores/health-store';
import { musicDays } from '../../src/api/stores/music-store';
import { timelineVisible } from '../../src/api/stores/timeline-store';
import type { TimelineEntry } from '../../src/api/stores/timeline-store';
import {
    healthMonthlySummaries,
    mediaMonthlySummaries,
    memoMonthlySummaries,
    musicMonthlySummaries,
    postMonthlySummaries,
    readingMonthlySummaries,
    summarizeHealthMonth,
    summarizeMediaMonth,
    summarizeMemoMonth,
    summarizeMusicMonth,
    summarizePostMonth,
    summarizeReadingMonth
} from '../../src/lib/timeline-monthly';
import {
    MONTHLY_SUMMARY_KINDS,
    countTimeline,
    isDateOnlyEntry,
    isMonthlySummaryKind,
    timelineEntryId,
    timelineForHome,
    timelineForKind,
    timelineKey,
    timelineTimeLabel
} from '../../src/lib/timeline';
import { REACTION_RID_RE, monthSummaryRid, stravaMonthRid } from '../../src/lib/reactions';

describe('全分类月末统计卡片聚合（真实数据 + 边界注入）', () => {
    const novCheckNow = new Date('2026-12-27T08:00:00+08:00').getTime();

    it('文章 post-month：2026-11 真实聚合（字数、阅读时长、公开标签、配图、链接直达）', () => {
        const nov = summarizePostMonth('2026-11', postsAll)!;
        expect(nov).not.toBeNull();
        expect(nov.kind).toBe('post-month');
        expect(nov.publishDate).toBe('2026-11-30');
        expect(nov.publishedAt).toBe(new Date('2026-11-30T23:00:00+08:00').getTime());
        expect(nov.stats.count).toBe(3);
        // 总字数随博客源快照（ghost / obsidian）有少量差异，校验合理区间与明细求和一致
        expect(nov.stats.totalChars).toBeGreaterThan(5000);
        expect(nov.stats.totalChars).toBeLessThan(5500);
        expect(nov.stats.totalReadingMins).toBe(19);
        // 配图数随博客源（ghost 的 HTML 配图 / obsidian 的图片语法）不同，校验非空合理区间
        expect(nov.stats.totalImages).toBeGreaterThan(0);
        expect(nov.stats.totalImages).toBeLessThan(100);
        expect(nov.stats.topTag).toBe('摄影');
        expect(nov.stats.uniqueTagCount).toBe(4);
        expect(nov.cells).toHaveLength(6);
        // Top 3 文章格全部带站内正文链接
        expect(nov.cells.slice(0, 3).every((cell) => Boolean(cell.href && cell.href.startsWith('/')))).toBe(true);
        expect(nov.details).toHaveLength(3);
        expect(nov.details.every((item) => Boolean(item.href))).toBe(true);
        const detailChars = nov.details.reduce(
            (sum, item) => sum + Number(item.value.replace(/[^\d]/g, '')),
            0
        );
        expect(detailChars).toBe(nov.stats.totalChars);

        // 未到 12 月末不生成 2026-12
        const list = postMonthlySummaries(postsAll, novCheckNow);
        expect(list.some((item) => item.month === '2026-11')).toBe(true);
        expect(list.some((item) => item.month === '2026-12')).toBe(false);
    });

    it('随记 memo-month：2026-11 真实聚合（原创/回复/转嘟、时段分布、活跃天数、附带图片）', () => {
        const nov = summarizeMemoMonth('2026-11', publicMemos)!;
        expect(nov).not.toBeNull();
        expect(nov.kind).toBe('memo-month');
        expect(nov.stats.count).toBe(57);
        expect(nov.stats.originalCount).toBe(30);
        expect(nov.stats.replyCount).toBe(19);
        expect(nov.stats.boostCount).toBe(8);
        expect(nov.stats.activeDays).toBe(22);
        expect(nov.stats.imageMemoCount).toBe(10);
        expect(nov.stats.imageCount).toBe(16);
        expect(nov.stats.topSlot).toBe('morning');
        expect(nov.ratio.map((seg) => [seg.label, seg.weight])).toEqual([
            ['早晨', 21],
            ['下午', 20],
            ['傍晚', 12],
            ['深夜', 4]
        ]);
        expect(nov.details).toHaveLength(57);

        const list = memoMonthlySummaries(publicMemos, novCheckNow);
        expect(list.some((item) => item.month === '2026-11')).toBe(true);
        expect(list.some((item) => item.month === '2026-12')).toBe(false);
    });

    it('观影 media-month：2026-11 真实聚合（剧集/电影计数、时长、均分、清单按作品聚合）与题材进度条', () => {
        const nov = summarizeMediaMonth('2026-11', embyEntries, neodbMarks)!;
        expect(nov).not.toBeNull();
        expect(nov.kind).toBe('media-month');
        expect(nov.stats.episodeCount).toBe(93);
        expect(nov.stats.movieCount).toBe(10);
        expect(nov.stats.workCount).toBe(26);
        expect(nov.stats.activeDays).toBe(24);
        expect(nov.stats.avgRating).not.toBeNull();
        expect(nov.details).toHaveLength(26);
        expect(nov.cells[0].title).toBe('谷雨');
        expect(nov.cells).toHaveLength(6);
        // 进度条改为按题材分段（英文已转中文、前 5 + 其他），不再按作品标题分段
        expect(nov.ratio.length).toBeGreaterThan(0);
        expect(nov.ratio.length).toBeLessThanOrEqual(6);
        expect(nov.ratio.slice(0, -1).every((seg) => !nov.details.some((item) => item.title === seg.label))).toBe(true);
        expect(nov.ratio.every((seg) => /[\u4e00-\u9fa5]/.test(seg.label))).toBe(true);
        expect(nov.ratioTitle).toBe('观影题材时长占比');
        expect(nov.ratioAriaLabel.startsWith('观影题材时长占比：')).toBe(true);
        // 底部作品清单颜色保持电影/剧集默认区分色（不跟题材条走）
        expect(nov.details.every((item) => item.color === '#f59e0b' || item.color === '#8b5cf6')).toBe(true);

        const list = mediaMonthlySummaries(embyEntries, neodbMarks, novCheckNow);
        expect(list.some((item) => item.month === '2026-11')).toBe(true);
        expect(list.some((item) => item.month === '2026-12')).toBe(false);
    });

    it('观影 media-month 题材进度条：多题材均分时长、电影 meta 兜底、无题材忽略、超 5 类合并「其他」', () => {
        const baseTime = new Date('2026-10-10T12:00:00+08:00').getTime();
        const movie = (id: string, title: string, minutes: number, meta?: string) => ({
            id,
            type: 'movie' as const,
            title,
            meta,
            minutes,
            rating: null,
            seriesRating: null,
            seriesOverview: null,
            played: true,
            playedPercent: 100,
            lastPlayedAt: baseTime
        });
        const marks = [
            {
                shelf: 'watched',
                visibility: 'public',
                title: '双题材片',
                comment_text: '',
                rating_grade: 8,
                type: 'mark',
                created_time: '2026-10-10T13:00:00Z',
                item: {
                    uuid: 'u1',
                    url: '',
                    api_url: '',
                    category: 'movie',
                    parent_uuid: null,
                    display_title: '双题材片',
                    external_resources: [],
                    genre: ['drama', 'comedy']
                }
            }
        ];
        const summary = summarizeMediaMonth(
            '2026-10',
            [
                movie('1', '双题材片', 120), // 剧情 +60、喜剧 +60
                movie('2', 'meta兜底片', 60, '2024 · 喜剧'), // 喜剧 +60（合计 120）
                movie('3', '无题材片', 500), // 无题材忽略
                movie('4', '超5类A', 60, '2024 · 动作'),
                movie('5', '超5类B', 50, '2024 · 科幻'),
                movie('6', '超5类C', 40, '2024 · 恐怖'),
                movie('7', '超5类D', 30, '2024 · 爱情')
            ],
            marks
        )!;
        expect(summary.ratio.map((seg) => seg.label)).toEqual([
            '喜剧',
            '剧情',
            '动作',
            '科幻',
            '恐怖',
            '其他'
        ]);
        // 喜剧 120（双题材 60 + meta 兜底 60）、剧情 60、动作 60、科幻 50、恐怖 40 → 其他（爱情）30，总 360
        expect(summary.ratio[0].weight).toBe(120);
        expect(summary.ratio[1].weight).toBe(60);
        expect(summary.ratio[5].weight).toBe(30);
        expect(summary.ratio[5].title).toBe(`其他 · ${summary.ratio[5].percent}%`);

        // 全部条目都无题材 → 空 ratio（组件隐藏彩条）
        const emptyRatio = summarizeMediaMonth('2026-10', [
            { ...movie('8', '无题材剧集片', 90), type: 'episode' as const }
        ])!;
        expect(emptyRatio.ratio).toEqual([]);
        expect(emptyRatio.ratioTitle).toBe('观影题材时长占比');

        // NeoDB 命中优先于电影 meta 兜底；同一题材跨月同色；无题材作品不进占比也不影响已分类权重
        const priority = summarizeMediaMonth(
            '2026-10',
            [movie('9', '双题材片', 100, '2024 · 爱情'), movie('10', '纯空片', 999)],
            marks
        )!;
        expect(priority.ratio.map((seg) => [seg.label, seg.weight])).toEqual([
            ['剧情', 50],
            ['喜剧', 50]
        ]);
        expect(priority.ratio.find((seg) => seg.label === '剧情')?.color).toBe(summary.ratio[1].color);
        expect(priority.ratio.every((seg) => seg.label !== '爱情')).toBe(true);
    });

    it('阅读 reading-month：2026-11 真实聚合（青黛强调色 #0d9488、各书占比、划线与逐日清单）', () => {
        const nov = summarizeReadingMonth('2026-11', reading.days)!;
        expect(nov).not.toBeNull();
        expect(nov.kind).toBe('reading-month');
        expect(nov.accent).toBe('#0d9488');
        expect(nov.stats.activeDays).toBe(10);
        expect(nov.stats.bookCount).toBe(3);
        expect(nov.stats.totalHighlights).toBe(44);
        expect(nov.cells[0].title).toBe('北方的空地');
        expect(nov.cells[0].letter).toBe('北');
        expect(nov.details).toHaveLength(10);

        const list = readingMonthlySummaries(reading.days, novCheckNow);
        expect(list.some((item) => item.month === '2026-11')).toBe(true);
        expect(list.some((item) => item.month === '2026-12')).toBe(false);
    });

    it('健康 health-month：2026-11 真实聚合（睡眠达标结构彩条、体征 6 格与缺项优雅显示）', () => {
        const nov = summarizeHealthMonth('2026-11', healthDays)!;
        expect(nov).not.toBeNull();
        expect(nov.kind).toBe('health-month');
        expect(nov.stats.activeDays).toBe(29);
        expect(nov.stats.avgSleepHours).toBe(6.9);
        expect(nov.stats.avgRhr).toBe(60);
        expect(nov.stats.latestWeight).toBe(73.5);
        expect(nov.cells).toHaveLength(6);
        expect(nov.details).toHaveLength(29);

        // 缺睡眠 / 缺体重 / 缺 HRV 时优雅降级为「—」
        const sparse = summarizeHealthMonth('2026-01', [
            {
                id: '2026-01-10',
                restingHR: 58,
                hrv: null,
                sleepSecs: null,
                sleepScore: null,
                sleepQuality: null,
                steps: 5200,
                weight: null,
                ctl: null,
                atl: null,
                ctlLoad: null
            }
        ])!;
        expect(sparse).not.toBeNull();
        expect(sparse.cells.find((c) => c.title === '日均睡眠')?.metric).toBe('—');
        expect(sparse.cells.find((c) => c.title === 'HRV 均值')?.metric).toBe('—');
        expect(sparse.cells.find((c) => c.title === '月末体重')?.metric).toBe('—');

        const list = healthMonthlySummaries(healthDays, novCheckNow);
        expect(list.some((item) => item.month === '2026-11')).toBe(true);
        expect(list.some((item) => item.month === '2026-12')).toBe(false);
    });

    it('音乐 music-month：未到 2026-12-31 23:00 不提前生成；注入月末 now 后正确聚合 2026-12 真实数据与 Top 20', () => {
        const beforeDecEnd = new Date('2026-12-31T22:59:59+08:00').getTime();
        expect(musicMonthlySummaries(musicDays, beforeDecEnd)).toEqual([]);

        const atDecEnd = new Date('2026-12-31T23:00:00+08:00').getTime();
        const decList = musicMonthlySummaries(musicDays, atDecEnd);
        expect(decList.map((item) => item.month)).toEqual(['2026-12']);

        const dec = decList[0];
        expect(dec.kind).toBe('music-month');
        expect(dec.publishDate).toBe('2026-12-31');
        expect(dec.publishedAt).toBe(atDecEnd);
        expect(Number(dec.stats.activeDays)).toBeGreaterThanOrEqual(10);
        expect(Number(dec.stats.totalPlays)).toBeGreaterThan(400);
        expect(Number(dec.stats.uniqueTracks)).toBeGreaterThan(300);
        expect(dec.cells).toHaveLength(6);
        expect(dec.details.length).toBeLessThanOrEqual(20);
        expect(dec.details.length).toBeGreaterThan(0);

        // 月度音乐进度条改按音乐风格分段（前 5 + 其他、固定风格色），不再是 Top 歌手
        expect(dec.ratio.length).toBeGreaterThan(1);
        expect(dec.ratio.length).toBeLessThanOrEqual(6);
        expect(dec.ratio.map((seg) => seg.label)).toContain('华语流行');
        expect(dec.ratioTitle).toBe('音乐风格时长占比');
        expect(dec.ratioAriaLabel.startsWith('音乐风格时长占比：')).toBe(true);

        // 全部曲目无 genre 时月度音乐进度条为空数组
        const noGenre = summarizeMusicMonth('2026-12', [
            {
                id: '2026-12-20',
                plays: 2,
                trackCount: 2,
                artists: 1,
                durationSecs: 400,
                tracks: [
                    {
                        title: '纯音乐',
                        artist: '某人',
                        album: '',
                        plays: 2,
                        duration: 200,
                        lastPlayedAt: 1,
                        time: '10:00',
                        src: 'BitChord',
                        cover: null,
                        genre: null,
                        hue: 10
                    }
                ]
            }
        ])!;
        expect(noGenre.ratio).toEqual([]);

        // 合成数据精确验证：按 genre 聚合时长（duration × plays）、跳过空 genre 曲目，只在前 5 之外才合并「其他」
        const mkTrack = (title: string, genre: string | null, duration: number, plays: number) => ({
            title,
            artist: `歌手-${title}`,
            album: '',
            plays,
            duration,
            lastPlayedAt: 1,
            time: '10:00',
            src: 'test',
            cover: null,
            genre,
            hue: 10
        });
        const synthetic = summarizeMusicMonth('2026-12', [
            {
                id: '2026-12-21',
                plays: 11,
                trackCount: 5,
                artists: 5,
                durationSecs: 1300,
                tracks: [
                    mkTrack('A', '摇滚', 100, 3), // 300
                    mkTrack('B', '摇滚', 50, 2), // 100 → 摇滚共 400
                    mkTrack('C', '民谣', 200, 1), // 200
                    mkTrack('D', '', 500, 1), // 空 genre 忽略
                    mkTrack('E', null, 300, 1) // 空 genre 忽略
                ]
            }
        ])!;
        expect(synthetic.ratio.map((seg) => [seg.label, seg.weight, seg.percent])).toEqual([
            ['摇滚', 400, 67],
            ['民谣', 200, 33]
        ]);
        expect(synthetic.ratioAriaLabel).toBe('音乐风格时长占比：摇滚 67%，民谣 33%');

        // 空月返回 null
        expect(summarizeMusicMonth('2026-01', musicDays)).toBeNull();
    });
});

describe('全分类月度卡归属、计数、去重与互动 rid 契约', () => {
    it('首页「全部」不含任何 *-month 月度卡，各频道仅展示自身对应月度卡', () => {
        const homeEntries = timelineForHome(timelineVisible);
        expect(homeEntries.some((entry) => isMonthlySummaryKind(entry.kind))).toBe(false);
        expect(timelineForKind(timelineVisible, 'all')).toEqual(homeEntries);

        const counts = countTimeline(timelineVisible);
        expect(counts.all).toBe(homeEntries.length);

        const expectedWithHistory = ['post', 'memo', 'media', 'reading', 'health', 'strava'] as const;
        for (const channel of expectedWithHistory) {
            const channelItems = timelineForKind(timelineVisible, channel);
            const monthlyKind = `${channel}-month`;
            const ownMonthly = channelItems.filter((entry) => entry.kind === monthlyKind);
            const otherMonthly = channelItems.filter(
                (entry) => isMonthlySummaryKind(entry.kind) && entry.kind !== monthlyKind
            );
            expect(ownMonthly.length, `${channel} 频道应含历史月度统计卡`).toBeGreaterThan(0);
            expect(otherMonthly, `${channel} 频道不应混入其他分类月度卡`).toEqual([]);
            for (const item of ownMonthly) {
                expect(isDateOnlyEntry(item)).toBe(false);
                expect(timelineTimeLabel(item)).toBe('23:00');
                expect(timelineEntryId(item)).toMatch(/^\d{4}-\d{2}$/);
            }
        }
    });

    it('全部 7 类月度卡在 timelineKey 与 reaction rid 上互相隔离且符合后端正则', () => {
        const mockEntries: TimelineEntry[] = MONTHLY_SUMMARY_KINDS.map((kind) => ({
            kind,
            time: new Date('2026-11-30T23:00:00+08:00').getTime(),
            data: { month: '2026-11' } as any
        }));
        const keys = mockEntries.map(timelineKey);
        expect(new Set(keys).size).toBe(7);

        for (const kind of MONTHLY_SUMMARY_KINDS) {
            const rid = monthSummaryRid(kind, '2026-11');
            expect(rid).toBe(`${kind}:2026-11`);
            expect(REACTION_RID_RE.test(rid)).toBe(true);
        }
        expect(stravaMonthRid('2026-11')).toBe('strava-month:2026-11');
    });

    it('组件、样式与热力图契约：复用月卡浮层与样式，补齐 6 类轨标色并从热力图剔除', () => {
        const monthCardAstro = readFileSync('src/components/islands/LedgerTimelineMonth.astro', 'utf8');
        const listAstro = readFileSync('src/components/islands/List.astro', 'utf8');
        const ledgerScss = readFileSync('src/styles/blocks/_ledger.scss', 'utf8');
        const relituTs = readFileSync('src/pages/relitu.json.ts', 'utf8');
        const sidebarAstro = readFileSync('src/components/islands/TimelineSidebar.astro', 'utf8');

        expect(monthCardAstro).toContain('data-exercise-month-card');
        expect(monthCardAstro).toContain('data-em-rest');
        expect(monthCardAstro).toContain('<template data-em-detail-template>');
        expect(listAstro).toContain('<LedgerTimelineMonth summary={entry.data} />');
        expect(listAstro).toContain('monthSummaryRid(entry.kind, entry.data.month)');

        for (const kind of ['post-month', 'memo-month', 'media-month', 'reading-month', 'health-month', 'music-month']) {
            expect(ledgerScss).toContain(`data-kind='${kind}'`);
        }
        expect(ledgerScss).toMatch(/data-kind='reading-month'[\s\S]*?#0d9488/);
        expect(relituTs).toContain('!isMonthlySummaryKind(entry.kind)');
        expect(sidebarAstro).toContain('!isMonthlySummaryKind(entry.kind)');
    });
});
