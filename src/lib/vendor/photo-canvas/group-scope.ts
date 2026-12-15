import type { GroupedLayout } from './layouts/grouped'

const GROUP_INSTANCE_PREFIX = 'g:'
const SPECTRUM_INSTANCE_PREFIX = 's:'

/**
 * 根据被点击的实例 key 找出灯箱应加载的照片下标（按画布布局顺序）。
 *
 * - 分组群岛（month / camera / album / tag / rating / location）：只取实例
 *   key 所属的那个群岛，顺序与该群岛在布局中的实例顺序一致；同一张照片
 *   同时出现在多个标签群岛时，用 instance key 精确定位被点的那一个。
 * - 色彩光谱（color）：没有群岛划分，整个布局作为一组，按布局实例顺序返回。
 * - 照片墙 / 降级 / 非分组布局：返回 null，由调用方回退到全部筛选结果。
 */
export const groupPhotoIndexesForInstance = (
  layout: GroupedLayout | null,
  instanceKey: string | null | undefined,
): number[] | null => {
  if (!layout || !instanceKey) {
    return null
  }
  if (instanceKey.startsWith(SPECTRUM_INSTANCE_PREFIX)) {
    if (layout.instances.length === 0) {
      return null
    }
    return layout.instances.map(instance => instance.photoIndex)
  }
  if (!instanceKey.startsWith(GROUP_INSTANCE_PREFIX)) {
    return null
  }
  const island = layout.islands.find(candidate => instanceKey.startsWith(`g:${candidate.key}:`))
  if (!island) {
    return null
  }
  const prefix = `g:${island.key}:`
  const indexes = layout.instances
    .filter(instance => instance.key.startsWith(prefix))
    .map(instance => instance.photoIndex)
  return indexes.length > 0 ? indexes : null
}
