import { describe, expect, it } from 'vitest';
import {
    REACTION_EMOJI_IDS,
    REACTION_RID_RE,
    chunkRids,
    cloneReactionEntry,
    displayReactionCount,
    dockReactionIds,
    emptyReactionEntry,
    hashKey,
    healthRid,
    mediaGroupRid,
    mediaRid,
    memoRid,
    mergeServerCounts,
    mergeServerFediLikes,
    musicRid,
    neodbRid,
    parseMineStore,
    postRid,
    reactionMinCardWidth,
    reactionStatsModel,
    reactionSummaryModel,
    readingBookKey,
    readingRid,
    ridFor,
    sanitizeFediLikes,
    sanitizeRidToken,
    serializeMineStore,
    setReactionCount,
    stravaRid,
    toggleReaction,
    visibleReactionIds,
    type ReactionEntry
} from '../../src/lib/reactions';
import { COVER_RING_PATH, clampRingPercent, pointOnCoverRing } from '../../src/lib/cover-ring';

describe('rid 生成', () => {
    it('所有卡片 rid 都匹配后端强校验正则', () => {
        const rids = [
            memoRid('01M8ZQQ0RATDS342ZWZFRJAV8V'),
            readingRid('2026-11-29', { title: '于谦动物园', author: '于谦', cover: '9c7a96d70d07' }),
            mediaRid('42053'),
            mediaGroupRid('2026-12-04', '多喜一家人'),
            postRid('295-xiao-xue'),
            stravaRid('i207689801'),
            healthRid('2026-11-30'),
            musicRid('2026-12-16'),
            neodbRid({ item: { id: 'https://neodb.social/book/66LZtgsltgHL4KYcuZephb', uuid: '66LZtgsltgHL4KYcuZephb' } })
        ];
        for (const rid of rids) expect(rid).toMatch(REACTION_RID_RE);
        expect(new Set(rids).size).toBe(rids.length);
    });

    it('同一输入多次生成 rid 不变（构建稳定）', () => {
        const book = { title: '人生设计课', author: '比尔·博内特', cover: '9c7a96d70d07' };
        expect(readingRid('2026-12-02', book)).toBe(readingRid('2026-12-02', { ...book }));
        expect(readingRid('2026-12-02', book)).toBe(`reading:2026-12-02:${readingBookKey(book)}`);
        expect(memoRid('ABC123')).toBe('memo:ABC123');
    });

    it('同一天不同书 / 同一书不同天 rid 不同', () => {
        const a = { title: '书 A', cover: '11aa22bb33cc' };
        const b = { title: '书 B', cover: '44dd55ee66ff' };
        expect(readingRid('2026-12-02', a)).not.toBe(readingRid('2026-12-02', b));
        expect(readingRid('2026-12-02', a)).not.toBe(readingRid('2026-12-01', a));
    });

    it('阅读键用标题+作者，封面换掉 rid 不变；只有标题缺失才退回封面', () => {
        const key = readingBookKey({ title: '夜航西飞', author: '柏瑞尔·马卡姆' });
        expect(key).toMatch(/^b[0-9a-f]{8}$/);
        expect(key).toBe(readingBookKey({ title: '夜航西飞', author: '柏瑞尔·马卡姆' }));
        expect(key).not.toBe(readingBookKey({ title: '夜航西飞', author: '别人' }));

        const base = { title: '人生设计课', author: '比尔·博内特' };
        expect(readingRid('2026-12-02', { ...base, cover: 'aaaaaaaaaaaa' })).toBe(
            readingRid('2026-12-02', { ...base, cover: 'bbbbbbbbbbbb' })
        );
        expect(readingBookKey({ title: '', cover: 'aaaaaaaaaaaa' })).toBe('aaaaaaaaaaaa');
        expect(readingBookKey({ title: '', cover: '' })).toBe(hashKey('reading:\u0000untitled'));
        expect(hashKey('x')).not.toBe(hashKey('y'));
    });

    it('多集聚合 rid 以 lead 集 id 区分：同日同剧不同组不撞、追加新集不变', () => {
        // 同一天同剧被分页/随记拆成多张卡：lead 不同 → rid 不同（跨页也唯一）
        const a = mediaGroupRid('2026-12-04', '多喜一家人', '41710');
        const b = mediaGroupRid('2026-12-04', '多喜一家人', '41694');
        expect(a).not.toBe(b);
        // 正常追加一集：lead 不变 → rid 不变
        expect(mediaGroupRid('2026-12-04', '多喜一家人', '41710')).toBe(a);
        // 日期、剧名不同则不同
        expect(mediaGroupRid('2026-12-03', '多喜一家人', '41710')).not.toBe(a);
        expect(mediaGroupRid('2026-12-04', '漫长的季节', '41710')).not.toBe(a);
        // 与单条 media:<entry.id> 不撞键
        expect(a).not.toBe(mediaRid('41710'));
        expect(a).toContain(':group:');
        expect(a.endsWith(':41710')).toBe(true);
        // lead 缺失时用日期+剧名 hash 兜底，仍稳定且不空段
        const fallback = mediaGroupRid('2026-12-04', '多喜一家人');
        expect(fallback).toBe(mediaGroupRid('2026-12-04', '多喜一家人'));
        expect(fallback).not.toBe(a);
        expect(fallback).toMatch(REACTION_RID_RE);
        expect(a).toMatch(REACTION_RID_RE);
    });

    it('把 URL 等不安全字符压成合法后缀并限长', () => {
        const rid = neodbRid({ item: { id: 'https://neodb.social/book/abc?x=1#y' } });
        expect(rid).toMatch(REACTION_RID_RE);
        expect(rid).toContain('https:-neodb.social-book-abc');
        expect(sanitizeRidToken('a/b c')).toBe('a-b-c');
        expect(sanitizeRidToken('///')).toBe('x');
        const long = ridFor('memo', 'a'.repeat(500));
        expect(long.length).toBeLessThanOrEqual(167);
        expect(long).toMatch(REACTION_RID_RE);
    });

    it('后缀为空也能生成合法 rid', () => {
        expect(ridFor('memo', '', null)).toBe('memo:x');
        expect(ridFor('Bad Prefix!', 'ok')).toMatch(REACTION_RID_RE);
    });
});

describe('Reaction 纯状态', () => {
    it('点一次加一、再点减一，计数为 0 时移除', () => {
        let entry = emptyReactionEntry();
        const add = toggleReaction(entry, 'heart');
        expect(add.op).toBe('add');
        expect(add.ops).toEqual([{ emoji: 'heart', op: 'add', delta: 1 }]);
        expect(add.entry.counts.heart).toBe(1);
        expect(add.entry.mine).toEqual({ heart: true });

        entry = add.entry;
        const remove = toggleReaction(entry, 'heart');
        expect(remove.op).toBe('remove');
        expect(remove.ops).toEqual([{ emoji: 'heart', op: 'remove', delta: -1 }]);
        expect(remove.entry.counts.heart).toBeUndefined();
        expect(remove.entry.mine).toEqual({});
    });

    it('每人限一种：已点 heart 再点 thumbs，自动撤掉 heart 并只保留 thumbs', () => {
        const start: ReactionEntry = { counts: { heart: 3, thumbs: 1 }, mine: { heart: true } };
        const switched = toggleReaction(start, 'thumbs');
        expect(switched.op).toBe('add');
        expect(switched.delta).toBe(1);
        expect(switched.ops).toEqual([
            { emoji: 'heart', op: 'remove', delta: -1 },
            { emoji: 'thumbs', op: 'add', delta: 1 }
        ]);
        expect(switched.entry.counts).toEqual({ heart: 2, thumbs: 2 });
        expect(switched.entry.mine).toEqual({ thumbs: true });

        // 再切回 heart：thumbs 减掉自己 1 后仍剩他人的 1，mine 仍只有一项
        const back = toggleReaction(switched.entry, 'heart');
        expect(back.entry.counts).toEqual({ heart: 3, thumbs: 1 });
        expect(back.entry.mine).toEqual({ heart: true });
        expect(back.ops.map((op) => `${op.op}:${op.emoji}`)).toEqual(['remove:thumbs', 'add:heart']);

        // 只有我一个人点过 thumbs（计数 1）时切到 joy：thumbs 归零并移除键
        const solo = toggleReaction({ counts: { thumbs: 1 }, mine: { thumbs: true } }, 'joy');
        expect(solo.entry.counts).toEqual({ joy: 1 });
        expect(solo.entry.mine).toEqual({ joy: true });
    });

    it('兼容历史多选残留：切换时把所有其它 mine 一并清掉', () => {
        const legacy: ReactionEntry = { counts: { heart: 1, fire: 2 }, mine: { heart: true, fire: true } };
        const res = toggleReaction(legacy, 'joy');
        expect(res.entry.mine).toEqual({ joy: true });
        // fire 原计数 2 中只有 1 是我的，撤掉自己后仍保留他人的 1
        expect(res.entry.counts).toEqual({ fire: 1, joy: 1 });
        expect(res.ops.map((op) => `${op.op}:${op.emoji}`)).toEqual(['remove:heart', 'remove:fire', 'add:joy']);
    });

    it('服务端计数覆盖后本地“点过”状态保留；0 计数不展示', () => {
        let entry: ReactionEntry = { counts: { heart: 3 }, mine: { heart: true } };
        entry = setReactionCount(entry, 'heart', 4);
        expect(entry).toEqual({ counts: { heart: 4 }, mine: { heart: true } });
        entry = setReactionCount(entry, 'heart', 0);
        expect(entry.counts.heart).toBeUndefined();
        expect(entry.mine.heart).toBe(true);
    });

    it('批量 GET 合并：保留点过状态，未知 id 也接受，非法计数丢弃', () => {
        const entry: ReactionEntry = { counts: { heart: 2 }, mine: { heart: true, fire: true } };
        const merged = mergeServerCounts(entry, { heart: 5, joy: 1, eyes: 0, mind: 2, bad: -3 });
        expect(merged.counts).toEqual({ heart: 5, joy: 1, fire: 1, mind: 2 });
        expect(merged.mine).toEqual({ heart: true, fire: true });
    });

    it('角标顺序按默认表情顺序，其余计数在后，只保留 >0', () => {
        const entry: ReactionEntry = { counts: { fire: 1, heart: 3, mind: 2, joy: 0 }, mine: {} };
        expect(visibleReactionIds(entry)).toEqual(['heart', 'fire', 'mind']);
    });

    it('平铺变体固定展示全部 6 个类目（0 计数也不漏），角标变体保持只显计数项', () => {
        const entry: ReactionEntry = { counts: { fire: 1, heart: 3 }, mine: { heart: true } };
        expect(dockReactionIds(entry, true)).toEqual(REACTION_EMOJI_IDS);
        expect(dockReactionIds(entry, false)).toEqual(['heart', 'fire']);
        expect(dockReactionIds(emptyReactionEntry(), true)).toHaveLength(6);
        expect(dockReactionIds(emptyReactionEntry(), false)).toEqual([]);
    });

    it('批量查询按 40 个一组切块', () => {
        const rids = Array.from({ length: 95 }, (_, index) => `memo:${index}`);
        const chunks = chunkRids(rids);
        expect(chunks.map((chunk) => chunk.length)).toEqual([40, 40, 15]);
        expect(chunks.flat()).toEqual(rids);
        expect(chunkRids([])).toEqual([]);
        expect(chunkRids(['a', 'b'], 1)).toEqual([['a'], ['b']]);
    });

    it('localStorage 只接受 { rid: { emojiId: true } }，坏数据不抛错', () => {
        const raw = JSON.stringify({
            'memo:abc': { heart: true, fire: false },
            'bad rid!': { heart: true },
            'reading:2026-01-01:cov': { heart: 'yes' },
            'health:2026-01-01': { heart: true }
        });
        const parsed = parseMineStore(raw);
        expect(parsed).toEqual({
            'memo:abc': { heart: true },
            'health:2026-01-01': { heart: true }
        });
        expect(parseMineStore('not json')).toEqual({});
        expect(parseMineStore(null)).toEqual({});
        expect(parseMineStore('[1,2]')).toEqual({});
    });

    it('历史 localStorage 同一 rid 多个 true 时收敛为最后写入的一项', () => {
        const raw = JSON.stringify({ 'memo:legacy': { heart: true, fire: false, thumbs: true } });
        expect(parseMineStore(raw)).toEqual({ 'memo:legacy': { thumbs: true } });
    });

    it('序列化只存 true 且每 rid 至多一个，空条目不写', () => {
        const text = serializeMineStore({
            'memo:a': { counts: { heart: 2 }, mine: { heart: true, joy: false } },
            'memo:dirty': { counts: { heart: 2, fire: 1 }, mine: { heart: true, fire: true } },
            'memo:b': { counts: {}, mine: {} }
        });
        expect(JSON.parse(text)).toEqual({ 'memo:a': { heart: true }, 'memo:dirty': { fire: true } });
    });

    it('默认表情白名单是 6 个，id 固定', () => {
        expect(REACTION_EMOJI_IDS).toEqual(['heart', 'thumbs', 'joy', 'tada', 'eyes', 'fire']);
    });
});

describe('联邦点赞并入 heart 展示（fediLikes）', () => {
    it('纯联邦点赞（local=0, fediLikes=3）：显示 heart 胶囊 3 且非 mine，不污染本地 counts', () => {
        const entry = mergeServerFediLikes(emptyReactionEntry(), 3);
        expect(entry.counts).toEqual({});
        expect(entry.mine).toEqual({});
        expect(entry.fediLikes).toBe(3);
        expect(displayReactionCount(entry, 'heart')).toBe(3);
        expect(displayReactionCount(entry, 'thumbs')).toBe(0);
        expect(visibleReactionIds(entry)).toEqual(['heart']);
        expect(dockReactionIds(entry, false)).toEqual(['heart']);
        expect(dockReactionIds(entry, true)).toEqual([...REACTION_EMOJI_IDS]);

        const stats = reactionStatsModel(entry);
        expect(stats.total).toBe(3);
        expect(stats.items.find((item) => item.id === 'heart')).toMatchObject({ count: 3, mine: false });
    });

    it('混合计数（local=1, fediLikes=3）显示 heart 4 且 mine=true；其他表情不加 fediLikes', () => {
        const base = mergeServerFediLikes(emptyReactionEntry(), 3);
        const entry = toggleReaction(base, 'heart').entry;
        expect(entry.counts).toEqual({ heart: 1 });
        expect(entry.mine).toEqual({ heart: true });
        expect(displayReactionCount(entry, 'heart')).toBe(4);
        expect(displayReactionCount(entry, 'thumbs')).toBe(0);
    });

    it('点击切换与取消完整链路：3 -> 4 -> 3，切到 👍 后 ❤️ 退回 3 且 👍 为 1（total=4）', () => {
        let entry = mergeServerFediLikes(emptyReactionEntry(), 3);
        entry = toggleReaction(entry, 'heart').entry;
        expect(displayReactionCount(entry, 'heart')).toBe(4);

        entry = toggleReaction(entry, 'heart').entry;
        expect(displayReactionCount(entry, 'heart')).toBe(3);
        expect(entry.mine).toEqual({});
        expect(entry.counts).toEqual({});

        // 先点 ❤️（local 1 + fedi 3 = 4），再切到 👍：本地 heart 减回 0，fediLikes 仍为 3
        entry = toggleReaction(entry, 'heart').entry;
        const switched = toggleReaction(entry, 'thumbs');
        expect(switched.ops).toEqual([
            { emoji: 'heart', op: 'remove', delta: -1 },
            { emoji: 'thumbs', op: 'add', delta: 1 }
        ]);
        entry = switched.entry;
        expect(entry.fediLikes).toBe(3);
        expect(displayReactionCount(entry, 'heart')).toBe(3);
        expect(displayReactionCount(entry, 'thumbs')).toBe(1);
        expect(entry.mine).toEqual({ thumbs: true });
        expect(visibleReactionIds(entry)).toEqual(['heart', 'thumbs']);

        const stats = reactionStatsModel(entry);
        expect(stats.total).toBe(4);
        expect(stats.items.find((item) => item.id === 'heart')).toMatchObject({ count: 3, mine: false });
        expect(stats.items.find((item) => item.id === 'thumbs')).toMatchObject({ count: 1, mine: true });
    });

    it('setReactionCount / mergeServerCounts / toggleReaction / cloneReactionEntry 均完整保留 fediLikes', () => {
        const start: ReactionEntry = { counts: { heart: 2, thumbs: 1 }, mine: { heart: true }, fediLikes: 5 };
        expect(cloneReactionEntry(start)).toEqual(start);

        const set = setReactionCount(start, 'heart', 4);
        expect(set.counts.heart).toBe(4);
        expect(set.fediLikes).toBe(5);
        expect(displayReactionCount(set, 'heart')).toBe(9);

        const setZero = setReactionCount(start, 'heart', 0);
        expect(setZero.fediLikes).toBe(5);
        expect(displayReactionCount(setZero, 'heart')).toBe(5);

        const merged = mergeServerCounts(start, { heart: 10, joy: 2 });
        expect(merged.fediLikes).toBe(5);
        expect(merged.counts).toEqual({ heart: 10, joy: 2 });

        const toggled = toggleReaction(start, 'thumbs').entry;
        expect(toggled.fediLikes).toBe(5);

        // mergeServerFediLikes 不改动本地 counts / mine
        const onlyFedi = mergeServerFediLikes(start, 7);
        expect(onlyFedi.counts).toEqual(start.counts);
        expect(onlyFedi.mine).toEqual(start.mine);
        expect(onlyFedi.fediLikes).toBe(7);
    });

    it('serializeMineStore 绝不写入 fediLikes', () => {
        const raw = serializeMineStore({
            'post:abc': { counts: {}, mine: {}, fediLikes: 8 },
            'memo:xyz': { counts: { heart: 1 }, mine: { heart: true }, fediLikes: 8 }
        });
        expect(raw).not.toContain('fediLikes');
        expect(JSON.parse(raw)).toEqual({ 'memo:xyz': { heart: true } });
    });

    it('fediLikes 缺失/负数/小数/字符串/NaN/Infinity 等非法值安全降级为 0', () => {
        for (const bad of [undefined, null, -1, -0.5, 1.5, '5', '', true, {}, [], Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(sanitizeFediLikes(bad)).toBe(0);
        }
        expect(sanitizeFediLikes(0)).toBe(0);
        expect(sanitizeFediLikes(5)).toBe(5);

        for (const bad of [undefined, -2, 2.7, '12']) {
            const entry = mergeServerFediLikes({ counts: { heart: 1 }, mine: { heart: true }, fediLikes: 9 }, bad);
            expect(entry.fediLikes ?? 0).toBe(0);
            expect(displayReactionCount(entry, 'heart')).toBe(1);
            expect(entry.mine).toEqual({ heart: true });
        }
        expect(visibleReactionIds(mergeServerFediLikes(emptyReactionEntry(), -3))).toEqual([]);
    });
});

describe('封面进度环几何', () => {
    it('0% 从底中出发、50% 在顶边中点、100% 回到起点', () => {
        expect(pointOnCoverRing(0)).toEqual({ x: 33, y: 96, deg: 180 });
        const mid = pointOnCoverRing(50);
        expect(mid.x).toBeCloseTo(33, 1);
        expect(mid.y).toBeCloseTo(2, 1);
        expect(pointOnCoverRing(100)).toEqual({ x: 33, y: 96, deg: 180 });
    });

    it('越界值夹紧，路径覆盖完整圆角矩形', () => {
        expect(clampRingPercent(-20)).toBe(0);
        expect(clampRingPercent(140)).toBe(100);
        expect(clampRingPercent(Number.NaN)).toBe(0);
        expect(COVER_RING_PATH.startsWith('M 33,96')).toBe(true);
        expect(COVER_RING_PATH.trim().endsWith('Z')).toBe(true);
        for (const pct of [5, 25, 33.3, 66, 92]) {
            const point = pointOnCoverRing(pct);
            expect(point.x).toBeGreaterThanOrEqual(-0.01);
            expect(point.x).toBeLessThanOrEqual(66.01);
            expect(point.y).toBeGreaterThanOrEqual(-0.01);
            expect(point.y).toBeLessThanOrEqual(98.01);
        }
    });
});

describe('手机端 Reaction 统计小窗模型', () => {
    it('空条目也列出全部 6 个默认表情，计数为 0、总数为 0', () => {
        const stats = reactionStatsModel(emptyReactionEntry());
        expect(stats.total).toBe(0);
        expect(stats.items.map((item) => item.id)).toEqual([...REACTION_EMOJI_IDS]);
        expect(stats.items.every((item) => item.count === 0 && !item.mine)).toBe(true);
        expect(stats.items[0]).toMatchObject({ emoji: '❤️', label: '喜欢' });
    });

    it('汇总各表情次数与我的反应状态，额外有计数的表情附在后面且计入总数', () => {
        const entry: ReactionEntry = {
            counts: { heart: 12, thumbs: 8, fire: 25, mineBad: 0, mind: 3, bad: -2, nan: Number.NaN },
            mine: { thumbs: true, fire: true }
        };
        const stats = reactionStatsModel(entry);
        expect(stats.items.map((item) => item.id)).toEqual([...REACTION_EMOJI_IDS, 'mind']);
        expect(stats.total).toBe(12 + 8 + 25 + 3);
        expect(stats.items.find((item) => item.id === 'thumbs')).toMatchObject({ count: 8, mine: true });
        expect(stats.items.find((item) => item.id === 'heart')).toMatchObject({ count: 12, mine: false });
        expect(stats.items.find((item) => item.id === 'joy')).toMatchObject({ count: 0 });
    });
});

describe('手机端汇总胶囊模型 reactionSummaryModel', () => {
    it('0 互动返回 total=0 与空 icons', () => {
        expect(reactionSummaryModel(emptyReactionEntry())).toEqual({ total: 0, icons: [] });
    });

    it('仅联邦点赞（local=0, fediLikes=3）计入 ❤️ 与总数', () => {
        const entry = mergeServerFediLikes(emptyReactionEntry(), 3);
        expect(reactionSummaryModel(entry)).toEqual({ total: 3, icons: ['❤️'] });
    });

    it('超过 3 种表情只取默认顺序前 3 个图标，total 仍为全部次数之和', () => {
        const entry: ReactionEntry = {
            counts: { thumbs: 2, fire: 4, joy: 1, tada: 5 },
            mine: {},
            fediLikes: 3
        };
        const model = reactionSummaryModel(entry);
        expect(model.total).toBe(3 + 2 + 1 + 5 + 4);
        expect(model.icons).toEqual(['❤️', '👍', '😂']);
        expect(reactionSummaryModel(entry, 2)).toEqual({ total: model.total, icons: ['❤️', '👍'] });
    });

    it('maxIcons 为 0、负数、NaN 时安全截断，负数/非法计数字段不混入', () => {
        const entry: ReactionEntry = { counts: { heart: -2, thumbs: 2.9 }, mine: {} };
        expect(reactionSummaryModel(entry)).toEqual({ total: 2, icons: ['👍'] });
        expect(reactionSummaryModel(entry, 0).icons).toEqual([]);
        expect(reactionSummaryModel(entry, -1).icons).toEqual([]);
        expect(reactionSummaryModel(entry, Number.NaN).icons).toEqual(['👍']);
    });
});

describe('骑线胶囊撑宽窄气泡最小宽度', () => {
    it('桌面端按胶囊宽度预留悬停 ☺+、右内缩 10px 与左余量 12px', () => {
        expect(reactionMinCardWidth(32, false)).toBe(80);
        expect(reactionMinCardWidth(143.2, false)).toBe(144 + 48);
        expect(reactionMinCardWidth(262, false)).toBe(310);
    });

    it('桌面 0 胶囊不额外撑宽，手机端 0 互动只预留激活态 ☺+ 所需宽度', () => {
        expect(reactionMinCardWidth(0, false)).toBe(0);
        expect(reactionMinCardWidth(Number.NaN, false)).toBe(0);
        expect(reactionMinCardWidth(260, true)).toBe(40);
        expect(reactionMinCardWidth(80, true, 0)).toBe(40);
    });

    it('手机端有汇总胶囊时预留胶囊 + 4px 间距 + ☺+ + 边距，非法宽度回退 40px', () => {
        expect(reactionMinCardWidth(0, true, 52)).toBe(100);
        expect(reactionMinCardWidth(0, true, 52.2)).toBe(101);
        expect(reactionMinCardWidth(0, true, Number.NaN)).toBe(40);
        expect(reactionMinCardWidth(0, true, -10)).toBe(40);
    });
});
