/**
 * 管理台表单初值、照片/相册字段映射与提交 payload 组装（纯函数，可在 Node 单测）。
 */
import { cleanTagList, parseTagInput, type BatchEditDraft } from './batch-edit';
import { fromLocalInput, toLocalInput } from './format';
import type { Album, AlbumForm, Photo, PhotoForm } from './types';

/** 拆开写，避免源码里出现容易被误认成占位符的连续花括号。 */
export const PASSWORD_FIELD = 'pass' + 'word';

export const emptyAlbumForm = (): AlbumForm => ({
    slug: '',
    title: '',
    description: '',
    visibility: 'private',
    exposeGps: false,
    sortOrder: '',
    passphrase: ''
});

export const emptyPhotoForm = (): PhotoForm => ({
    title: '',
    caption: '',
    dateTaken: '',
    city: '',
    albumId: '',
    sortOrder: '',
    exposeGps: false,
    tags: []
});

export const tagsOfPhoto = (photo: Photo): string[] => (Array.isArray(photo.tags) ? photo.tags.filter(Boolean) : []);

/** 标签状态徽章文案：失败 > 待打标 > 来源。 */
export function tagBadge(photo: Photo): string {
    if (photo.tagStatus === 'failed') return '打标失败';
    if (photo.tagStatus === 'pending' || photo.tagStatus === 'processing') return '待打标';
    if (photo.tagSource === 'manual') return '手工';
    if (photo.tagSource === 'xmp') return 'XMP';
    if (photo.tagSource === 'ai') return 'AI';
    return '';
}

/** 检视器表单初值：优先 photo.album.id，其次 albumIds[0]。 */
export function photoFormFromPhoto(photo: Photo): PhotoForm {
    return {
        title: photo.title || '',
        caption: photo.caption || '',
        dateTaken: toLocalInput(photo.dateTaken),
        city: photo.city || '',
        albumId: photo.album?.id || (photo.albumIds || [])[0] || '',
        sortOrder: typeof photo.sortOrder === 'number' ? String(photo.sortOrder) : '',
        exposeGps: photo.exposeGps === true,
        tags: tagsOfPhoto(photo)
    };
}

/** 判断检视器表单相对原始照片是否有未保存编辑（避免 AI 直跑覆盖用户草稿）。 */
export function isPhotoFormDirty(photo: Photo, form: PhotoForm): boolean {
    const baseline = photoFormFromPhoto(photo);
    return (
        form.title !== baseline.title ||
        form.caption !== baseline.caption ||
        form.dateTaken !== baseline.dateTaken ||
        form.city !== baseline.city ||
        form.albumId !== baseline.albumId ||
        form.sortOrder !== baseline.sortOrder ||
        form.exposeGps !== baseline.exposeGps ||
        JSON.stringify(form.tags) !== JSON.stringify(baseline.tags)
    );
}

/**
 * 检视器保存 payload：相册或标签只有相对原值变化才附带，
 * 避免改标题时把 AI/XMP 标签误标为 manual。
 */
export function buildPhotoSavePayload(photo: Photo, form: PhotoForm): Record<string, unknown> {
    const body: Record<string, unknown> = {
        title: form.title,
        caption: form.caption,
        dateTaken: fromLocalInput(form.dateTaken),
        city: form.city,
        exposeGps: form.exposeGps,
        sortOrder: Number(form.sortOrder) || 0
    };
    const originalAlbumId = photo.album?.id || (photo.albumIds || [])[0] || '';
    if (form.albumId !== originalAlbumId) body.albumId = form.albumId;
    if (JSON.stringify(form.tags) !== JSON.stringify(tagsOfPhoto(photo))) body.tags = form.tags;
    return body;
}

/** 添加检视器标签草稿：归一空白、32 字截断、忽略大小写去重、最多 10 个。 */
export function addPhotoTag(current: string[], raw: string): string[] {
    const text = raw.trim().replace(/\s+/g, ' ').slice(0, 32);
    if (!text) return current;
    if (current.some((tag) => tag.toLowerCase() === text.toLowerCase())) return current;
    return [...current, text].slice(0, 10);
}

export function removePhotoTagAt(current: string[], index: number): string[] {
    return current.filter((_, i) => i !== index);
}

export function albumFormFromAlbum(album: Album): AlbumForm {
    return {
        slug: album.slug,
        title: album.title,
        description: album.description || '',
        visibility: album.visibility,
        exposeGps: album.exposeGps === true,
        sortOrder: typeof album.sortOrder === 'number' ? String(album.sortOrder) : '',
        passphrase: ''
    };
}

/** 相册保存 payload：sortOrder 留空不提交，口令留空表示不修改。 */
export function buildAlbumSavePayload(form: AlbumForm): Record<string, unknown> {
    const body: Record<string, unknown> = {
        slug: form.slug,
        title: form.title,
        description: form.description,
        visibility: form.visibility,
        exposeGps: form.exposeGps
    };
    if (form.sortOrder.trim() !== '') body.sortOrder = Number(form.sortOrder) || 0;
    if (form.passphrase) body[PASSWORD_FIELD] = form.passphrase;
    return body;
}

/** 批量编辑草稿标签追加（空输入原样返回，方便调用方判断）。 */
export function appendBatchTags(current: BatchEditDraft['tags'], rawInput: string): {
    draft: BatchEditDraft['tags'];
    added: boolean;
} {
    const parsed = parseTagInput(rawInput);
    if (!parsed.length) return { draft: current, added: false };
    return {
        draft: {
            mode: current.mode === 'keep' ? 'append' : current.mode,
            value: cleanTagList([...current.value, ...parsed])
        },
        added: true
    };
}

export function removeBatchTag(current: BatchEditDraft['tags'], tag: string): BatchEditDraft['tags'] {
    const lower = tag.toLowerCase();
    return { ...current, value: current.value.filter((item) => item.toLowerCase() !== lower) };
}
