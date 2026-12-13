/**
 * NeoDB 书影音数据与可见性判定。
 *
 * `neodb.visibility`: 0=public 1=unlisted 2=private；只展示明确标为公开（0）的标记。
 * 与 Memos 同一原则：缺字段/非法值一律当非公开，不兜底成 public（兜底公开等于默认泄露）。
 */
import type { NeoDBResponse } from '../types';

import neodbJson from '../../data/neodb.json';

export const neodb = neodbJson as unknown as NeoDBResponse;

export function isPublishableNeodbMark(mark: { visibility?: unknown } | null | undefined): boolean {
    if (!mark) return false;
    const raw = mark.visibility;
    // 只认数字 0 或纯数字字符串 '0'；null/布尔/数组/对象/空白串一律不发布
    if (typeof raw === 'number') return raw === 0;
    if (typeof raw !== 'string') return false;
    const trimmed = raw.trim();
    return trimmed !== '' && Number(trimmed) === 0;
}

/** 已按可见性过滤的标记，时间线只消费这一份。 */
export const neodbMarks = (neodbJson as unknown as NeoDBResponse).data.filter((m) => isPublishableNeodbMark(m));
