import { describe, it, expect } from 'vitest';
import { buildRelituPayload, RELITU_KINDS, RELITU_MAX_ITEMS, type RelituEntryLike } from '../../src/lib/relitu';

// 固定「今天」= 2026-12-11（周五），9 周窗口为 2026-10-12（周一）→ 2026-12-13（周日）。
const TODAY = new Date(2026, 11, 11, 12, 0, 0);
const at = (year: number, month: number, day: number, hour = 9) => new Date(year, month - 1, day, hour, 0, 0).getTime();

function post(slug: string, title: string, time: number): RelituEntryLike {
    return { kind: 'post', time, data: { slug, title } };
}
function memo(content: string, time: number): RelituEntryLike {
    return { kind: 'memo', time, data: { content } };
}

describe('buildRelituPayload', () => {
    it('输出 63 格 cells（周一到周日、列优先）与总条数', () => {
        const entries: RelituEntryLike[] = [
            post('/2026/hello/', 'Hello', at(2026, 12, 10)),
            memo('<p>今天写了一条</p>', at(2026, 12, 11)),
            memo('<p>同一天第二条</p>', at(2026, 12, 11, 20))
        ];
        const payload = buildRelituPayload(entries, TODAY);

        expect(payload.cells).toHaveLength(63);
        expect(payload.cells[0]).toMatchObject({ d: '2026-10-12', w: '周一', n: 0 });
        expect(payload.cells[62]).toMatchObject({ d: '2026-12-13', w: '周日' });
        // total 是时间线总条数，不是窗口内条数
        expect(payload.total).toBe(3);

        const dec10 = payload.cells.find((cell) => cell.d === '2026-12-10');
        const dec11 = payload.cells.find((cell) => cell.d === '2026-12-11');
        expect(dec10?.n).toBe(1);
        expect(dec11?.n).toBe(2);
    });

    it('days 只放有内容的日期，并保留分类与紧凑三元组', () => {
        const payload = buildRelituPayload(
            [post('/2026/hello/', 'Hello', at(2026, 12, 10)), memo('<p>随记</p>', at(2026, 12, 10, 11))],
            TODAY
        );

        expect(Object.keys(payload.days).sort()).toEqual(['2026-12-10']);
        const day = payload.days['2026-12-10'];
        expect(day.w).toBe('周四');
        expect(day.i.map(([kind]) => kind).sort()).toEqual(['memo', 'post']);
        const memoEntry = day.i.find(([kind]) => kind === 'memo');
        expect(memoEntry?.[1]).toBe('/now/');
        expect(memoEntry?.[2]).toBe('随记');
    });

    it('窗口外的条目只计入 total，不进格子', () => {
        const payload = buildRelituPayload([post('/old/', '旧文章', at(2026, 9, 1))], TODAY);
        expect(payload.total).toBe(1);
        expect(payload.cells.every((cell) => cell.n === 0)).toBe(true);
        expect(payload.days).toEqual({});
    });

    it('同一天超过上限的条目被截断', () => {
        const entries = Array.from({ length: RELITU_MAX_ITEMS + 3 }, (_, index) =>
            memo(`<p>第 ${index} 条</p>`, at(2026, 12, 11, 0) + index * 1000)
        );
        const payload = buildRelituPayload(entries, TODAY);
        expect(payload.days['2026-12-11'].i).toHaveLength(RELITU_MAX_ITEMS);
        // 格子的 n 与 days 的条数一致（都是截断后的展示口径）
        expect(payload.cells.find((cell) => cell.d === '2026-12-11')?.n).toBe(RELITU_MAX_ITEMS);
        expect(payload.total).toBe(entries.length);
    });

    it('kinds 覆盖全部类型且带颜色与图标', () => {
        const payload = buildRelituPayload([], TODAY);
        expect(Object.keys(payload.kinds).sort()).toEqual([...RELITU_KINDS].sort());
        for (const kind of RELITU_KINDS) {
            expect(payload.kinds[kind].color).toBeTruthy();
            expect(payload.kinds[kind].icon).toContain('<svg');
        }
    });
});
