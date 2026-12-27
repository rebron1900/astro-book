import type { TimelineEntry } from '../../api/stores/timeline-store';
import { pad2 } from '../utils/format';
import { cnDateKey, cnDateParts } from '../utils/help';
import type { StravaMonthBar, StravaSidebarModel } from '../timeline-sidebar-types';
import { buildRecentMonthKeys, formatHoursShort, formatYearSpan } from './shared';

const SPORT_LABELS: Record<string, string> = {
    Run: '跑步',
    TrailRun: '越野跑',
    Walk: '步行',
    Hike: '徒步',
    Ride: '骑行',
    VirtualRide: '室内骑行',
    MountainBikeRide: '山地骑行',
    EBikeRide: '电助力骑行',
    StairStepper: '爬楼',
    RockClimbing: '攀岩',
    Swim: '游泳',
    WeightTraining: '力量',
    Workout: '训练',
    Yoga: '瑜伽',
    Elliptical: '椭圆机',
    Rowing: '划船',
    Badminton: '羽毛球',
    TableTennis: '乒乓球',
    Crossfit: '综合体能',
    HighIntensityIntervalTraining: 'HIIT'
};

export function buildStravaSidebarModel(entries: TimelineEntry[], now: Date): StravaSidebarModel {
    const acts = entries.filter((e): e is Extract<TimelineEntry, { kind: 'strava' }> => e.kind === 'strava');
    const totalKmRaw = acts.reduce((sum, e) => sum + (Number(e.data.distance) || 0), 0) / 1000;
    const totalSecs = acts.reduce((sum, e) => sum + (Number(e.data.moving_time) || 0), 0);
    const totalElevM = Math.round(acts.reduce((sum, e) => sum + (Number(e.data.elevation_gain) || 0), 0));

    const monthKeys = buildRecentMonthKeys(now, 12);
    const kmByMonth = new Map<string, number>(monthKeys.map((k) => [k, 0]));
    const countByMonth = new Map<string, number>(monthKeys.map((k) => [k, 0]));
    const allMonthKm = new Map<string, number>();

    let maxDist: Extract<TimelineEntry, { kind: 'strava' }> | null = null;
    let maxTime: Extract<TimelineEntry, { kind: 'strava' }> | null = null;
    let maxElev: Extract<TimelineEntry, { kind: 'strava' }> | null = null;

    for (const item of acts) {
        const p = cnDateParts(item.time);
        const key = `${p.year}-${pad2(p.month)}`;
        const km = (Number(item.data.distance) || 0) / 1000;
        if (kmByMonth.has(key)) {
            kmByMonth.set(key, (kmByMonth.get(key) ?? 0) + km);
            countByMonth.set(key, (countByMonth.get(key) ?? 0) + 1);
        }
        allMonthKm.set(key, (allMonthKm.get(key) ?? 0) + km);

        if (!maxDist || (Number(item.data.distance) || 0) > (Number(maxDist.data.distance) || 0)) maxDist = item;
        if (!maxTime || (Number(item.data.moving_time) || 0) > (Number(maxTime.data.moving_time) || 0)) maxTime = item;
        if (!maxElev || (Number(item.data.elevation_gain) || 0) > (Number(maxElev.data.elevation_gain) || 0)) maxElev = item;
    }

    const maxKm = Math.max(...kmByMonth.values(), 1);
    const maxCount = Math.max(...countByMonth.values(), 1);
    const monthBars: StravaMonthBar[] = monthKeys.map((key, idx) => {
        const km = kmByMonth.get(key) ?? 0;
        const count = countByMonth.get(key) ?? 0;
        const monthNum = Number(key.slice(5));
        return {
            label: idx % 3 === 0 || idx === 11 ? `${monthNum}月` : '',
            km: Number(km.toFixed(1)),
            kmPct: km > 0 ? Math.max(8, Math.round((km / maxKm) * 100)) : 0,
            count,
            countPct: count > 0 ? Math.max(8, Math.round((count / maxCount) * 100)) : 0,
            title: `${key} · ${km.toFixed(1)} km · ${count} 次`
        };
    });

    let bestMonth: { key: string; km: number } | null = null;
    for (const [key, km] of allMonthKm.entries()) {
        if (!bestMonth || km > bestMonth.km) bestMonth = { key, km };
    }

    const records: StravaSidebarModel['records'] = [];
    if (maxDist && (Number(maxDist.data.distance) || 0) > 0) {
        records.push({
            label: '单次最远',
            value: `${((Number(maxDist.data.distance) || 0) / 1000).toFixed(1)} km`,
            note: cnDateKey(maxDist.time)
        });
    }
    if (maxTime && (Number(maxTime.data.moving_time) || 0) > 0) {
        records.push({
            label: '单次最长',
            value: formatHoursShort(Number(maxTime.data.moving_time) || 0),
            note: cnDateKey(maxTime.time)
        });
    }
    if (maxElev && (Number(maxElev.data.elevation_gain) || 0) > 0) {
        records.push({
            label: '最大爬升',
            value: `${Math.round(Number(maxElev.data.elevation_gain) || 0)} m`,
            note: cnDateKey(maxElev.time)
        });
    }
    if (bestMonth && bestMonth.km > 0) {
        records.push({
            label: '最高月里程',
            value: `${bestMonth.km.toFixed(1)} km`,
            note: bestMonth.key
        });
    }

    const byType = new Map<string, number>();
    for (const item of acts) {
        const label = SPORT_LABELS[item.data.type] ?? item.data.type ?? '其他';
        byType.set(label, (byType.get(label) ?? 0) + 1);
    }
    const sortedSports = [...byType.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const maxSportCount = sortedSports[0]?.[1] ?? 1;
    const sports = sortedSports.map(([label, count]) => ({
        label,
        count,
        pct: Math.max(6, Math.round((count / maxSportCount) * 100))
    }));

    const recentActs = acts.slice(0, 4).map((item) => {
        const km = (Number(item.data.distance) || 0) / 1000;
        const dur = formatHoursShort(Number(item.data.moving_time) || 0);
        return {
            name: item.data.name || SPORT_LABELS[item.data.type] || '运动',
            meta: km >= 0.1 ? `${km.toFixed(1)} km · ${dur}` : dur,
            date: cnDateKey(item.time).slice(5)
        };
    });

    return {
        kind: 'strava',
        totalKm: totalKmRaw >= 100 ? Math.round(totalKmRaw).toLocaleString('en-US') : totalKmRaw.toFixed(1),
        totalCount: acts.length,
        totalHours: formatHoursShort(totalSecs),
        totalElevM,
        yearSpan: formatYearSpan(acts),
        monthBars,
        records,
        sports,
        recentActs
    };
}
