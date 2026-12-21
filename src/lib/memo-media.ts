/**
 * 随记卡片（方案 B）的文本判定、单图自适应分桶与多图微倾斜叠放条带纯函数。
 * 构建期（LedgerMemo.astro）与客户端（src/lib/client/timeline.ts）共用同一套规则，
 * 确保缺尺寸元信息的老图在加载后按与构建期完全一致的逻辑更新布局。
 */

export type MemoImageSize = {
    width: number;
    height: number;
};

export type MemoResourceLike = {
    type?: string;
    externalLink?: string;
    link?: string;
    filename?: string;
};

export type MemoPhotoBucket =
    | 'unsized'
    | 'ultrawide'
    | 'landscape'
    | 'square'
    | 'portrait'
    | 'tall'
    | 'video';

export type MemoGalleryLayout =
    | 'single'
    | 'single-video'
    | 'strip';

export type MemoPhotoItemLayout = {
    bucket: MemoPhotoBucket;
    isSized: boolean;
    objectPosition: 'center' | 'top center';
    chip: string | null;
    style: string;
    sizes: string;
};

export type MemoGalleryComputed = {
    layout: MemoGalleryLayout;
    items: MemoPhotoItemLayout[];
};

export const MEMO_MAX_RESOURCES = 9;
export const MEMO_SHORT_TEXT_MAX_LEN = 22;

export const STRIP_MIN_AR = 0.56;
export const STRIP_MAX_AR = 2.2;
export const STRIP_TOP_ALIGN_AR = 0.58;
export const STRIP_HEIGHT_DESKTOP = 128;
export const STRIP_HEIGHT_MOBILE = 104;

export const SOFT_TILT_PATTERN = [-1.8, 1.4, -1.2, 2.0, -1.5] as const;

export function getSoftTiltDeg(index: number): number {
    const safeIndex = Number.isFinite(index) ? Math.abs(Math.trunc(index)) : 0;
    return SOFT_TILT_PATTERN[safeIndex % SOFT_TILT_PATTERN.length];
}

const MEMOS_PREFIX = 'https://social.1900.live/fileserver/';
const R2_PREFIX = 'https://s3.996288.xyz/';
const DEFAULT_ASPECT_RATIO = 4 / 3;
const DEFAULT_VIDEO_ASPECT_RATIO = 16 / 9;

const INLINE_MEDIA_TAG_RE = /<(img|iframe|video|svg|pre|table|hr|blockquote|columns)\b/i;
const MULTILINE_BLOCK_TAG_RE = /<(br|ul|ol|pre|blockquote|table|hr|h[1-6]|img|iframe|video|columns)\b/i;
const HTML_TAG_RE = /<[^>]+>/g;
const PARAGRAPH_TAG_RE = /<p\b/gi;

function decodeBasicEntities(text: string): string {
    return text
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'");
}

function stripVisibleText(content: string): string {
    return decodeBasicEntities(content.replace(HTML_TAG_RE, '')).replace(/\s+/g, ' ').trim();
}

function isValidSize(size: MemoImageSize | null | undefined): size is MemoImageSize {
    return Boolean(
        size &&
            Number.isFinite(size.width) &&
            Number.isFinite(size.height) &&
            size.width > 0 &&
            size.height > 0
    );
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function classifyAspectRatio(ar: number): Exclude<MemoPhotoBucket, 'unsized' | 'video'> {
    if (ar > 2.2) return 'ultrawide';
    if (ar >= 1.25) return 'landscape';
    if (ar >= 0.8) return 'square';
    if (ar >= 0.52) return 'portrait';
    return 'tall';
}

/** 统一对象存储前缀并剥离 Cloudflare/CDN 宽度后缀，与 RemotePicture 的 meta key 一致。 */
export function normalizeMemoMediaUrl(raw?: string | null): string | null {
    if (!raw || typeof raw !== 'string') return null;
    const normalized = raw.startsWith(MEMOS_PREFIX) ? R2_PREFIX + raw.slice(MEMOS_PREFIX.length) : raw;
    return normalized.replace(/!\d+w$/, '');
}

/** 从同步期生成的 image-meta.json 查找图片真实宽高；非图片或无有效尺寸时返回 null。 */
export function getMemoImageSize(
    resource: MemoResourceLike | null | undefined,
    imageMeta: Record<string, MemoImageSize | undefined>
): MemoImageSize | null {
    if (!resource || resource.type !== 'image') return null;
    const raw = resource.externalLink || resource.link || resource.filename;
    const media = normalizeMemoMediaUrl(raw);
    if (!media) return null;
    const size = imageMeta[`size_${media}`];
    return isValidSize(size) ? { width: size.width, height: size.height } : null;
}

/** 判断随记是否存在可见正文（兼容空字符串、空白与 `<p></p>` 等空 HTML）。 */
export function hasMemoText(content?: string | null): boolean {
    if (!content || typeof content !== 'string') return false;
    if (INLINE_MEDIA_TAG_RE.test(content)) return true;
    return stripVisibleText(content).length > 0;
}

/** 判断是否为纯文字单行短句（用于略收紧气泡内边距）。 */
export function isShortMemoText(
    content?: string | null,
    hasMedia = false,
    maxLen = MEMO_SHORT_TEXT_MAX_LEN
): boolean {
    if (hasMedia || !content || typeof content !== 'string') return false;
    if (!hasMemoText(content)) return false;
    if (MULTILINE_BLOCK_TAG_RE.test(content)) return false;
    const pCount = (content.match(PARAGRAPH_TAG_RE) ?? []).length;
    if (pCount > 1) return false;
    const plain = stripVisibleText(content);
    return plain.length > 0 && plain.length <= maxLen;
}

/** 单张图片的比例分桶与样式计算（归正不倾斜）。 */
export function computeSinglePhotoLayout(
    size: MemoImageSize | null | undefined,
    isImgOnly = false
): MemoPhotoItemLayout {
    const maxW = isImgOnly ? 416 : 384;
    const maxH = isImgOnly ? 352 : 304;
    const sizes = '(max-width: 544px) 92vw, 448px';

    if (!isValidSize(size)) {
        return {
            bucket: 'unsized',
            isSized: false,
            objectPosition: 'center',
            chip: null,
            style: `inline-size:${maxW}px;max-inline-size:100%;aspect-ratio:4 / 3;`,
            sizes
        };
    }

    const w = Math.round(size.width);
    const h = Math.round(size.height);
    const ar = size.width / size.height;

    if (ar > 2.2) {
        const wideMaxW = 448;
        const naturalH = Math.round(Math.min(wideMaxW, maxW) / ar);
        if (naturalH < 108) {
            return {
                bucket: 'ultrawide',
                isSized: true,
                objectPosition: 'center',
                chip: `超宽 ${ar.toFixed(1)}:1 · 点击看全`,
                style: `inline-size:${wideMaxW}px;max-inline-size:100%;block-size:108px;`,
                sizes
            };
        }
        return {
            bucket: 'ultrawide',
            isSized: true,
            objectPosition: 'center',
            chip: null,
            style: `inline-size:${wideMaxW}px;max-inline-size:100%;aspect-ratio:${w} / ${h};`,
            sizes
        };
    }

    if (ar >= 1.25) {
        return {
            bucket: 'landscape',
            isSized: true,
            objectPosition: 'center',
            chip: null,
            style: `inline-size:${maxW}px;max-inline-size:100%;aspect-ratio:${w} / ${h};`,
            sizes
        };
    }

    if (ar >= 0.8) {
        const squareW = isImgOnly ? 320 : 272;
        return {
            bucket: 'square',
            isSized: true,
            objectPosition: 'center',
            chip: null,
            style: `inline-size:${squareW}px;max-inline-size:100%;aspect-ratio:${w} / ${h};`,
            sizes
        };
    }

    if (ar >= 0.52) {
        const targetW = Math.round(maxH * ar);
        return {
            bucket: 'portrait',
            isSized: true,
            objectPosition: 'center',
            chip: null,
            style: `inline-size:${targetW}px;max-inline-size:100%;aspect-ratio:${w} / ${h};max-block-size:${maxH}px;`,
            sizes
        };
    }

    // 超长竖图：钳制 9:16 + 顶对齐 + 角标
    const clampAr = 9 / 16;
    const tallMaxH = maxH + 8;
    const targetW = Math.round(tallMaxH * clampAr);
    return {
        bucket: 'tall',
        isSized: true,
        objectPosition: 'top center',
        chip: `长图 ${w}×${h}`,
        style: `inline-size:${targetW}px;max-inline-size:100%;aspect-ratio:9 / 16;max-block-size:${tallMaxH}px;`,
        sizes
    };
}

/** 方案 B 多图（2–9 项）微倾斜叠放条带计算（无白底相框）：真实比例钳制 [0.56, 2.2] + 轻倾斜 --tilt + 超长图顶对齐。 */
export function computeStripItemLayout(
    size: MemoImageSize | null | undefined,
    index = 0,
    type: string = 'image'
): MemoPhotoItemLayout {
    const sizes = '(max-width: 544px) 60vw, 320px';
    const tilt = getSoftTiltDeg(index);

    if (type === 'video') {
        const clamped = clamp(DEFAULT_VIDEO_ASPECT_RATIO, STRIP_MIN_AR, STRIP_MAX_AR);
        const wDesktop = Math.round(STRIP_HEIGHT_DESKTOP * clamped);
        const wMobile = Math.round(STRIP_HEIGHT_MOBILE * clamped);
        return {
            bucket: 'video',
            isSized: true,
            objectPosition: 'center',
            chip: null,
            style: `--photo-w-desktop:${wDesktop}px;--photo-w-mobile:${wMobile}px;--tilt:${tilt}deg;`,
            sizes
        };
    }

    const sized = isValidSize(size);
    const rawAr = sized ? size.width / size.height : DEFAULT_ASPECT_RATIO;
    const clamped = clamp(rawAr, STRIP_MIN_AR, STRIP_MAX_AR);
    const wDesktop = Math.round(STRIP_HEIGHT_DESKTOP * clamped);
    const wMobile = Math.round(STRIP_HEIGHT_MOBILE * clamped);

    return {
        bucket: sized ? classifyAspectRatio(rawAr) : 'unsized',
        isSized: sized,
        objectPosition: clamped < STRIP_TOP_ALIGN_AR ? 'top center' : 'center',
        chip: null,
        style: `--photo-w-desktop:${wDesktop}px;--photo-w-mobile:${wMobile}px;--tilt:${tilt}deg;`,
        sizes
    };
}

/** 计算随记媒体组（1–9 项）的布局模式与单项样式（方案 B）。 */
export function computePhotoGalleryLayout(
    rawItems: ReadonlyArray<{ type?: string; size?: MemoImageSize | null }>,
    isImgOnly = false
): MemoGalleryComputed {
    const entries = rawItems.slice(0, MEMO_MAX_RESOURCES);
    const n = entries.length;

    if (n === 0) {
        return { layout: 'single', items: [] };
    }

    if (n === 1) {
        const item = entries[0];
        if (item.type === 'video') {
            return {
                layout: 'single-video',
                items: [
                    {
                        bucket: 'video',
                        isSized: true,
                        objectPosition: 'center',
                        chip: null,
                        style: '',
                        sizes: '(max-width: 544px) 92vw, 448px'
                    }
                ]
            };
        }
        return {
            layout: 'single',
            items: [computeSinglePhotoLayout(item.size, isImgOnly)]
        };
    }

    return {
        layout: 'strip',
        items: entries.map((item, index) => computeStripItemLayout(item.size, index, item.type))
    };
}
