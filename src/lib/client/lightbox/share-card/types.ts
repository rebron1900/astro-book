/**
 * 分享图渲染输入与选项类型。
 */
import type { PhotoItem } from '../../../photos/types';

export interface RenderOptions {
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
