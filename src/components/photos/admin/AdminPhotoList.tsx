import { For, Show, type Accessor } from 'solid-js';
import { Icon } from './Icons';
import { tagBadge, tagsOfPhoto } from './forms';
import { shortDate } from './format';
import type { Album, Photo } from './types';

export interface AdminPhotoListProps {
    loadError: Accessor<string>;
    loading: Accessor<boolean>;
    photoCount: Accessor<number>;
    filteredCount: number;
    scopedCount: number;
    activeFilterCount: number;
    layout: 'grid' | 'list';
    visible: Accessor<Photo[]>;
    selectedSet: Accessor<Set<string>>;
    currentAlbum: Accessor<Album | null>;
    viewKind: () => string;
    albumNamesOf: (photo: Photo) => string;
    onRetryLoad: () => void;
    onOpenInspector: (photo: Photo) => void;
    onToggleSelect: (id: string, shiftKey: boolean) => void;
    onRequestDeletePhoto: (ids: string[], title: string) => void;
    onLoadMore: () => void;
}

export default function AdminPhotoList(props: AdminPhotoListProps) {
    return (
        <div class="adm-content">
            <Show when={props.loadError()}>
                <div class="adm-error-bar">
                    <Icon name="alert" size={15} />
                    <span>{props.loadError()}</span>
                    <button type="button" class="adm-text-btn" onClick={props.onRetryLoad}>
                        重试
                    </button>
                </div>
            </Show>

            <Show when={props.loading() && props.photoCount() === 0}>
                <div class="adm-center">
                    <span class="adm-spinner" aria-hidden="true" />
                    <p class="adm-muted">正在读取图库…</p>
                </div>
            </Show>

            <Show when={!props.loading() || props.photoCount() > 0}>
                <Show when={props.filteredCount === 0}>
                    <div class="adm-empty">
                        <Icon name="image" size={22} />
                        <p>{props.activeFilterCount > 0 ? '没有符合筛选条件的照片' : '这里还没有照片'}</p>
                        <span class="adm-muted">把图片拖到窗口里，或点右上角「上传照片」</span>
                    </div>
                </Show>

                <Show when={props.filteredCount > 0 && props.layout === 'grid'}>
                    <div class="adm-grid">
                        <For each={props.visible()}>
                            {(photo) => (
                                <div classList={{ 'adm-card': true, 'is-selected': props.selectedSet().has(photo.id) }}>
                                    <button type="button" class="adm-thumb" onClick={() => props.onOpenInspector(photo)} aria-label={`查看 ${photo.title || '未命名'}`}>
                                        <Show when={photo.thumbUrl} fallback={<span class="adm-thumb-empty" />}>
                                            <img src={photo.thumbUrl || ''} alt="" loading="lazy" />
                                        </Show>
                                        <Show when={props.currentAlbum()?.coverPhotoId === photo.id && props.viewKind() === 'album'}>
                                            <span class="adm-cover-tag">封面</span>
                                        </Show>
                                    </button>
                                    <label class="adm-check" title="选择">
                                        <input
                                            type="checkbox"
                                            checked={props.selectedSet().has(photo.id)}
                                            onClick={(event) => props.onToggleSelect(photo.id, event.shiftKey)}
                                        />
                                    </label>
                                    <div class="adm-card-meta">
                                        <span class="adm-card-title">{photo.title || '未命名'}</span>
                                        <span class="adm-card-sub">
                                            {[photo.city, shortDate(photo.dateTaken)].filter(Boolean).join(' · ') || '无日期'}
                                        </span>
                                        <Show when={tagsOfPhoto(photo).length > 0 || tagBadge(photo)}>
                                            <span class="adm-card-tags">
                                                <For each={tagsOfPhoto(photo).slice(0, 3)}>{(tag) => <span class="adm-tag is-label">{tag}</span>}</For>
                                                <Show when={tagsOfPhoto(photo).length > 3}>
                                                    <span class="adm-tag">+{tagsOfPhoto(photo).length - 3}</span>
                                                </Show>
                                                <Show when={tagBadge(photo)}>
                                                    <span
                                                        classList={{
                                                            'adm-tag': true,
                                                            'is-tag-state': true,
                                                            'is-failed': photo.tagStatus === 'failed',
                                                            'is-pending': photo.tagStatus === 'pending' || photo.tagStatus === 'processing',
                                                            'is-source': Boolean(photo.tagSource) && photo.tagStatus !== 'failed' && photo.tagStatus !== 'pending'
                                                        }}
                                                    >
                                                        {tagBadge(photo)}
                                                    </span>
                                                </Show>
                                            </span>
                                        </Show>
                                    </div>
                                </div>
                            )}
                        </For>
                    </div>
                </Show>

                <Show when={props.filteredCount > 0 && props.layout === 'list'}>
                    <div class="adm-table">
                        <div class="adm-table-head">
                            <span class="adm-col-check" />
                            <span>照片</span>
                            <span class="adm-col-albums">所属相册</span>
                            <span class="adm-col-date">拍摄时间</span>
                            <span class="adm-col-size">尺寸 / 相机</span>
                            <span class="adm-col-vis">可见性</span>
                            <span class="adm-col-actions">操作</span>
                        </div>
                        <For each={props.visible()}>
                            {(photo) => (
                                <div classList={{ 'adm-row': true, 'is-selected': props.selectedSet().has(photo.id) }}>
                                    <label class="adm-col-check">
                                        <input
                                            type="checkbox"
                                            checked={props.selectedSet().has(photo.id)}
                                            onClick={(event) => props.onToggleSelect(photo.id, event.shiftKey)}
                                            aria-label={`选择 ${photo.title || '未命名'}`}
                                        />
                                    </label>
                                    <button type="button" class="adm-row-main" onClick={() => props.onOpenInspector(photo)}>
                                        <span class="adm-row-thumb">
                                            <Show when={photo.thumbUrl} fallback={<span class="adm-thumb-empty" />}>
                                                <img src={photo.thumbUrl || ''} alt="" loading="lazy" />
                                            </Show>
                                        </span>
                                        <span class="adm-row-text">
                                            <strong>{photo.title || '未命名'}</strong>
                                            <span>{photo.city || photo.caption || '—'}</span>
                                            <Show when={tagsOfPhoto(photo).length > 0 || tagBadge(photo)}>
                                                <span class="adm-row-tags">
                                                    <For each={tagsOfPhoto(photo).slice(0, 3)}>{(tag) => <span class="adm-tag is-label">{tag}</span>}</For>
                                                    <Show when={tagBadge(photo)}>
                                                        <span class="adm-tag is-tag-state">{tagBadge(photo)}</span>
                                                    </Show>
                                                </span>
                                            </Show>
                                        </span>
                                    </button>
                                    <span class="adm-cell adm-col-albums">{props.albumNamesOf(photo)}</span>
                                    <span class="adm-cell adm-col-date">{shortDate(photo.dateTaken) || '—'}</span>
                                    <span class="adm-cell adm-col-size">
                                        {photo.width && photo.height ? `${photo.width}×${photo.height}` : '—'}
                                        <span class="adm-muted">{typeof photo.exif?.model === 'string' ? ` · ${photo.exif.model}` : ''}</span>
                                    </span>
                                    <span class="adm-cell adm-col-vis">
                                        <span classList={{ 'adm-tag': true, 'is-public': photo.visibility === 'public' }}>
                                            {photo.visibility === 'public' ? '公开' : '私密'}
                                        </span>
                                    </span>
                                    <span class="adm-cell adm-col-actions">
                                        <button type="button" class="adm-text-btn" onClick={() => props.onOpenInspector(photo)}>
                                            编辑
                                        </button>
                                        <button
                                            type="button"
                                            class="adm-text-btn is-danger"
                                            onClick={() => props.onRequestDeletePhoto([photo.id], `「${photo.title || '未命名'}」`)}
                                        >
                                            删除
                                        </button>
                                    </span>
                                </div>
                            )}
                        </For>
                    </div>
                </Show>

                <Show when={props.filteredCount > 0}>
                    <div class="adm-loadmore">
                        <span class="adm-muted">
                            已显示 {props.visible().length} / {props.filteredCount} 张
                            {props.filteredCount !== props.scopedCount ? `（本视图共 ${props.scopedCount} 张）` : ''}
                        </span>
                        <Show when={props.visible().length < props.filteredCount}>
                            <button type="button" class="adm-btn is-sm" onClick={props.onLoadMore}>
                                加载更多
                            </button>
                        </Show>
                    </div>
                </Show>
            </Show>
        </div>
    );
}
