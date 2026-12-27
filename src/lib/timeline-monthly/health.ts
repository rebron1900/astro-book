/**
 * 健康月度统计卡片（health-month）。
 */
import { formatMonthDay, monthEndPublishTime } from '../exercise-monthly';
import type { HealthDay } from '../health';
import { formatDecimal, formatInt, hasDailyHealth } from '../health';
import { buildPercentages, formatStepsTotal, groupByMonth, monthMeta } from './shared';
import type { MonthDetailItem, MonthGridCell, MonthRatioSegment, MonthTextSegment, TimelineMonthSummary } from './types';

const HEALTH_ACCENT = '#ec4899';
const SLEEP_GOOD_COLOR = '#10b981';
const SLEEP_FAIR_COLOR = '#f59e0b';
const SLEEP_POOR_COLOR = '#ec4899';

function sleepTierColor(sleepSecs: number | null): string {
    if (sleepSecs === null || sleepSecs <= 0) return '#94a3b8';
    if (sleepSecs >= 7 * 3600) return SLEEP_GOOD_COLOR;
    if (sleepSecs >= 6 * 3600) return SLEEP_FAIR_COLOR;
    return SLEEP_POOR_COLOR;
}

export function summarizeHealthMonth(month: string, days: HealthDay[]): TimelineMonthSummary | null {
    const inMonth = days
        .filter((day) => day.id.startsWith(`${month}-`) && hasDailyHealth(day))
        .sort((a, b) => b.id.localeCompare(a.id));
    if (inMonth.length === 0) return null;

    const meta = monthMeta(month);
    const activeDays = inMonth.length;

    const sleepDays = inMonth.filter((day) => typeof day.sleepSecs === 'number' && day.sleepSecs > 0);
    const sleepScoreDays = inMonth.filter((day) => typeof day.sleepScore === 'number' && day.sleepScore > 0);
    const rhrDays = inMonth.filter((day) => typeof day.restingHR === 'number' && day.restingHR > 0);
    const hrvDays = inMonth.filter((day) => typeof day.hrv === 'number' && day.hrv > 0);
    const stepDays = inMonth.filter((day) => typeof day.steps === 'number' && day.steps > 0);
    const weightDays = inMonth.filter((day) => typeof day.weight === 'number' && day.weight > 0);

    const avgSleepHours =
        sleepDays.length > 0
            ? Number((sleepDays.reduce((sum, d) => sum + (d.sleepSecs as number), 0) / sleepDays.length / 3600).toFixed(1))
            : null;
    const avgSleepScore =
        sleepScoreDays.length > 0
            ? Math.round(sleepScoreDays.reduce((sum, d) => sum + (d.sleepScore as number), 0) / sleepScoreDays.length)
            : null;

    let goodSleep = 0;
    let fairSleep = 0;
    let poorSleep = 0;
    let bestSleepDay: HealthDay | null = null;
    for (const day of sleepDays) {
        const secs = day.sleepSecs as number;
        if (secs >= 7 * 3600) goodSleep += 1;
        else if (secs >= 6 * 3600) fairSleep += 1;
        else poorSleep += 1;
        if (!bestSleepDay || secs > (bestSleepDay.sleepSecs as number)) bestSleepDay = day;
    }

    const avgRhr =
        rhrDays.length > 0
            ? Math.round(rhrDays.reduce((sum, d) => sum + (d.restingHR as number), 0) / rhrDays.length)
            : null;
    const minRhr = rhrDays.length > 0 ? Math.round(Math.min(...rhrDays.map((d) => d.restingHR as number))) : null;

    const avgHrv =
        hrvDays.length > 0 ? Math.round(hrvDays.reduce((sum, d) => sum + (d.hrv as number), 0) / hrvDays.length) : null;
    const maxHrv = hrvDays.length > 0 ? Math.round(Math.max(...hrvDays.map((d) => d.hrv as number))) : null;

    const totalSteps = stepDays.reduce((sum, d) => sum + (d.steps as number), 0);
    const avgSteps = stepDays.length > 0 ? Math.round(totalSteps / stepDays.length) : null;
    let bestStepsDay: HealthDay | null = null;
    for (const day of stepDays) {
        if (!bestStepsDay || (day.steps as number) > (bestStepsDay.steps as number)) bestStepsDay = day;
    }

    const latestWeightDay = weightDays[0] ?? null;
    const latestWeight = latestWeightDay ? (latestWeightDay.weight as number) : null;
    const totalStepsLabel = totalSteps > 0 ? formatStepsTotal(totalSteps) : null;

    const sleepBuckets = [
        { label: '睡眠 ≥7h', count: goodSleep, color: SLEEP_GOOD_COLOR },
        { label: '睡眠 6–7h', count: fairSleep, color: SLEEP_FAIR_COLOR },
        { label: '睡眠 <6h', count: poorSleep, color: SLEEP_POOR_COLOR }
    ].filter((bucket) => bucket.count > 0);

    let ratio: MonthRatioSegment[];
    let ratioTitle: string;
    let ratioAriaLabel: string;
    if (sleepBuckets.length > 0) {
        const percents = buildPercentages(sleepBuckets.map((bucket) => bucket.count));
        ratio = sleepBuckets.map((bucket, index) => ({
            label: bucket.label,
            weight: bucket.count,
            percent: percents[index],
            color: bucket.color,
            title: `${bucket.label} · ${bucket.count} 天`
        }));
        ratioTitle = `睡眠达标结构：${ratio.map((seg) => `${seg.label.replace(/^睡眠 /, '')} ${seg.weight} 天（${seg.percent}%）`).join(' · ')}`;
        ratioAriaLabel = ratioTitle;
    } else {
        ratio = [
            {
                label: '已记录天数',
                weight: activeDays,
                percent: 100,
                color: HEALTH_ACCENT,
                title: `本月健康记录 · ${activeDays} 天`
            }
        ];
        ratioTitle = `本月健康记录 · ${activeDays} 天`;
        ratioAriaLabel = ratioTitle;
    }

    const sleepSubParts: string[] = [];
    if (avgSleepScore !== null) sleepSubParts.push(`均分${avgSleepScore}`);
    if (sleepDays.length > 0) sleepSubParts.push(`≥7h ${goodSleep}天`);

    const cells: MonthGridCell[] = [
        {
            title: '日均睡眠',
            subtitle: sleepSubParts.join('·') || '无记录',
            metric: avgSleepHours !== null ? `${avgSleepHours.toFixed(1)}h` : '—',
            tooltip:
                avgSleepHours !== null
                    ? `日均睡眠 ${avgSleepHours.toFixed(1)} 小时（${sleepDays.length} 天有睡眠记录，≥7h 共 ${goodSleep} 天）`
                    : '本月没有睡眠记录',
            thumbVariant: 'solid',
            color: '#6366f1',
            icon: 'moon'
        },
        {
            title: '静息心率',
            subtitle: minRhr !== null ? `最低 ${minRhr} bpm` : '无记录',
            metric: avgRhr !== null ? `${avgRhr} bpm` : '—',
            tooltip:
                avgRhr !== null
                    ? `静息心率均值 ${avgRhr} bpm，最低 ${minRhr} bpm（${rhrDays.length} 天）`
                    : '本月没有静息心率记录',
            thumbVariant: 'solid',
            color: '#e11d48',
            icon: 'heart'
        },
        {
            title: 'HRV 均值',
            subtitle: maxHrv !== null ? `最高 ${maxHrv} ms` : '无记录',
            metric: avgHrv !== null ? `${avgHrv} ms` : '—',
            tooltip: avgHrv !== null ? `HRV 均值 ${avgHrv} ms，最高 ${maxHrv} ms（${hrvDays.length} 天）` : '本月没有 HRV 记录',
            thumbVariant: 'solid',
            color: '#0d9488',
            icon: 'activity'
        },
        {
            title: '日均步数',
            subtitle: totalStepsLabel ? `总计 ${totalStepsLabel}` : '无记录',
            metric: avgSteps !== null ? formatInt(avgSteps) : '—',
            tooltip:
                avgSteps !== null
                    ? `日均 ${formatInt(avgSteps)} 步，累计 ${formatInt(totalSteps)} 步（${stepDays.length} 天）`
                    : '本月没有步数记录',
            thumbVariant: 'soft',
            color: '#2563eb',
            icon: 'footprints'
        },
        {
            title: '单日最高',
            subtitle: bestStepsDay ? formatMonthDay(bestStepsDay.id) : '无记录',
            metric: bestStepsDay ? `${formatInt(bestStepsDay.steps as number)} 步` : '—',
            tooltip: bestStepsDay ? `${bestStepsDay.id} 走了 ${formatInt(bestStepsDay.steps as number)} 步` : '本月没有步数记录',
            thumbVariant: 'soft',
            color: '#d97706',
            icon: 'trophy'
        },
        {
            title: '月末体重',
            subtitle: weightDays.length > 0 ? `记录 ${weightDays.length} 次` : '无记录',
            metric: latestWeight !== null ? `${formatDecimal(latestWeight)} kg` : '—',
            tooltip: latestWeightDay
                ? `${latestWeightDay.id} 体重 ${formatDecimal(latestWeight as number)} kg（本月共记录 ${weightDays.length} 次）`
                : '本月没有体重记录',
            thumbVariant: 'soft',
            color: '#ec4899',
            icon: 'scale'
        }
    ];

    const line1: MonthTextSegment[] = [
        { text: meta.label, nowrap: true },
        { text: '记录健康 ' },
        { text: `${activeDays} 天`, bold: true }
    ];
    if (avgSleepHours !== null) {
        line1.push(
            { text: '，' },
            { text: '日均睡眠 ', nowrap: true },
            { text: `${avgSleepHours.toFixed(1)}h`, bold: true, nowrap: true }
        );
        if (avgSleepScore !== null) line1.push({ text: `（均分 ${avgSleepScore}）` });
    }
    if (totalStepsLabel) {
        line1.push({ text: avgSleepHours !== null ? '、' : '，' }, { text: `总计 ${totalStepsLabel}`, bold: true, nowrap: true });
    }
    line1.push({ text: '；' });

    const line2Parts: MonthTextSegment[][] = [];
    if (avgRhr !== null) {
        line2Parts.push([
            { text: '静息心率均值 ', nowrap: true },
            { text: `${avgRhr} bpm`, bold: true, nowrap: true }
        ]);
    }
    if (bestSleepDay && bestSleepDay.sleepSecs) {
        line2Parts.push([
            { text: '睡得最饱 ', nowrap: true },
            {
                text: `${formatMonthDay(bestSleepDay.id)}（${(bestSleepDay.sleepSecs / 3600).toFixed(1)}h）`,
                bold: true,
                nowrap: true
            }
        ]);
    }
    if (bestStepsDay && bestStepsDay.steps) {
        line2Parts.push([
            { text: '走得最多 ', nowrap: true },
            { text: `${formatMonthDay(bestStepsDay.id)}（${formatInt(bestStepsDay.steps)} 步）`, bold: true, nowrap: true }
        ]);
    }
    if (line2Parts.length === 0 && latestWeight !== null && latestWeightDay) {
        line2Parts.push([
            { text: '月末体重 ', nowrap: true },
            { text: `${formatMonthDay(latestWeightDay.id)}（${formatDecimal(latestWeight)} kg）`, bold: true, nowrap: true }
        ]);
    }

    const line2: MonthTextSegment[] = [];
    line2Parts.forEach((part, index) => {
        if (index > 0) line2.push({ text: '，' });
        line2.push(...part);
    });
    line2.push({ text: '。' });

    const details: MonthDetailItem[] = inMonth.map((day) => {
        const sleepText =
            day.sleepSecs && day.sleepSecs > 0
                ? `睡眠 ${(day.sleepSecs / 3600).toFixed(1)}h${day.sleepScore ? `（${Math.round(day.sleepScore)} 分）` : ''}`
                : day.restingHR
                  ? `静息心率 ${Math.round(day.restingHR)} bpm`
                  : day.weight
                    ? `体重 ${formatDecimal(day.weight)} kg`
                    : '日常记录';
        const subParts: string[] = [];
        if (day.sleepSecs && day.restingHR) subParts.push(`静息 ${Math.round(day.restingHR)} bpm`);
        if (day.hrv) subParts.push(`HRV ${Math.round(day.hrv)} ms`);
        if (day.weight) subParts.push(`体重 ${formatDecimal(day.weight)} kg`);
        return {
            color: sleepTierColor(day.sleepSecs),
            title: `${formatMonthDay(day.id)} · ${sleepText}`,
            subtitle: subParts.join(' · ') || '体征快照',
            value: day.steps !== null ? `${formatInt(day.steps)} 步` : '—'
        };
    });

    return {
        kind: 'health-month',
        category: 'health',
        month,
        ...meta,
        accent: HEALTH_ACCENT,
        ariaLabel: `${meta.label}健康月度总结`,
        footTitle: `基于 ${meta.label}健康记录生成的月度汇总（月末 23:00）`,
        leadLines: [line1, line2],
        ratioAriaLabel,
        ratioTitle,
        ratio,
        cells,
        toggleAriaLabel: `查看 ${meta.label}全部 ${activeDays} 天健康记录`,
        togglePrefix: '查看全部 ',
        toggleBold: String(activeDays),
        toggleSuffix: ' 天健康记录',
        detailTitle: `${meta.label}健康记录`,
        detailMeta: [
            `共 ${activeDays} 天`,
            avgSleepHours !== null ? `均睡 ${avgSleepHours.toFixed(1)}h` : '',
            totalStepsLabel ?? ''
        ]
            .filter(Boolean)
            .join(' · '),
        details,
        stats: {
            activeDays,
            avgSleepHours,
            avgSleepScore,
            goodSleep,
            fairSleep,
            poorSleep,
            avgRhr,
            minRhr,
            avgHrv,
            maxHrv,
            totalSteps,
            avgSteps,
            latestWeight
        }
    };
}

export function healthMonthlySummaries(days: HealthDay[], now: number = Date.now()): TimelineMonthSummary[] {
    return groupByMonth(days.filter(hasDailyHealth), (day) => day.id.slice(0, 7))
        .filter(([month]) => monthEndPublishTime(month) <= now)
        .map(([month, list]) => summarizeHealthMonth(month, list))
        .filter((summary): summary is TimelineMonthSummary => summary !== null)
        .sort((a, b) => b.month.localeCompare(a.month));
}
