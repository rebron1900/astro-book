/**
 * tippy 统一入口：集中管理全局实例池、独立作用域池（scoped pool）与事件委托，
 * 并在导航前按生命周期清理，避免各组件裸 `import tippy` 导致 popper 残留或挤占全局额度。
 */
import tippy, { delegate, hideAll } from 'tippy.js';
import type { DelegateInstance, Instance, Props, SingleTarget } from 'tippy.js';

type TippyTarget = string | Element | Element[];

const instances: Instance[] = [];
const MAX_INSTANCES = 80;

export const DEFAULT_DELAY: [number, number] = [260, 0];

/** 以视口为翻转与防溢出边界的通用 popper 配置，供月度卡 / 音乐卡等浮层共用。 */
export const VIEWPORT_POPPER_OPTIONS = {
    modifiers: [
        { name: 'flip', options: { boundary: 'viewport', padding: 8 } },
        { name: 'preventOverflow', options: { boundary: 'viewport', padding: 8 } }
    ]
};

export interface TrackedTippyLike {
    state: { isDestroyed: boolean };
}

export interface ScopedTippyPool {
    /** 在独立池中创建 tippy 实例，不挤占全局 80 条回收池。 */
    create(targets: TippyTarget, options?: Partial<Props>): Instance[];
    /** 在独立池中为单个目标创建并返回首个实例。 */
    createOne(target: Element, options?: Partial<Props>): Instance | null;
    /** 返回池中当前仍存活的实例快照（自动剔除已销毁项）。 */
    instances(): Instance[];
    /** 销毁池中全部存活实例并清空引用。 */
    destroy(): void;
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

/**
 * 创建独立生命周期的 tippy 实例池：
 * 适用于月度卡、音乐卡、顶栏听歌徽标等常驻或列表浮层，既避免被全局 80 条回收池误杀，
 * 又统一收敛 tippy 创建与 `destroy()` 清理。
 */
export function createScopedTippyPool(): ScopedTippyPool {
    const owned = new Set<Instance>();

    return {
        create(targets, options = {}) {
            const result = tippy(targets as Parameters<typeof tippy>[0], options as Parameters<typeof tippy>[1]);
            const created: Instance[] = Array.isArray(result) ? result : [result];
            created.forEach((instance) => owned.add(instance));
            return created;
        },
        createOne(target, options = {}) {
            return this.create(target, options)[0] ?? null;
        },
        instances() {
            for (const instance of owned) {
                if (instance.state.isDestroyed) owned.delete(instance);
            }
            return Array.from(owned);
        },
        destroy() {
            owned.forEach((instance) => {
                if (!instance.state.isDestroyed) instance.destroy();
            });
            owned.clear();
        }
    };
}

/** 统一封装 `tippy.delegate`（单容器事件委托），避免各组件裸 import `tippy.js`。 */
export function createTippyDelegate(
    target: SingleTarget,
    options: Partial<Props> & { target: string }
): DelegateInstance<Props> {
    return delegate(target, options);
}

/** 统一封装 `tippy.hideAll`。 */
export function hideAllTippy(options?: Parameters<typeof hideAll>[0]): void {
    hideAll(options);
}

export function destroyAllTippy(): void {
    instances.forEach((instance) => instance.destroy());
    instances.length = 0;
}

if (typeof document !== 'undefined') {
    document.addEventListener('astro:before-swap', destroyAllTippy);
}
