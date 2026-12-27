/**
 * 分享图共享 Canvas 2D 绘制原语：圆角路径、裁切铺满、描边阴影、文字折行、品牌标识与标签胶囊。
 */
import { wrapShareText } from './meta';
import type { ShareCardRenderInput } from './types';

export const SANS = "'PingFang SC', 'Noto Sans CJK SC', 'Microsoft YaHei', sans-serif";
export const SERIF = "'Noto Serif CJK SC', 'Songti SC', 'SimSun', serif";
export const BRAND = "'ShareSmiley', 'PingFang SC', sans-serif";
export const ORANGE = '#F58634';

type LetterSpacingCtx = CanvasRenderingContext2D & { letterSpacing?: string };

function setLetterSpacing(ctx: CanvasRenderingContext2D, px: number): void {
    const target = ctx as LetterSpacingCtx;
    if ('letterSpacing' in target) {
        target.letterSpacing = `${px}px`;
    }
}

export function setFont(ctx: CanvasRenderingContext2D, font: string, letterSpacing = 0): void {
    ctx.font = font;
    setLetterSpacing(ctx, letterSpacing);
}

export function pathRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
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

export function drawCover(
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

export interface ShadowSpec {
    color: string;
    blur: number;
    offsetX?: number;
    offsetY?: number;
}

export interface TextOptions {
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

export function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, opts: TextOptions): void {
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

export function measureWith(ctx: CanvasRenderingContext2D, font: string, letterSpacing: number, text: string): number {
    ctx.save();
    setFont(ctx, font, letterSpacing);
    const width = ctx.measureText(text).width;
    ctx.restore();
    return width;
}

export function wrapForCanvas(ctx: CanvasRenderingContext2D, text: string, font: string, letterSpacing: number, maxWidth: number, maxLines: number): string[] {
    ctx.save();
    setFont(ctx, font, letterSpacing);
    const lines = wrapShareText(text, maxWidth, maxLines, (sample) => ctx.measureText(sample).width);
    ctx.restore();
    return lines;
}

export function ellipsizeCanvas(ctx: CanvasRenderingContext2D, text: string, font: string, letterSpacing: number, maxWidth: number): string {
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

export function fitBox(w0: number, h0: number, maxW: number, maxH: number): { w: number; h: number } {
    const ratio = w0 / h0;
    let w = maxW;
    let h = maxW / ratio;
    if (h > maxH) {
        h = maxH;
        w = maxH * ratio;
    }
    return { w, h };
}

export interface PhotoFrameOptions {
    radius: number;
    fill?: string;
    border?: string;
    shadows?: ShadowSpec[];
    filter?: string;
}

export function drawPhotoFrame(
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

export interface BrandOptions {
    color: string;
    liveOpacity: number;
    size?: number;
    dotHalo?: boolean;
}

/** 绘制 1900.live 品牌（圆点 + SmileySans 文字），返回右边界 x。 */
export function drawBrand(ctx: CanvasRenderingContext2D, x: number, centerY: number, opts: BrandOptions, k: number): number {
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

export interface ChipOptions {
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

export function chipWidth(ctx: CanvasRenderingContext2D, text: string, fontSize: number, padX: number, letterSpacing = 0): number {
    const font = `500 ${fontSize}px ${SANS}`;
    return measureWith(ctx, font, letterSpacing, text) + padX * 2 + (letterSpacing ? letterSpacing : 0);
}

export function drawChip(ctx: CanvasRenderingContext2D, text: string, opts: ChipOptions, k: number): number {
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

export interface TagRowOptions {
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

export function drawTagRow(ctx: CanvasRenderingContext2D, opts: TagRowOptions, k: number): number {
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

export function drawBlurredBackdrop(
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
