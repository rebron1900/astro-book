import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { parseHTML } from 'linkedom';

/**
 * Relitu 客户端渲染：
 * - 首次访问：异步拉 /relitu.json，画 63 格、总数与当日高亮
 * - 会话内切页：内存已有完整 payload 时 paintRelituFromCache() 同步回填，不再请求
 * - 旧结构（只有 days、没有 cells）：不画、也不永久缓存，后续仍能拿到新结构后恢复
 */

const TOTAL = 4265;

function pad(value: number): string {
    return String(value).padStart(2, '0');
}
function dateKey(date: Date): string {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 与 buildRelituPayload 同口径：截止最近一个周日、往前 62 天，共 63 天。 */
function fullPayload(): any {
    const today = new Date();
    const sunday = new Date(today);
    sunday.setDate(today.getDate() + (today.getDay() === 0 ? 0 : 7 - today.getDay()));
    const start = new Date(sunday);
    start.setDate(sunday.getDate() - 62);

    const cells = Array.from({ length: 63 }, (_, index) => {
        const date = new Date(start);
        date.setDate(start.getDate() + index);
        const key = dateKey(date);
        const isToday = key === dateKey(today);
        return { d: key, w: '周一', n: isToday ? 2 : index % 4 };
    });

    const days: Record<string, { w: string; i: [string, string, string][] }> = {};
    for (const cell of cells) {
        if (cell.n > 0) days[cell.d] = { w: cell.w, i: [['memo', '/now/', `内容 ${cell.d}`]] };
    }

    return {
        kinds: { memo: { color: 'var(--gray-500)', icon: '<svg></svg>' } },
        days,
        total: TOTAL,
        cells
    };
}

function containerHtml(): string {
    const columns = Array.from({ length: 9 }, (_, week) => {
        const items = Array.from({ length: 7 }, (_, day) => {
            const index = week * 7 + day;
            return `<div class="grid-item"><div role="link" class="item-info" data-relitu-index="${index}"></div></div>`;
        }).join('');
        return `<div class="grid-column">${items}</div>`;
    }).join('');
    return `<div class="toc-relitu"><strong>内容热力图</strong><div class="relitu-container" data-relitu-skeleton>${columns}</div><div class="relitu-count">这里已经留下 <strong data-relitu-total>—</strong> 条内容!</div></div>`;
}

function setupDom(copies = 1): any {
    const html = `<html><body>${Array.from({ length: copies }, containerHtml).join('')}</body></html>`;
    const { document } = parseHTML(html);
    (globalThis as any).document = document;
    return document;
}

function stubFetch(body: unknown): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    (globalThis as any).fetch = fetchMock;
    return fetchMock;
}

describe('Relitu 客户端回填', () => {
    beforeEach(() => {
        vi.resetModules();
    });
    afterEach(() => {
        delete (globalThis as any).document;
        delete (globalThis as any).fetch;
    });

    it('首次访问异步拉取后画满两份骨架：色阶、当日高亮、总数', async () => {
        const payload = fullPayload();
        const document = setupDom(2);
        const fetchMock = stubFetch(payload);

        const mod = await import('../../src/lib/client/relitu');
        expect(mod.paintRelituFromCache()).toBe(false);

        await mod.renderRelitu();
        expect(fetchMock).toHaveBeenCalledTimes(1);

        const containers = [...document.querySelectorAll('[data-relitu-skeleton]')];
        expect(containers).toHaveLength(2);
        const withItems = payload.cells.filter((cell: any) => cell.n > 0).length;

        for (const container of containers) {
            const cells = [...container.querySelectorAll('.grid-item > .item-info')];
            expect(cells).toHaveLength(63);
            expect(cells.filter((cell: any) => cell.getAttribute('style')?.includes('rgba(77, 208, 90'))).toHaveLength(withItems);
            expect(cells.filter((cell: any) => cell.dataset.relituDay)).toHaveLength(withItems);
            expect(cells.filter((cell: any) => cell.classList.contains('item-tippy'))).toHaveLength(withItems);
            expect(cells.filter((cell: any) => cell.classList.contains('current-item'))).toHaveLength(1);
        }

        const totals = [...document.querySelectorAll('[data-relitu-total]')];
        expect(totals.map((el: any) => el.textContent)).toEqual([String(TOTAL), String(TOTAL)]);

        // 幂等：再调一次不会重复请求
        await mod.renderRelitu();
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('会话内切页：缓存命中时同步回填新骨架，不发请求', async () => {
        const payload = fullPayload();
        const document = setupDom(1);
        const fetchMock = stubFetch(payload);

        const mod = await import('../../src/lib/client/relitu');
        await mod.renderRelitu();
        expect(fetchMock).toHaveBeenCalledTimes(1);

        // 模拟 View Transitions 换入的新页面：多一份未回填的骨架
        document.body.insertAdjacentHTML('beforeend', containerHtml());
        const next = document.querySelectorAll('[data-relitu-skeleton]')[1];
        expect(next.getAttribute('data-relitu-ready')).toBeNull();

        expect(mod.paintRelituFromCache()).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(next.getAttribute('data-relitu-ready')).toBe('1');
        expect(next.querySelectorAll('.item-tippy').length).toBeGreaterThan(0);
        expect(document.querySelectorAll('[data-relitu-total]')[1].textContent).toBe(String(TOTAL));
    });

    it('旧结构（无 cells）不画也不永久缓存，后续新结构仍能恢复', async () => {
        const document = setupDom(1);
        const legacy = { kinds: {}, days: { '2026-12-11': { w: '周五', i: [['memo', '/now/', '旧数据']] } } };
        let fetchMock = stubFetch(legacy);

        const mod = await import('../../src/lib/client/relitu');
        await mod.renderRelitu();

        expect(document.querySelector('[data-relitu-skeleton]').getAttribute('data-relitu-ready')).toBeNull();
        expect(document.querySelector('[data-relitu-total]').textContent).toBe('—');
        expect(mod.paintRelituFromCache()).toBe(false);
        // 旧结构仍可提供 tooltip 数据
        expect(mod.relituContent('2026-12-11')).toContain('旧数据');

        // 服务端换成新结构后，同一会话内能重新拉到并画出来
        fetchMock = stubFetch(fullPayload());
        (globalThis as any).fetch = fetchMock;
        await mod.renderRelitu();

        expect(fetchMock).toHaveBeenCalled();
        expect(document.querySelector('[data-relitu-skeleton]').getAttribute('data-relitu-ready')).toBe('1');
        expect(document.querySelector('[data-relitu-total]').textContent).toBe(String(TOTAL));
    });

    it('拉取失败不抛错、不误标 ready，之后仍可重试', async () => {
        const document = setupDom(1);
        (globalThis as any).fetch = vi.fn(async () => {
            throw new Error('offline');
        });

        const mod = await import('../../src/lib/client/relitu');
        await expect(mod.renderRelitu()).resolves.toBeUndefined();
        expect(document.querySelector('[data-relitu-skeleton]').getAttribute('data-relitu-ready')).toBeNull();

        (globalThis as any).fetch = vi.fn(async () => new Response(JSON.stringify(fullPayload()), { status: 200 }));
        await mod.renderRelitu();
        expect(document.querySelector('[data-relitu-skeleton]').getAttribute('data-relitu-ready')).toBe('1');
    });
});
