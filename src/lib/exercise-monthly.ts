/**
 * 月度运动汇总：每月 1 号（北京时间）生成上一自然月的汇总数据。
 *
 * 数据源：activity-records.json（ExerciseRecord，已剔除轨迹，见 lib/activity-records.ts）。
 * 仅对「已结束的完整月份」生成：次月 1 日 00:00（北京时间）之前不生成当月汇总；
 * 0 次运动的空月直接跳过。时间线用 kind: 'strava-month' 承载，不计入单次运动计数。
 */
import type { ExerciseRecord, SportKey } from './exercise';
import { SPORT_META, SPORT_ORDER } from './exercise';

export interface MonthlySportSummary {
    key: SportKey;
    label: string;
    color: string;
    count: number;
    /** 米 */
    distance: number;
    /** 秒 */
    seconds: number;
    /** 米 */
    elevation: number;
}

export interface ExerciseMonthSummary {
    /** 被汇总的月份 YYYY-MM */
    month: string;
    year: number;
    monthNumber: number;
    /** 2026 年 11 月 */
    label: string;
    /** 汇总卡出现日期：次月 1 日 YYYY-MM-01 */
    publishDate: string;
    /** 汇总卡出现时刻：次月 1 日 00:00（北京时间）的 epoch 毫秒 */
    publishedAt: number;
    count: number;
    activeDays: number;
    /** 总距离（米） */
    distance: number;
    /** 总时长（秒） */
    seconds: number;
    /** 累计爬升（米） */
    elevation: number;
    maxElevation: number;
    /** 有心率记录的均值（bpm，四舍五入），无记录为 null */
    avgHr: number | null;
    /** 有有效心率记录的条数 */
    hrCount: number;
    /** 按运动类型聚合，按时长降序（时长相同按次数、距离） */
    sports: MonthlySportSummary[];
    /** 卡片 3 格展示用：前 3 种；超过 3 种时把其余合并成「其他」 */
    gridSports: MonthlySportSummary[];
    /** 当月最长一次：优先距离最大，全部无距离时取时长最长 */
    longest: ExerciseRecord | null;
    /** 当月全部记录，按日期时间倒序 */
    records: ExerciseRecord[];
}

function pad2(value: number): string {
    return String(value).padStart(2, '0');
}

/** 次月 1 日 00:00（北京时间）的 epoch 毫秒 */
export function nextMonthStartTime(month: string): number {
    const [year, monthNumber] = month.split('-').map(Number);
    const nextYear = monthNumber === 12 ? year + 1 : year;
    const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1;
    return new Date(`${nextYear}-${pad2(nextMonth)}-01T00:00:00+08:00`).getTime();
}

export function nextMonthDate(month: string): string {
    const [year, monthNumber] = month.split('-').map(Number);
    const nextYear = monthNumber === 12 ? year + 1 : year;
    const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1;
    return `${nextYear}-${pad2(nextMonth)}-01`;
}

function sportOrderIndex(key: SportKey): number {
    const index = SPORT_ORDER.indexOf(key);
    return index < 0 ? SPORT_ORDER.length : index;
}

function emptySport(key: SportKey): MonthlySportSummary {
    const meta = SPORT_META[key] ?? SPORT_META.other;
    return { key, label: meta.label, color: meta.color, count: 0, distance: 0, seconds: 0, elevation: 0 };
}

/** 聚合一个月的记录；空月返回 null。 */
export function summarizeExerciseMonth(month: string, records: ExerciseRecord[]): ExerciseMonthSummary | null {
    const inMonth = records.filter((record) => record.month === month);
    if (inMonth.length === 0) return null;

    const [year, monthNumber] = month.split('-').map(Number);
    const sortedRecords = [...inMonth].sort((a, b) =>
        a.date === b.date ? b.time.localeCompare(a.time) : b.date.localeCompare(a.date)
    );

    const sports = new Map<SportKey, MonthlySportSummary>();
    const days = new Set<string>();
    let distance = 0;
    let seconds = 0;
    let elevation = 0;
    let maxElevation = 0;
    let hrSum = 0;
    let hrCount = 0;
    let longest: ExerciseRecord | null = null;

    for (const record of sortedRecords) {
        days.add(record.date);
        distance += record.distance;
        seconds += record.seconds;
        elevation += record.elevation;
        maxElevation = Math.max(maxElevation, record.elevation);

        const sport = sports.get(record.sport) ?? emptySport(record.sport);
        sport.count += 1;
        sport.distance += record.distance;
        sport.seconds += record.seconds;
        sport.elevation += record.elevation;
        sports.set(record.sport, sport);

        if (typeof record.hr === 'number' && Number.isFinite(record.hr) && record.hr > 0) {
            hrSum += record.hr;
            hrCount += 1;
        }

        if (!longest) {
            longest = record;
            continue;
        }
        const distA = record.distance;
        const distB = longest.distance;
        if (distA > distB) longest = record;
        else if (distA === distB && distA === 0 && record.seconds > longest.seconds) longest = record;
        else if (distA === distB && distA > 0 && record.seconds > longest.seconds) longest = record;
    }

    const sortedSports = [...sports.values()].sort(
        (a, b) =>
            b.seconds - a.seconds ||
            b.count - a.count ||
            b.distance - a.distance ||
            sportOrderIndex(a.key) - sportOrderIndex(b.key)
    );

    const gridSports: MonthlySportSummary[] = [];
    for (const sport of sortedSports.slice(0, 3)) gridSports.push({ ...sport });
    const rest = sortedSports.slice(3);
    if (rest.length > 0) {
        gridSports.push({
            key: 'other',
            label: '其他',
            color: SPORT_META.other.color,
            count: rest.reduce((sum, item) => sum + item.count, 0),
            distance: rest.reduce((sum, item) => sum + item.distance, 0),
            seconds: rest.reduce((sum, item) => sum + item.seconds, 0),
            elevation: rest.reduce((sum, item) => sum + item.elevation, 0)
        });
    }

    return {
        month,
        year,
        monthNumber,
        label: `${year} 年 ${monthNumber} 月`,
        publishDate: nextMonthDate(month),
        publishedAt: nextMonthStartTime(month),
        count: sortedRecords.length,
        activeDays: days.size,
        distance,
        seconds,
        elevation,
        maxElevation,
        avgHr: hrCount > 0 ? Math.round(hrSum / hrCount) : null,
        hrCount,
        sports: sortedSports,
        gridSports,
        longest,
        records: sortedRecords
    };
}

/**
 * 生成所有已结束且有记录月份的汇总，按月倒序。
 * 判定：次月 1 日 00:00（北京时间）<= now 才算已结束。
 */
export function monthlySummaries(records: ExerciseRecord[], now: number = Date.now()): ExerciseMonthSummary[] {
    const byMonth = new Map<string, ExerciseRecord[]>();
    for (const record of records) {
        const list = byMonth.get(record.month) ?? [];
        list.push(record);
        byMonth.set(record.month, list);
    }
    return [...byMonth.entries()]
        .filter(([month]) => nextMonthStartTime(month) <= now)
        .map(([month, list]) => summarizeExerciseMonth(month, list))
        .filter((summary): summary is ExerciseMonthSummary => summary !== null)
        .sort((a, b) => b.month.localeCompare(a.month));
}

/** 秒 → 「4 小时 54 分」/「55 分钟」 */
export function formatMonthDuration(seconds: number): string {
    const totalMinutes = Math.max(0, Math.round((Number(seconds) || 0) / 60));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours > 0 && minutes > 0) return `${hours} 小时 ${minutes} 分`;
    if (hours > 0) return `${hours} 小时`;
    return `${minutes} 分钟`;
}

/** 秒 → 「1h25m」/「34 min」 */
export function formatMonthDurationShort(seconds: number): string {
    const totalMinutes = Math.max(0, Math.round((Number(seconds) || 0) / 60));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours > 0) return `${hours}h${pad2(minutes)}m`;
    return `${minutes} min`;
}

/** 米 → 「49.6 km」/「0.8 km」/「0 km」 */
export function formatMonthDistance(meters: number): string {
    const km = Math.max(0, Number(meters) || 0) / 1000;
    if (km <= 0) return '0 km';
    if (km < 0.1) return `${km.toFixed(2)} km`;
    return `${km.toFixed(1)} km`;
}

/** 列表项右侧数值：有距离显示 km，否则显示分钟 */
export function formatRecordValue(record: Pick<ExerciseRecord, 'distance' | 'seconds'>): string {
    if (record.distance > 0) return `${(record.distance / 1000).toFixed(1)} km`;
    return `${Math.max(1, Math.round((record.seconds || 0) / 60))} min`;
}

/** MM/DD */
export function formatMonthDay(date: string): string {
    const [, month, day] = date.slice(0, 10).split('-');
    return `${month}/${day}`;
}
