import { describe, expect, it } from 'vitest';
import {
    buildCardsIndex,
    hashKey,
    readingBookKey,
    readingCardId
} from '../../scripts/lib/cards-index.mjs';
import { readingBookKey as reactionsBookKey, readingRid, postRid, neodbRid } from '../../src/lib/reactions';

describe('cards-index：8 类记录导出口径', () => {
    const book = { title: '北方的空地', author: '杨柳松' };
    const fixture = {
        posts: [{ id: 'p1', slug: 'hello', title: '你好', excerpt: '摘要', type: 'post', tags: [] }],
        memos: [
            { id: 'm1', content: '公开', visibility: 'PUBLIC', createdTs: 1 },
            { id: 'm2', content: '私密', visibility: 'PRIVATE', createdTs: 2 }
        ],
        neodb: {
            data: [
                { visibility: '0', item: { uuid: 'uuid-1', category: 'movie', title: '片' }, created_time: '2026-01-01' },
                { visibility: 2, item: { uuid: 'uuid-2' }, created_time: '2026-01-02' }
            ]
        },
        activities: [{ id: 'a1', name: '跑' }],
        reading: { days: [{ date: '2026-12-01', books: [book] }] },
        emby: [{ id: 'e1', title: '剧' }],
        health: [
            { id: '2026-12-01', restingHR: 60, sleepSecs: null, steps: null, weight: null },
            { id: '2026-12-02', restingHR: null, sleepSecs: null, steps: null, weight: null }
        ],
        music: [{ id: '2026-12-01', tracks: [] }]
    };

    it('生成 8 类索引，只收公开条目，health 过滤无身体数据天', () => {
        const index = buildCardsIndex(fixture) as any;
        expect(index.counts).toEqual({ post: 1, memo: 1, neodb: 1, strava: 1, reading: 1, media: 1, health: 1, music: 1 });
        expect(Object.keys(index.cards.memo)).toEqual(['m1']);
        expect(Object.keys(index.cards.neodb)).toEqual(['uuid-1']);
        expect(Object.keys(index.cards.health)).toEqual(['2026-12-01']);
        expect(index.cards.post.hello.rid).toBe(postRid('hello'));
        expect(index.cards.neodb['uuid-1'].rid).toBe(neodbRid(fixture.neodb.data[0]));
    });

    it('reading 稳定 ID `<date>:<hash(title\\0author)>` 与 reactions.ts 一致', () => {
        const index = buildCardsIndex(fixture) as any;
        const expectedKey = `${readingCardId('2026-12-01', book)}`;
        expect(expectedKey).toBe(`2026-12-01:${hashKey('北方的空地\u0000杨柳松')}`);
        expect(readingBookKey(book)).toBe(reactionsBookKey(book));
        expect(index.cards.reading[expectedKey].rid).toBe(readingRid('2026-12-01', book));
        expect(index.cards.reading[expectedKey].data.book.title).toBe('北方的空地');
    });
});
