/**
 * tippy 统一入口：集中记录实例，导航前销毁。
 * 各组件直接 import tippy 会在 `appendTo: document.body` 的 popper 上不断累积。
 */
import tippy from 'tippy.js';
import type { Instance, Props } from 'tippy.js';

type TippyTarget = string | Element | Element[];

const instances: Instance[] = [];
const MAX_INSTANCES = 80;

export const DEFAULT_DELAY: [number, number] = [260, 0];

export interface TrackedTippyLike {
    state: { isDestroyed: boolean };
}

/** 从跟踪列表里剔除已经 destroy 的实例；tippy 实例被销毁后仍会留在数组里，
 *  不清理会把常驻的致谢 / 顶栏 tippy 挤出 MAX_INSTANCES 上限。 */
export function pruneDestroyedTippy<T extends TrackedTippyLike>(list: T[]): T[] {
    for (let index = list.length - 1; index >= 0; index -= 1) {
        if (list[index].state.isDestroyed) list.splice(index, 1);
    }
    return list;
}

export function createTippy(targets: TippyTarget, options: Partial<Props> = {}): Instance[] {
    const merged: Partial<Props> = options.delay === undefined ? { delay: DEFAULT_DELAY, ...options } : options;
    const result = tippy(targets as Parameters<typeof tippy>[0], merged as Parameters<typeof tippy>[1]);
    const created: Instance[] = Array.isArray(result) ? result : [result];
    // 先剔除上一轮已销毁的标签 tippy，再登记新实例：否则相册分组多时
    // 销毁后的空位仍占额度，会把首屏常驻 tippy 一并回收。
    pruneDestroyedTippy(instances);
    instances.push(...created);

    // 长列表页面（相册/地图）可能创建很多实例，超出上限就回收最旧的
    if (instances.length > MAX_INSTANCES) {
        instances
            .splice(0, instances.length - MAX_INSTANCES)
            .forEach((instance) => {
                if (!instance.state.isDestroyed) instance.destroy();
            });
    }
    return created;
}

export function destroyAllTippy(): void {
    instances.forEach((instance) => instance.destroy());
    instances.length = 0;
}

if (typeof document !== 'undefined') {
    document.addEventListener('astro:before-swap', destroyAllTippy);
}
