/**
 * 管理台批量编辑表单状态与 PATCH 负载构造（纯函数，可在 Node 单测）。
 *
 * 核心约定：默认全部「不更新」；只有本次显式设置/清空的字段才进入
 * PATCH 请求体，未触碰字段绝不提交。
 */
import { fromLocalInput } from './format';
import type { Photo } from './types';

export type ValueMode = 'keep' | 'set' | 'clear';
export type TextFieldState = { mode: ValueMode; value: string };
export type AlbumFieldState = { mode: 'keep' | 'set' | 'none'; value: string };
export type SortFieldState = { mode: 'keep' | 'set'; value: string };
export type GpsFieldState = { mode: 'keep' | 'show' | 'hide' };
export type TagEditMode = 'keep' | 'append' | 'remove' | 'replace';
export type TagsFieldState = { mode: TagEditMode; value: string[] };

export interface BatchEditDraft {
    title: TextFieldState;
    caption: TextFieldState;
    dateTaken: TextFieldState;
    city: TextFieldState;
    albumId: AlbumFieldState;
    sortOrder: SortFieldState;
    exposeGps: GpsFieldState;
    tags: TagsFieldState;
}

const textField = (): TextFieldState => ({ mode: 'keep', value: '' });

export function createBatchEditDraft(): BatchEditDraft {
    return {
        title: textField(),
        caption: textField(),
        dateTaken: textField(),
        city: textField(),
        albumId: { mode: 'keep', value: '' },
        sortOrder: { mode: 'keep', value: '' },
        exposeGps: { mode: 'keep' },
        tags: { mode: 'keep', value: [] }
    };
}

/** 与 photo-api sanitizeTags 保持同口径：trim、压缩空白、32 字、去重（忽略大小写）、最多 10 个。 */
export function cleanTagList(input: string[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of input) {
        if (typeof raw !== 'string') continue;
        let tag = raw.trim().replace(/\s+/g, ' ');
        if (tag.length > 32) tag = tag.slice(0, 32).trim();
        if (!tag) continue;
        const key = tag.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(tag);
        if (out.length >= 10) break;
    }
    return out;
}

function sameTags(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    return a.every((tag, index) => tag.toLowerCase() === (b[index] || '').toLowerCase());
}

/** 本次显式更新的字段数量（8 个字段各计 1）。 */
export function batchEditFieldCount(draft: BatchEditDraft): number {
    let count = 0;
    if (draft.title.mode !== 'keep') count += 1;
    if (draft.caption.mode !== 'keep') count += 1;
    if (draft.dateTaken.mode !== 'keep') count += 1;
    if (draft.city.mode !== 'keep') count += 1;
    if (draft.albumId.mode !== 'keep') count += 1;
    if (draft.sortOrder.mode !== 'keep') count += 1;
    if (draft.exposeGps.mode !== 'keep') count += 1;
    if (draft.tags.mode !== 'keep') count += 1;
    return count;
}

/** 校验已启用的字段；返回空串表示可提交。 */
export function batchEditIssue(draft: BatchEditDraft): string {
    if (draft.title.mode === 'set' && !draft.title.value.trim()) return '请填写新标题，或选择「清空」';
    if (draft.caption.mode === 'set' && !draft.caption.value.trim()) return '请填写新描述，或选择「清空」';
    if (draft.dateTaken.mode === 'set') {
        if (!draft.dateTaken.value) return '请选择新的拍摄时间，或选择「清空」';
        if (Number.isNaN(Date.parse(draft.dateTaken.value))) return '拍摄时间格式不正确';
    }
    if (draft.city.mode === 'set' && !draft.city.value.trim()) return '请填写新城市，或选择「清空」';
    if (draft.albumId.mode === 'set' && !draft.albumId.value) return '请选择要移入的相册，或选择「移出相册」';
    if (draft.sortOrder.mode === 'set') {
        if (draft.sortOrder.value.trim() === '') return '请填写排序权重';
        if (!Number.isFinite(Number(draft.sortOrder.value))) return '排序权重必须是数字';
    }
    if (draft.tags.mode === 'append' && cleanTagList(draft.tags.value).length === 0) return '请至少添加一个要追加的标签';
    if (draft.tags.mode === 'remove' && cleanTagList(draft.tags.value).length === 0) return '请至少添加一个要移除的标签';
    return '';
}

/** 标签覆盖为空（清空全部标签）时返回 true，界面用于显示防误删提示。 */
export function clearsAllTags(draft: BatchEditDraft): boolean {
    return draft.tags.mode === 'replace' && cleanTagList(draft.tags.value).length === 0;
}

/**
 * 针对单张照片构造 PATCH 请求体：只包含本次启用且有实际变化的字段。
 * 标签操作与原有标签一致时不提交 `tags`，避免无意义的 manual 标记。
 */
export function buildBatchEditPayload(draft: BatchEditDraft, photo: Photo): Record<string, unknown> {
    const body: Record<string, unknown> = {};
    if (draft.title.mode === 'set') body.title = draft.title.value;
    else if (draft.title.mode === 'clear') body.title = '';

    if (draft.caption.mode === 'set') body.caption = draft.caption.value;
    else if (draft.caption.mode === 'clear') body.caption = '';

    if (draft.dateTaken.mode === 'set') body.dateTaken = fromLocalInput(draft.dateTaken.value);
    else if (draft.dateTaken.mode === 'clear') body.dateTaken = null;

    if (draft.city.mode === 'set') body.city = draft.city.value;
    else if (draft.city.mode === 'clear') body.city = '';

    if (draft.albumId.mode === 'set') body.albumId = draft.albumId.value;
    else if (draft.albumId.mode === 'none') body.albumId = '';

    if (draft.sortOrder.mode === 'set') body.sortOrder = Number(draft.sortOrder.value) || 0;

    if (draft.exposeGps.mode === 'show') body.exposeGps = true;
    else if (draft.exposeGps.mode === 'hide') body.exposeGps = false;

    if (draft.tags.mode !== 'keep') {
        const existing = Array.isArray(photo.tags) ? photo.tags.filter(Boolean) : [];
        let next: string[];
        if (draft.tags.mode === 'append') {
            next = cleanTagList([...existing, ...draft.tags.value]);
        } else if (draft.tags.mode === 'remove') {
            const removeSet = new Set(cleanTagList(draft.tags.value).map((tag) => tag.toLowerCase()));
            next = existing.filter((tag) => !removeSet.has(tag.toLowerCase()));
        } else {
            next = cleanTagList(draft.tags.value);
        }
        if (!sameTags(next, existing)) body.tags = next;
    }
    return body;
}

/** 把待添加的标签草稿文本归一（支持逗号/顿号/换行分隔），返回去重后的标签数组。 */
export function parseTagInput(raw: string): string[] {
    return cleanTagList(
        raw
            .split(/[,，、\n]/)
            .map((part) => part.trim())
            .filter(Boolean)
    );
}
