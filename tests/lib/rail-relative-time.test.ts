import { describe, expect, it } from 'vitest';
import { cnDayIndex, formatRailRelativeTime, parseRailDatetime } from '../../src/lib/rail-relative-time';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** 北京时间 YYYY-MM-DD HH:mm 对应的 epoch ms。 */
function cnAt(date: string, hhmm = '00:00'): number {
    return Date.parse(`${date}T${hhmm}:00+08:00`);
}

describe('左栏 rail-time 口语相对时间（带具体时刻）', () => {
    const now = cnAt('2026-12-30', '12:00');

    it('刚刚：0 秒、59.999 秒、未来偏移（含时钟误差与未来数天）均为刚刚', () => {
        expect(formatRailRelativeTime({ time: now, dateOnly: false }, now)).toBe('刚刚');
        expect(formatRailRelativeTime({ time: now - (MIN - 1), dateOnly: false }, now)).toBe('刚刚');
        expect(formatRailRelativeTime({ time: now + 30_000, dateOnly: false }, now)).toBe('刚刚');
        expect(formatRailRelativeTime({ time: now + 3 * DAY, dateOnly: false }, now)).toBe('刚刚');
    });

    it('N分前：1 分钟到 59 分 59 秒，边界不提前进位', () => {
        expect(formatRailRelativeTime({ time: now - MIN, dateOnly: false }, now)).toBe('1分前');
        expect(formatRailRelativeTime({ time: now - 59 * MIN, dateOnly: false }, now)).toBe('59分前');
        expect(formatRailRelativeTime({ time: now - (HOUR - 1), dateOnly: false }, now)).toBe('59分前');
    });

    it('N小时前：1 小时到 23 小时 59 分，满 24 小时进入自然日档位', () => {
        expect(formatRailRelativeTime({ time: now - HOUR, dateOnly: false }, now)).toBe('1小时前');
        expect(formatRailRelativeTime({ time: now - 23 * HOUR, dateOnly: false }, now)).toBe('23小时前');
        expect(formatRailRelativeTime({ time: now - (DAY - 1), dateOnly: false }, now)).toBe('23小时前');
        expect(formatRailRelativeTime({ time: now - DAY, dateOnly: false }, now)).toBe('昨天');
    });

    it('北京自然日跨午夜边界：不足 24h 仍按小时，满 24h 后按 dayDiff 判定昨天/前天', () => {
        // now = 2026-12-30 00:05（北京），条目 = 2026-12-29 23:55 → 仅差 10 分钟
        const midnightNow = cnAt('2026-12-30', '00:05');
        expect(formatRailRelativeTime({ time: cnAt('2026-12-29', '23:55'), dateOnly: false }, midnightNow)).toBe('10分前');
        // 条目 = 2026-12-28 23:50 → 相差 24h15m，且北京自然日差为 2 → 前天
        expect(formatRailRelativeTime({ time: cnAt('2026-12-28', '23:50'), dateOnly: false }, midnightNow)).toBe('前天');
        // 条目 = 2026-12-29 00:20，now = 2026-12-30 01:00 → 相差 24h40m，北京自然日差 1 → 昨天
        expect(formatRailRelativeTime({ time: cnAt('2026-12-29', '00:20'), dateOnly: false }, cnAt('2026-12-30', '01:00'))).toBe('昨天');
    });

    it('周 / 月 / 年档位边界与向下取整', () => {
        const atDayDiff = (dayDiff: number) => formatRailRelativeTime({ time: now - dayDiff * DAY, dateOnly: false }, now);
        expect(atDayDiff(2)).toBe('前天');
        expect(atDayDiff(3)).toBe('3天前');
        expect(atDayDiff(6)).toBe('6天前');
        expect(atDayDiff(7)).toBe('上周');
        expect(atDayDiff(13)).toBe('上周');
        expect(atDayDiff(14)).toBe('2周前');
        expect(atDayDiff(20)).toBe('2周前');
        expect(atDayDiff(21)).toBe('3周前');
        expect(atDayDiff(28)).toBe('4周前');
        expect(atDayDiff(29)).toBe('4周前');
        expect(atDayDiff(30)).toBe('上月');
        expect(atDayDiff(59)).toBe('上月');
        expect(atDayDiff(60)).toBe('2个月前');
        expect(atDayDiff(330)).toBe('11个月前');
        expect(atDayDiff(364)).toBe(`${Math.floor(364 / 30)}个月前`);
        expect(atDayDiff(365)).toBe('去年');
        expect(atDayDiff(729)).toBe('去年');
        expect(atDayDiff(730)).toBe('2年前');
        expect(atDayDiff(3650)).toBe('10年前');
        expect(atDayDiff(4380)).toBe('12年前');
    });
});

describe('左栏 rail-time 口语相对时间（纯日期）', () => {
    const now = cnAt('2026-12-30', '09:30');

    it('当天与“未来日期”显示今天，绝不伪造刚刚/分钟/小时', () => {
        expect(formatRailRelativeTime({ time: cnAt('2026-12-30', '00:00'), dateOnly: true }, now)).toBe('今天');
        expect(formatRailRelativeTime({ time: cnAt('2026-12-30', '23:59'), dateOnly: true }, now)).toBe('今天');
        expect(formatRailRelativeTime({ time: cnAt('2026-12-31', '00:00'), dateOnly: true }, now)).toBe('今天');
    });

    it('历史纯日期与其余自然日档位一致', () => {
        expect(formatRailRelativeTime({ time: cnAt('2026-12-29', '00:00'), dateOnly: true }, now)).toBe('昨天');
        expect(formatRailRelativeTime({ time: cnAt('2026-12-28', '00:00'), dateOnly: true }, now)).toBe('前天');
        expect(formatRailRelativeTime({ time: cnAt('2026-12-27', '00:00'), dateOnly: true }, now)).toBe('3天前');
        expect(formatRailRelativeTime({ time: cnAt('2026-12-23', '00:00'), dateOnly: true }, now)).toBe('上周');
        expect(formatRailRelativeTime({ time: cnAt('2026-11-30', '00:00'), dateOnly: true }, now)).toBe('上月');
        expect(formatRailRelativeTime({ time: cnAt('2026-10-01', '00:00'), dateOnly: true }, now)).toBe(`${Math.floor(90 / 30)}个月前`);
        expect(formatRailRelativeTime({ time: cnAt('2025-12-01', '00:00'), dateOnly: true }, now)).toBe('去年');
        expect(formatRailRelativeTime({ time: cnAt('2024-12-01', '00:00'), dateOnly: true }, now)).toBe('2年前');
    });

    it('UTC 与北京日期不一致时以北京自然日为准', () => {
        // UTC 还是 2026-12-29 16:30，北京已是 2026-12-30 00:30 → 纯日期 12-29 应显示昨天
        const utcLate = Date.parse('2026-12-29T16:30:00Z');
        expect(formatRailRelativeTime({ time: cnAt('2026-12-29'), dateOnly: true }, utcLate)).toBe('昨天');
        expect(cnDayIndex(utcLate)).toBe(cnDayIndex(cnAt('2026-12-30')));
    });

    it('非法输入返回空串以便保留 SSR 兜底', () => {
        expect(formatRailRelativeTime({ time: Number.NaN, dateOnly: false }, now)).toBe('');
    });
});

describe('parseRailDatetime', () => {
    it('YYYY-MM-DD 解析为纯日期，ISO 解析为具体时刻，非法值为 null', () => {
        expect(parseRailDatetime('2026-12-29')).toEqual({ time: cnAt('2026-12-29', '00:00'), dateOnly: true });
        expect(parseRailDatetime('2026-12-30T02:00:00.000Z')).toEqual({ time: cnAt('2026-12-30', '10:00'), dateOnly: false });
        expect(parseRailDatetime('not-a-date')).toBeNull();
        expect(parseRailDatetime(null)).toBeNull();
    });
});
