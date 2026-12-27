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
import { shareCardDimensions, shareCardOutputScale } from './meta';
import type { RenderOptions, ShareCardRenderInput } from './types';
import type { ShareCardStyleId } from './meta';
import { drawV1 } from './v1';
import { drawV2 } from './v2';
import { drawV3 } from './v3';
import { drawV4 } from './v4';

export {
    SHARE_CARD_STYLES,
    shareCameraModel,
    shareDateLabel,
    shareMetaLine,
    shareExpoLine,
    shareFullExifParts,
    shareCardDimensions,
    shareCardOutputScale,
    wrapShareText
} from './meta';
export type { ShareCardStyleId, ShareCardStyleMeta } from './meta';
export { loadShareFont, loadShareImage } from './assets';
export type { ShareImageAsset } from './assets';
export type { RenderOptions, ShareCardRenderInput } from './types';
export { drawV1, drawV2, drawV3, drawV4 };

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
