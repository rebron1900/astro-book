/**
 * 时间线左栏图标下方（.rail-time）的口语相对时间纯函数。
 *
 * 只供 List.astro 的 rail-time 使用；卡片底部 card-time、最左日期列 ledger-date
 * 以及 /now/ 的 relativeTime、记忆虫洞的 formatAgo 均保持各自原有口径不变。
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const CN_OFFSET_MS = 8 * HOUR_MS;

/** 北京时间（固定 UTC+8）自然日序号：两天之差即北京自然日差 dayDiff。 */
export function cnDayIndex(time: number): number {
    return Math.floor((time + CN_OFFSET_MS) / DAY_MS);
}

/** dayDiff >= 1 的公共口语档位（无空格紧凑写法，适配窄列）。 */
function dayDiffLabel(dayDiff: number): string {
    if (dayDiff === 1) return '昨天';
    if (dayDiff === 2) return '前天';
    if (dayDiff <= 6) return `${dayDiff}天前`;
    if (dayDiff <= 13) return '上周';
    if (dayDiff <= 29) return `${Math.floor(dayDiff / 7)}周前`;
    if (dayDiff <= 59) return '上月';
    if (dayDiff <= 364) return `${Math.floor(dayDiff / 30)}个月前`;
    if (dayDiff <= 729) return '去年';
    return `${Math.floor(dayDiff / 365)}年前`;
}

/**
 * 计算左栏相对时间文案：
 * - 带具体时刻：刚刚 / N分前 / N小时前（按真实时差），满 24 小时后按北京自然日差分档；
 * - 纯日期：按北京自然日差计算，当天及未来日期显示「今天」，不伪造刚刚/小时。
 * 非法时间返回空串，由调用方保留原兜底文案。
 */
export function formatRailRelativeTime(input: { time: number; dateOnly: boolean }, now: number = Date.now()): string {
    if (!Number.isFinite(input.time) || !Number.isFinite(now)) return '';
    const dayDiff = cnDayIndex(now) - cnDayIndex(input.time);
    if (input.dateOnly) {
        return dayDiff <= 0 ? '今天' : dayDiffLabel(dayDiff);
    }
    const diffMs = now - input.time;
    if (diffMs < MINUTE_MS) return '刚刚';
    if (diffMs < HOUR_MS) return `${Math.floor(diffMs / MINUTE_MS)}分前`;
    if (diffMs < DAY_MS) return `${Math.floor(diffMs / HOUR_MS)}小时前`;
    return dayDiffLabel(dayDiff);
}

/**
 * 解析 List.astro SSR 输出的 rail-time datetime：
 * 纯日期为 `YYYY-MM-DD`（dateOnly=true，time 取北京当天 00:00），其余为 ISO 时刻。
 */
export function parseRailDatetime(datetime: string | null): { time: number; dateOnly: boolean } | null {
    if (!datetime) return null;
    const value = datetime.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const time = Date.parse(`${value}T00:00:00+08:00`);
        return Number.isFinite(time) ? { time, dateOnly: true } : null;
    }
    const time = Date.parse(value);
    return Number.isFinite(time) ? { time, dateOnly: false } : null;
}
