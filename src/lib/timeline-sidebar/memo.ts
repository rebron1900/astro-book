import type { TimelineEntry } from '../../api/stores/timeline-store';
import { pad2 } from '../utils/format';
import { cnDateParts } from '../utils/help';
import type { MemoSidebarModel } from '../timeline-sidebar-types';
import { formatYearSpan, stripMemoHtml } from './shared';

export function buildMemoSidebarModel(entries: TimelineEntry[], now: Date): MemoSidebarModel {
    const memos = entries.filter((e): e is Extract<TimelineEntry, { kind: 'memo' }> => e.kind === 'memo');
    const randomCandidates: MemoSidebarModel['randomPool'] = [];
    const onThisDay: MemoSidebarModel['onThisDay'] = [];
    const yearCounts = new Map<number, number>();

    const curParts = cnDateParts(now.getTime());
    let totalChars = 0;

    for (const item of memos) {
        const html = item.data.content ?? '';
        const plain = stripMemoHtml(html);
        totalChars += plain.length;
        const p = cnDateParts(item.time);
        const dateLabel = `${p.year}.${pad2(p.month)}.${pad2(p.day)}`;
        yearCounts.set(p.year, (yearCounts.get(p.year) ?? 0) + 1);

        const resources = Array.isArray(item.data.resourceList) ? item.data.resourceList : [];
        const imageResources = resources.filter((r) => r && r.type === 'image' && (r.externalLink || r.filename));

        const isReply = /^\s*<p>\s*<span class="h-card"/.test(html);
        const isNeodb = /neodb\.social|#Neodb|[🌕🌗🌑]{3}/i.test(html);

        // 记忆虫洞候选池：纯原创、非 NeoDB 同步、字数适中的完整碎片
        if (!isReply && !isNeodb && plain.length >= 16 && plain.length <= 120) {
            randomCandidates.push({ text: plain, dateLabel });
        }

        // 往年今日：严格同月同日，过滤掉开头 @他人的零碎回复，只留原创碎片
        if (!isReply && plain && p.year < curParts.year && p.month === curParts.month && p.day === curParts.day) {
            onThisDay.push({
                text: plain.length > 72 ? `${plain.slice(0, 72)}…` : plain,
                dateLabel,
                hasPhoto: imageResources.length > 0
            });
        }
    }

    // 年度足迹：按年份降序取最近最多 6 个有记录的年份，用横向细条展示条数分布
    const topYears = [...yearCounts.entries()].sort((a, b) => b[0] - a[0]).slice(0, 6);
    const maxYearCount = Math.max(1, ...topYears.map(([, count]) => count));
    const yearBars: MemoSidebarModel['yearBars'] = topYears.map(([year, count]) => ({
        year,
        count,
        pct: Math.max(6, Math.round((count / maxYearCount) * 100))
    }));

    // 跨年份均匀抽样最多 40 条，让每次穿越能偶遇不同年份的碎片，同时保持构建确定性
    const POOL_LIMIT = 40;
    const randomPool: MemoSidebarModel['randomPool'] =
        randomCandidates.length <= POOL_LIMIT
            ? randomCandidates
            : Array.from(
                  { length: POOL_LIMIT },
                  (_, i) => randomCandidates[Math.floor((i * randomCandidates.length) / POOL_LIMIT)]
              );

    return {
        kind: 'memo',
        totalMemos: memos.length,
        yearSpan: formatYearSpan(memos),
        totalCharsWan: (totalChars / 10000).toFixed(1),
        yearBars,
        randomPool,
        onThisDay
    };
}
