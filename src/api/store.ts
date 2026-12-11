/**
 * 兼容出口（过渡用）：把细粒度 store 重新聚合到一处。
 *
 * 新代码请直接 import 对应的细粒度模块：
 * - `./stores/ghost-store`      settings / postsAll / pages / authors / tags
 * - `./stores/memos-store`      memos / publicMemos
 * - `./stores/neodb-store`      neodb / neodbMarks / isPublishableNeodbMark
 * - `./stores/flux-store`       flux / fluxLost
 * - `./stores/activities-store` stravaActivities / stravaStartTime
 * - `./stores/reading-store`    reading
 * - `./stores/health-store`     healthDays / healthRatings
 * - `./stores/emby-store`       embyEntries
 * - `./stores/timeline-store`   allContent / timeline / timelineVisible / TIMELINE_INCLUDE_NEODB / TimelineEntry
 *
 * 保留本文件是为了单测与尚未迁移的调用方不被打断；页面/组件/lib 已改为细粒度 import，
 * 否则 `experimental.incrementalBuild` 会因为「所有页面都依赖同一个 store 模块」而全量重渲染。
 */
export * from './stores/ghost-store';
export * from './stores/memos-store';
export * from './stores/neodb-store';
export * from './stores/flux-store';
export * from './stores/activities-store';
export * from './stores/reading-store';
export * from './stores/health-store';
export * from './stores/emby-store';
export * from './stores/timeline-store';
