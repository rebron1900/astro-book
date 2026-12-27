/**
 * 全分类月末统计卡片共享类型定义。
 */
import type { Post } from '@ts-ghost/content-api';

export type TimelineMonthCategory = 'post' | 'memo' | 'media' | 'reading' | 'health' | 'music';
export type TimelineMonthKind = `${TimelineMonthCategory}-month`;

export type MonthIconKey =
    | 'book'
    | 'pen'
    | 'tag'
    | 'image'
    | 'message'
    | 'reply'
    | 'repeat'
    | 'calendar'
    | 'type'
    | 'tv'
    | 'film'
    | 'clapper'
    | 'star'
    | 'bookmark'
    | 'clock'
    | 'moon'
    | 'heart'
    | 'activity'
    | 'footprints'
    | 'trophy'
    | 'scale'
    | 'users'
    | 'music';

export interface MonthTextSegment {
    text: string;
    bold?: boolean;
    nowrap?: boolean;
}

export interface MonthRatioSegment {
    label: string;
    weight: number;
    percent: number;
    color: string;
    title: string;
}

export interface MonthGridCell {
    title: string;
    subtitle: string;
    metric: string;
    tooltip?: string;
    href?: string;
    thumbVariant: 'solid' | 'soft';
    color: string;
    letter?: string;
    icon?: MonthIconKey;
}

export interface MonthDetailItem {
    color: string;
    title: string;
    subtitle: string;
    value: string;
    href?: string;
}

export interface TimelineMonthSummary {
    kind: TimelineMonthKind;
    category: TimelineMonthCategory;
    /** 被汇总的月份 YYYY-MM */
    month: string;
    year: number;
    monthNumber: number;
    /** 2026 年 11 月 */
    label: string;
    /** 汇总卡出现日期：当月最后一天 YYYY-MM-DD */
    publishDate: string;
    /** 汇总卡出现时刻：当月最后一天 23:00（北京时间）epoch ms */
    publishedAt: number;
    /** 卡片专属强调色 */
    accent: string;
    ariaLabel: string;
    footTitle: string;
    leadLines: [MonthTextSegment[], MonthTextSegment[]];
    ratioAriaLabel: string;
    ratioTitle: string;
    ratio: MonthRatioSegment[];
    cells: MonthGridCell[];
    toggleAriaLabel: string;
    togglePrefix: string;
    toggleBold: string;
    toggleSuffix: string;
    detailTitle: string;
    detailMeta: string;
    details: MonthDetailItem[];
    /** 便于单测校验与排查的关键数字 */
    stats: Record<string, number | string | null>;
}

export type PostLike = Post & { type?: string };
