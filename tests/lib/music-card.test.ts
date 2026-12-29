import { readFileSync } from 'node:fs';
import { compile } from 'sass';
import { describe, expect, it } from 'vitest';
import type { MusicTrack } from '../../src/lib/music';
import { musicGenreColor, musicRatioSegments } from '../../src/lib/music';

function makeTrack(overrides: Partial<MusicTrack> = {}): MusicTrack {
    return {
        title: '默认曲目',
        artist: '默认歌手',
        album: '',
        plays: 1,
        duration: 200,
        lastPlayedAt: 1798260000,
        time: '12:00',
        src: 'BitChord',
        cover: null,
        genre: '华语流行',
        hue: 120,
        ...overrides
    };
}

describe('musicRatioSegments：按音乐风格聚合收听时长占比', () => {
    it('空曲目或全部曲目均无 genre（null / undefined / 空白字符串）时返回空数组', () => {
        expect(musicRatioSegments([])).toEqual([]);
        expect(
            musicRatioSegments([
                makeTrack({ genre: null }),
                makeTrack({ genre: undefined }),
                makeTrack({ genre: '' }),
                makeTrack({ genre: '   ' })
            ])
        ).toEqual([]);
    });

    it('按 track.genre 聚合 duration * plays，跨歌手合并同风格并忽略空 genre 曲目', () => {
        const tracks = [
            makeTrack({ title: 'A1', artist: '孙燕姿', genre: '华语流行', duration: 100, plays: 1 }),
            makeTrack({ title: 'A2', artist: '周杰伦', genre: '华语流行', duration: 250, plays: 2 }),
            makeTrack({ title: 'B1', artist: 'GAI', genre: '说唱', duration: 200, plays: 2 }),
            makeTrack({ title: 'C1', artist: '无人', genre: null, duration: 900, plays: 9 })
        ];
        const segs = musicRatioSegments(tracks);
        expect(segs).toHaveLength(2);
        expect(segs[0]).toEqual({
            label: '华语流行',
            weight: 600,
            percent: 60,
            color: musicGenreColor('华语流行')
        });
        expect(segs[1]).toEqual({
            label: '说唱',
            weight: 400,
            percent: 40,
            color: musicGenreColor('说唱')
        });
    });

    it('同一风格跨曲目颜色稳定（不随单曲 hue / 传入顺序跳变），常见风格颜色彼此可区分', () => {
        const a = makeTrack({ genre: '电子', hue: 10, duration: 500 });
        const b = makeTrack({ genre: '电子', hue: 230, duration: 100 });
        const c = makeTrack({ genre: '民谣', hue: 120, duration: 300 });
        const first = musicRatioSegments([a, c, b]);
        const second = musicRatioSegments([b, a, c]);
        expect(first.find((s) => s.label === '电子')?.color).toBe(musicGenreColor('电子'));
        expect(second.find((s) => s.label === '电子')?.color).toBe(musicGenreColor('电子'));
        expect(new Set(['华语流行', '说唱', '流行', '粤语流行', '原声', '电子', '民谣', '摇滚'].map(musicGenreColor)).size).toBe(8);
    });

    it('超过 5 种风格时只取前 5 种，第 6 种及以后合并为最后一段「其他」并给中性色', () => {
        const tracks = [
            makeTrack({ genre: 'A风格', duration: 600, plays: 1 }),
            makeTrack({ genre: 'B风格', duration: 500, plays: 1 }),
            makeTrack({ genre: 'C风格', duration: 400, plays: 1 }),
            makeTrack({ genre: 'D风格', duration: 300, plays: 1 }),
            makeTrack({ genre: 'E风格', duration: 200, plays: 1 }),
            makeTrack({ genre: 'F风格', duration: 100, plays: 1 }),
            makeTrack({ genre: 'G风格', duration: 50, plays: 2 })
        ];
        const segs = musicRatioSegments(tracks);
        expect(segs).toHaveLength(6);
        expect(segs.map((s) => s.label)).toEqual(['A风格', 'B风格', 'C风格', 'D风格', 'E风格', '其他']);
        expect(segs[5].weight).toBe(200);
        expect(segs[5].percent).toBe(Math.round((200 / 2200) * 100));
        expect(segs[5].color).toContain('var(--text-muted)');
        expect(segs[0].color).not.toBe(segs[1].color);
    });

    it('已分类曲目 duration 全为 0 时退化按 plays，plays 也全为 0 时按曲目数兜底', () => {
        const byPlays = musicRatioSegments([
            makeTrack({ genre: '摇滚', duration: 0, plays: 3 }),
            makeTrack({ genre: '民谣', duration: 0, plays: 1 }),
            makeTrack({ genre: null, duration: 500, plays: 10 })
        ]);
        expect(byPlays.map((s) => ({ label: s.label, weight: s.weight, percent: s.percent }))).toEqual([
            { label: '摇滚', weight: 3, percent: 75 },
            { label: '民谣', weight: 1, percent: 25 }
        ]);

        const fallback = musicRatioSegments([
            makeTrack({ genre: '摇滚', duration: 0, plays: 0 }),
            makeTrack({ genre: '民谣', duration: 0, plays: 0 })
        ]);
        expect(fallback.map((s) => ({ label: s.label, weight: s.weight, percent: s.percent }))).toEqual([
            { label: '摇滚', weight: 1, percent: 50 },
            { label: '民谣', weight: 1, percent: 50 }
        ]);
    });
});

describe('音乐卡片结构、交互与移动端适配（对齐运动总结卡）', () => {
    const astro = readFileSync('src/components/islands/LedgerMusic.astro', 'utf8');
    const client = readFileSync('src/lib/client/music-card.ts', 'utf8');
    const scss = readFileSync('src/styles/blocks/_music-card.scss', 'utf8');

    it('LedgerMusic.astro 接入按音乐风格细彩条、最多 3 首曲目、等宽指标与全量原生明细按钮', () => {
        expect(astro).not.toContain('music-stack');
        expect(astro).not.toContain('data-music-stack');
        expect(astro).not.toContain('seenCovers');
        expect(astro).toContain('musicRatioSegments(');
        expect(astro).toContain('class="music-ratio"');
        expect(astro).toContain('role="img"');
        expect(astro).toContain('音乐风格时长占比：');
        expect(astro).toContain('按音乐风格');
        expect(astro).toMatch(/const VISIBLE_LIMIT = 3;/);
        expect(astro).not.toContain('const VISIBLE_LIMIT = 6');
        expect(astro).toContain('class="music-row-metric"');
        expect(astro).toContain('class="music-nowrap"');
        expect(astro).toMatch(/<button[\s\S]*class="music-rest"[\s\S]*data-music-rest/);
        expect(astro).toContain('查看全部 <b>{day.tracks.length}</b> 首曲目明细');
        expect(astro).toContain('<template data-music-rest-template>');
        expect(astro).toContain('data-music-tip');

        const listAstro = readFileSync('src/components/islands/List.astro', 'utf8');
        expect(listAstro).not.toContain('手机上改为左侧单张封面');
        expect(listAstro).not.toContain('点按封面看完整清单');
        expect(listAstro).not.toContain('桌面展示前 6 首');
        expect(listAstro).not.toContain('歌手时长占比');
        expect(listAstro).toContain('音乐风格时长占比');
        expect(listAstro).toContain('展示前 3 首');
    });

    it('music-card.ts 清理小屏封面弹窗，补齐视口防溢出与无限滚动自动绑定', () => {
        expect(client).not.toContain('data-music-stack');
        expect(client).not.toContain('narrowMq');
        expect(client).not.toMatch(/import[^;]*createTippy\b/);
        expect(client).not.toContain('createTippy(');
        expect(client).not.toMatch(/import tippy from 'tippy\.js'/);
        expect(client).toContain('createScopedTippyPool');
        expect(client).toContain('VIEWPORT_POPPER_OPTIONS');
        expect(client).toContain('[data-music-tip]');
        expect(client).toContain('[data-music-rest]');
        expect(client).toContain('MutationObserver');
        expect(client).toContain('[data-timeline-list]');
    });

    it('_music-card.scss 桌面 3 列 1 行、≤40rem 单列，组件层统一只渲染前 3 首（不再用 nth-child 隐藏）', () => {
        expect(scss).not.toContain('.music-stack');
        expect(scss).not.toContain('!important');
        expect(scss).toContain('.music-card:hover');
        expect(scss).toContain('.music-ratio');
        expect(scss).toContain('.music-row-metric');
        expect(scss).toMatch(/\.music-grid\s*\{[\s\S]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);

        const media40 = scss.slice(scss.indexOf('@media (max-width: 40rem)'), scss.indexOf('@media (max-width: 30rem)'));
        expect(media40).toMatch(/\.music-grid\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
        expect(media40).not.toContain('nth-child');
        expect(media40).not.toContain('grid-template-areas');
        expect(media40).not.toContain('display: contents');
        expect(media40).toMatch(/\.music-row\s*\{[\s\S]*min-block-size:\s*2\.35rem;/);

        const media30 = scss.slice(scss.indexOf('@media (max-width: 30rem)'), scss.indexOf('@media (max-height: 40rem)'));
        expect(media30).not.toContain('display: none');
        expect(media30).not.toContain('.music-grid');
        expect(media30).not.toContain('.music-rest');

        expect(scss).toMatch(/@media\s*\(max-height:\s*40rem\)[\s\S]*\.music-rest-list/);
        expect(scss).toMatch(/@media\s*\(max-width:\s*22rem\)[\s\S]*\.music-row\s*\{[\s\S]*min-block-size:\s*2\.45rem;/);

        const compiled = compile('src/styles/pages/timeline.scss', { style: 'expanded', quietDeps: true }).css;
        expect(compiled).toContain('.music-ratio');
        expect(compiled).not.toMatch(/\.music-row:nth-child/);
        expect(compiled).not.toContain('.music-stack');
        expect(compiled).not.toContain('.em-stack');
    });
});
