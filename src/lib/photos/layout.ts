/**
 * 画布排列的纯几何计算（无 DOM，可在 Node 里单测）。
 *
 * 五种排列：
 * - wall   照片墙：等宽图片按最短列装箱，列间带轻微错位，接近真实照片墙的呼吸感；
 * - color  按颜色：按色相从暖到冷铺成色谱，低饱和照片单独成列并留出间隔；
 * - date   按日期：按年月分群岛，群岛内再装箱；
 * - camera 按相机：按机身分群岛；
 * - album  按相册：按相册分群岛。
 *
 * 所有坐标以世界原点为中心，输出 bounds 供相机取景。
 */

export type CanvasArrangement = 'wall' | 'color' | 'date' | 'camera' | 'album';

export interface CanvasPhoto {
    id: string;
    /** 宽高比 w / h，调用方保证 > 0 */
    aspect: number;
    /** 0–359；缺失按 0 处理 */
    hue: number;
    /** 0–1 */
    sat: number;
    /** 0–1 */
    light: number;
    dateTaken: string;
    camera: string;
    album: string;
}

export interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface PlacedItem {
    /** 实例 id：照片墙长卷里同一张照片会重复出现，id 带实例后缀 */
    id: string;
    /** 原始照片 id；缺省时与 id 相同 */
    photoId?: string;
    rect: Rect;
}

export interface IslandLabel {
    label: string;
    /** 群岛外框；标签锚点在 left / top 之上 */
    rect: Rect;
    count: number;
    /** 该分组照片的时间跨度，如 2026.03–2026.10；日期分组本身已是月份时不填 */
    period?: string;
}

export interface LayoutResult {
    items: PlacedItem[];
    islands: IslandLabel[];
    bounds: Rect;
}

export type LayoutSortOrder = 'newest' | 'oldest';

export interface LayoutOptions {
    /** 照片墙单张目标宽度 */
    tileWidth: number;
    gap: number;
    islandGap: number;
    labelHeight: number;
    /** 视口宽高比，用来决定群岛换行宽度 */
    viewportAspect: number;
    /** 日期分组内月份群岛的排列方向：newest 最新在前，oldest 最早在前 */
    sortOrder?: LayoutSortOrder;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const heightOf = (photo: CanvasPhoto, width: number) => width / Math.max(photo.aspect, 0.25);

const isNeutral = (photo: CanvasPhoto) => photo.sat < 0.05 || photo.light < 0.03 || photo.light > 0.97;

const monthOf = (photo: CanvasPhoto): string => {
    const match = /^(\d{4})-(\d{2})/.exec(photo.dateTaken || '');
    return match ? `${match[1]}-${match[2]}` : '';
};

const monthLabel = (key: string): string => {
    if (!key) return '时间未记录';
    const [year, month] = key.split('-');
    return `${year} 年 ${Number(month)} 月`;
};

/** 把列上排好的照片转成绝对坐标，并记录整体边界。 */
function finish(items: PlacedItem[], islands: IslandLabel[] = []): LayoutResult {
    if (items.length === 0) {
        return { items, islands, bounds: { x: 0, y: 0, w: 0, h: 0 } };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const item of items) {
        minX = Math.min(minX, item.rect.x);
        minY = Math.min(minY, item.rect.y);
        maxX = Math.max(maxX, item.rect.x + item.rect.w);
        maxY = Math.max(maxY, item.rect.y + item.rect.h);
    }
    // 群岛外框同样纳入包围盒：否则最右/最下分组的外框与首排标题带会被切掉
    for (const island of islands) {
        minX = Math.min(minX, island.rect.x);
        minY = Math.min(minY, island.rect.y);
        maxX = Math.max(maxX, island.rect.x + island.rect.w);
        maxY = Math.max(maxY, island.rect.y + island.rect.h);
    }
    const dx = -minX;
    const dy = -minY;
    for (const item of items) {
        item.rect.x += dx;
        item.rect.y += dy;
    }
    for (const island of islands) {
        island.rect.x += dx;
        island.rect.y += dy;
    }
    return { items, islands, bounds: { x: 0, y: 0, w: maxX - minX, h: maxY - minY } };
}

/** 最短列装箱：返回每列的照片下标。 */
function packColumns(heights: number[], columnCount: number, gap: number): number[][] {
    const stacks: number[][] = Array.from({ length: columnCount }, () => []);
    const filled = new Array(columnCount).fill(0);
    heights.forEach((height, index) => {
        let shortest = 0;
        for (let column = 1; column < columnCount; column += 1) {
            if (filled[column] < filled[shortest]) shortest = column;
        }
        stacks[shortest].push(index);
        filled[shortest] += height + gap;
    });
    return stacks;
}

function wallLayout(photos: CanvasPhoto[], options: LayoutOptions): LayoutResult {
    const { tileWidth, gap } = options;
    const columnCount = clamp(Math.round(Math.sqrt(photos.length * Math.max(0.8, options.viewportAspect) * 1.35)), 2, 8);
    const heights = photos.map((photo) => heightOf(photo, tileWidth));
    const stacks = packColumns(heights, columnCount, gap);
    const stride = tileWidth + gap;

    const items: PlacedItem[] = [];
    stacks.forEach((stack, column) => {
        const columnHeight = stack.reduce((sum, index) => sum + heights[index] + gap, 0) - gap;
        // 每列向下错开一点，避免整齐得像表格
        const offset = column === 0 ? 0 : (column * 137) % Math.max(60, Math.round(columnHeight * 0.2));
        let y = offset;
        for (const index of stack) {
            items.push({
                id: photos[index].id,
                rect: { x: column * stride, y, w: tileWidth, h: heights[index] }
            });
            y += heights[index] + gap;
        }
    });
    return finish(items);
}

/**
 * 无限照片墙（对齐 Afilmory 的 wall layout）：
 * 每一列是一个可垂直循环的周期（period）并带错位（offset），
 * 列本身按 `k mod columns.length` 水平循环，于是平面向四个方向都没有边界。
 * 真正渲染时只按可见矩形取实例（wallInstances），不会预先铺满整张画布。
 */
export interface WallColumn {
    items: Array<{ photoIndex: number; y: number; h: number }>;
    /** 一列的循环周期（含间距） */
    period: number;
    /** 列内垂直错位，避免每一列在同一个 y 处循环 */
    offset: number;
}

export interface WallLayout {
    columns: WallColumn[];
    stride: number;
    columnWidth: number;
    gap: number;
}

export interface WallInstance {
    key: string;
    photoId: string;
    rect: Rect;
}

const STAGGER_STEP = 173;

/** 一列按原顺序装箱一次；列高不足 minHeight 时改为循环补齐。 */
function wallColumns(photos: CanvasPhoto[], options: LayoutOptions, minPeriod: { w: number; h: number }) {
    const { tileWidth, gap } = options;
    const stride = tileWidth + gap;
    const heights = photos.map((photo) => heightOf(photo, tileWidth));
    const total = heights.reduce((sum, height) => sum + height + gap, 0);
    const minColumns = Math.max(1, Math.ceil(minPeriod.w / stride));
    const squareColumns = Math.max(minColumns, Math.ceil(Math.sqrt(total / stride)));
    const stackHeight = (stack: number[]) => stack.reduce((sum, index) => sum + heights[index] + gap, 0);

    // 一轮装得下就保持真实顺序
    const once = packColumns(heights, squareColumns, gap);
    if (once.every((stack) => stackHeight(stack) >= minPeriod.h)) return { stride, stacks: once };

    // 否则按目标列数建立周期列：少图时就地在列内按模循环取图，补足到 minPeriod.h，
    // 列与列之间错开起点，避免相邻两列整列重复。
    const count = photos.length;
    const stacks: number[][] = [];
    let cursor = 0;
    while (stacks.length < minColumns) {
        const stack: number[] = [];
        let height = 0;
        while (height < minPeriod.h) {
            const index = cursor % count;
            stack.push(index);
            height += heights[index] + gap;
            cursor += 1;
        }
        stacks.push(stack);
    }
    return { stride, stacks };
}

export function buildWall(photos: CanvasPhoto[], options: LayoutOptions, minPeriod: { w: number; h: number }): WallLayout {
    const { tileWidth, gap } = options;
    if (photos.length === 0) return { columns: [], stride: tileWidth + gap, columnWidth: tileWidth, gap };
    const { stride, stacks } = wallColumns(photos, options, minPeriod);
    const heights = photos.map((photo) => heightOf(photo, tileWidth));
    const columns: WallColumn[] = stacks.map((stack, column) => {
        let y = 0;
        const items = stack.map((photoIndex) => {
            const item = { photoIndex, y, h: heights[photoIndex] };
            y += item.h + gap;
            return item;
        });
        const period = Math.max(y, tileWidth);
        return { items, period, offset: (column * STAGGER_STEP) % period };
    });
    return { columns, stride, columnWidth: tileWidth, gap };
}

const mod = (value: number, n: number) => ((value % n) + n) % n;

/** 只取与 rect 相交的墙面实例（世界坐标，原点为画布原点）。 */
export function wallInstances(layout: WallLayout, photos: CanvasPhoto[], rect: Rect): WallInstance[] {
    const { columns, stride, columnWidth } = layout;
    if (columns.length === 0) return [];
    const instances: WallInstance[] = [];
    const bottom = rect.y + rect.h;
    const lastColumn = Math.floor((rect.x + rect.w) / stride);
    for (let k = Math.floor(rect.x / stride); k <= lastColumn; k += 1) {
        const column = columns[mod(k, columns.length)];
        if (column.period <= 0) continue;
        const firstCycle = Math.floor((rect.y + column.offset) / column.period);
        for (let cycle = firstCycle; cycle * column.period - column.offset < bottom; cycle += 1) {
            const top = cycle * column.period - column.offset;
            for (const [slotIndex, item] of column.items.entries()) {
                const y = top + item.y;
                if (y + item.h < rect.y || y > bottom) continue;
                // 一列内可能重复同一张照片，key 必须带槽位下标，否则节点会被误复用
                instances.push({
                    key: `w:${k}:${cycle}:${slotIndex}`,
                    photoId: photos[item.photoIndex].id,
                    rect: { x: k * stride, y, w: columnWidth, h: item.h }
                });
            }
        }
    }
    return instances;
}

function colorLayout(photos: CanvasPhoto[], options: LayoutOptions): LayoutResult {
    if (photos.length === 0) return finish([]);
    const { tileWidth, gap } = options;
    const stride = tileWidth + gap;
    const heights = photos.map((photo) => heightOf(photo, tileWidth));
    const averageHeight = heights.reduce((sum, height) => sum + height + gap, 0) / photos.length;
    const targetColumns = Math.max(
        1,
        Math.round(Math.sqrt((photos.length * averageHeight * Math.max(0.8, options.viewportAspect)) / stride))
    );
    const perColumn = Math.max(1, Math.ceil(photos.length / targetColumns));
    const bucketCount = Math.min(36, Math.max(6, targetColumns));

    // 与 Afilmory spectrum 一致：0..360° 切成 bucketCount 个色相桶，灰阶单独一段
    const buckets: number[][] = Array.from({ length: bucketCount }, () => []);
    const neutral: number[] = [];
    photos.forEach((photo, index) => {
        if (isNeutral(photo)) {
            neutral.push(index);
            return;
        }
        const bucket = Math.min(bucketCount - 1, Math.floor((photo.hue / 360) * bucketCount));
        buckets[bucket].push(index);
    });

    const lightOf = (index: number) => photos[index].light;
    const byHueThenLight = (a: number, b: number) =>
        photos[a].hue - photos[b].hue || lightOf(b) - lightOf(a) || photos[a].id.localeCompare(photos[b].id);
    const byLight = (a: number, b: number) =>
        lightOf(b) - lightOf(a) || photos[a].id.localeCompare(photos[b].id);

    type ColorColumn = { indices: number[] } | { gap: number };
    const columns: ColorColumn[] = [];
    let lastBucket = -1;
    buckets.forEach((bucket, bucketIndex) => {
        if (bucket.length === 0) return;
        // 中间跨过空桶 = 色系不连续，插一段留白把暖色/冷色分开
        if (lastBucket >= 0 && bucketIndex - lastBucket > 1) columns.push({ gap: 0.35 });
        bucket.sort(byHueThenLight);
        for (let startIndex = 0; startIndex < bucket.length; startIndex += perColumn) {
            columns.push({ indices: bucket.slice(startIndex, startIndex + perColumn).sort(byLight) });
        }
        lastBucket = bucketIndex;
    });
    if (neutral.length > 0) {
        if (columns.length > 0) columns.push({ gap: 0.4 });
        neutral.sort(byLight);
        for (let startIndex = 0; startIndex < neutral.length; startIndex += perColumn) {
            columns.push({ indices: neutral.slice(startIndex, startIndex + perColumn).sort(byLight) });
        }
    }

    const items: PlacedItem[] = [];
    let x = 0;
    for (const column of columns) {
        if ('gap' in column) {
            x += stride * column.gap;
            continue;
        }
        const total =
            column.indices.reduce((sum, index) => sum + heights[index] + gap, 0) - gap;
        let y = -total / 2;
        for (const index of column.indices) {
            items.push({ id: photos[index].id, rect: { x, y, w: tileWidth, h: heights[index] } });
            y += heights[index] + gap;
        }
        x += stride;
    }
    return finish(items);
}

interface GroupDraft {
    label: string;
    photos: CanvasPhoto[];
    period?: string;
}

const YEAR_MONTH = /^(\d{4})-(\d{2})/;
const monthKey = (photo: CanvasPhoto) => {
    const match = YEAR_MONTH.exec(photo.dateTaken || '');
    return match ? `${match[1]}.${match[2]}` : '';
};

/** 一组照片的时间跨度：同月只显示一个月，否则显示起止。 */
function periodOf(photos: CanvasPhoto[]): string {
    const months = photos.map(monthKey).filter(Boolean).sort();
    if (months.length === 0) return '';
    const first = months[0];
    const last = months[months.length - 1];
    return first === last ? first : `${first}–${last}`;
}

function draftIsland(group: GroupDraft, options: LayoutOptions) {
    const { gap, labelHeight } = options;
    const tileWidth = Math.round(options.tileWidth * 0.84);
    // 列数随照片数按平方根增长（对齐 Afilmory 原版），不设 4 列硬上限
    const columnCount = Math.max(1, Math.ceil(Math.sqrt(group.photos.length)));
    const heights = group.photos.map((photo) => heightOf(photo, tileWidth));
    const stacks = packColumns(heights, columnCount, gap);
    const stride = tileWidth + gap;
    const placed: Array<{ photo: CanvasPhoto; x: number; y: number; h: number }> = [];
    let columnHeight = 0;
    stacks.forEach((stack, column) => {
        let y = labelHeight;
        for (const index of stack) {
            placed.push({ photo: group.photos[index], x: column * stride, y, h: heights[index] });
            y += heights[index] + gap;
        }
        columnHeight = Math.max(columnHeight, y - labelHeight - gap);
    });
    return {
        label: group.label,
        placed,
        width: columnCount * stride - gap,
        height: labelHeight + Math.max(0, columnHeight)
    };
}

function groupedLayout(groups: GroupDraft[], options: LayoutOptions): LayoutResult {
    const drafts = groups
        .filter((group) => group.photos.length > 0)
        .map((group) => ({ ...draftIsland(group, options), period: group.period }));
    if (drafts.length === 0) return { items: [], islands: [], bounds: { x: 0, y: 0, w: 0, h: 0 } };

    const area = drafts.reduce(
        (sum, draft) => sum + (draft.width + options.islandGap) * (draft.height + options.islandGap),
        0
    );
    const widest = Math.max(...drafts.map((draft) => draft.width));
    const rowWidth = Math.max(widest, Math.sqrt(area * Math.max(0.6, options.viewportAspect)));

    const items: PlacedItem[] = [];
    const islands: IslandLabel[] = [];
    let x = 0;
    let y = 0;
    let rowHeight = 0;
    for (const draft of drafts) {
        if (x > 0 && x + draft.width > rowWidth) {
            x = 0;
            y += rowHeight + options.islandGap;
            rowHeight = 0;
        }
        islands.push({
            label: draft.label,
            count: draft.placed.length,
            period: draft.period,
            rect: { x, y, w: draft.width, h: draft.height }
        });
        for (const placed of draft.placed) {
            items.push({
                id: placed.photo.id,
                rect: { x: x + placed.x, y: y + placed.y, w: Math.round(options.tileWidth * 0.84), h: placed.h }
            });
        }
        rowHeight = Math.max(rowHeight, draft.height);
        x += draft.width + options.islandGap;
    }
    return finish(items, islands);
}

function groupBy(
    photos: CanvasPhoto[],
    dimension: Exclude<CanvasArrangement, 'wall' | 'color'>,
    sortOrder: LayoutSortOrder = 'newest'
): GroupDraft[] {
    const map = new Map<string, CanvasPhoto[]>();
    for (const photo of photos) {
        let key = '';
        if (dimension === 'date') key = monthOf(photo);
        else if (dimension === 'camera') key = photo.camera || '';
        else key = photo.album || '';
        const list = map.get(key) || [];
        list.push(photo);
        map.set(key, list);
    }

    let entries = [...map.entries()];
    if (dimension === 'date') {
        const direction = sortOrder === 'oldest' ? 1 : -1;
        entries = entries.sort((a, b) => {
            if (!a[0] && b[0]) return 1;
            if (a[0] && !b[0]) return -1;
            return direction * a[0].localeCompare(b[0]);
        });
        return entries.map(([key, list]) => ({ label: monthLabel(key), photos: list }));
    }

    entries = entries.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh-CN'));
    return entries.map(([key, list]) => ({
        label: key || (dimension === 'camera' ? '未知相机' : '未归类'),
        photos: list,
        period: periodOf(list)
    }));
}

export function buildLayout(
    photos: CanvasPhoto[],
    arrangement: CanvasArrangement,
    options: LayoutOptions
): LayoutResult {
    if (photos.length === 0) return { items: [], islands: [], bounds: { x: 0, y: 0, w: 0, h: 0 } };
    if (arrangement === 'color') return colorLayout(photos, options);
    if (arrangement === 'wall') return wallLayout(photos, options);
    return groupedLayout(groupBy(photos, arrangement, options.sortOrder), options);
}

/** 哪些排列在当前数据下真的有内容（没有相机/相册的清单不显示对应按钮）。 */
export function availableArrangements(photos: CanvasPhoto[]): CanvasArrangement[] {
    const list: CanvasArrangement[] = ['wall'];
    if (photos.length > 0) list.push('color');
    if (photos.some((photo) => photo.dateTaken)) list.push('date');
    if (photos.some((photo) => photo.camera)) list.push('camera');
    if (photos.some((photo) => photo.album)) list.push('album');
    return list;
}

export const ARRANGEMENT_LABELS: Record<CanvasArrangement, string> = {
    wall: '照片墙',
    color: '按颜色',
    date: '按日期',
    camera: '按相机',
    album: '按相册'
};
