import type { CameraState, ScaleLimits } from './camera'
import { fitRect } from './camera'
import type { PhotoColor } from './color'
import { FILM_START_SCALE } from './layouts/film'
import type { GroupedLayout } from './layouts/grouped'
import { createGroupedLayout } from './layouts/grouped'
import { groupPhotos } from './layouts/grouping'
import { createSpectrumLayout } from './layouts/spectrum'
import type { WallLayout } from './layouts/wall'
import { createWallLayout, nearestWallCopy } from './layouts/wall'
import { maxScale } from './textures/tiers'
import type { Arrangement, CanvasPhoto, Size } from './types'

export const WALL_COLUMN_WIDTH = 248
export const WALL_GAP = 14
export const ISLAND_COLUMN_WIDTH = 220
export const ISLAND_GAP = 12
export const ISLAND_SPACING = 260
export const ISLAND_LABEL_HEIGHT = 56
export const FIT_PADDING = 96

const GROUPED_ZOOM_OUT_ALLOWANCE = 0.85
/** 照片墙缩放下限：高于胶片折叠阈值 0.2，避免误入胶片段与实例平方级膨胀 */
export const WALL_MIN_SCALE = 0.4
/** 照片墙缩放上限保护：兼顾鸟瞰与缩略图清晰度 */
export const WALL_MAX_SCALE = 2
const REFERENCE_VIEWPORT: Size = { width: 1920, height: 1200 }

export interface Scene {
  wall: WallLayout | null
  grouped: GroupedLayout | null
}

export const buildScene = (
  photos: CanvasPhoto[],
  colors: (PhotoColor | null)[],
  arrangement: Arrangement,
  viewport: Size,
): Scene => {
  if (arrangement === 'wall') {
    return {
      grouped: null,
      wall: createWallLayout(photos, {
        columnWidth: WALL_COLUMN_WIDTH,
        gap: WALL_GAP,
        minPeriod: {
          width: (Math.max(viewport.width, REFERENCE_VIEWPORT.width) * 2) / FILM_START_SCALE,
          height: (Math.max(viewport.height, REFERENCE_VIEWPORT.height) * 2) / FILM_START_SCALE,
        },
      }),
    }
  }
  const aspect = viewport.width / Math.max(1, viewport.height)
  if (arrangement === 'color') {
    return {
      wall: null,
      grouped: createSpectrumLayout(photos, colors, { columnWidth: ISLAND_COLUMN_WIDTH, gap: ISLAND_GAP, aspect }),
    }
  }
  return {
    wall: null,
    grouped: createGroupedLayout(groupPhotos(photos, arrangement), photos, {
      columnWidth: ISLAND_COLUMN_WIDTH,
      gap: ISLAND_GAP,
      islandGap: ISLAND_SPACING,
      labelHeight: ISLAND_LABEL_HEIGHT,
      aspect,
    }),
  }
}

/** 照片墙缩放区间：下限固定 0.4，上限按缩略图清晰度上限夹在 2x 内。 */
export const wallScaleLimits = (dpr: number): ScaleLimits => {
  const crispMax = maxScale(WALL_COLUMN_WIDTH, dpr)
  return { min: WALL_MIN_SCALE, max: Math.max(WALL_MIN_SCALE, Math.min(WALL_MAX_SCALE, crispMax)) }
}

export const sceneLimits = (grouped: GroupedLayout | null, viewport: Size, dpr: number): ScaleLimits => {
  if (!grouped) {
    return wallScaleLimits(dpr)
  }
  const max = maxScale(ISLAND_COLUMN_WIDTH, dpr)
  const fitted = Math.min(fitRect(grouped.bounds, viewport, FIT_PADDING).scale, max)
  return { min: fitted * GROUPED_ZOOM_OUT_ALLOWANCE, max }
}

/** 最新拍摄照片下标：按 dateTaken 解析时间取最大，缺日期/非法日期按 0，同时间稳定取靠前者。 */
export const newestPhotoIndex = (photos: CanvasPhoto[]): number => {
  if (photos.length === 0) {
    return -1
  }
  let bestIndex = 0
  let bestTime = Date.parse(photos[0].dateTaken || '') || 0
  for (let i = 1; i < photos.length; i++) {
    const time = Date.parse(photos[i].dateTaken || '') || 0
    if (time > bestTime) {
      bestTime = time
      bestIndex = i
    }
  }
  return bestIndex
}

export const sceneHome = (
  grouped: GroupedLayout | null,
  viewport: Size,
  limits: ScaleLimits,
  wall: WallLayout | null = null,
  photos: CanvasPhoto[] = [],
): CameraState => {
  if (!grouped) {
    const anchor = { x: viewport.width / 2, y: viewport.height / 2 }
    const targetIndex = newestPhotoIndex(photos)
    const copy = wall && targetIndex >= 0 ? nearestWallCopy(wall, targetIndex, anchor) : null
    if (copy) {
      return { x: copy.x + copy.w / 2, y: copy.y + copy.h / 2, scale: 1 }
    }
    return { ...anchor, scale: 1 }
  }
  const fitted = fitRect(grouped.bounds, viewport, FIT_PADDING)
  return { ...fitted, scale: Math.min(fitted.scale, limits.max) }
}
