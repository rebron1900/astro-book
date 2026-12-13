/**
 * 内容热力图的渲染与工具提示：数据来自全站共用的 /relitu.json。
 *
 * 页面里只输出 63 个空白格子（9 列 × 7 行）做占位，颜色、当前日高亮、
 * 总条数与悬浮提示都在浏览器拿到 JSON 后才画——这样热力图不再把整条时间线
 * 塞进博客页的静态依赖，memos/activities 等单一数据源更新时文章页不会重渲染。
 */
import { escapeHtml } from './dom';

type RelituTuple = [string, string, string];
type RelituCell = { d: string; w: string; n: number };
type RelituPayload = {
    kinds: Record<string, { color: string; icon: string }>;
    days: Record<string, { w: string; i: RelituTuple[] }>;
    total?: number;
    cells?: RelituCell[];
};

const CALENDAR_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/></svg>';

/**
 * 完整 payload（含 63 格 cells）才允许走「同步回填」。旧结构（只有 days，
 * 没有 cells）单独放在 tooltipOnly：悬浮提示还能用，但不会挡住后续重新拉取，
 * 否则同一次会话里切页永远恢复不了热力图。
 */
let payload: RelituPayload | null = null;
let tooltipOnly: RelituPayload | null = null;
let loading: Promise<void> | null = null;
const built = new Map<string, string>();

/** 悬浮提示的数据源：优先完整 payload，退而用旧的 days 结构。 */
function tooltipSource(): RelituPayload | null {
    return payload ?? tooltipOnly;
}

function buildTooltip(date: string, day: { w: string; i: RelituTuple[] }): string {
    const items = day.i
        .map(([kind, href, title]) => {
            const meta = tooltipSource()?.kinds?.[kind];
            const color = escapeHtml(meta?.color ?? 'var(--gray-500)');
            const icon = meta?.icon ?? '';
            return `<li><span class="relitu-tooltip-icon" style="color:${color}" aria-hidden="true">${icon}</span><a href="${escapeHtml(href)}">${escapeHtml(title)}</a></li>`;
        })
        .join('');
    return `<div class="relitu-tooltip-date"><span class="relitu-tooltip-calendar" aria-hidden="true">${CALENDAR_ICON}</span><strong>${escapeHtml(date)}</strong><span class="relitu-tooltip-weekday">${escapeHtml(day.w)}</span></div><ul class="relitu-tooltip-list">${items}</ul>`;
}

function ensureData(): Promise<void> {
    if (payload) return Promise.resolve();
    if (loading) return loading;
    loading = fetch('/relitu.json', { credentials: 'same-origin' })
        .then((response) => (response.ok ? (response.json() as Promise<RelituPayload>) : null))
        .then((data) => {
            if (!data || typeof data !== 'object' || !data.days) return;
            if (Array.isArray(data.cells)) {
                payload = data;
                tooltipOnly = null;
            } else {
                // 旧结构：提示可用，但不当作完整 payload 永久缓存
                tooltipOnly = data;
            }
        })
        .catch(() => {
            // 拿不到就退回格子自带的 title，不影响点击和阅读
        })
        .finally(() => {
            loading = null;
        });
    return loading;
}

/** 页面上有热力图时提前把数据取回来（空闲时，不抢首屏）。 */
export function prefetchRelitu(): void {
    if (typeof document === 'undefined') return;
    if (!document.querySelector('[data-relitu-skeleton]') && !document.querySelector('[data-relitu-day]')) return;
    const start = () => {
        void ensureData();
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(start, { timeout: 2500 });
    else setTimeout(start, 1200);
}

function localDateKey(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 与构建期保持一致的色阶：当天条数越多越深，1 条起可见。 */
function heatColor(count: number): string | undefined {
    if (!count) return undefined;
    const alpha = 0.18 + Math.min(1, count / 4) * 0.62;
    return `rgba(77, 208, 90, ${alpha})`;
}

/**
 * 把 payload 画到所有尚未回填的骨架上：格子色阶、当日高亮、提示数据与总条数。
 * 返回本次真正回填的骨架数量（0 表示页面上没有待画的热力图）。
 */
function paintRelitu(data: RelituPayload): number {
    if (typeof document === 'undefined') return 0;
    // 有些页面会在桌面右栏和移动端抽屉各渲染一份，全部都要画。
    const containers = Array.from(document.querySelectorAll<HTMLElement>('[data-relitu-skeleton]')).filter(
        (container) => container.dataset.relituReady !== '1'
    );
    if (!containers.length) return 0;

    const today = localDateKey(new Date());
    containers.forEach((container) => {
        container.dataset.relituReady = '1';
        const cells = container.querySelectorAll<HTMLElement>('.grid-item > .item-info');
        cells.forEach((cell, index) => {
            const info = data.cells?.[index];
            if (!info) return;
            if (info.n > 0) {
                const color = heatColor(info.n);
                if (color) cell.style.backgroundColor = color;
                cell.classList.add('item-tippy');
                cell.dataset.relituDay = info.d;
                cell.title = `${info.d}，共 ${info.n} 条`;
            } else {
                cell.title = info.d;
            }
            if (info.d === today) cell.classList.add('current-item');
        });
    });

    if (typeof data.total === 'number') {
        document.querySelectorAll<HTMLElement>('[data-relitu-total]').forEach((total) => {
            total.textContent = String(data.total);
        });
    }
    return containers.length;
}

/**
 * 同步回填：内存里已有含 cells 的有效 payload 时立刻画，不等待网络/空闲回调。
 * View Transitions 的 `astro:after-swap` 在换页 DOM 就绪后立即调用它，
 * 用来消除切页瞬间的灰格与「—」闪烁。没有可用缓存时返回 false，由调用方走异步。
 */
export function paintRelituFromCache(): boolean {
    if (!payload || !Array.isArray(payload.cells)) return false;
    return paintRelitu(payload) > 0;
}

/**
 * 异步入口：缓存命中时同步回填；首次访问才拉 /relitu.json，拉完再画。
 * 重复调用（View Transitions 换页）是幂等的。
 */
export async function renderRelitu(): Promise<void> {
    if (typeof document === 'undefined') return;
    if (payload && Array.isArray(payload.cells)) {
        paintRelitu(payload);
        return;
    }

    await ensureData();
    const data = payload;
    if (!data || !Array.isArray(data.cells)) return;
    paintRelitu(data);
}

/** tippy 的 content：数据还没到就先返回空，让它用格子的 title 兜底。支持按分类过滤（data-relitu-kind）。 */
export function relituContent(date: string | undefined, kind?: string): string {
    if (!date) return '';
    const ready = tooltipSource()?.days?.[date];
    if (!ready) {
        void ensureData();
        return '';
    }
    const cacheKey = kind ? `${date}|${kind}` : date;
    const cached = built.get(cacheKey);
    if (cached) return cached;
    const filtered = kind ? { w: ready.w, i: ready.i.filter(([k]) => k === kind) } : ready;
    if (!filtered.i.length) return '';
    const html = buildTooltip(date, filtered);
    built.set(cacheKey, html);
    return html;
}
