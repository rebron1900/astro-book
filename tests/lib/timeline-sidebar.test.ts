import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TimelineEntry } from '../../src/api/store';
import { buildTimelineSidebarModel } from '../../src/lib/timeline-sidebar';

const NOW = new Date('2026-12-08T10:00:00+08:00');
const DAY = 24 * 60 * 60 * 1000;

describe('buildTimelineSidebarModel（差异化分类侧栏）', () => {
    it('post 输出版记、首页风格热力图、平权标签云、近期文章与往年今日', () => {
        const entries: TimelineEntry[] = [
            {
                kind: 'post',
                time: NOW.getTime() - DAY,
                data: { id: 'p1', slug: 'a', title: '长文甲', html: '<p>一二三四五六七八九十</p>', reading_time: 3, type: 'post' } as never
            },
            {
                kind: 'post',
                time: Date.parse('2025-12-08T10:00:00+08:00'),
                data: { id: 'p2', slug: 'b', title: '往年今日文', html: '<p>内容测试</p>', reading_time: 2, type: 'post' } as never
            }
        ];
        const model = buildTimelineSidebarModel('post', entries, {
            now: NOW,
            tags: [{ name: '技术', slug: 'tech', visibility: 'public', count: { posts: 5 } } as never]
        });
        expect(model.kind).toBe('post');
        if (model.kind !== 'post') return;
        expect(model.totalPosts).toBe(2);
        expect(model.yearSpan).toBe('2025–2026');
        expect(model.relituColumns).toHaveLength(9);
        expect(model.relituColumns.every((col) => col.length === 7)).toBe(true);
        expect(model.tagCloud[0]).toMatchObject({ name: '技术', href: '/tag/tech/' });
        expect(model.tagCloud[0]).not.toHaveProperty('weight');
        expect(model.recentPosts[0]?.title).toBe('长文甲');
        expect(model.onThisDay[0]).toMatchObject({ title: '往年今日文', dateLabel: '2025.12.08', exact: true });
    });

    it('memo 输出记忆虫洞池、年度足迹与往年今日', () => {
        const entries: TimelineEntry[] = [
            {
                kind: 'memo',
                time: Date.parse('2026-12-07T22:30:00+08:00'),
                data: {
                    id: 'm1',
                    content: '<p>今天傍晚风很舒服，出门绕着河边走了一大圈。</p>',
                    resourceList: [{ type: 'image', externalLink: 'https://s3.996288.xyz/a.jpg' }]
                } as never
            },
            {
                kind: 'memo',
                time: Date.parse('2026-12-06T22:10:00+08:00'),
                data: {
                    id: 'm2',
                    content: '<p><span class="h-card"><a href="https://e5n.cc/@eallion" class="u-url mention">@<span>eallion</span></a></span> 回复消息不进盲盒</p>',
                    resourceList: []
                } as never
            },
            {
                kind: 'memo',
                time: Date.parse('2025-12-08T10:00:00+08:00'),
                data: {
                    id: 'm3',
                    content: '<p>往年今日的原创随记，字数足够长可以进随手一翻池子。</p>',
                    resourceList: []
                } as never
            }
        ];
        const model = buildTimelineSidebarModel('memo', entries, {
            now: NOW
        });
        expect(model.kind).toBe('memo');
        if (model.kind !== 'memo') return;
        expect(model).toHaveProperty('randomPool');
        expect(model).not.toHaveProperty('relituColumns');
        expect(model).not.toHaveProperty('activeDays');
        expect(model.yearSpan).toBe('2025–2026');
        expect(model.totalCharsWan).toBe('0.0');
        expect(model.yearBars).toEqual([
            { year: 2026, count: 2, pct: 100 },
            { year: 2025, count: 1, pct: 50 }
        ]);
        expect(model.randomPool).toHaveLength(2);
        expect(model.randomPool[0]?.dateLabel).toBe('2026.12.07');
        expect(model.onThisDay[0]).toMatchObject({ dateLabel: '2025.12.08' });
    });

    it('reading 输出阅读脉搏：状态环、书房极值、近 12 月双柱、NeoDB 书目均分与 3-Tab 书架书摘', () => {
        const longQuote =
            '在设计人生时，最有效的一个方法就是设计多种人生计划并持续迭代。现在，请你想象一下，然后写出三种截然不同的五年计划，看看哪一种最让你兴奋、最有能量，也最贴近你真实的内在价值观。';
        const entries: TimelineEntry[] = [
            {
                kind: 'reading',
                time: Date.parse('2026-12-07T21:00:00+08:00'), // 2026-12-07 周一
                data: {
                    date: '2026-12-07',
                    seconds: 3600,
                    books: [
                        {
                            title: '人生设计课',
                            author: '比尔',
                            seconds: 3600,
                            progress: 53,
                            highlights: [
                                { chapter: '第一章', content: longQuote, readerNote: '', date: '2026-12-07' },
                                { chapter: '第二章', content: '原型设计就是用最小成本向真实世界发问。', readerNote: '', date: '2026-12-07' }
                            ]
                        }
                    ]
                } as never
            },
            {
                kind: 'reading',
                time: Date.parse('2026-11-02T21:00:00+08:00'), // 2026-11-02 周一
                data: {
                    date: '2026-11-02',
                    seconds: 7200,
                    books: [
                        {
                            title: '北方的空地',
                            author: '杨柳松',
                            seconds: 7200,
                            progress: 100,
                            highlights: [
                                { chapter: '楔子', content: '荒原上的风让人听见自己真实的呼吸声。', readerNote: '', date: '2026-11-02' }
                            ]
                        }
                    ]
                } as never
            },
            {
                kind: 'reading',
                time: Date.parse('2025-10-15T20:00:00+08:00'), // 2025-10-15 周三（跨年，不在近 12 月内）
                data: {
                    date: '2025-10-15',
                    seconds: 1800,
                    books: [
                        {
                            title: '生死疲劳',
                            author: '莫言',
                            seconds: 1800,
                            progress: 36,
                            highlights: []
                        }
                    ]
                } as never
            }
        ];
        const model = buildTimelineSidebarModel('reading', entries, {
            now: NOW,
            reading: {
                generatedAt: NOW.toISOString(),
                source: 'modureader-webdav',
                totals: { seconds: 12600, days: 3, books: 3 },
                books: [
                    { title: '北方的空地', author: '杨柳松', seconds: 7200, days: 1, progress: 100 },
                    { title: '人生设计课', author: '比尔', seconds: 3600, days: 1, progress: 53 },
                    { title: '生死疲劳', author: '莫言', seconds: 1800, days: 1, progress: 36 }
                ],
                days: [],
                warnings: []
            },
            neodbMarks: [
                {
                    post_id: 1,
                    shelf: 'complete',
                    comment_text: '好书',
                    rating_grade: 9,
                    created_time: '2026-06-01T10:00:00Z',
                    item: { id: 'b1', title: 'Book 1', category: 'book', cover_image_url: '', url: '/book/1', uuid: '1', localized_title: [] }
                },
                {
                    post_id: 2,
                    shelf: 'complete',
                    comment_text: null,
                    rating_grade: 7,
                    created_time: '2026-05-01T10:00:00Z',
                    item: { id: 'b2', title: 'Book 2', category: 'book', cover_image_url: '', url: '/book/2', uuid: '2', localized_title: [] }
                },
                {
                    post_id: 3,
                    shelf: 'complete',
                    comment_text: null,
                    rating_grade: null,
                    created_time: '2026-04-01T10:00:00Z',
                    item: { id: 'b3', title: 'Book 3', category: 'book', cover_image_url: '', url: '/book/3', uuid: '3', localized_title: [] }
                },
                {
                    // 非 book 类型必须被过滤，不计入书目数量与均分
                    post_id: 4,
                    shelf: 'complete',
                    comment_text: null,
                    rating_grade: 2,
                    created_time: '2026-04-01T10:00:00Z',
                    item: { id: 'm1', title: 'Movie 1', category: 'movie', cover_image_url: '', url: '/movie/1', uuid: '4', localized_title: [] }
                }
            ] as never
        });
        expect(model.kind).toBe('reading');
        if (model.kind !== 'reading') return;

        // 1) 状态环与总览统计
        expect(model.ring).toMatchObject({
            year: 2026,
            yearDays: 2,
            ratio: 0.02,
            tip: '2026 年活跃 2 天（全期 3 天）'
        });
        expect(model.stats).toMatchObject({
            books: 3,
            finished: 1,
            hours: '3.5h',
            days: 3,
            avgMinsPerDay: 70,
            highlights: 3,
            neoBooks: 3
        });
        expect(model.finishedTitles).toEqual(['北方的空地']);

        // 2) 书房极值 2×2（仅统计 category === 'book' 的打分均分：(9+7)/2 = 8.0）
        expect(model.extremes).toEqual([
            { label: '单月最高', value: '2.0h', note: '2026.11 · 1 天' },
            { label: '投入最久', value: '2.0h', note: '《北方的空地》', tip: '《北方的空地》· 2.0h（1 天）' },
            { label: '最爱周几', value: '周一', note: '累计 3.0h · 2 天' },
            { label: '个人均分', value: '8.0 分', note: 'NeoDB 2 本打分' }
        ]);

        // 3) 近 12 个月双指标柱（2026-01 .. 2026-12）
        expect(model.monthBars).toHaveLength(12);
        expect(model.monthBars[0]?.key).toBe('2026-01');
        expect(model.monthBars[11]).toMatchObject({
            key: '2026-12',
            label: '12月',
            seconds: 3600,
            days: 1,
            highlights: 2,
            hoursPct: 50,
            highlightsPct: 100,
            tip: '2026.12 · 1.0h（1 天）· 2 条划线'
        });
        expect(model.monthBars[10]).toMatchObject({
            key: '2026-11',
            seconds: 7200,
            days: 1,
            highlights: 1,
            hoursPct: 100,
            highlightsPct: 50,
            tip: '2026.11 · 2.0h（1 天）· 1 条划线'
        });

        // 4) 在读 / 久读 / 书摘
        expect(model.shelf[0]).toMatchObject({
            title: '人生设计课',
            progress: 53,
            highlights: 2
        });
        expect(model.shelf[0]?.tip).toContain('比尔');
        expect(model.shelf[0]?.tip).toContain('2 条划线');
        expect(model.topBooks[0]).toMatchObject({
            title: '北方的空地',
            hoursLabel: '2.0h',
            pct: 100
        });
        expect(model.topBooks[0]?.tip).toContain('已读完');
        expect(model.excerpts).toHaveLength(3);
        expect(model.excerpts[0]?.bookTitle).toBe('人生设计课');
        expect(model.excerpts[0]?.content).toBe(longQuote);
    });

    it('reading 当年无阅读记录时环形仪按全期天数兜底，无打分书目时不输出个人均分', () => {
        const entries: TimelineEntry[] = [
            {
                kind: 'reading',
                time: Date.parse('2025-08-10T20:00:00+08:00'),
                data: {
                    date: '2025-08-10',
                    seconds: 1800,
                    books: [{ title: '旧年读物', seconds: 1800, progress: 40, highlights: [] }]
                } as never
            }
        ];
        const model = buildTimelineSidebarModel('reading', entries, { now: NOW });
        expect(model.kind).toBe('reading');
        if (model.kind !== 'reading') return;
        expect(model.ring).toMatchObject({
            year: 2026,
            yearDays: 0,
            ratio: 0.01,
            tip: '2026 年暂无记录（全期 1 天）'
        });
        expect(model.extremes.map((e) => e.label)).toEqual(['单月最高', '投入最久', '最爱周几']);
        expect(model.stats.neoBooks).toBe(0);
    });

    it('media 输出放映总览、随机放映片池、24 小时观影时段与双视角榜单', () => {
        const entries: TimelineEntry[] = [
            {
                kind: 'media',
                time: NOW.getTime() - DAY,
                data: {
                    id: '1',
                    type: 'episode',
                    title: '剧甲',
                    episodeCode: 'S01E02',
                    minutes: 45,
                    seriesRating: 8.6,
                    seriesOverview: '一段剧情简介',
                    played: true,
                    playedPercent: 100
                } as never
            },
            {
                kind: 'media',
                time: NOW.getTime() - 2 * DAY,
                data: {
                    id: '2',
                    type: 'episode',
                    title: '剧甲',
                    episodeCode: 'S01E01',
                    minutes: 45,
                    seriesRating: 8.6,
                    played: true,
                    playedPercent: 100
                } as never
            },
            {
                kind: 'media',
                time: NOW.getTime() - 3 * DAY,
                data: {
                    id: '3',
                    type: 'movie',
                    title: '电影乙',
                    meta: '2024 · 剧情',
                    minutes: 100,
                    rating: 7.4,
                    overview: '电影简介',
                    played: false,
                    playedPercent: 40
                } as never
            }
        ];
        const model = buildTimelineSidebarModel('media', entries, {
            now: NOW,
            neodbMarks: [
                {
                    post_id: 1,
                    shelf: 'complete',
                    comment_text: '不错',
                    rating_grade: 8,
                    created_time: '2026-06-01T10:00:00Z',
                    item: { id: 'm1', title: 'Movie 1', category: 'movie', genre: ['Drama', 'Sci-Fi'], cover_image_url: '', url: '/movie/1', uuid: '1', localized_title: [] }
                },
                {
                    post_id: 2,
                    shelf: 'complete',
                    comment_text: null,
                    rating_grade: 6,
                    created_time: '2025-05-01T10:00:00Z',
                    item: { id: 't1', title: 'TV 1', category: 'tv', genre: ['Drama'], cover_image_url: '', url: '/tv/1', uuid: '2', localized_title: [] }
                }
            ] as never
        });
        expect(model.kind).toBe('media');
        if (model.kind !== 'media') return;
        expect(model.stats).toMatchObject({
            seriesCount: 1,
            movieCount: 1,
            seriesPct: 50,
            titles: 2,
            totalEntries: 3,
            completedEntries: 2,
            completionRate: 67
        });
        expect(model).not.toHaveProperty('reelPool');
        expect(model).not.toHaveProperty('topByHours');
        expect(model).not.toHaveProperty('topRated');
        expect(model.stats).not.toHaveProperty('avgRating');
        expect(model.hours).toHaveLength(24);
        expect(model.genrePrefs).toEqual([
            expect.objectContaining({ label: '剧情', valueLabel: '2 部', pct: 100 }),
            expect.objectContaining({ label: '科幻', valueLabel: '1 部', pct: 50 })
        ]);
        expect(model.profilePrefs).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ label: '偏爱电影', valueLabel: '50%' }),
                expect.objectContaining({ label: '个人打分', valueLabel: '均分 7.0' }),
                expect.objectContaining({ label: '短评记录', valueLabel: '50%' }),
                expect.objectContaining({ label: '追剧深度', valueLabel: '2.0 集/部' })
            ])
        );
        expect(model.yearPrefs).toEqual([
            expect.objectContaining({ label: '2026 年', valueLabel: '1 部', pct: 100 }),
            expect.objectContaining({ label: '2025 年', valueLabel: '1 部', pct: 100 })
        ]);
        expect(model.mediaProfile.ratingBins).toHaveLength(10);
        expect(model.mediaProfile.ratingTiers).toMatchObject({ highPct: 50, midPct: 50, lowPct: 0 });
    });

    it('health 输出 28 天节律、可切换体征示波器、体能平衡与身体极值，strava 输出里程碑与 12 月柱图', () => {
        const healthEntries: TimelineEntry[] = [
            {
                kind: 'health',
                time: NOW.getTime() - DAY,
                data: { id: '2026-12-07', restingHR: 58, hrv: 42, sleepSecs: 27000, sleepScore: 80, sleepQuality: 2, steps: 8500, weight: null, ctl: 18.2, atl: 24.5, ctlLoad: 45 }
            },
            {
                kind: 'health',
                time: NOW.getTime() - 2 * DAY,
                data: { id: '2026-12-06', restingHR: 60, hrv: 38, sleepSecs: 25200, sleepScore: 76, sleepQuality: 2, steps: 7200, weight: null, ctl: 17.5, atl: 21.0, ctlLoad: 30 }
            }
        ];
        const hModel = buildTimelineSidebarModel('health', healthEntries, {
            now: NOW,
            healthRatings: {
                '2026-12-07': { score: 86, level: 5, title: '满血的一天', note: '各项都在正常范围', detail: '86 分' },
                '2026-12-06': { score: 74, level: 4, title: '状态在线', note: '步数偏少', detail: '74 分' }
            }
        });
        expect(hModel.kind).toBe('health');
        if (hModel.kind === 'health') {
            expect(hModel.latestRating).toMatchObject({ title: '满血的一天', score: 86, level: 5, date: '12.07' });
            expect(hModel.strip28).toHaveLength(28);
            expect(hModel.strip28[27]).toMatchObject({ date: '2026-12-07', level: 5, barPct: 90 });
            // 无记录日：level 0、柱高 0（渲染为浅灰底桩）
            expect(hModel.strip28.find((d) => d.level === 0)?.barPct).toBe(0);
            expect(hModel.ratingShares.length).toBe(2);
            expect(hModel.vitalTabs.map((t) => t.key)).toEqual(['sleep', 'rhr', 'hrv', 'steps']);
            expect(hModel.vitalTabs[0]?.path).toMatch(/^M.*C/);
            expect(hModel.vitalTabs[0]).not.toHaveProperty('bandTopY');
            expect(hModel.vitalTabs[0]).not.toHaveProperty('bandBottomY');
            expect(typeof hModel.vitalTabs[0]?.refY).toBe('number');
            expect(hModel.vitalTabs[0]?.refLabel).toBe('30天均值');
            expect(hModel.vitalTabs[1]?.latest).toBe('58 bpm');
            expect(hModel.form).toMatchObject({ ctl: 18.2, atl: 24.5, tsb: -6.3, status: '状态平衡' });
            expect(hModel.extremes.map((e) => e.label)).toEqual(['最长一觉', '最低静息', '最高 HRV', '暴走纪录']);
        }

        const stravaEntries: TimelineEntry[] = [
            { kind: 'strava', time: NOW.getTime() - DAY, data: { id: 'a1', name: '晨跑', distance: 5200, moving_time: 1800, type: 'Run', elevation_gain: 45 } as never },
            { kind: 'strava', time: NOW.getTime() - 2 * DAY, data: { id: 'a2', name: '爬楼训练', distance: 0, moving_time: 1200, type: 'StairStepper', elevation_gain: 120 } as never }
        ];
        const sModel = buildTimelineSidebarModel('strava', stravaEntries, { now: NOW });
        expect(sModel.kind).toBe('strava');
        if (sModel.kind === 'strava') {
            expect(sModel.totalKm).toBe('5.2');
            expect(sModel.monthBars).toHaveLength(12);
            const latestBar = sModel.monthBars[11];
            expect(latestBar).toMatchObject({ km: 5.2, count: 2, kmPct: 100, countPct: 100 });
            expect(latestBar?.title).toContain('2 次');
            expect(sModel.sports.map((s) => s.label)).toEqual(['跑步', '爬楼']);
            expect(sModel.sports[0]?.pct).toBe(100);
        }
    });

    it('music 输出收听总览、24h 节律、常听排行（艺人/单曲/曲风各最多 15 条）与最近收听', () => {
        const tracks = Array.from({ length: 18 }, (_, i) => ({
            title: `歌${i + 1}`,
            artist: i === 0 ? '艺人1 / 艺人2' : `艺人${i + 1}`,
            album: `专辑${i + 1}`,
            plays: 20 - i,
            duration: 200,
            lastPlayedAt: 1796556000 - i * 3600,
            time: '15:20',
            src: 'BitChord',
            genre: `曲风${i + 1}`
        }));
        const entries: TimelineEntry[] = [
            {
                kind: 'music',
                time: NOW.getTime() - DAY,
                data: {
                    id: '2026-12-07',
                    tracks
                } as never
            }
        ];
        const model = buildTimelineSidebarModel('music', entries, { now: NOW });
        expect(model.kind).toBe('music');
        if (model.kind !== 'music') return;
        expect(model.listens).toBe(tracks.reduce((sum, t) => sum + t.plays, 0));
        expect(model.days).toBe(1);
        expect(model.tracks).toBe(18);
        expect(model.artists).toBe(18);
        const shareSum = model.periods.reduce((sum, p) => sum + p.sharePct, 0);
        expect(shareSum).toBeGreaterThanOrEqual(98);
        expect(shareSum).toBeLessThanOrEqual(102);
        expect(model.peakPeriod).toBeTruthy();
        expect(model.peakSharePct).toBeGreaterThanOrEqual(1);
        expect(model.hourBars).toHaveLength(24);
        expect(model.hourBars.some((h) => h.count > 0)).toBe(true);
        // 艺人2 在歌1(20) + 歌2(19) = 39 次，排第一
        expect(model.topArtists[0]).toMatchObject({ label: '艺人2', count: 39 });
        expect(model.topArtists).toHaveLength(15);
        expect(model.topTracks[0]).toMatchObject({ title: '歌1', plays: 20 });
        expect(model.topTracks).toHaveLength(15);
        expect(model.genres).toHaveLength(15);
        expect(model.genres[0]).toMatchObject({ label: '曲风1', count: 20 });
        expect(model.recent).toHaveLength(4);
    });

    it('音乐侧栏模板与时间线筛选栏满足结构约定', () => {
        const root = path.join(__dirname, '..', '..');
        const shell = readFileSync(path.join(root, 'src', 'components', 'islands', 'TimelineSidebar.astro'), 'utf8');
        const sidebar = readFileSync(
            path.join(root, 'src', 'components', 'islands', 'timeline-sidebar', 'SidebarMusic.astro'),
            'utf8'
        );
        const list = readFileSync(path.join(root, 'src', 'components', 'islands', 'List.astro'), 'utf8');

        expect(shell).toContain('<SidebarMusic model={model} />');

        // 收听总览、常听排行标题右侧无辅助文字
        expect(sidebar).toMatch(/<header class="tside-head">\s*<h2 class="tside-title">收听总览<\/h2>\s*<\/header>/);
        expect(sidebar).toMatch(/<header class="tside-head">\s*<h2 class="tside-title">常听排行<\/h2>\s*<\/header>/);
        // 常听排行切页为 艺人 / 单曲 / 曲风，不再有 来源
        expect(sidebar).toContain("label: '曲风'");
        expect(sidebar).not.toContain("key: 'sources'");
        // 时间线筛选栏已移除末尾的「共 xxx 条」
        expect(list).not.toContain('timeline-count');
        expect(list).not.toContain('data-timeline-count');
    });

    it('阅读侧栏模板与样式满足方案 D 约定（所有栏目标题右侧无文本、青黛强调色、已清理旧书架样式）', () => {
        const root = path.join(__dirname, '..', '..');
        const shell = readFileSync(path.join(root, 'src', 'components', 'islands', 'TimelineSidebar.astro'), 'utf8');
        const readingBlock = readFileSync(
            path.join(root, 'src', 'components', 'islands', 'timeline-sidebar', 'SidebarReading.astro'),
            'utf8'
        );
        const scssDir = path.join(root, 'src', 'styles', 'blocks', 'timeline-sidebar');
        const scss = readdirSync(scssDir)
            .filter((name) => name.endsWith('.scss'))
            .sort()
            .map((name) => readFileSync(path.join(scssDir, name), 'utf8'))
            .join('\n');

        expect(shell).toContain('<SidebarReading model={model} emitDataPool={emitDataPool} />');

        const heads = [...readingBlock.matchAll(/<header class="tside-head">([\s\S]*?)<\/header>/g)];
        expect(heads).toHaveLength(3);
        for (const [, inner] of heads) {
            expect(inner.trim()).toMatch(/^<h2 class="tside-title">[^<]+<\/h2>$/);
        }
        expect(readingBlock).toContain('aria-label="书架与书摘"');
        expect(readingBlock).not.toContain('悬停查看各月时长与划线');
        expect(scss).toMatch(/\.tside\[data-kind='reading'\][\s\S]*?--tside-accent:\s*#0d9488;/);
        expect(scss).not.toContain('.tside-shelf');
        expect(scss).not.toContain('.tside-book-');
    });
});
