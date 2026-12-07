/**
 * 阅读 / 单条观影封面描边进度环的几何（服务端渲染与 hover 动效共用）。
 *
 * viewBox="0 0 66 98"：圆角矩形 x=2..64（宽 62）、y=2..96（高 94）、圆角 r=6。
 * 起点是底边正中 (33, 96)——迷你气泡左侧出发，顺时针沿左→顶→右绕回气泡右侧。
 * 数值直接取自已定版视觉基准 build.mjs，不要按观感改。
 */

export const COVER_RING_VIEWBOX = '0 0 66 98';

export const COVER_RING_PATH =
    'M 33,96 L 8,96 A 6,6 0 0 1 2,90 L 2,8 A 6,6 0 0 1 8,2 L 58,2 A 6,6 0 0 1 64,8 L 64,90 A 6,6 0 0 1 58,96 Z';

/** 分母：圆角矩形周长（两段 25 + 82 + 50 与四个 1/4 圆角）。 */
export const COVER_RING_LENGTH = 25 * 2 + 82 * 2 + 50 + 4 * ((Math.PI * 6) / 2);

export interface CoverRingPoint {
    x: number;
    y: number;
    deg: number;
}

/** 进度百分比 → 圆环上的坐标与切线角度（圆点用）。 */
export function pointOnCoverRing(pct: number): CoverRingPoint {
    const r = 6;
    const arc = (Math.PI * r) / 2;
    const segs = [
        { len: 25, pt: (t: number) => [33 - 25 * t, 96, 180] as const },
        {
            len: arc,
            pt: (t: number) => {
                const a = Math.PI / 2 + (Math.PI / 2) * t;
                return [8 + r * Math.cos(a), 90 + r * Math.sin(a), (a * 180) / Math.PI + 90] as const;
            }
        },
        { len: 82, pt: (t: number) => [2, 90 - 82 * t, 270] as const },
        {
            len: arc,
            pt: (t: number) => {
                const a = Math.PI + (Math.PI / 2) * t;
                return [8 + r * Math.cos(a), 8 + r * Math.sin(a), (a * 180) / Math.PI + 90] as const;
            }
        },
        { len: 50, pt: (t: number) => [8 + 50 * t, 2, 0] as const },
        {
            len: arc,
            pt: (t: number) => {
                const a = -Math.PI / 2 + (Math.PI / 2) * t;
                return [58 + r * Math.cos(a), 8 + r * Math.sin(a), (a * 180) / Math.PI + 90] as const;
            }
        },
        { len: 82, pt: (t: number) => [64, 8 + 82 * t, 90] as const },
        {
            len: arc,
            pt: (t: number) => {
                const a = (Math.PI / 2) * t;
                return [58 + r * Math.cos(a), 90 + r * Math.sin(a), (a * 180) / Math.PI + 90] as const;
            }
        },
        { len: 25, pt: (t: number) => [58 - 25 * t, 96, 180] as const }
    ];
    const total = segs.reduce((sum, seg) => sum + seg.len, 0);
    const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
    let remain = (clamped / 100) * total;
    for (const seg of segs) {
        if (remain <= seg.len + 1e-6) {
            const t = seg.len ? Math.min(1, Math.max(0, remain / seg.len)) : 0;
            const [x, y, deg] = seg.pt(t);
            return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)), deg: Number(deg.toFixed(1)) };
        }
        remain -= seg.len;
    }
    return { x: 33, y: 96, deg: 180 };
}

/** 0–100 的显示值，非法值按 0。 */
export function clampRingPercent(pct: number | null | undefined): number {
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return 0;
    return Math.max(0, Math.min(100, pct));
}
