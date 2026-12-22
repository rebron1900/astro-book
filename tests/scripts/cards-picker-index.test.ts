import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import { buildCardsIndex, buildCardsPickerIndex } from '../../scripts/lib/cards-index.mjs';

function rawFixture() {
    return {
        posts: [
            {
                id: 'p1',
                slug: 'hello',
                title: '标题',
                excerpt: '很长的摘要'.repeat(60),
                feature_image: 'https://photos.996288.xyz/a.jpg',
                published_at: '2026-12-01T00:00:00.000Z',
                tags: [{ name: '随笔' }, { name: '摄影' }],
                type: 'post'
            }
        ],
        memos: [
            {
                id: 'm1',
                content: '<p>随记正文</p>',
                createdTs: 1797913917,
                visibility: 'PUBLIC',
                resourceList: [
                    { type: 'image', externalLink: 'https://social.1900.live/fileserver/x.png' }
                ]
            },
            { id: 'm2', content: '私密', createdTs: 1797913917, visibility: 'PRIVATE' }
        ],
        neodb: [
            {
                visibility: 0,
                created_time: '2026-12-20T00:00:00.000Z',
                comment_text: '短评',
                shelf: 'complete',
                item: {
                    uuid: 'uuid-1',
                    title: 'Kung Fu',
                    title_cn: '功夫',
                    category: 'movie',
                    cover_image_url: 'https://neodb.social/c.webp',
                    url: '/movie/uuid-1',
                    brief: '很长的简介'.repeat(200),
                    localized_title: [{ lang: 'zh-cn', text: '功夫' }]
                }
            }
        ],
        activities: [
            {
                id: 's1',
                name: 'Morning Run',
                distance: 4810,
                moving_time: 2027,
                type: 'Run',
                start_date_local: '2024-03-12 07:05:55',
                url: 'https://intervals.icu/activities/s1',
                polyline: 'x'.repeat(500)
            }
        ],
        reading: {
            days: [
                {
                    date: '2026-12-05',
                    books: [{ title: '人生设计课', author: '比尔', highlights: [{ content: '书摘内容' }] }]
                }
            ]
        },
        emby: [
            {
                id: 'e1',
                type: 'episode',
                title: '一人之下',
                episodeCode: 'S01E05',
                episodeTitle: '祸福无门',
                overview: '剧情'.repeat(100),
                lastPlayedAt: 1795355863000,
                cover: '/emby-cover/7779.jpg'
            }
        ],
        health: [{ id: '2025-01-19', steps: 1926, restingHR: null, sleepSecs: 28800, weight: null }],
        music: [
            {
                id: '2026-12-21',
                plays: 59,
                trackCount: 54,
                artists: 38,
                tracks: [{ title: '可惜没如果', artist: '林俊杰', cover: 'https://p1.music.126.net/c.jpg' }]
            }
        ]
    };
}

describe('插件轻量索引 cards-picker-index', () => {
    const index = buildCardsIndex(rawFixture());
    const picker = buildCardsPickerIndex(index) as any;

    it('8 类条数与完整索引一致，且只含公开条目', () => {
        expect(picker.counts).toEqual(index.counts);
        expect(picker.total).toBe(index.count);
        expect(picker.items.memo.map((item: any) => item.id)).toEqual(['m1']);
    });

    it('剥离重型字段（polyline / tracks / 完整 neodb item / 长 brief）', () => {
        const strava = picker.items.strava[0];
        expect(strava.polyline).toBeUndefined();
        expect(JSON.stringify(strava)).not.toContain('xxxxxxxxxx');
        const music = picker.items.music[0];
        expect(music.tracks).toBeUndefined();
        const neodb = picker.items.neodb[0];
        expect(neodb.item).toBeUndefined();
        expect(neodb.snippet.length).toBeLessThanOrEqual(161);
        expect(picker.items.post[0].snippet.length).toBeLessThanOrEqual(161);
    });

    it('保留检索与预览必需字段', () => {
        const post = picker.items.post[0];
        expect(post).toMatchObject({
            kind: 'post',
            id: 'hello',
            rid: 'post:hello',
            title: '标题',
            thumb: 'https://photos.996288.xyz/a.jpg',
            url: '/hello/'
        });
        expect(post.tags).toEqual(['随笔', '摄影']);

        const memo = picker.items.memo[0];
        expect(memo.thumb).toBe('https://s3.996288.xyz/x.png');
        expect(memo.date).toBe(new Date(1797913917 * 1000).toISOString());

        const neodb = picker.items.neodb[0];
        expect(neodb.title).toBe('功夫');
        expect(neodb.url).toBe('https://neodb.social/movie/uuid-1');

        const reading = picker.items.reading[0];
        expect(reading.title).toBe('人生设计课');
        expect(reading.snippet).toBe('书摘内容');

        const health = picker.items.health[0];
        expect(health.date).toBe('2025-01-19');
        expect(health.snippet).toContain('1926');
    });

    it('gzip 后远小于完整索引（结构上不会把 5.8 MB 拖给插件）', () => {
        const pickerGz = gzipSync(Buffer.from(JSON.stringify(picker))).length;
        const fullGz = gzipSync(Buffer.from(JSON.stringify(index))).length;
        expect(pickerGz).toBeLessThan(fullGz);
    });
});
