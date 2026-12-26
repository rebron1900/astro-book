import { readFileSync } from 'node:fs';
import { compile } from 'sass';
import { describe, expect, it } from 'vitest';
import type { MusicTrack } from '../../src/lib/music';
import { musicCoverColors, musicRatioSegments } from '../../src/lib/music';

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
        hue: 120,
        ...overrides
    };
}

describe('musicRatioSegments：按歌手聚合收听时长占比', () => {
    it('空曲目返回空数组', () => {
        expect(musicRatioSegments([])).toEqual([]);
    });

    it('按 duration * plays 聚合同一歌手、按权重降序并取该歌手最高权重曲目的色相', () => {
        const tracks = [
            makeTrack({ title: 'A1', artist: '孙燕姿', duration: 100, plays: 1, hue: 10 }),
            makeTrack({ title: 'A2', artist: '孙燕姿', duration: 250, plays: 2, hue: 220 }),
            makeTrack({ title: 'B1', artist: '周杰伦', duration: 200, plays: 2, hue: 40 })
        ];
        const segs = musicRatioSegments(tracks);
        expect(segs).toHaveLength(2);
        expect(segs[0]).toEqual({
            label: '孙燕姿',
            weight: 600,
            percent: 60,
            color: musicCoverColors(220).c1
        });
        expect(segs[1]).toEqual({
            label: '周杰伦',
            weight: 400,
            percent: 40,
            color: musicCoverColors(40).c1
        });
    });

    it('超过 5 位歌手时只取前 5 位，其余合并为最后一段「其他」并给中性色', () => {
        const tracks = [
            makeTrack({ artist: 'A', duration: 600, plays: 1, hue: 10 }),
            makeTrack({ artist: 'B', duration: 500, plays: 1, hue: 50 }),
            makeTrack({ artist: 'C', duration: 400, plays: 1, hue: 90 }),
            makeTrack({ artist: 'D', duration: 300, plays: 1, hue: 130 }),
            makeTrack({ artist: 'E', duration: 200, plays: 1, hue: 170 }),
            makeTrack({ artist: 'F', duration: 100, plays: 1, hue: 210 }),
            makeTrack({ artist: 'G', duration: 50, plays: 2, hue: 250 })
        ];
        const segs = musicRatioSegments(tracks);
        expect(segs).toHaveLength(6);
        expect(segs.map((s) => s.label)).toEqual(['A', 'B', 'C', 'D', 'E', '其他']);
        expect(segs[5].weight).toBe(200);
        expect(segs[5].percent).toBe(Math.round((200 / 2200) * 100));
        expect(segs[5].color).toContain('var(--text-muted)');
    });

    it('全部 duration 为 0 时退化按 plays 聚合，plays 也全为 0 时按曲目数兜底，空艺人名归为「未知艺人」', () => {
        const byPlays = musicRatioSegments([
            makeTrack({ artist: '甲', duration: 0, plays: 3, hue: 30 }),
            makeTrack({ artist: '  ', duration: 0, plays: 1, hue: 180 })
        ]);
        expect(byPlays.map((s) => ({ label: s.label, weight: s.weight, percent: s.percent }))).toEqual([
            { label: '甲', weight: 3, percent: 75 },
            { label: '未知艺人', weight: 1, percent: 25 }
        ]);

        const fallback = musicRatioSegments([
            makeTrack({ artist: '甲', duration: 0, plays: 0, hue: 30 }),
            makeTrack({ artist: '乙', duration: 0, plays: 0, hue: 180 })
        ]);
        expect(fallback.map((s) => ({ label: s.label, weight: s.weight, percent: s.percent }))).toEqual([
            { label: '甲', weight: 1, percent: 50 },
            { label: '乙', weight: 1, percent: 50 }
        ]);
    });
});

describe('音乐卡片结构、交互与移动端适配（对齐运动总结卡）', () => {
    const astro = readFileSync('src/components/islands/LedgerMusic.astro', 'utf8');
    const client = readFileSync('src/lib/client/music-card.ts', 'utf8');
    const scss = readFileSync('src/styles/blocks/_music-card.scss', 'utf8');

    it('LedgerMusic.astro 移除叠放区，接入细彩条、等宽指标与全量原生明细按钮', () => {
        expect(astro).not.toContain('music-stack');
        expect(astro).not.toContain('data-music-stack');
        expect(astro).not.toContain('seenCovers');
        expect(astro).toContain('musicRatioSegments(');
        expect(astro).toContain('class="music-ratio"');
        expect(astro).toContain('role="img"');
        expect(astro).toContain('收听时长占比：');
        expect(astro).toContain('class="music-row-metric"');
        expect(astro).toContain('class="music-nowrap"');
        expect(astro).toMatch(/<button[\s\S]*class="music-rest"[\s\S]*data-music-rest/);
        expect(astro).toContain('查看全部 <b>{day.tracks.length}</b> 首曲目明细');
        expect(astro).toContain('<template data-music-rest-template>');

        const listAstro = readFileSync('src/components/islands/List.astro', 'utf8');
        expect(listAstro).not.toContain('手机上改为左侧单张封面');
        expect(listAstro).not.toContain('点按封面看完整清单');
        expect(listAstro).toContain('桌面展示前 6 首、移动端展示前 3 首');
    });

    it('music-card.ts 清理小屏封面弹窗，补齐视口防溢出与无限滚动自动绑定', () => {
        expect(client).not.toContain('data-music-stack');
        expect(client).not.toContain('narrowMq');
        expect(client).not.toMatch(/import[^;]*createTippy/);
        expect(client).not.toContain('createTippy(');
        expect(client).toMatch(/import tippy from 'tippy\.js'/);
        expect(client).toContain('[data-music-tip]');
        expect(client).toContain('[data-music-rest]');
        expect(client).toContain("boundary: 'viewport'");
        expect(client).toContain("name: 'flip'");
        expect(client).toContain("name: 'preventOverflow'");
        expect(client).toContain('MutationObserver');
        expect(client).toContain('[data-timeline-list]');
    });

    it('_music-card.scss 桌面 3 列 6 首不变，≤40rem 单列且隐藏第 4 条及以后（最多 3 条）', () => {
        expect(scss).not.toContain('.music-stack');
        expect(scss).toContain('.music-card:hover');
        expect(scss).toContain('.music-ratio');
        expect(scss).toContain('.music-row-metric');
        expect(scss).toMatch(/\.music-grid\s*\{[\s\S]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);

        const media40 = scss.slice(scss.indexOf('@media (max-width: 40rem)'), scss.indexOf('@media (max-width: 30rem)'));
        expect(media40).toMatch(/\.music-grid\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
        expect(media40).toMatch(/\.music-row:nth-child\(n\s*\+\s*4\)\s*\{[\s\S]*display:\s*none;/);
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
        expect(compiled).toMatch(/\.music-row:nth-child\(n\s*\+\s*4\)/);
        expect(compiled).not.toContain('.music-stack');
        expect(compiled).not.toContain('.em-stack');
    });
});
