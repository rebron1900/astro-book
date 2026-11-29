/**
 * 健康页（/health/）的数据整形与文案。
 *
 * 数据源：intervals.icu 每日 wellness（`scripts/lib/sources/health.mjs` → `src/data/health.json`）。
 * 这里只做纯函数：把「一天一条的 wellness 记录」变成卡片需要的指标、标题与页头总览，
 * 方便单测，也保证页面与总览用同一套口径（睡眠换算、四舍五入、缺值跳过）。
 *
 * 数据边界（2026-11-29 实测上游）：
 * - 静息心率 / 睡眠 / 步数：2025-01 起有数据；
 * - 体重：上游只有 1 条（2026-11-02 73.5 kg），页面按「最近一次」显示，没记录就不显示；
 * - 体能（CTL）/ 疲劳（ATL）：每天的负荷推导值，2024-03 起连续。
 */
import type { MetricIconKind } from './metric-icons';
import { cnDateParts } from './utils/help';

export interface HealthDay {
    /** 北京时间日期 `YYYY-MM-DD`（intervals.icu 的 wellness id） */
    id: string;
    updated?: string;
    restingHR: number | null;
    hrv: number | null;
    sleepSecs: number | null;
    sleepScore: number | null;
    sleepQuality: number | null;
    steps: number | null;
    weight: number | null;
    ctl: number | null;
    atl: number | null;
    ctlLoad: number | null;
}

export interface HealthStat {
    label: string;
    value: string;
    kind: MetricIconKind;
    primary?: boolean;
}

export type HealthTone = 'heart' | 'hrv' | 'sleep' | 'steps' | 'weight' | 'load';

export interface HealthOverviewCard {
    tone: HealthTone;
    label: string;
    value: string;
    note: string;
    kind: MetricIconKind;
}

export interface HealthEntry {
    date: string;
    time: number;
    day: HealthDay;
    title: string;
    stats: HealthStat[];
}

/** 日期型时间：北京时间当天 00:00 的 epoch（只用于排序/分页）。 */
export function healthDayTime(date: string): number {
    return new Date(`${date}T00:00:00+08:00`).getTime();
}

/** 这一天有没有「看得见的身体数据」。只有 CTL/ATL 的日子不进时间线。 */
export function hasDailyHealth(day: HealthDay): boolean {
    return day.restingHR !== null || day.sleepSecs !== null || day.steps !== null || day.weight !== null;
}

/** 秒 → `7h12m`（卡片里用，等宽数字排得整齐）；不足 1 小时用 `45m`。 */
export function sleepShort(secs: number | null): string {
    if (secs === null || !Number.isFinite(secs) || secs <= 0) return '';
    const minutes = Math.round(secs / 60);
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours <= 0) return `${rest}m`;
    return rest === 0 ? `${hours}h` : `${hours}h${String(rest).padStart(2, '0')}m`;
}

/** 秒 → `7 小时 12 分`（页头总览这种有空间的地方用）。 */
export function sleepLong(secs: number | null): string {
    if (secs === null || !Number.isFinite(secs) || secs <= 0) return '';
    const minutes = Math.round(secs / 60);
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours <= 0) return `${rest} 分`;
    return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`;
}

/** 千分位：8432 → 8,432 */
export function formatInt(value: number): string {
    return Math.round(value).toLocaleString('en-US');
}

/** 保留 1 位小数，整数不补 `.0`。 */
export function formatDecimal(value: number, digits = 1): string {
    const rounded = Number(value.toFixed(digits));
    return String(rounded);
}

export function dayStats(day: HealthDay): HealthStat[] {
    const stats: HealthStat[] = [];
    if (day.restingHR !== null) stats.push({ label: '静息心率', value: `${formatInt(day.restingHR)} bpm`, kind: 'heartrate', primary: true });
    if (day.hrv !== null) stats.push({ label: 'HRV', value: `${formatInt(day.hrv)} ms`, kind: 'hrv' });
    const sleep = sleepShort(day.sleepSecs);
    if (sleep) stats.push({ label: '睡眠', value: sleep, kind: 'sleep', primary: day.restingHR === null });
    if (day.sleepScore !== null) stats.push({ label: '睡眠评分', value: `${formatInt(day.sleepScore)} 分`, kind: 'score' });
    if (day.steps !== null) stats.push({ label: '步数', value: `${formatInt(day.steps)} 步`, kind: 'steps', primary: day.restingHR === null && !sleep });
    if (day.weight !== null) stats.push({ label: '体重', value: `${formatDecimal(day.weight)} kg`, kind: 'weight' });
    if (day.ctlLoad !== null && day.ctlLoad > 0) stats.push({ label: '负荷', value: formatInt(day.ctlLoad), kind: 'pace' });
    return stats;
}

/** 卡片标题：用当天最值得说的一两件事，替代运动卡里的「活动名称」。 */
export function dayTitle(day: HealthDay): string {
    const parts: string[] = [];
    const sleep = sleepLong(day.sleepSecs);
    if (sleep) parts.push(`睡了 ${sleep}`);
    if (day.steps !== null) parts.push(`走了 ${formatInt(day.steps)} 步`);
    if (parts.length === 0 && day.restingHR !== null) parts.push(`静息心率 ${formatInt(day.restingHR)} bpm`);
    if (parts.length === 0 && day.weight !== null) parts.push(`体重 ${formatDecimal(day.weight)} kg`);
    return parts.join('，');
}

/** 时间线条目：只保留有身体数据的日子，按日期从新到旧。 */
export function buildHealthEntries(days: HealthDay[]): HealthEntry[] {
    return days
        .filter(hasDailyHealth)
        .map((day) => ({ date: day.id, time: healthDayTime(day.id), day, title: dayTitle(day), stats: dayStats(day) }))
        .filter((entry) => entry.stats.length > 0)
        .sort((a, b) => b.time - a.time);
}

/** 最近 n 个「有该指标」的天（days 需升序，或其他顺序也无所谓——这里自己排序）。 */
function recentValues(days: HealthDay[], key: 'restingHR' | 'hrv' | 'sleepSecs' | 'sleepScore' | 'steps', n: number): number[] {
    return days
        .filter((day) => day[key] !== null && Number.isFinite(day[key] as number))
        .sort((a, b) => (a.id < b.id ? 1 : -1))
        .slice(0, n)
        .map((day) => day[key] as number);
}

function average(values: number[]): number {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** 最近一次体重（含日期标签 `MM-DD`）。 */
export function latestWeight(days: HealthDay[]): { value: number; date: string } | null {
    const day = [...days].filter((item) => item.weight !== null).sort((a, b) => (a.id < b.id ? 1 : -1))[0];
    if (!day || day.weight === null) return null;
    return { value: day.weight, date: day.id.slice(5) };
}

/** 最近一天的 CTL / ATL（体能 / 疲劳）。 */
export function latestLoad(days: HealthDay[]): { ctl: number; atl: number; date: string } | null {
    const day = [...days].filter((item) => item.ctl !== null || item.atl !== null).sort((a, b) => (a.id < b.id ? 1 : -1))[0];
    if (!day) return null;
    return { ctl: day.ctl ?? 0, atl: day.atl ?? 0, date: day.id.slice(5) };
}

/**
 * 页头总览：最近 7 次记录的平均值（按指标各取各的最近 7 次，缺记录的天不算 0）。
 * 没有数据时返回空数组，页面就不渲染那一块。
 */
export function healthOverview(days: HealthDay[], windowSize = 7): HealthOverviewCard[] {
    const cards: HealthOverviewCard[] = [];

    const hr = recentValues(days, 'restingHR', windowSize);
    if (hr.length) {
        const note = hr.length > 1 ? `近 ${hr.length} 次均值 · 最低 ${formatInt(Math.min(...hr))}` : '最近一次';
        cards.push({ tone: 'heart', label: '静息心率', value: `${formatInt(average(hr))} bpm`, note, kind: 'heartrate' });
    }

    const hrv = recentValues(days, 'hrv', windowSize);
    if (hrv.length) {
        cards.push({ tone: 'hrv', label: 'HRV', value: `${formatInt(average(hrv))} ms`, note: `近 ${hrv.length} 次均值`, kind: 'hrv' });
    }

    const sleep = recentValues(days, 'sleepSecs', windowSize);
    const scores = recentValues(days, 'sleepScore', windowSize);
    if (sleep.length) {
        const note = scores.length ? `近 ${sleep.length} 晚均值 · 评分 ${formatInt(average(scores))}` : `近 ${sleep.length} 晚均值`;
        cards.push({ tone: 'sleep', label: '睡眠', value: sleepLong(average(sleep)), note, kind: 'sleep' });
    }

    const steps = recentValues(days, 'steps', windowSize);
    if (steps.length) {
        cards.push({ tone: 'steps', label: '步数', value: `${formatInt(average(steps))} 步`, note: `近 ${steps.length} 天日均`, kind: 'steps' });
    }

    const weight = latestWeight(days);
    if (weight) {
        cards.push({ tone: 'weight', label: '体重', value: `${formatDecimal(weight.value)} kg`, note: `最近一次 · ${weight.date}`, kind: 'weight' });
    }

    const load = latestLoad(days);
    if (load) {
        cards.push({ tone: 'load', label: '体能 / 疲劳', value: `${formatDecimal(load.ctl)} / ${formatDecimal(load.atl)}`, note: `CTL / ATL · ${load.date}`, kind: 'pace' });
    }

    return cards;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 日期栏文案（与时间线一致：日、周几，跨年补年份）。 */
export function healthDateLabels(date: string, currentYear: number) {
    const parts = cnDateParts(healthDayTime(date));
    return {
        day: date.slice(5).replace('-', '.'),
        weekday: WEEKDAYS[parts.weekday],
        year: parts.year !== currentYear ? parts.year : null,
        full: date
    };
}
