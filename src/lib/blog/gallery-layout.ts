/**
 * ```gallery 的等高行布局计算（构建期完成，避免前端抖动）。
 *
 * Ghost 原生相册是「每行等高、宽度按图片比例分配」：一行内每张图 flex-grow 取自己的宽高比，
 * 行宽固定，于是每张宽度 ∝ 比例、高度 = 行宽 ÷ Σ比例，整行严格等高且铺满。
 * 这里只负责两件事：把图片切成行（含防孤图），以及给出每张图的比例（元数据缺失时回退 1）。
 */
import imageMeta from '../../data/image-meta.json';

export interface GallerySize {
    width: number;
    height: number;
}

export interface GalleryLayoutItem {
    /** 宽高比（width / height），无元数据时为 1 */
    ratio: number;
    /** 元数据缺失：客户端 onload 用 naturalWidth/naturalHeight 修正 */
    fallback: boolean;
    size?: GallerySize;
}

const EMPTY_SRC = '';

/** 与 RemotePicture 一致：memos 旧域名映射到对象存储，并去掉 cdn 的 !<n>w 宽度后缀。 */
export function normalizeGallerySrc(raw: string | undefined | null): string {
    if (!raw) return EMPTY_SRC;
    return raw.replace(/^https:\/\/social\.1900\.live\/fileserver\//, 'https://s3.996288.xyz/').replace(/!\d+w$/, '');
}

function isValidSize(size: GallerySize | undefined): size is GallerySize {
    if (!size) return false;
    const { width, height } = size;
    return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
}

/** 从 src/data/image-meta.json 读真实宽高（key 与 RemotePicture 同规则）。 */
export function getGalleryImageSize(
    src: string | undefined | null,
    meta: Record<string, GallerySize | undefined> = imageMeta as unknown as Record<string, GallerySize | undefined>
): GallerySize | undefined {
    const media = normalizeGallerySrc(src);
    if (!media) return undefined;
    const size = meta[`size_${media}`];
    return isValidSize(size) ? size : undefined;
}

/** 单张图的比例；元数据缺失时回退 1:1 并标记，交给客户端修正。 */
export function getGalleryItemLayout(
    src: string | undefined | null,
    meta: Record<string, GallerySize | undefined> = imageMeta as unknown as Record<string, GallerySize | undefined>
): GalleryLayoutItem {
    const size = getGalleryImageSize(src, meta);
    if (!size) return { ratio: 1, fallback: true };
    return { ratio: size.width / size.height, fallback: false, size };
}

/**
 * 把图片按行切分：每行最多 `maxPerRow` 张，并防孤图——
 * 末行只剩 1 张且上一行是满行时，从上一行挪 1 张下来（4 → 2+2，7 → 3+2+2，10 → 3+3+2+2）。
 */
export function chunkGalleryRows<T>(items: readonly T[], maxPerRow = 3): T[][] {
    if (maxPerRow < 1) throw new Error(`maxPerRow 必须 ≥ 1（收到 ${maxPerRow}）`);
    const rows: T[][] = [];
    for (let i = 0; i < items.length; i += maxPerRow) {
        rows.push(items.slice(i, i + maxPerRow));
    }
    const last = rows[rows.length - 1];
    const prev = rows[rows.length - 2];
    if (last && prev && last.length === 1 && prev.length === maxPerRow) {
        last.unshift(prev.pop() as T);
    }
    return rows;
}
