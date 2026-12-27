import { For, Show, createEffect, createMemo, type Accessor } from 'solid-js';
import { Icon } from './Icons';
import { removePhotoTagAt, tagBadge } from './forms';
import { visibilityLabel } from './format';
import type { Album, Photo, PhotoForm } from './types';
import { exifRowsOf } from './view-model';

export interface AdminInspectorProps {
    inspectorOpen: Accessor<boolean>;
    photo: Accessor<Photo | null>;
    inspectorIndex: Accessor<number>;
    sortedCount: Accessor<number>;
    photoForm: Accessor<PhotoForm>;
    tagDraft: Accessor<string>;
    albums: Accessor<Album[]>;
    busyPhoto: Accessor<boolean>;
    batchRunning: Accessor<boolean>;
    onClose: () => void;
    onNavigate: (delta: number) => void;
    onPhotoForm: (next: PhotoForm) => void;
    onTagDraft: (value: string) => void;
    onAddTag: () => void;
    onSave: () => void;
    onRetryTag: (photo: Photo) => void;
    onSetCover: (albumId: string) => void;
    onDelete: (photo: Photo) => void;
}

export default function AdminInspector(props: AdminInspectorProps) {
    let photoAlbumSelect: HTMLSelectElement | undefined;

    createEffect(() => {
        const albumId = props.photoForm().albumId;
        props.albums();
        if (photoAlbumSelect && photoAlbumSelect.value !== albumId) photoAlbumSelect.value = albumId;
    });

    const exifRows = createMemo(() => exifRowsOf(props.photo()));
    const currentAlbumId = createMemo(() => {
        const photo = props.photo();
        if (!photo) return '';
        return props.photoForm().albumId || photo.album?.id || '';
    });

    return (
        <Show when={props.inspectorOpen()}>
            <button type="button" class="adm-inspector-scrim" aria-label="关闭检视器" onClick={props.onClose} />
            <Show when={props.photo()}>
                {(photo) => (
                    <aside class="adm-inspector" role="dialog" aria-label="照片检视器">
                        <header class="adm-inspector-head">
                            <span class="adm-inspector-pos">
                                {props.inspectorIndex() >= 0 ? `${props.inspectorIndex() + 1} / ${props.sortedCount()}` : '不在当前列表'}
                            </span>
                            <button type="button" class="adm-icon-btn" onClick={() => props.onNavigate(-1)} aria-label="上一张" title="上一张（←）">
                                <Icon name="chev-left" size={16} />
                            </button>
                            <button type="button" class="adm-icon-btn" onClick={() => props.onNavigate(1)} aria-label="下一张" title="下一张（→）">
                                <Icon name="chev-right" size={16} />
                            </button>
                            <button type="button" class="adm-icon-btn" onClick={props.onClose} aria-label="关闭检视器" title="关闭（Esc）">
                                <Icon name="close" size={16} />
                            </button>
                        </header>

                        <div class="adm-inspector-scroll">
                            <div class="adm-preview">
                                <Show when={photo().originalUrl || photo().thumbUrl} fallback={<span class="adm-preview-empty" />}>
                                    <img
                                        src={photo().originalUrl || photo().thumbUrl || ''}
                                        alt={photo().title || '照片预览'}
                                        onError={(event) => {
                                            const image = event.currentTarget;
                                            if (image.dataset.fallback || !photo().thumbUrl) return;
                                            image.dataset.fallback = '1';
                                            image.src = photo().thumbUrl || '';
                                        }}
                                    />
                                </Show>
                            </div>

                            <form
                                class="adm-form"
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    props.onSave();
                                }}
                            >
                                <label class="adm-field">
                                    <span>标题</span>
                                    <input
                                        value={props.photoForm().title}
                                        onInput={(event) => props.onPhotoForm({ ...props.photoForm(), title: event.currentTarget.value })}
                                    />
                                </label>
                                <label class="adm-field">
                                    <span>描述</span>
                                    <textarea
                                        rows={2}
                                        value={props.photoForm().caption}
                                        onInput={(event) => props.onPhotoForm({ ...props.photoForm(), caption: event.currentTarget.value })}
                                    />
                                </label>
                                <div class="adm-form-row">
                                    <label class="adm-field">
                                        <span>拍摄时间</span>
                                        <input
                                            type="datetime-local"
                                            value={props.photoForm().dateTaken}
                                            onInput={(event) => props.onPhotoForm({ ...props.photoForm(), dateTaken: event.currentTarget.value })}
                                        />
                                    </label>
                                    <label class="adm-field">
                                        <span>城市</span>
                                        <input
                                            value={props.photoForm().city}
                                            onInput={(event) => props.onPhotoForm({ ...props.photoForm(), city: event.currentTarget.value })}
                                        />
                                    </label>
                                </div>
                                <label class="adm-field">
                                    <span>所属相册</span>
                                    <select
                                        ref={photoAlbumSelect}
                                        value={props.photoForm().albumId}
                                        onChange={(event) => props.onPhotoForm({ ...props.photoForm(), albumId: event.currentTarget.value })}
                                    >
                                        <option value="">不归入相册</option>
                                        <For each={props.albums()}>
                                            {(album) => (
                                                <option value={album.id}>
                                                    {album.title}（{visibilityLabel(album.visibility)}）
                                                </option>
                                            )}
                                        </For>
                                    </select>
                                </label>
                                <div class="adm-form-row">
                                    <label class="adm-field">
                                        <span>排序权重</span>
                                        <input
                                            type="number"
                                            value={props.photoForm().sortOrder}
                                            placeholder="0"
                                            onInput={(event) => props.onPhotoForm({ ...props.photoForm(), sortOrder: event.currentTarget.value })}
                                        />
                                    </label>
                                    <label class="adm-switch">
                                        <input
                                            type="checkbox"
                                            checked={props.photoForm().exposeGps}
                                            onChange={(event) => props.onPhotoForm({ ...props.photoForm(), exposeGps: event.currentTarget.checked })}
                                        />
                                        <span>公开清单保留脱敏 GPS</span>
                                    </label>
                                </div>

                                <div class="adm-field adm-tag-editor">
                                    <span>
                                        标签 <em class="adm-muted">{tagBadge(photo()) || '未打标'}</em>
                                    </span>
                                    <div class="adm-tag-list">
                                        <For each={props.photoForm().tags}>
                                            {(tag, index) => (
                                                <span class="adm-tag is-label">
                                                    {tag}
                                                    <button
                                                        type="button"
                                                        class="adm-tag-remove"
                                                        aria-label={`移除标签 ${tag}`}
                                                        onClick={() =>
                                                            props.onPhotoForm({
                                                                ...props.photoForm(),
                                                                tags: removePhotoTagAt(props.photoForm().tags, index())
                                                            })
                                                        }
                                                    >
                                                        ×
                                                    </button>
                                                </span>
                                            )}
                                        </For>
                                        <Show when={props.photoForm().tags.length === 0}>
                                            <span class="adm-muted">暂无标签</span>
                                        </Show>
                                    </div>
                                    <div class="adm-tag-add">
                                        <input
                                            value={props.tagDraft()}
                                            maxlength={32}
                                            placeholder="输入标签后回车"
                                            onInput={(event) => props.onTagDraft(event.currentTarget.value)}
                                            onKeyDown={(event) => {
                                                if (event.key !== 'Enter' || event.isComposing) return;
                                                event.preventDefault();
                                                props.onAddTag();
                                            }}
                                        />
                                        <button type="button" class="adm-btn is-sm" onClick={props.onAddTag}>
                                            添加
                                        </button>
                                    </div>
                                    <Show when={photo().tagStatus === 'failed' && photo().tagError}>
                                        <p class="adm-inline-error">打标失败：{photo().tagError}</p>
                                    </Show>
                                </div>

                                <div class="adm-inspector-actions">
                                    <button type="submit" class="adm-btn is-primary" disabled={props.busyPhoto()}>
                                        {props.busyPhoto() ? '保存中…' : '保存修改'}
                                    </button>
                                    <button
                                        type="button"
                                        class="adm-btn"
                                        disabled={props.busyPhoto() || photo().tagStatus === 'processing'}
                                        onClick={() => props.onRetryTag(photo())}
                                        title={
                                            photo().tagStatus === 'failed' || photo().tagStatus === 'pending'
                                                ? '重新尝试 AI 打标'
                                                : '忽略现有标签与来源限制，重新调用 AI 识别标签'
                                        }
                                    >
                                        {photo().tagStatus === 'processing'
                                            ? '打标处理中…'
                                            : photo().tagStatus === 'failed' || photo().tagStatus === 'pending'
                                              ? '重试打标'
                                              : 'AI 重新识别'}
                                    </button>
                                    <Show when={currentAlbumId()}>
                                        {(albumId) => (
                                            <button type="button" class="adm-btn" disabled={props.busyPhoto()} onClick={() => props.onSetCover(albumId())}>
                                                设为封面
                                            </button>
                                        )}
                                    </Show>
                                    <button
                                        type="button"
                                        class="adm-btn is-danger"
                                        disabled={props.batchRunning()}
                                        onClick={() => props.onDelete(photo())}
                                    >
                                        删除照片
                                    </button>
                                </div>
                            </form>

                            <details class="adm-exif" open>
                                <summary>EXIF / 技术参数</summary>
                                <dl class="adm-kv is-compact">
                                    <For each={exifRows()}>
                                        {([label, value]) => (
                                            <div>
                                                <dt>{label}</dt>
                                                <dd classList={{ 'adm-mono': label === '照片 ID' }}>{value}</dd>
                                            </div>
                                        )}
                                    </For>
                                </dl>
                            </details>
                        </div>
                    </aside>
                )}
            </Show>
        </Show>
    );
}
