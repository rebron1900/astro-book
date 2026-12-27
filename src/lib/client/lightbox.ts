/**
 * 站内正文/随记图片灯箱（替代原 medium-zoom 运行时）——兼容 barrel。
 *
 * 三项核心体验设计保持不变：
 * 1. GPU 合成动效（FLIP）：外框始终按目标尺寸排版，开关全走 transform + clip-path，
 *    打开期间通过 data-lb-source 隐藏页面原图，避免半透明遮罩下出现重影。
 * 2. 切换逻辑：带方向位移的零竞态切图、邻近大图静默预加载、桌面键盘与触控板横滑切图、
 *    移动端双轴锁定手势（左右滑切图、上下拖跟手关闭），舞台不透明度恒为 1。
 * 3. 加载过渡：按视口与 DPR 挑清晰度，160ms 延迟转圈，decode() 后高清淡入，失败回退缩略图。
 *
 * 实现位置（src/lib/client/lightbox/）：
 * - geometry.ts：纯几何、候选图、缩放锚点与手势阈值判定；
 * - post-dom.ts：DOM 构建、尺寸同步与 EXIF 信息渲染；
 * - image-transition.ts：高清图缓存、预加载、磨砂占位与延迟转圈；
 * - gestures.ts：滚轮与双轴触控手势；
 * - controller.ts：单例装配、打开/关闭/切图与清理生命周期。
 */
export type { LightboxOptions, BoxRect, SourceRect, FlipGeometry, CandidateResult } from './lightbox/geometry';

export {
    ZOOM_DOUBLE_CLICK_SCALE,
    clampPanOffset,
    computeZoomAnchorOffset,
    fitBox,
    extractWidthHint,
    selectBestCandidate,
    computeFlipTransform,
    isRectVisibleInViewport
} from './lightbox/geometry';

export { openLightbox, close, resetLightbox, cleanupDetachedLightbox, isLightboxOpen } from './lightbox/controller';
