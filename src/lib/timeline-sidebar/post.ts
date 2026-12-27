import type { TimelineEntry } from '../../api/stores/timeline-store';
import { pad2 } from '../utils/format';
import { cnDateParts, normalizeSlug } from '../utils/help';
import type { PostSidebarModel, SidebarBuildOptions } from '../timeline-sidebar-types';
import { buildRelituColumns, formatHoursShort, formatYearSpan, stripHtmlLength } from './shared';

export function buildPostSidebarModel(
    entries: TimelineEntry[],
    options: SidebarBuildOptions,
    now: Date
): PostSidebarModel {
    const posts = entries.filter((e): e is Extract<TimelineEntry, { kind: 'post' }> => e.kind === 'post');
    let totalChars = 0;
    let totalReadMins = 0;
    let longest: { post: Extract<TimelineEntry, { kind: 'post' }>; chars: number } | null = null;

    for (const post of posts) {
        const len = stripHtmlLength(post.data.html);
        totalChars += len;
        totalReadMins += Number(post.data.reading_time) || 0;
        if (!longest || len > longest.chars) longest = { post, chars: len };
    }

    const relituColumns = buildRelituColumns(posts, now, '篇');

    const publicTags = (options.tags ?? [])
        .filter((item) => item.visibility === 'public' && (item.count?.posts ?? 0) >= 2)
        .sort((a, b) => (b.count?.posts ?? 0) - (a.count?.posts ?? 0))
        .slice(0, 14);
    const tagCloud = publicTags.map((item) => {
        const count = item.count?.posts ?? 0;
        return {
            name: item.name,
            count,
            href: `/tag${normalizeSlug(item.slug)}`
        };
    });

    const recentPosts = posts.slice(0, 4).map((post) => {
        const p = cnDateParts(post.time);
        const mins = Number(post.data.reading_time) || 0;
        return {
            title: post.data.title ?? '无题',
            href: normalizeSlug(post.data.slug ?? ''),
            meta: mins > 0 ? `${p.year}.${pad2(p.month)} · ${mins}m` : `${p.year}.${pad2(p.month)}`
        };
    });

    // 往年今日：严格只取往年精确同月同日（不补足，没有则整栏不显示；超过 3 篇由前端随机展示 3 篇）
    const curParts = cnDateParts(now.getTime());
    const exactSameDay = posts
        .filter((post) => {
            const p = cnDateParts(post.time);
            return p.year < curParts.year && p.month === curParts.month && p.day === curParts.day;
        })
        .sort((a, b) => b.time - a.time);

    const onThisDay = exactSameDay.map((post) => {
        const p = cnDateParts(post.time);
        return {
            title: post.data.title ?? '无题',
            href: normalizeSlug(post.data.slug ?? ''),
            dateLabel: `${p.year}.${pad2(p.month)}.${pad2(p.day)}`,
            exact: true
        };
    });

    return {
        kind: 'post',
        totalPosts: posts.length,
        totalCharsWan: (totalChars / 10000).toFixed(1),
        avgChars: posts.length > 0 ? Math.round(totalChars / posts.length) : 0,
        totalReadHours: formatHoursShort(totalReadMins * 60),
        longestPost: longest
            ? {
                  title: longest.post.data.title ?? '无题',
                  href: normalizeSlug(longest.post.data.slug ?? ''),
                  chars:
                      longest.chars >= 10000
                          ? `${(longest.chars / 10000).toFixed(1)} 万字`
                          : `${longest.chars.toLocaleString('en-US')} 字`
              }
            : undefined,
        yearSpan: formatYearSpan(posts),
        relituColumns,
        tagCloud,
        recentPosts,
        onThisDay
    };
}
