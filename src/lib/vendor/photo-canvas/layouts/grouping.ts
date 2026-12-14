import type { Arrangement, CanvasPhoto } from '../types'

export type GroupDimension = Exclude<Arrangement, 'wall' | 'color'>

export interface PhotoGroup {
  key: string
  kind: 'value' | 'other' | 'missing'
  label: string
  /** 非月份分组的照片时间跨度，如 2026.03–2026.10；月份分组本身就是时间，不填 */
  period?: string
  photoIndexes: number[]
}

export const MAX_ISLANDS = 60

const MONTH_PATTERN = /^(\d{4})-(\d{2})/

const monthOf = (photo: CanvasPhoto) => {
  const match = MONTH_PATTERN.exec(photo.dateTaken)
  return match ? { year: match[1], month: match[2] } : null
}

/** 与站点现有的中文分组标题保持一致：月份用「YYYY 年 M 月」，缺失分组用可读中文。 */
const MISSING_LABELS: Record<GroupDimension, string> = {
  month: '未知日期',
  camera: '未知器材',
  album: '未分类',
  tag: '无标签',
  rating: '未评分',
  location: '位置未记录',
}

const valuesOf = (photo: CanvasPhoto, dimension: GroupDimension, byYear: boolean): string[] => {
  if (dimension === 'month') {
    const date = monthOf(photo)
    if (!date) {
      return []
    }
    return [byYear ? `${date.year} 年` : `${date.year} 年 ${Number(date.month)} 月`]
  }
  if (dimension === 'camera') {
    return photo.camera ? [photo.camera] : []
  }
  if (dimension === 'album') {
    return photo.album ? [photo.album] : []
  }
  if (dimension === 'tag') {
    return photo.tags
  }
  if (dimension === 'rating') {
    const score = Number(photo.rating) || 0
    return score >= 1 && score <= 5 ? [`${score} 星`] : []
  }
  return photo.place ? [photo.place] : []
}

/** 一组照片的时间跨度：同月只显示一个月，否则显示起止。 */
const periodOf = (photos: CanvasPhoto[], photoIndexes: number[]): string => {
  const months = photoIndexes
    .map(photoIndex => {
      const match = MONTH_PATTERN.exec(photos[photoIndex].dateTaken)
      return match ? `${match[1]}.${match[2]}` : ''
    })
    .filter(Boolean)
    .sort()
  if (months.length === 0) {
    return ''
  }
  const first = months[0]
  const last = months[months.length - 1]
  return first === last ? first : `${first}–${last}`
}

const collect = (photos: CanvasPhoto[], dimension: GroupDimension, byYear: boolean) => {
  const groups = new Map<string, PhotoGroup>()
  const missing: number[] = []
  photos.forEach((photo, photoIndex) => {
    const values = valuesOf(photo, dimension, byYear)
    if (values.length === 0) {
      missing.push(photoIndex)
      return
    }
    for (const value of values) {
      let group = groups.get(value)
      if (!group) {
        group = { key: `v-${groups.size}`, kind: 'value', label: value, photoIndexes: [] }
        groups.set(value, group)
      }
      group.photoIndexes.push(photoIndex)
    }
  })
  return { groups: [...groups.values()], missing }
}

const capGroups = (groups: PhotoGroup[], reserved: number): PhotoGroup[] => {
  if (groups.length + reserved <= MAX_ISLANDS) {
    return groups
  }
  const keepCount = MAX_ISLANDS - reserved - 1
  const ranked = groups.map((group, order) => ({ group, order }))
  ranked.sort((a, b) => b.group.photoIndexes.length - a.group.photoIndexes.length || a.order - b.order)
  const kept = new Set(ranked.slice(0, keepCount).map(entry => entry.group))
  const merged = new Set<number>()
  for (const group of groups) {
    if (!kept.has(group)) {
      for (const photoIndex of group.photoIndexes) {
        merged.add(photoIndex)
      }
    }
  }
  return [
    ...groups.filter(group => kept.has(group)),
    { key: 'other', kind: 'other', label: '其他', photoIndexes: [...merged].sort((a, b) => a - b) },
  ]
}

export const groupPhotos = (photos: CanvasPhoto[], dimension: GroupDimension): PhotoGroup[] => {
  let collected = collect(photos, dimension, false)
  if (dimension === 'month' && collected.groups.length > MAX_ISLANDS) {
    collected = collect(photos, dimension, true)
  }
  // 月份分组保持 setPhotos 传入的顺序（调用方已按最新/最早排好），
  // 因此「最新优先 / 最早优先」会同时作用于群岛顺序和组内照片顺序。
  const ordered
    = dimension === 'month'
      ? collected.groups
      : dimension === 'rating'
        ? [...collected.groups].sort((a, b) => Number.parseInt(b.label, 10) - Number.parseInt(a.label, 10))
        : collected.groups
            .map((group, order) => ({ group, order }))
            .sort((a, b) => b.group.photoIndexes.length - a.group.photoIndexes.length || a.order - b.order)
            .map(entry => entry.group)
  const hasMissing = collected.missing.length > 0
  const capped = capGroups(ordered, hasMissing ? 1 : 0)
  const groups = hasMissing
    ? [...capped, { key: 'missing', kind: 'missing' as const, label: MISSING_LABELS[dimension], photoIndexes: collected.missing }]
    : capped
  if (dimension === 'month') {
    return groups
  }
  return groups.map(group => ({ ...group, period: periodOf(photos, group.photoIndexes) }))
}

export const availableArrangements = (photos: CanvasPhoto[]): Arrangement[] => {
  return [
    'wall',
    ...(photos.length > 0 ? (['color'] as const) : []),
    ...(photos.some(photo => monthOf(photo)) ? (['month'] as const) : []),
    ...(photos.some(photo => photo.camera) ? (['camera'] as const) : []),
    ...(photos.some(photo => photo.album) ? (['album'] as const) : []),
    ...(photos.some(photo => photo.tags.length > 0) ? (['tag'] as const) : []),
    ...(photos.length > 0 ? (['rating'] as const) : []),
    ...(photos.some(photo => photo.place) ? (['location'] as const) : []),
  ]
}
