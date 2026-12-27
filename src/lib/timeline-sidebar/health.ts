import type { TimelineEntry } from '../../api/stores/timeline-store';
import { clamp } from '../utils/format';
import { cnDateKey } from '../utils/help';
import type {
    HealthExtreme,
    HealthFormStatus,
    HealthRatingShare,
    HealthSidebarModel,
    HealthStripDay,
    HealthVitalPoint,
    HealthVitalTab,
    SidebarBuildOptions
} from '../timeline-sidebar-types';
import { avgOf, DAY_MS, formatSleepHours } from './shared';

function buildVitalTab(params: {
    key: HealthVitalTab['key'];
    label: string;
    records: Array<{ fullDate: string; value: number }>;
    recent30Avg: number | null;
    allAvg: number | null;
    formatShort: (v: number) => string;
    formatDetail?: (v: number) => string;
    formatDelta?: (latest: number, ref: number) => { label: string; tone: 'good' | 'warn' | 'neutral' } | undefined;
    refValue?: number | null;
    refLabel?: string;
    width?: number;
    height?: number;
}): HealthVitalTab | undefined {
    const { records } = params;
    if (records.length < 2) return undefined;

    const width = params.width ?? 200;
    const height = params.height ?? 64;
    const padX = 6;
    const padTop = 8;
    const padBottom = 8;
    const innerW = width - padX * 2;
    const innerH = height - padTop - padBottom;

    const rawValues = records.map((r) => r.value);
    let min = Math.min(...rawValues);
    let max = Math.max(...rawValues);
    if (typeof params.refValue === 'number' && Number.isFinite(params.refValue)) {
        min = Math.min(min, params.refValue);
        max = Math.max(max, params.refValue);
    }
    const span = max - min || 1;
    const toY = (v: number) => Number((padTop + (1 - (v - min) / span) * innerH).toFixed(1));

    const fmtDetail = params.formatDetail ?? params.formatShort;
    const points: HealthVitalPoint[] = records.map((rec, index) => {
        const x = Number((padX + (index / (records.length - 1)) * innerW).toFixed(1));
        const y = toY(rec.value);
        return {
            date: rec.fullDate.slice(5).replace('-', '.'),
            fullDate: rec.fullDate,
            value: rec.value,
            formatted: fmtDetail(rec.value),
            x,
            y
        };
    });

    // 平滑三次贝塞尔曲线（防越界钳制）
    const tension = 0.2;
    const cmds: string[] = [`M${points[0].x} ${points[0].y}`];
    for (let i = 0; i < points.length - 1; i += 1) {
        const p0 = points[Math.max(0, i - 1)];
        const p1 = points[i];
        const p2 = points[i + 1];
        const p3 = points[Math.min(points.length - 1, i + 2)];
        const cp1x = Number((p1.x + (p2.x - p0.x) * tension).toFixed(1));
        const cp1y = Number(clamp(p1.y + (p2.y - p0.y) * tension, padTop - 2, height - padBottom + 2).toFixed(1));
        const cp2x = Number((p2.x - (p3.x - p1.x) * tension).toFixed(1));
        const cp2y = Number(clamp(p2.y - (p3.y - p1.y) * tension, padTop - 2, height - padBottom + 2).toFixed(1));
        cmds.push(`C${cp1x} ${cp1y} ${cp2x} ${cp2y} ${p2.x} ${p2.y}`);
    }
    const path = cmds.join(' ');
    const first = points[0];
    const last = points[points.length - 1];
    const areaPath = `${path} L${last.x} ${height} L${first.x} ${height} Z`;

    const latestRec = records[records.length - 1];
    const delta =
        params.formatDelta && params.recent30Avg !== null ? params.formatDelta(latestRec.value, params.recent30Avg) : undefined;

    return {
        key: params.key,
        label: params.label,
        latest: params.formatShort(latestRec.value),
        latestDate: latestRec.fullDate.slice(5).replace('-', '.'),
        deltaLabel: delta?.label,
        deltaTone: delta?.tone,
        recent30Label: params.recent30Avg !== null ? params.formatShort(params.recent30Avg) : '—',
        allAvgLabel: params.allAvg !== null ? params.formatShort(params.allAvg) : '—',
        refLabel: params.refLabel,
        path,
        areaPath,
        refY: typeof params.refValue === 'number' && Number.isFinite(params.refValue) ? toY(params.refValue) : undefined,
        points
    };
}

export function buildHealthSidebarModel(
    entries: TimelineEntry[],
    options: SidebarBuildOptions,
    now: Date
): HealthSidebarModel {
    const healthEntries = entries.filter((e): e is Extract<TimelineEntry, { kind: 'health' }> => e.kind === 'health');
    const byDate = new Map<string, Extract<TimelineEntry, { kind: 'health' }>>();
    for (const e of healthEntries) byDate.set(e.data.id, e);

    const cutoff30 = now.getTime() - 30 * DAY_MS;
    const recent30 = healthEntries.filter((e) => e.time >= cutoff30);
    const sample30 = recent30.length >= 5 ? recent30 : healthEntries.slice(0, 30);

    let latestRating: HealthSidebarModel['latestRating'];
    const recentScores: number[] = [];
    const ratingMap = new Map<number, { label: string; count: number }>();
    let ratedTotal = 0;

    if (options.healthRatings) {
        healthEntries.forEach((entry, index) => {
            const r = options.healthRatings?.[entry.data.id];
            if (!r) return;
            ratedTotal += 1;
            if (index < 14) {
                if (!latestRating) {
                    latestRating = {
                        title: r.title,
                        score: r.score,
                        level: r.level,
                        date: entry.data.id.slice(5).replace('-', '.'),
                        note: r.note
                    };
                }
                recentScores.push(r.score);
            }
            const bucket = ratingMap.get(r.level);
            if (bucket) bucket.count += 1;
            else ratingMap.set(r.level, { label: r.title, count: 1 });
        });
    }
    const avg14Score = recentScores.length
        ? Math.round(recentScores.reduce((s, n) => s + n, 0) / recentScores.length)
        : undefined;

    const ratingShares: HealthRatingShare[] = [...ratingMap.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([level, b]) => ({
            level,
            label: b.label,
            count: b.count,
            pct: ratedTotal > 0 ? Number(((b.count / ratedTotal) * 100).toFixed(1)) : 0
        }));

    // 近 28 天（4×7）状态色块矩阵：以最新一条记录的日期为终点
    const strip28: HealthStripDay[] = [];
    const anchorMs = healthEntries[0]?.time ?? now.getTime();
    for (let offset = 27; offset >= 0; offset -= 1) {
        const dateStr = cnDateKey(anchorMs - offset * DAY_MS);
        const entry = byDate.get(dateStr);
        const rating = options.healthRatings?.[dateStr];
        const parts: string[] = [dateStr];
        if (rating) parts.push(`${rating.title} ${rating.score}分`);
        if (entry?.data.sleepSecs) parts.push(`睡 ${formatSleepHours(entry.data.sleepSecs)}`);
        if (entry?.data.restingHR) parts.push(`${Math.round(entry.data.restingHR)} bpm`);
        if (entry?.data.steps) parts.push(`${Math.round(entry.data.steps).toLocaleString('en-US')} 步`);
        if (parts.length === 1) parts.push('无记录');
        // 有评分时按 25%–100% 线性映射柱高，让状态起伏一眼可见；无记录置 0 走底桩样式
        const score = rating?.score;
        const barPct =
            typeof score === 'number' && Number.isFinite(score) ? Math.round(25 + 0.75 * clamp(score, 0, 100)) : 0;
        strip28.push({
            date: dateStr,
            shortDate: dateStr.slice(5).replace('-', '.'),
            level: rating?.level ?? 0,
            score,
            barPct,
            title: parts.join(' · ')
        });
    }

    // 4 个体征示波器 Tab（睡眠 / 静息心率 / HRV / 步数）
    const collect14 = (pick: (d: Extract<TimelineEntry, { kind: 'health' }>['data']) => number | null) =>
        healthEntries
            .map((e) => ({ fullDate: e.data.id, value: pick(e.data) }))
            .filter((r): r is { fullDate: string; value: number } => typeof r.value === 'number' && r.value > 0)
            .slice(0, 14)
            .reverse();

    const rSleep = avgOf(sample30.map((e) => e.data.sleepSecs).filter((v): v is number => typeof v === 'number' && v > 0));
    const aSleep = avgOf(healthEntries.map((e) => e.data.sleepSecs).filter((v): v is number => typeof v === 'number' && v > 0));
    const rRhr = avgOf(sample30.map((e) => e.data.restingHR).filter((v): v is number => typeof v === 'number' && v > 0));
    const aRhr = avgOf(healthEntries.map((e) => e.data.restingHR).filter((v): v is number => typeof v === 'number' && v > 0));
    const rHrv = avgOf(sample30.map((e) => e.data.hrv).filter((v): v is number => typeof v === 'number' && v > 0));
    const aHrv = avgOf(healthEntries.map((e) => e.data.hrv).filter((v): v is number => typeof v === 'number' && v > 0));
    const rSteps = avgOf(sample30.map((e) => e.data.steps).filter((v): v is number => typeof v === 'number' && v > 0));
    const aSteps = avgOf(healthEntries.map((e) => e.data.steps).filter((v): v is number => typeof v === 'number' && v > 0));

    const vitalTabs: HealthVitalTab[] = [];

    const sleepTab = buildVitalTab({
        key: 'sleep',
        label: '睡眠',
        records: collect14((d) => d.sleepSecs),
        recent30Avg: rSleep,
        allAvg: aSleep,
        formatShort: formatSleepHours,
        refValue: rSleep,
        refLabel: '30天均值',
        formatDelta: (latest, ref) => {
            const diffMins = Math.round((latest - ref) / 60);
            if (Math.abs(diffMins) < 10) return { label: '持平', tone: 'neutral' };
            const sign = diffMins > 0 ? '+' : '-';
            const abs = Math.abs(diffMins);
            const h = Math.floor(abs / 60);
            const m = abs % 60;
            const txt = h > 0 ? (m > 0 ? `${sign}${h}h${m}m` : `${sign}${h}h`) : `${sign}${m}m`;
            const tone = latest >= 7 * 3600 && latest <= 9.5 * 3600 ? 'good' : latest < 6.5 * 3600 ? 'warn' : 'neutral';
            return { label: txt, tone };
        }
    });
    if (sleepTab) vitalTabs.push(sleepTab);

    const rhrTab = buildVitalTab({
        key: 'rhr',
        label: '心率',
        records: collect14((d) => d.restingHR),
        recent30Avg: rRhr,
        allAvg: aRhr,
        formatShort: (v) => `${Math.round(v)} bpm`,
        refValue: rRhr,
        refLabel: '30天均值',
        formatDelta: (latest, ref) => {
            const diff = Math.round(latest - ref);
            if (diff === 0) return { label: '持平', tone: 'neutral' };
            return {
                label: `${diff > 0 ? '+' : ''}${diff} bpm`,
                tone: diff <= -2 ? 'good' : diff >= 4 ? 'warn' : 'neutral'
            };
        }
    });
    if (rhrTab) vitalTabs.push(rhrTab);

    const hrvTab = buildVitalTab({
        key: 'hrv',
        label: 'HRV',
        records: collect14((d) => d.hrv),
        recent30Avg: rHrv,
        allAvg: aHrv,
        formatShort: (v) => `${Math.round(v)} ms`,
        refValue: rHrv,
        refLabel: '30天均值',
        formatDelta: (latest, ref) => {
            const diff = Math.round(latest - ref);
            if (diff === 0) return { label: '持平', tone: 'neutral' };
            return {
                label: `${diff > 0 ? '+' : ''}${diff} ms`,
                tone: diff >= 3 ? 'good' : diff <= -4 ? 'warn' : 'neutral'
            };
        }
    });
    if (hrvTab) vitalTabs.push(hrvTab);

    const stepsTab = buildVitalTab({
        key: 'steps',
        label: '步数',
        records: collect14((d) => d.steps),
        recent30Avg: rSteps,
        allAvg: aSteps,
        formatShort: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`),
        formatDetail: (v) => `${Math.round(v).toLocaleString('en-US')} 步`,
        refValue: 8000,
        refLabel: '8k 目标线',
        formatDelta: (latest, ref) => {
            const diff = Math.round(latest - ref);
            if (Math.abs(diff) < 300) return { label: '持平', tone: 'neutral' };
            const k = (Math.abs(diff) / 1000).toFixed(1);
            return {
                label: `${diff > 0 ? '+' : '-'}${k}k`,
                tone: latest >= 8000 ? 'good' : latest < 4000 ? 'warn' : 'neutral'
            };
        }
    });
    if (stepsTab) vitalTabs.push(stepsTab);

    // 体能与恢复平衡仪（CTL / ATL / TSB）
    let form: HealthFormStatus | undefined;
    const latestFormEntry = healthEntries.find(
        (e) => typeof e.data.ctl === 'number' && typeof e.data.atl === 'number' && (e.data.ctl > 0 || e.data.atl > 0)
    );
    if (latestFormEntry && latestFormEntry.data.ctl !== null && latestFormEntry.data.atl !== null) {
        const ctl = Number(latestFormEntry.data.ctl.toFixed(1));
        const atl = Number(latestFormEntry.data.atl.toFixed(1));
        const tsb = Number((ctl - atl).toFixed(1));
        const tsbLabel = `${tsb > 0 ? '+' : ''}${tsb.toFixed(1)}`;
        const [status, tone]: [string, HealthFormStatus['tone']] =
            tsb > 5
                ? ['恢复充沛', 'fresh']
                : tsb >= -10
                  ? ['状态平衡', 'optimal']
                  : tsb >= -25
                    ? ['训练累积', 'load']
                    : ['疲劳偏高', 'fatigue'];
        const scaleMin = -35;
        const scaleMax = 25;
        const span = scaleMax - scaleMin;
        form = {
            ctl,
            atl,
            tsb,
            tsbLabel,
            status,
            tone,
            markerPct: Number((clamp((tsb - scaleMin) / span, 0, 1) * 100).toFixed(1)),
            zeroPct: Number((((0 - scaleMin) / span) * 100).toFixed(1)),
            date: latestFormEntry.data.id.slice(5).replace('-', '.')
        };
    }

    // 身体极值（2×2）
    let bestSleep: Extract<TimelineEntry, { kind: 'health' }> | null = null;
    let lowestRhr: Extract<TimelineEntry, { kind: 'health' }> | null = null;
    let bestHrv: Extract<TimelineEntry, { kind: 'health' }> | null = null;
    let maxSteps: Extract<TimelineEntry, { kind: 'health' }> | null = null;

    for (const item of healthEntries) {
        const d = item.data;
        if (typeof d.sleepSecs === 'number' && d.sleepSecs > 0 && (!bestSleep || d.sleepSecs > (bestSleep.data.sleepSecs ?? 0))) {
            bestSleep = item;
        }
        if (typeof d.restingHR === 'number' && d.restingHR > 0 && (!lowestRhr || d.restingHR < (lowestRhr.data.restingHR ?? Infinity))) {
            lowestRhr = item;
        }
        if (typeof d.hrv === 'number' && d.hrv > 0 && (!bestHrv || d.hrv > (bestHrv.data.hrv ?? 0))) {
            bestHrv = item;
        }
        if (typeof d.steps === 'number' && d.steps > 0 && (!maxSteps || d.steps > (maxSteps.data.steps ?? 0))) {
            maxSteps = item;
        }
    }

    const extremes: HealthExtreme[] = [];
    if (bestSleep?.data.sleepSecs) {
        extremes.push({ label: '最长一觉', value: formatSleepHours(bestSleep.data.sleepSecs), date: bestSleep.data.id });
    }
    if (lowestRhr?.data.restingHR) {
        extremes.push({ label: '最低静息', value: `${Math.round(lowestRhr.data.restingHR)} bpm`, date: lowestRhr.data.id });
    }
    if (bestHrv?.data.hrv) {
        extremes.push({ label: '最高 HRV', value: `${Math.round(bestHrv.data.hrv)} ms`, date: bestHrv.data.id });
    }
    if (maxSteps?.data.steps) {
        extremes.push({ label: '暴走纪录', value: `${Math.round(maxSteps.data.steps).toLocaleString('en-US')} 步`, date: maxSteps.data.id });
    }

    return {
        kind: 'health',
        totalDays: healthEntries.length,
        latestRating,
        avg14Score,
        strip28,
        ratingShares,
        vitalTabs,
        form,
        extremes
    };
}
