/**
 * 时间线「健康」卡的数据整形与文案。
 *
 * 数据源：intervals.icu 每日 wellness（`scripts/lib/sources/health.mjs` → `src/data/health.json`），
 * 时间线里是一天一条（kind: 'health'），卡片复用运动卡的壳。
 *
 * 这里只做纯函数：把一条 wellness 记录变成卡片需要的指标、标题，方便单测，
 * 也保证「睡眠换算、四舍五入、缺值跳过」只有一套口径。
 *
 * 数据边界（2026-11-29 实测上游）：
 * - 静息心率 / 睡眠 / 步数：2025-01 起有数据（分别 192 / 195 / 209 天）；
 * - 体重：上游只有 1 条（2026-11-02 73.5 kg），有就显示，没有就不出现；
 * - 体能（CTL）/ 疲劳（ATL）：每天都有（2024-03 起），不进卡片。
 */
import type { MetricIconKind } from './metric-icons';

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

/** 秒 → `7 小时 12 分`（卡片标题用）。 */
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

/** 卡片里的指标：缺的指标直接不出现；primary 只标一个（心率优先，其次睡眠、步数）。 */
export function dayStats(day: HealthDay): HealthStat[] {
    const stats: HealthStat[] = [];
    const sleep = sleepShort(day.sleepSecs);
    if (day.restingHR !== null) stats.push({ label: '静息心率', value: `${formatInt(day.restingHR)} bpm`, kind: 'heartrate', primary: true });
    if (day.hrv !== null) stats.push({ label: 'HRV', value: `${formatInt(day.hrv)} ms`, kind: 'hrv' });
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

/* ==========================================================================
   每日健康评级：把当天几个指标压成 0–100 分，再落到 5 级。
   口径尽量用公开的、说得清的标准，且只跟「我自己」比：
   - 睡眠时长 30 分：AASM/Sleep Research Society 对成年人的建议是 7 小时以上、
     7–9 小时为健康区间（<6 小时与代谢/心血管风险上升相关）；9–10.5 小时轻微扣分，
     超过 10.5 小时按「睡得偏久」计。
   - 睡眠评分 10 分：直接用手表自己的 0–100 分（Garmin 的 sleep score 口径），没有就不计。
   - 静息心率 20 分：跟之前 28 天的中位数比（个人基线），比基线低 3 bpm 以上满分，
     高 8 bpm 以上接近 0。绝对心率受年龄/体质影响太大，跨人比较没有意义。
   - HRV 15 分：同样跟 28 天中位数比，≥110% 满分，低于 70% 接近 0。
   - 步数 25 分：WHO 2020 指南与后续队列研究都指向「7,000–8,000 步起收益趋缓」，活动量也是最可控的一项，
     这里以 8,000 步为满分线，6,000 步 60 分，3,000 步以下很低。
   缺的指标不按 0 算，而是把权重按比例分给其它指标（当天没有体重之类也不会被误判）。
   ========================================================================== */

export type HealthLevel = 1 | 2 | 3 | 4 | 5;

/** 5 级：分数下限 + 标题（标题就是卡片上那句话）。 */
export const HEALTH_LEVELS: { level: HealthLevel; min: number; title: string }[] = [
    { level: 5, min: 85, title: '满血的一天' },
    { level: 4, min: 70, title: '状态在线' },
    { level: 3, min: 55, title: '不好不坏' },
    { level: 2, min: 40, title: '有点透支' },
    { level: 1, min: 0, title: '身体在喊停' }
];

export interface HealthRating {
    /** 0–100，四舍五入 */
    score: number;
    level: HealthLevel;
    title: string;
    /** 一句说明：当天拖分的是哪一项 */
    note: string;
    /** 明细（title 提示用）：每项得分/满分 */
    detail: string;
}

function clamp01(value: number): number {
    return Math.max(0, Math.min(1, value));
}

export function levelOf(score: number): HealthLevel {
    return (HEALTH_LEVELS.find((item) => score >= item.min)?.level ?? 1) as HealthLevel;
}

/** 睡眠时长 → 0–1 */
export function sleepDurationScore(secs: number): number {
    const hours = secs / 3600;
    if (hours < 4) return 0;
    if (hours < 6) return clamp01(((hours - 4) / 2) * 0.55);
    if (hours < 7) return 0.55 + (hours - 6) * 0.45;
    if (hours <= 9) return 1;
    if (hours <= 10.5) return 1 - ((hours - 9) / 1.5) * 0.3;
    return 0.7;
}

/** 步数 → 0–1，8,000 步满分 */
export function stepsScore(steps: number): number {
    if (steps >= 8000) return 1;
    if (steps >= 6000) return 0.6 + ((steps - 6000) / 2000) * 0.4;
    if (steps >= 3000) return 0.25 + ((steps - 3000) / 3000) * 0.35;
    return clamp01((steps / 3000) * 0.25);
}

/** 静息心率 vs 28 天中位数 → 0–1（没有基线返回 null，不参与计分） */
export function restingHrScore(value: number, median: number | null): number | null {
    if (median === null) return null;
    const delta = value - median;
    if (delta <= -3) return 1;
    if (delta <= 3) return 0.75;
    if (delta <= 8) return 0.75 - ((delta - 3) / 5) * 0.5;
    return clamp01(0.3 - (delta - 8) * 0.06);
}

/** HRV vs 28 天中位数 → 0–1（没有基线返回 null） */
export function hrvScore(value: number, median: number | null): number | null {
    if (median === null || median <= 0) return null;
    const ratio = value / median;
    if (ratio >= 1.1) return 1;
    if (ratio >= 0.9) return 0.75;
    if (ratio >= 0.7) return 0.75 - ((0.9 - ratio) / 0.2) * 0.45;
    return clamp01(0.35 - (0.7 - ratio) * 0.5);
}

function median(values: number[]): number | null {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 个人基线：该日之前 28 天（不含当天）的中位数，样本少于 7 天就认为没有基线。 */
function baselineOf(days: HealthDay[], index: number, key: 'restingHR' | 'hrv'): number | null {
    const values: number[] = [];
    for (let cursor = Math.max(0, index - 28); cursor < index; cursor += 1) {
        const value = days[cursor][key];
        if (value !== null && Number.isFinite(value)) values.push(value);
    }
    return values.length >= 7 ? median(values) : null;
}

/** 至少要有这些权重的指标才评级（满分 100）：睡眠 30 + 心率 20 + 步数 25 = 75 起才够 */
const MIN_COVERAGE = 60;

const COMPONENTS = [
    { key: 'sleep', weight: 30, label: '睡眠', weakLabel: '睡眠偏短' },
    { key: 'sleepScore', weight: 10, label: '睡眠评分', weakLabel: '睡眠质量一般' },
    { key: 'rhr', weight: 20, label: '静息心率', weakLabel: '静息心率高于基线' },
    { key: 'hrv', weight: 15, label: 'HRV', weakLabel: 'HRV 低于基线' },
    { key: 'steps', weight: 25, label: '步数', weakLabel: '步数偏少' }
] as const;

/** 当天评级（基线来自传进来的整天序列，序列需按日期升序）。 */
export function rateHealthDay(days: HealthDay[], index: number): HealthRating | null {
    const day = days[index];
    if (!day || !hasDailyHealth(day)) return null;
    const rhrBaseline = baselineOf(days, index, 'restingHR');
    const hrvBaseline = baselineOf(days, index, 'hrv');

    const values: Record<(typeof COMPONENTS)[number]['key'], number | null> = {
        sleep: day.sleepSecs !== null ? sleepDurationScore(day.sleepSecs) : null,
        sleepScore: day.sleepScore !== null ? clamp01(day.sleepScore / 100) : null,
        rhr: day.restingHR !== null ? restingHrScore(day.restingHR, rhrBaseline) : null,
        hrv: day.hrv !== null ? hrvScore(day.hrv, hrvBaseline) : null,
        steps: day.steps !== null ? stepsScore(day.steps) : null
    };

    let weighted = 0;
    let totalWeight = 0;
    const parts: string[] = [];
    const weak: { ratio: number; label: string }[] = [];
    for (const component of COMPONENTS) {
        const value = values[component.key];
        if (value === null) continue;
        weighted += value * component.weight;
        totalWeight += component.weight;
        parts.push(`${component.label} ${Math.round(value * component.weight)}/${component.weight}`);
        if (value < 0.7) weak.push({ ratio: value, label: component.weakLabel });
    }
    // 数据太少（例如只有步数、或只有睡眠）不评级：宁可显示原始数字，也不要拿半份数据评「满血」
    if (totalWeight < MIN_COVERAGE) return null;

    const score = Math.round((weighted / totalWeight) * 100);
    const level = levelOf(score);
    const title = HEALTH_LEVELS.find((item) => item.level === level)?.title ?? '';
    const note = weak.length ? weak.sort((a, b) => a.ratio - b.ratio).slice(0, 2).map((item) => item.label).join(' · ') : '各项都在正常范围';
    return { score, level, title, note, detail: `${score} 分 · ${parts.join(' · ')}` };
}

/** 整份 wellness 序列 → { 日期: 评级 }。 */
export function buildHealthRatings(days: HealthDay[]): Record<string, HealthRating> {
    const ratings: Record<string, HealthRating> = {};
    days.forEach((day, index) => {
        const rating = rateHealthDay(days, index);
        if (rating) ratings[day.id] = rating;
    });
    return ratings;
}

