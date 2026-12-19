/**
 * 相册分享图生成：V1 极简白底 / V2 暗调毛玻璃 / V3 杂志画报 / V4 全幅沉浸。
 *
 * 样张与线上保持一致（share-card-demo/build-four-ratios.mjs）：
 * - V1/V2/V3 画布固定 1200×630，照片按原始比例完整展示在相框里；
 * - V4 画布宽 1200、高度随照片比例伸缩（不裁切，全幅铺满）。
 *
 * 全部在浏览器 Canvas 2D 里绘制：图片走 CORS fetch + blob（HEIC 先转 JPEG），
 * 避免画布被跨域污染，toBlob / Web Share 都能直接用。
 */
import type { PhotoItem } from '../../photos/types';
import { convertHeicBlob, isHeicUrl } from '../heic';

export type ShareCardStyleId = 'v1' | 'v2' | 'v3' | 'v4';

export interface ShareCardStyleMeta {
    id: ShareCardStyleId;
    label: string;
    name: string;
}

export const SHARE_CARD_STYLES: ShareCardStyleMeta[] = [
    { id: 'v1', label: 'V1 · 极简白底', name: '极简白底' },
    { id: 'v2', label: 'V2 · 暗调毛玻璃', name: '暗调毛玻璃' },
    { id: 'v3', label: 'V3 · 杂志画报', name: '杂志画报' },
    { id: 'v4', label: 'V4 · 全幅沉浸', name: '全幅沉浸' }
];

const SANS = "'PingFang SC', 'Noto Sans CJK SC', 'Microsoft YaHei', sans-serif";
const SERIF = "'Noto Serif CJK SC', 'Songti SC', 'SimSun', serif";
const BRAND = "'ShareSmiley', 'PingFang SC', sans-serif";
const ORANGE = '#F58634';

const MODEL_MAP: Record<string, string> = {
    '2203121C': 'Xiaomi 12S Ultra'
};

/* ------------------------------ 数据口径（可单测） ------------------------------ */

export function shareCameraModel(photo: PhotoItem): string {
    const model = String(photo.exif?.model || '').trim();
    if (!model) return '';
    return MODEL_MAP[model] || model;
}

/** 与样张一致：Asia/Shanghai 的 YYYY.MM.DD；无日期返回空串。 */
export function shareDateLabel(photo: PhotoItem): string {
    const iso = photo.dateTaken;
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
        return match ? `${match[1]}.${match[2]}.${match[3]}` : '';
    }
    const parts = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(date);
    const pick = (type: string) => parts.find((part) => part.type === type)?.value || '';
    const y = pick('year');
    const m = pick('month');
    const d = pick('day');
    return y && m && d ? `${y}.${m}.${d}` : '';
}

/** V1 第一行：机型 · 焦段 · 光圈 */
export function shareMetaLine(photo: PhotoItem): string {
    const parts: string[] = [];
    const model = shareCameraModel(photo);
    if (model) parts.push(model);
    const exif = photo.exif || {};
    if (exif.focalLength) parts.push(String(exif.focalLength));
    if (exif.fNumber) parts.push(`f/${exif.fNumber}`);
    return parts.join(' · ');
}

/** V1 第二行：快门 · ISO */
export function shareExpoLine(photo: PhotoItem): string {
    const exif = photo.exif || {};
    const parts: string[] = [];
    if (exif.exposureTime) parts.push(String(exif.exposureTime));
    if (exif.iso) parts.push(`ISO ${exif.iso}`);
    return parts.join(' · ');
}

/** V4 参数行：焦段 · 光圈 · 快门 · ISO（返回分段，绘制时用 &nbsp;·&nbsp; 间距） */
export function shareFullExifParts(photo: PhotoItem): string[] {
    const exif = photo.exif || {};
    const parts: string[] = [];
    if (exif.focalLength) parts.push(String(exif.focalLength));
    if (exif.fNumber) parts.push(`f/${exif.fNumber}`);
    if (exif.exposureTime) parts.push(String(exif.exposureTime));
    if (exif.iso) parts.push(`ISO ${exif.iso}`);
    return parts;
}

export function shareCardDimensions(style: ShareCardStyleId, width: number, height: number): { width: number; height: number } {
    const w = Number(width) > 0 ? Number(width) : 3;
    const h = Number(height) > 0 ? Number(height) : 2;
    if (style === 'v4') {
        return { width: 1200, height: Math.max(1, Math.round((1200 * h) / w)) };
    }
    return { width: 1200, height: 630 };
}

/** 输出倍率：2× 上限，总像素封顶 ~6MP，避免 9:16 长图在移动端爆内存。 */
export function shareCardOutputScale(width: number, height: number): number {
    const pixels = Math.max(1, width * height);
    return Math.min(2, Math.sqrt(6_000_000 / pixels));
}

/* ------------------------------ 文本换行（可单测） ------------------------------ */

function tokenizeShareText(text: string): string[] {
    const tokens: string[] = [];
    let buffer = '';
    const flush = () => {
        if (buffer) {
            tokens.push(buffer);
            buffer = '';
        }
    };
    for (const ch of Array.from(text)) {
        if (/\s/.test(ch)) {
            flush();
            tokens.push(' ');
        } else if (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch)) {
            flush();
            tokens.push(ch);
        } else if (/[A-Za-z0-9]/.test(ch)) {
            buffer += ch;
        } else {
            flush();
            tokens.push(ch);
        }
    }
    flush();
    return tokens;
}

function appendEllipsis(line: string, maxWidth: number, measure: (text: string) => number): string {
    let trimmed = line.trimEnd();
    const ellipsis = '…';
    if (measure(trimmed + ellipsis) <= maxWidth) return trimmed + ellipsis;
    const chars = Array.from(trimmed);
    while (chars.length > 0 && measure(chars.join('') + ellipsis) > maxWidth) {
        chars.pop();
    }
    return chars.join('').trimEnd() + ellipsis;
}

/**
 * 按 maxWidth 折行并限制 maxLines；超出时最后一行加省略号。
 * measure 由调用方注入（浏览器用 ctx.measureText，单测用等宽/按字数估算）。
 */
export function wrapShareText(text: string, maxWidth: number, maxLines: number, measure: (text: string) => number): string[] {
    const raw = String(text ?? '').trim();
    if (!raw || maxLines <= 0 || maxWidth <= 0) return [];
    const lines: string[] = [];
    for (const paragraph of raw.split(/\r?\n/)) {
        const tokens = tokenizeShareText(paragraph.trim());
        let line = '';
        let i = 0;
        while (i < tokens.length) {
            let token = tokens[i];
            if (!line && token === ' ') {
                i += 1;
                continue;
            }
            if (measure(line + token) <= maxWidth) {
                line += token;
                i += 1;
                continue;
            }
            if (line) {
                lines.push(line.trimEnd());
                line = '';
                continue;
            }
            // 单个 token 比整行还宽：按字符硬断
            const chars = Array.from(token);
            let chunk = '';
            for (const ch of chars) {
                if (chunk && measure(chunk + ch) > maxWidth) {
                    lines.push(chunk);
                    chunk = ch;
                } else {
                    chunk += ch;
                }
            }
            line = chunk;
            i += 1;
        }
        if (line) lines.push(line.trimEnd());
    }
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = appendEllipsis(kept[maxLines - 1], maxWidth, measure);
    return kept;
}

/* ------------------------------ 字体与图片加载 ------------------------------ */

let shareFontPromise: Promise<void> | null = null;

/** 按需加载分享图用的品牌字体（SmileySans），失败时静默退回系统字体。 */
export function loadShareFont(): Promise<void> {
    if (shareFontPromise) return shareFontPromise;
    shareFontPromise = (async () => {
        if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return;
        try {
            const face = new FontFace('ShareSmiley', 'url(/SmileySans.ttf)');
            await face.load();
            document.fonts.add(face);
            document.fonts.addEventListener?.('loadingdone', () => {});
        } catch {
            shareFontPromise = null;
        }
    })();
    return shareFontPromise;
}

export interface ShareImageAsset {
    image: CanvasImageSource;
    width: number;
    height: number;
    cleanup: () => void;
}

async function decodeBlobToImage(blob: Blob): Promise<{ img: HTMLImageElement; url: string }> {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    try {
        await img.decode();
    } catch {
        // 某些浏览器 decode 失败但图片仍可用；onerror 会在 naturalWidth=0 时暴露
    }
    if (!img.naturalWidth || !img.naturalHeight) {
        URL.revokeObjectURL(url);
        throw new Error('image decode failed');
    }
    return { img, url };
}

/**
 * 取分享图用的照片：优先原图（CORS fetch → blob，HEIC 先转 JPEG），失败退回缩略图。
 * 返回的 cleanup 负责释放 blob URL。
 */
export async function loadShareImage(photo: PhotoItem): Promise<ShareImageAsset> {
    const candidates = [photo.originalUrl, photo.thumbUrl].filter((url, idx, arr): url is string => Boolean(url) && arr.indexOf(url) === idx);
    let lastError: unknown = null;
    for (const url of candidates) {
        try {
            const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            let blob = await res.blob();
            if (isHeicUrl(url) || /image\/hei[cf]/i.test(blob.type)) {
                blob = await convertHeicBlob(blob);
            }
            const { img, url: objectUrl } = await decodeBlobToImage(blob);
            const width = img.naturalWidth || Number(photo.width) || 3;
            const height = img.naturalHeight || Number(photo.height) || 2;
            return {
                image: img,
                width,
                height,
                cleanup: () => URL.revokeObjectURL(objectUrl)
            };
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError instanceof Error ? lastError : new Error('share image load failed');
}

/* ------------------------------ Canvas 绘制工具 ------------------------------ */

interface RenderOptions {
    /** 输出倍率：画布边长 = CSS 设计尺寸 × scale；默认按 2×/6MP 规则计算。 */
    scale?: number;
}

export interface ShareCardRenderInput {
    photo: PhotoItem;
    albumTitle: string;
    image: CanvasImageSource;
    /** 照片自身比例（优先真实像素宽高，缺省用清单宽高）。 */
    imageWidth: number;
    imageHeight: number;
}

type LetterSpacingCtx = CanvasRenderingContext2D & { letterSpacing?: string };

function setLetterSpacing(ctx: CanvasRenderingContext2D, px: number): void {
    const target = ctx as LetterSpacingCtx;
    if ('letterSpacing' in target) {
        target.letterSpacing = `${px}px`;
    }
}

function setFont(ctx: CanvasRenderingContext2D, font: string, letterSpacing = 0): void {
    ctx.font = font;
    setLetterSpacing(ctx, letterSpacing);
}

function pathRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    const radius = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.arcTo(x + w, y, x + w, y + radius, radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
    ctx.lineTo(x + radius, y + h);
    ctx.arcTo(x, y + h, x, y + h - radius, radius);
    ctx.lineTo(x, y + radius);
    ctx.arcTo(x, y, x + radius, y, radius);
    ctx.closePath();
}

function drawCover(
    ctx: CanvasRenderingContext2D,
    image: CanvasImageSource,
    imageWidth: number,
    imageHeight: number,
    x: number,
    y: number,
    w: number,
    h: number
): void {
    const iw = imageWidth > 0 ? imageWidth : 1;
    const ih = imageHeight > 0 ? imageHeight : 1;
    const ratio = Math.max(w / iw, h / ih);
    const sw = Math.min(iw, w / ratio);
    const sh = Math.min(ih, h / ratio);
    const sx = Math.max(0, (iw - sw) / 2);
    const sy = Math.max(0, (ih - sh) / 2);
    ctx.drawImage(image, sx, sy, sw, sh, x, y, w, h);
}

interface ShadowSpec {
    color: string;
    blur: number;
    offsetX?: number;
    offsetY?: number;
}

interface TextOptions {
    font: string;
    color: string;
    align?: CanvasTextAlign;
    baseline?: CanvasTextBaseline;
    letterSpacing?: number;
    maxWidth?: number;
    shadow?: ShadowSpec;
    /** 设备倍率：shadow 数值不随 CTM 缩放，手动乘倍率。 */
    k: number;
}

function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, opts: TextOptions): void {
    if (!text) return;
    ctx.save();
    setFont(ctx, opts.font, opts.letterSpacing ?? 0);
    ctx.fillStyle = opts.color;
    ctx.textAlign = opts.align ?? 'left';
    ctx.textBaseline = opts.baseline ?? 'middle';
    if (opts.shadow) {
        ctx.shadowColor = opts.shadow.color;
        ctx.shadowBlur = opts.shadow.blur * opts.k;
        ctx.shadowOffsetX = (opts.shadow.offsetX ?? 0) * opts.k;
        ctx.shadowOffsetY = (opts.shadow.offsetY ?? 0) * opts.k;
    }
    if (opts.maxWidth && opts.maxWidth > 0) {
        ctx.fillText(text, x, y, opts.maxWidth);
    } else {
        ctx.fillText(text, x, y);
    }
    ctx.restore();
}

function measureWith(ctx: CanvasRenderingContext2D, font: string, letterSpacing: number, text: string): number {
    ctx.save();
    setFont(ctx, font, letterSpacing);
    const width = ctx.measureText(text).width;
    ctx.restore();
    return width;
}

function wrapForCanvas(ctx: CanvasRenderingContext2D, text: string, font: string, letterSpacing: number, maxWidth: number, maxLines: number): string[] {
    ctx.save();
    setFont(ctx, font, letterSpacing);
    const lines = wrapShareText(text, maxWidth, maxLines, (sample) => ctx.measureText(sample).width);
    ctx.restore();
    return lines;
}

function ellipsizeCanvas(ctx: CanvasRenderingContext2D, text: string, font: string, letterSpacing: number, maxWidth: number): string {
    ctx.save();
    setFont(ctx, font, letterSpacing);
    let result = text;
    if (ctx.measureText(result).width > maxWidth) {
        const chars = Array.from(result);
        while (chars.length > 0 && ctx.measureText(chars.join('') + '…').width > maxWidth) {
            chars.pop();
        }
        result = chars.join('').trimEnd() + '…';
    }
    ctx.restore();
    return result;
}

function fitBox(w0: number, h0: number, maxW: number, maxH: number): { w: number; h: number } {
    const ratio = w0 / h0;
    let w = maxW;
    let h = maxW / ratio;
    if (h > maxH) {
        h = maxH;
        w = maxH * ratio;
    }
    return { w, h };
}

interface PhotoFrameOptions {
    radius: number;
    fill?: string;
    border?: string;
    shadows?: ShadowSpec[];
    filter?: string;
}

function drawPhotoFrame(
    ctx: CanvasRenderingContext2D,
    input: ShareCardRenderInput,
    x: number,
    y: number,
    w: number,
    h: number,
    opts: PhotoFrameOptions,
    k: number
): void {
    const shadows = opts.shadows || [];
    // 用不透明底色承载阴影；绘制图像之前先画阴影形状
    for (const shadow of shadows) {
        ctx.save();
        ctx.shadowColor = shadow.color;
        ctx.shadowBlur = shadow.blur * k;
        ctx.shadowOffsetX = (shadow.offsetX ?? 0) * k;
        ctx.shadowOffsetY = (shadow.offsetY ?? 0) * k;
        ctx.fillStyle = opts.fill || '#ffffff';
        pathRoundRect(ctx, x, y, w, h, opts.radius);
        ctx.fill();
        ctx.restore();
    }
    ctx.save();
    pathRoundRect(ctx, x, y, w, h, opts.radius);
    ctx.clip();
    if (opts.filter && 'filter' in ctx) {
        ctx.filter = opts.filter;
    }
    drawCover(ctx, input.image, input.imageWidth, input.imageHeight, x, y, w, h);
    ctx.restore();
    if (opts.border) {
        ctx.save();
        ctx.strokeStyle = opts.border;
        ctx.lineWidth = 1;
        pathRoundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, Math.max(0, opts.radius - 0.5));
        ctx.stroke();
        ctx.restore();
    }
}

interface BrandOptions {
    color: string;
    liveOpacity: number;
    size?: number;
    dotHalo?: boolean;
}

/** 绘制 1900.live 品牌（圆点 + SmileySans 文字），返回右边界 x。 */
function drawBrand(ctx: CanvasRenderingContext2D, x: number, centerY: number, opts: BrandOptions, k: number): number {
    const size = opts.size ?? 26;
    if (opts.dotHalo) {
        ctx.save();
        ctx.fillStyle = 'rgba(245,134,52,.16)';
        ctx.beginPath();
        ctx.arc(x + 5, centerY, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
    ctx.save();
    ctx.fillStyle = ORANGE;
    ctx.beginPath();
    ctx.arc(x + 5, centerY, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const textX = x + 20;
    const font = `400 ${size}px ${BRAND}`;
    const mainWidth = measureWith(ctx, font, size * 0.02, '1900');
    const liveWidth = measureWith(ctx, font, size * 0.02, '.live');
    drawText(ctx, '1900', textX, centerY, {
        font,
        color: opts.color,
        letterSpacing: size * 0.02,
        k
    });
    ctx.save();
    ctx.globalAlpha = opts.liveOpacity;
    drawText(ctx, '.live', textX + mainWidth, centerY, {
        font,
        color: opts.color,
        letterSpacing: size * 0.02,
        k
    });
    ctx.restore();
    return textX + mainWidth + liveWidth;
}

interface ChipOptions {
    x: number;
    y: number;
    height: number;
    fontSize: number;
    padX: number;
    background: string;
    color: string;
    border?: string;
    radius?: number;
    letterSpacing?: number;
    maxWidth?: number;
}

function chipWidth(ctx: CanvasRenderingContext2D, text: string, fontSize: number, padX: number, letterSpacing = 0): number {
    const font = `500 ${fontSize}px ${SANS}`;
    return measureWith(ctx, font, letterSpacing, text) + padX * 2 + (letterSpacing ? letterSpacing : 0);
}

function drawChip(ctx: CanvasRenderingContext2D, text: string, opts: ChipOptions, k: number): number {
    const letterSpacing = opts.letterSpacing ?? opts.fontSize * 0.06;
    const width = Math.min(opts.maxWidth ?? Number.POSITIVE_INFINITY, chipWidth(ctx, text, opts.fontSize, opts.padX, 0));
    ctx.save();
    pathRoundRect(ctx, opts.x, opts.y, width, opts.height, opts.radius ?? opts.height / 2);
    ctx.fillStyle = opts.background;
    ctx.fill();
    if (opts.border) {
        ctx.strokeStyle = opts.border;
        ctx.lineWidth = 1;
        pathRoundRect(ctx, opts.x + 0.5, opts.y + 0.5, width - 1, opts.height - 1, (opts.radius ?? opts.height / 2) - 0.5);
        ctx.stroke();
    }
    ctx.restore();
    drawText(ctx, text, opts.x + width / 2, opts.y + opts.height / 2, {
        font: `500 ${opts.fontSize}px ${SANS}`,
        color: opts.color,
        align: 'center',
        baseline: 'middle',
        letterSpacing,
        maxWidth: width - opts.padX * 2,
        k
    });
    return width;
}

interface TagRowOptions {
    x: number;
    y: number;
    maxWidth: number;
    tags: string[];
    fontSize: number;
    padX: number;
    height: number;
    gap: number;
    background: string;
    color: string;
    border?: string;
}

function drawTagRow(ctx: CanvasRenderingContext2D, opts: TagRowOptions, k: number): number {
    let cursor = opts.x;
    let count = 0;
    for (const tag of opts.tags.slice(0, 3)) {
        const width = chipWidth(ctx, tag, opts.fontSize, opts.padX, 0);
        const left = opts.maxWidth - (cursor - opts.x);
        if (count > 0 && width > left) break;
        const clipped = Math.min(width, Math.max(0, left));
        drawChip(
            ctx,
            tag,
            {
                x: cursor,
                y: opts.y,
                height: opts.height,
                fontSize: opts.fontSize,
                padX: opts.padX,
                background: opts.background,
                color: opts.color,
                border: opts.border,
                maxWidth: clipped
            },
            k
        );
        cursor += width + opts.gap;
        count += 1;
    }
    return count;
}

/* ------------------------------ V1 极简白底 ------------------------------ */

function drawV1(ctx: CanvasRenderingContext2D, input: ShareCardRenderInput, k: number): void {
    const { photo, albumTitle } = input;
    const W = 1200;
    const H = 630;
    const colX = 532;
    const colW = 608;
    const colTop = 62;
    const colBottom = 568;

    ctx.fillStyle = '#faf9f7';
    ctx.fillRect(0, 0, W, H);

    const box = fitBox(input.imageWidth, input.imageHeight, 420, 510);
    const left = 60 + (420 - box.w) / 2;
    const top = 60 + (510 - box.h) / 2;
    drawPhotoFrame(
        ctx,
        input,
        left,
        top,
        box.w,
        box.h,
        {
            radius: 16,
            fill: '#fff',
            shadows: [
                { color: 'rgba(0,0,0,.22)', blur: 60, offsetY: 24 },
                { color: 'rgba(0,0,0,.12)', blur: 14, offsetY: 4 }
            ]
        },
        k
    );

    // 顶部品牌行
    const headerCenter = colTop + 16;
    drawBrand(ctx, colX, headerCenter, { color: '#191817', liveOpacity: 0.45, size: 26, dotHalo: true }, k);
    drawText(ctx, `PHOTO / ${albumTitle}`, colX + colW, headerCenter, {
        font: `600 12px ${SANS}`,
        color: '#9a958d',
        align: 'right',
        baseline: 'middle',
        letterSpacing: 3.1,
        maxWidth: 280,
        k
    });

    // 标题
    const title = photo.title || '未命名照片';
    const titleSize = title.length > 7 ? 42 : 48;
    const titleFont = `800 ${titleSize}px ${SANS}`;
    const titleLH = titleSize * 1.25;
    let cursor = colTop + 31 + 44;
    for (const line of wrapForCanvas(ctx, title, titleFont, 0, colW, 3)) {
        drawText(ctx, line, colX, cursor + titleLH / 2, {
            font: titleFont,
            color: '#191817',
            baseline: 'middle',
            k
        });
        cursor += titleLH;
    }

    // 说明
    if (photo.caption) {
        cursor += 20;
        const capFont = `400 19px ${SANS}`;
        const capLH = 19 * 1.72;
        for (const line of wrapForCanvas(ctx, photo.caption, capFont, 0, 570, 3)) {
            drawText(ctx, line, colX, cursor + capLH / 2, {
                font: capFont,
                color: '#6f6a63',
                baseline: 'middle',
                k
            });
            cursor += capLH;
        }
    }

    // 底部信息区（固定锚定在列底部）
    const bottomRowH = 26 + 7 + 23;
    const bottomRowTop = colBottom - bottomRowH;
    const dividerY = bottomRowTop - 18;
    const tagH = 31;
    const tagY = dividerY - 20 - tagH;

    drawTagRow(
        ctx,
        {
            x: colX,
            y: tagY,
            maxWidth: colW,
            tags: photo.tags || [],
            fontSize: 15,
            padX: 14,
            height: tagH,
            gap: 8,
            background: '#efeae2',
            color: '#6f6a63'
        },
        k
    );

    ctx.save();
    ctx.fillStyle = '#e6e0d6';
    ctx.fillRect(colX, dividerY, colW, 1);
    ctx.restore();

    drawText(ctx, shareMetaLine(photo) || 'Shot on 1900.live', colX, bottomRowTop + 13, {
        font: `600 19px ${SANS}`,
        color: '#3c3935',
        baseline: 'middle',
        letterSpacing: 0.7,
        maxWidth: 390,
        k
    });
    drawText(ctx, shareExpoLine(photo), colX, bottomRowTop + 26 + 7 + 11.5, {
        font: `500 17px ${SANS}`,
        color: '#8d877e',
        baseline: 'middle',
        letterSpacing: 0.6,
        maxWidth: 390,
        k
    });

    // 右下日期与橙色短线
    const date = shareDateLabel(photo);
    ctx.save();
    ctx.fillStyle = ORANGE;
    pathRoundRect(ctx, colX + colW - 80, colBottom - 4, 80, 4, 2);
    ctx.fill();
    ctx.restore();
    if (date) {
        drawText(ctx, date, colX + colW, colBottom - 4 - 14 - 11, {
            font: `600 18px ${SANS}`,
            color: '#8d877e',
            align: 'right',
            baseline: 'middle',
            letterSpacing: 0.7,
            k
        });
    }
}

/* ------------------------------ V2 暗调毛玻璃 ------------------------------ */

function drawBlurredBackdrop(
    ctx: CanvasRenderingContext2D,
    input: ShareCardRenderInput,
    W: number,
    H: number,
    blur: number,
    brightness: number,
    saturate: number,
    bleed: number
): void {
    // 先缩到很小的离屏画布再放大，低端浏览器没有 ctx.filter 时也能得到柔和底色
    const small = document.createElement('canvas');
    const sw = 96;
    const sh = Math.max(1, Math.round((96 * H) / W));
    small.width = sw;
    small.height = sh;
    const smallCtx = small.getContext('2d');
    if (!smallCtx) return;
    drawCover(smallCtx, input.image, input.imageWidth, input.imageHeight, 0, 0, sw, sh);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const supportsFilter = typeof (ctx as { filter?: unknown }).filter === 'string';
    if (supportsFilter) {
        ctx.filter = `blur(${blur}px) brightness(${brightness}) saturate(${saturate})`;
    }
    ctx.drawImage(small, -bleed, -bleed, W + bleed * 2, H + bleed * 2);
    ctx.restore();
    if (!supportsFilter) {
        ctx.save();
        ctx.fillStyle = `rgba(10,10,12,${Math.min(0.7, Math.max(0.3, 1 - brightness) * 0.72)})`;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
    }
}

function drawV2(ctx: CanvasRenderingContext2D, input: ShareCardRenderInput, k: number): void {
    const { photo, albumTitle } = input;
    const W = 1200;
    const H = 630;

    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, W, H);
    drawBlurredBackdrop(ctx, input, W, H, 70, 0.42, 1.25, 120);

    const overlay = ctx.createLinearGradient(0, 0, W, H * 0.6);
    overlay.addColorStop(0, 'rgba(10,10,12,.62)');
    overlay.addColorStop(0.48, 'rgba(10,10,12,.38)');
    overlay.addColorStop(1, 'rgba(10,10,12,.72)');
    ctx.save();
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    const box = fitBox(input.imageWidth, input.imageHeight, 382, 510);
    const left = 60 + (382 - box.w) / 2;
    const top = 60 + (510 - box.h) / 2;
    drawPhotoFrame(
        ctx,
        input,
        left,
        top,
        box.w,
        box.h,
        {
            radius: 24,
            fill: '#1b1c20',
            border: 'rgba(255,255,255,.22)',
            shadows: [{ color: 'rgba(0,0,0,.55)', blur: 70, offsetY: 30 }]
        },
        k
    );

    // 右侧玻璃卡
    const cardX = 482;
    const cardY = 60;
    const cardW = 658;
    const cardH = 510;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = 80 * k;
    ctx.shadowOffsetY = 30 * k;
    ctx.fillStyle = 'rgba(22,22,25,.52)';
    pathRoundRect(ctx, cardX, cardY, cardW, cardH, 26);
    ctx.fill();
    ctx.restore();

    ctx.save();
    pathRoundRect(ctx, cardX, cardY, cardW, cardH, 26);
    ctx.clip();
    // 重画一层更亮的背景作毛玻璃底，再叠深色半透明层
    drawBlurredBackdrop(ctx, input, W, H, 30, 0.36, 1.4, 120);
    ctx.fillStyle = 'rgba(22,22,25,.52)';
    ctx.fillRect(cardX, cardY, cardW, cardH);
    const sheen = ctx.createLinearGradient(cardX, cardY, cardX + cardW * 0.75, cardY + cardH * 0.9);
    sheen.addColorStop(0, 'rgba(255,255,255,.10)');
    sheen.addColorStop(0.42, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.14)';
    ctx.lineWidth = 1;
    pathRoundRect(ctx, cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, 25.5);
    ctx.stroke();
    ctx.restore();

    const innerX = 524;
    const innerTop = 98;
    const innerW = 574;
    const innerBottom = 532;

    // 头部
    const headerCenter = innerTop + 16;
    const brandEnd = drawBrand(ctx, innerX, headerCenter, { color: '#ffffff', liveOpacity: 0.55, size: 26, dotHalo: true }, k);
    drawText(ctx, 'PHOTOS', brandEnd + 10, headerCenter + 1, {
        font: `600 11px ${SANS}`,
        color: 'rgba(255,255,255,.6)',
        baseline: 'middle',
        letterSpacing: 3.1,
        k
    });
    const date = shareDateLabel(photo);
    if (date) {
        drawText(ctx, date, innerX + innerW, headerCenter, {
            font: `500 14px ${SANS}`,
            color: 'rgba(255,255,255,.5)',
            align: 'right',
            baseline: 'middle',
            letterSpacing: 0.6,
            k
        });
    }

    // 标题
    const title = photo.title || '未命名照片';
    const titleSize = title.length > 7 ? 42 : 48;
    const titleFont = `800 ${titleSize}px ${SANS}`;
    const titleLH = titleSize * 1.24;
    let cursor = innerTop + 31 + 42;
    for (const line of wrapForCanvas(ctx, title, titleFont, 0, innerW, 3)) {
        drawText(ctx, line, innerX, cursor + titleLH / 2, {
            font: titleFont,
            color: '#ffffff',
            baseline: 'middle',
            k
        });
        cursor += titleLH;
    }

    // 说明
    if (photo.caption) {
        cursor += 14;
        const capFont = `400 18px ${SANS}`;
        const capLH = 18 * 1.66;
        for (const line of wrapForCanvas(ctx, photo.caption, capFont, 0, 560, 2)) {
            drawText(ctx, line, innerX, cursor + capLH / 2, {
                font: capFont,
                color: 'rgba(255,255,255,.72)',
                baseline: 'middle',
                k
            });
            cursor += capLH;
        }
    }

    // 底部
    const row2H = 29;
    const row2Top = innerBottom - row2H;
    const metaCenter = row2Top - 14 - 11;
    const dividerY = metaCenter - 11 - 18;
    const tagH = 31;
    const tagY = dividerY - 20 - tagH;

    drawTagRow(
        ctx,
        {
            x: innerX,
            y: tagY,
            maxWidth: innerW,
            tags: photo.tags || [],
            fontSize: 15,
            padX: 14,
            height: tagH,
            gap: 8,
            background: 'rgba(255,255,255,.10)',
            color: 'rgba(255,255,255,.78)',
            border: 'rgba(255,255,255,.14)'
        },
        k
    );

    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,.14)';
    ctx.fillRect(innerX, dividerY, innerW, 1);
    ctx.restore();

    const metaText = [shareMetaLine(photo), shareExpoLine(photo)].filter(Boolean).join(' · ') || '1900.live';
    const metaFont = `500 17px ${SANS}`;
    drawText(ctx, ellipsizeCanvas(ctx, metaText, metaFont, 0.6, innerW), innerX, metaCenter, {
        font: metaFont,
        color: 'rgba(255,255,255,.82)',
        baseline: 'middle',
        letterSpacing: 0.6,
        k
    });

    // 底部行：相册名 + 网址胶囊
    const row2Center = row2Top + row2H / 2;
    drawText(ctx, albumTitle, innerX, row2Center, {
        font: `500 13px ${SANS}`,
        color: 'rgba(255,255,255,.42)',
        baseline: 'middle',
        letterSpacing: 1.6,
        maxWidth: 320,
        k
    });
    const linkText = '1900.live/photos';
    const linkFont = `500 13px ${SANS}`;
    const linkW = measureWith(ctx, linkFont, 0.6, linkText) + 24;
    const pillH = 27;
    const pillX = innerX + innerW - linkW;
    const pillY = row2Center - pillH / 2;
    ctx.save();
    pathRoundRect(ctx, pillX, pillY, linkW, pillH, pillH / 2);
    ctx.fillStyle = 'rgba(255,255,255,.08)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.12)';
    ctx.lineWidth = 1;
    pathRoundRect(ctx, pillX + 0.5, pillY + 0.5, linkW - 1, pillH - 1, (pillH - 1) / 2);
    ctx.stroke();
    ctx.restore();
    drawText(ctx, linkText, pillX + linkW / 2, row2Center, {
        font: linkFont,
        color: 'rgba(255,255,255,.68)',
        align: 'center',
        baseline: 'middle',
        letterSpacing: 0.6,
        k
    });
}

/* ------------------------------ V3 杂志画报 ------------------------------ */

function drawV3(ctx: CanvasRenderingContext2D, input: ShareCardRenderInput, k: number): void {
    const { photo, albumTitle } = input;
    const W = 1200;
    const H = 630;

    ctx.fillStyle = '#f1ece3';
    ctx.fillRect(0, 0, W, H);
    const paper = ctx.createLinearGradient(0, 0, 0, H);
    paper.addColorStop(0, '#f4f0e8');
    paper.addColorStop(1, '#ece6db');
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(144, 50, 0, 144, 50, 680);
    glow.addColorStop(0, 'rgba(255,255,255,.75)');
    glow.addColorStop(0.46, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    const colX = 64;
    const colTop = 56;
    const colW = 500;
    const colBottom = 574;

    // 头部：品牌 + PHOTO JOURNAL
    const headerCenter = colTop + 16;
    const brandEnd = drawBrand(ctx, colX, headerCenter, { color: '#24211d', liveOpacity: 1, size: 26, dotHalo: false }, k);
    ctx.save();
    ctx.fillStyle = '#b9b1a3';
    ctx.fillRect(brandEnd + 14, headerCenter, 34, 1);
    ctx.restore();
    drawText(ctx, 'PHOTO JOURNAL', brandEnd + 14 + 34 + 14, headerCenter, {
        font: `600 11px ${SANS}`,
        color: '#8b8478',
        baseline: 'middle',
        letterSpacing: 3.3,
        k
    });

    // 年份行
    const yearRowTop = colTop + 31 + 36;
    const yearRowCenter = yearRowTop + 23;
    const date = shareDateLabel(photo);
    const [yyyy, rest] = date ? date.split('.') : ['', ''];
    const restText = [rest, albumTitle].filter(Boolean).join(' · ');
    const yearText = yyyy || '—';
    const yearFont = `400 38px ${BRAND}`;
    drawText(ctx, yearText, colX, yearRowCenter, {
        font: yearFont,
        color: ORANGE,
        baseline: 'middle',
        letterSpacing: 0.8,
        k
    });
    const yearEnd = colX + measureWith(ctx, yearFont, 0.8, yearText);
    ctx.save();
    ctx.fillStyle = '#c9c1b4';
    ctx.fillRect(yearEnd + 14, yearRowCenter - 2, 28, 1);
    ctx.restore();
    drawText(ctx, restText, yearEnd + 14 + 28 + 14, yearRowCenter, {
        font: `500 16px ${SANS}`,
        color: '#8b8478',
        baseline: 'middle',
        letterSpacing: 3.2,
        maxWidth: 300,
        k
    });

    // 标题（衬线）
    const title = photo.title || '未命名照片';
    const titleSize = title.length > 6 ? 44 : 52;
    const titleFont = `900 ${titleSize}px ${SERIF}`;
    const titleLH = titleSize * 1.28;
    let cursor = yearRowTop + 46 + 20;
    for (const line of wrapForCanvas(ctx, title, titleFont, 0, colW, 3)) {
        drawText(ctx, line, colX, cursor + titleLH / 2, {
            font: titleFont,
            color: '#24211d',
            baseline: 'middle',
            k
        });
        cursor += titleLH;
    }

    // 说明（衬线）
    if (photo.caption) {
        cursor += 18;
        const capFont = `400 17px ${SERIF}`;
        const capLH = 17 * 1.82;
        for (const line of wrapForCanvas(ctx, photo.caption, capFont, 0, 440, 2)) {
            drawText(ctx, line, colX, cursor + capLH / 2, {
                font: capFont,
                color: '#5f594f',
                baseline: 'middle',
                k
            });
            cursor += capLH;
        }
    }

    // 标签
    if (photo.tags && photo.tags.length) {
        cursor += 14;
        const tagH = 24;
        drawTagRow(
            ctx,
            {
                x: colX,
                y: cursor,
                maxWidth: colW,
                tags: photo.tags,
                fontSize: 13,
                padX: 12,
                height: tagH,
                gap: 6,
                background: 'rgba(36,33,29,.06)',
                color: '#5f594f'
            },
            k
        );
    }

    // 底部四格参数
    const cellH = 36;
    const rowGap = 10;
    const row2Top = colBottom - cellH;
    const row1Top = row2Top - rowGap - cellH;
    const dividerY = row1Top - 16;

    ctx.save();
    ctx.fillStyle = '#d6cec0';
    ctx.fillRect(colX, dividerY, colW, 1);
    ctx.restore();

    const exif = photo.exif || {};
    const camera = shareCameraModel(photo) || '1900.live';
    const exposure = [exif.exposureTime, exif.iso ? `ISO ${exif.iso}` : ''].filter(Boolean).join(' · ') || '—';
    const lens = [exif.focalLength, exif.fNumber ? `f/${exif.fNumber}` : ''].filter(Boolean).join(' · ') || '—';
    const cells: Array<[string, string, number, number]> = [
        ['CAMERA', camera, colX, row1Top],
        ['EXPOSURE', exposure, colX + 262, row1Top],
        ['LENS', lens, colX, row2Top],
        ['DATE', date || '—', colX + 262, row2Top]
    ];
    for (const [label, value, x, top] of cells) {
        drawText(ctx, label, x, top + 6, {
            font: `600 10px ${SANS}`,
            color: '#9a9285',
            baseline: 'middle',
            letterSpacing: 2.4,
            k
        });
        drawText(ctx, ellipsizeCanvas(ctx, value, `500 15px ${SANS}`, 0.6, 238), x, top + 25.5, {
            font: `500 15px ${SANS}`,
            color: '#2f2b25',
            baseline: 'middle',
            letterSpacing: 0.6,
            k
        });
    }

    // 右侧照片：500×534 区域内按比例居中
    const box = fitBox(input.imageWidth, input.imageHeight, 500, 534);
    const left = 640 + (500 - box.w) / 2;
    const top = 48 + (534 - box.h) / 2;
    drawPhotoFrame(
        ctx,
        input,
        left,
        top,
        box.w,
        box.h,
        {
            radius: 4,
            fill: '#f1ece3',
            shadows: [{ color: 'rgba(60,45,25,.28)', blur: 60, offsetY: 26 }],
            filter: 'saturate(.94) contrast(1.02)'
        },
        k
    );
}

/* ------------------------------ V4 全幅沉浸 ------------------------------ */

function drawV4(ctx: CanvasRenderingContext2D, input: ShareCardRenderInput, k: number): void {
    const { photo, albumTitle } = input;
    const W = 1200;
    const H = shareCardDimensions('v4', input.imageWidth, input.imageHeight).height;
    const compact = H < 520;
    const padX = compact ? 40 : 60;
    const topPad = compact ? 24 : 48;
    const bottomPad = compact ? 24 : 46;
    const centerY = topPad + 15;

    ctx.fillStyle = '#0d0d0f';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    drawCover(ctx, input.image, input.imageWidth, input.imageHeight, 0, 0, W, H);
    ctx.restore();

    const shade = ctx.createLinearGradient(0, 0, 0, H);
    shade.addColorStop(0, 'rgba(0,0,0,.42)');
    shade.addColorStop(0.26, 'rgba(0,0,0,0)');
    shade.addColorStop(0.44, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,.72)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);

    // 顶部左：品牌 + PHOTOS / 相册
    const brandEnd = drawBrand(ctx, padX, centerY, { color: '#ffffff', liveOpacity: 0.65, size: 26, dotHalo: true }, k);
    const labelText = `PHOTOS / ${albumTitle}`;
    const labelSize = compact ? 11 : 12;
    const labelFont = `600 ${labelSize}px ${SANS}`;
    const labelX = brandEnd + (compact ? 16 : 26);
    drawText(ctx, labelText, labelX, centerY + 1, {
        font: labelFont,
        color: 'rgba(255,255,255,.78)',
        baseline: 'middle',
        letterSpacing: labelSize * 0.26,
        maxWidth: 320,
        shadow: { color: 'rgba(0,0,0,.4)', blur: 12, offsetY: 2 },
        k
    });
    const labelW = measureWith(ctx, labelFont, labelSize * 0.26, labelText);

    // 顶部右：标签
    if (photo.tags && photo.tags.length) {
        const tagFontSize = compact ? 12 : 15;
        const tagH = compact ? 27 : 31;
        const tagPadX = compact ? 10 : 14;
        const rightX = W - padX;
        const available = Math.max(0, rightX - (labelX + labelW) - 24);
        const chosen: Array<{ text: string; width: number }> = [];
        let used = 0;
        for (const tag of photo.tags.slice(0, 3)) {
            const width = chipWidth(ctx, tag, tagFontSize, tagPadX, 0);
            if (used > 0 && used + width + 8 > available) break;
            chosen.push({ text: tag, width });
            used += width + 8;
        }
        let tagX = rightX - (used > 0 ? used - 8 : 0);
        for (const item of chosen) {
            drawChip(
                ctx,
                item.text,
                {
                    x: tagX,
                    y: topPad,
                    height: tagH,
                    fontSize: tagFontSize,
                    padX: tagPadX,
                    background: 'rgba(255,255,255,.14)',
                    color: '#ffffff',
                    border: 'rgba(255,255,255,.22)'
                },
                k
            );
            tagX += item.width + 8;
        }
    }

    // 底部信息行
    const rowH = compact ? 27 : 38;
    const rowTop = H - bottomPad - rowH;
    const rowCenter = rowTop + rowH / 2;
    const date = shareDateLabel(photo);
    let cursorX = padX;
    if (date) {
        const dateFontSize = compact ? 14 : 17;
        const dateFont = `500 ${dateFontSize}px ${SANS}`;
        const dateLetter = 0.6;
        const dateW = measureWith(ctx, dateFont, dateLetter, date) + (compact ? 20 : 32);
        ctx.save();
        pathRoundRect(ctx, cursorX, rowTop, dateW, rowH, rowH / 2);
        ctx.fillStyle = 'rgba(0,0,0,.34)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.16)';
        ctx.lineWidth = 1;
        pathRoundRect(ctx, cursorX + 0.5, rowTop + 0.5, dateW - 1, rowH - 1, (rowH - 1) / 2);
        ctx.stroke();
        ctx.restore();
        drawText(ctx, date, cursorX + dateW / 2, rowCenter, {
            font: dateFont,
            color: 'rgba(255,255,255,.86)',
            align: 'center',
            baseline: 'middle',
            letterSpacing: dateLetter,
            k
        });
        cursorX += dateW + (compact ? 12 : 18);
    }

    const linkText = '1900.live/photos';
    const linkSize = compact ? 12 : 14;
    const linkFont = `500 ${linkSize}px ${SANS}`;
    const linkLetter = 1.9;
    const linkW = measureWith(ctx, linkFont, linkLetter, linkText);
    drawText(ctx, linkText, W - padX, rowCenter, {
        font: linkFont,
        color: 'rgba(255,255,255,.62)',
        align: 'right',
        baseline: 'middle',
        letterSpacing: linkLetter,
        k
    });

    const exifParts = shareFullExifParts(photo);
    const exifX = cursorX;
    const exifMax = Math.max(0, W - padX - linkW - 18 - exifX);
    if (exifParts.length) {
        const exifSize = compact ? 14 : 17;
        const exifFont = `500 ${exifSize}px ${SANS}`;
        const exifLetter = 0.6;
        // 用 &nbsp;·&nbsp; 的分段宽度拼一行，超宽则整体省略
        const separator = '  ·  ';
        const exifText = exifParts.join(separator);
        drawText(ctx, ellipsizeCanvas(ctx, exifText, exifFont, exifLetter, exifMax), exifX, rowCenter, {
            font: exifFont,
            color: 'rgba(255,255,255,.86)',
            baseline: 'middle',
            letterSpacing: exifLetter,
            shadow: { color: 'rgba(0,0,0,.5)', blur: 14, offsetY: 2 },
            k
        });
    } else {
        drawText(ctx, '无 EXIF', exifX, rowCenter, {
            font: `500 ${compact ? 13 : 15}px ${SANS}`,
            color: 'rgba(255,255,255,.6)',
            baseline: 'middle',
            letterSpacing: 1,
            k
        });
    }

    // 底部往上排版：标题、说明
    const title = photo.title || '未命名照片';
    const titleSize = compact ? 34 : title.length > 7 ? 50 : 58;
    const titleFont = `800 ${titleSize}px ${SANS}`;
    const titleLH = titleSize * 1.15;
    const titleLines = wrapForCanvas(ctx, title, titleFont, 0.5, W - padX * 2, 2);
    const titleHeight = titleLines.length * titleLH;

    const capFontSize = compact ? 15 : 19;
    const capFont = `400 ${capFontSize}px ${SANS}`;
    const capLH = capFontSize * 1.6;
    const capLines = photo.caption ? wrapForCanvas(ctx, photo.caption, capFont, 0, 760, compact ? 1 : 2) : [];
    const capHeight = capLines.length * capLH;

    const capBottom = rowTop - (compact ? 10 : 22);
    const capTop = capBottom - capHeight;
    for (let i = 0; i < capLines.length; i += 1) {
        drawText(ctx, capLines[i], padX, capTop + capLH * (i + 0.5), {
            font: capFont,
            color: 'rgba(255,255,255,.82)',
            baseline: 'middle',
            shadow: { color: 'rgba(0,0,0,.45)', blur: 16, offsetY: 2 },
            k
        });
    }

    const titleBottom = (capLines.length ? capTop : capBottom) - (compact ? 6 : 12);
    const titleTop = titleBottom - titleHeight;
    for (let i = 0; i < titleLines.length; i += 1) {
        drawText(ctx, titleLines[i], padX, titleTop + titleLH * (i + 0.5), {
            font: titleFont,
            color: '#ffffff',
            baseline: 'middle',
            letterSpacing: 0.5,
            shadow: { color: 'rgba(0,0,0,.45)', blur: 30, offsetY: 4 },
            k
        });
    }
}

/* ------------------------------ 入口 ------------------------------ */

/**
 * 在指定 canvas 上绘制分享图。canvas 尺寸会被设为设计尺寸 × scale（默认按 2×/6MP 规则）。
 */
export function renderShareCard(canvas: HTMLCanvasElement, style: ShareCardStyleId, input: ShareCardRenderInput, options: RenderOptions = {}): void {
    const dims = shareCardDimensions(style, input.imageWidth, input.imageHeight);
    const scale = options.scale && options.scale > 0 ? options.scale : shareCardOutputScale(dims.width, dims.height);
    canvas.width = Math.max(1, Math.round(dims.width * scale));
    canvas.height = Math.max(1, Math.round(dims.height * scale));
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, dims.width, dims.height);
    if (style === 'v2') drawV2(ctx, input, scale);
    else if (style === 'v3') drawV3(ctx, input, scale);
    else if (style === 'v4') drawV4(ctx, input, scale);
    else drawV1(ctx, input, scale);
    ctx.restore();
}
