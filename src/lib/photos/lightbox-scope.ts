export interface LightboxListSelection<T extends { id: string }> {
    list: T[];
    index: number;
}

/**
 * 解析灯箱要加载的照片列表与起始下标。
 *
 * - 传入 scopePhotoIds（漫游分组视图点击时）时，只保留该分组内的照片，
 *   顺序严格按 scopePhotoIds（即画布布局顺序）；重复 id 去重，已不在当前
 *   筛选结果里的 id 忽略。
 * - 未传 scopePhotoIds、scope 为空，或作用域因筛选变化失效（点开的照片
 *   不在作用域内）时，回退到当前筛选条件下的全部照片 filtered。
 * - 连 filtered 里都找不到被点照片时返回 null（调用方关闭灯箱）。
 */
export function resolveLightboxList<T extends { id: string }>(
    filtered: T[],
    photoId: string,
    scopePhotoIds?: readonly string[] | null
): LightboxListSelection<T> | null {
    if (scopePhotoIds && scopePhotoIds.length > 0) {
        const byId = new Map(filtered.map((photo) => [photo.id, photo]));
        const seen = new Set<string>();
        const list: T[] = [];
        for (const id of scopePhotoIds) {
            if (seen.has(id)) continue;
            const item = byId.get(id);
            if (!item) continue;
            seen.add(id);
            list.push(item);
        }
        const index = list.findIndex((photo) => photo.id === photoId);
        if (index >= 0) return { list, index };
    }
    const index = filtered.findIndex((photo) => photo.id === photoId);
    if (index < 0) return null;
    return { list: filtered, index };
}
