/**
 * 运动（intervals.icu）数据与时间解析。
 */
import type { Activity } from '../../lib/activity-types';

import activitiesJson from '../../data/activities.json';

export const stravaActivities = activitiesJson as unknown as Activity[];

/**
 * 运动开始时间：优先用上游带时区的 UTC 字段 `start_date`。
 * `start_date_local` 是不带时区的墙上时间，直接 `new Date()` 会按运行环境时区解析；
 * CI runner 是 UTC，晚上的活动会被解析成「未来」，被时间线的未来护栏丢弃。
 * 缺 `start_date` 时才回退到本地时间，并明确按北京时间（+08:00）解释。
 */
export function stravaStartTime(activity: Pick<Activity, 'start_date' | 'start_date_local'>): number {
    const utc = activity.start_date?.trim();
    if (utc) {
        const parsed = Date.parse(utc);
        if (Number.isFinite(parsed)) return parsed;
    }
    const local = activity.start_date_local?.trim().replace(' ', 'T');
    if (!local) return NaN;
    const zoned = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(local) ? local : `${local}+08:00`;
    return Date.parse(zoned);
}
