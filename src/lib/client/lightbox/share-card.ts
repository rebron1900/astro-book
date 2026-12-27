/**
 * 分享图生成（兼容 barrel）：实现已按职责拆分至 ./share-card/ 目录。
 * 原有全部导出与签名保持不变。
 */
export {
    SHARE_CARD_STYLES,
    shareCameraModel,
    shareDateLabel,
    shareMetaLine,
    shareExpoLine,
    shareFullExifParts,
    shareCardDimensions,
    shareCardOutputScale,
    wrapShareText,
    loadShareFont,
    loadShareImage,
    renderShareCard
} from './share-card/index';
export type {
    ShareCardStyleId,
    ShareCardStyleMeta,
    ShareImageAsset,
    ShareCardRenderInput,
    RenderOptions
} from './share-card/index';
