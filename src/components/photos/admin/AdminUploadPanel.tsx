import { For, Show, createEffect, type Accessor } from 'solid-js';
import { Icon } from './Icons';
import { visibilityLabel } from './format';
import type { Album, UploadItem } from './types';
import { failedUploadsOf } from './upload-queue';

export interface AdminUploadPanelProps {
    dragOver: Accessor<boolean>;
    uploadOpen: Accessor<boolean>;
    authed: Accessor<boolean>;
    albums: Accessor<Album[]>;
    uploadAlbumId: Accessor<string>;
    uploadVisibility: Accessor<'public' | 'private'>;
    uploadRunning: Accessor<boolean>;
    uploads: Accessor<UploadItem[]>;
    restoredUploadCount: Accessor<number>;
    onClose: () => void;
    onUploadAlbumId: (id: string) => void;
    onUploadVisibility: (value: 'public' | 'private') => void;
    onTriggerFileInput: () => void;
    onStartUploads: () => void;
    onRetryUpload: (item: UploadItem) => void;
    onRetryAllFailed: () => void;
    onRemoveUpload: (item: UploadItem) => void;
    onClearCompleted: () => void;
    onClearFailed: () => void;
}

export default function AdminUploadPanel(props: AdminUploadPanelProps) {
    let uploadAlbumSelect: HTMLSelectElement | undefined;

    // <For> 重建 option 后浏览器会把原生 select 重置到首项；值以信号为准，重建后回写一次。
    createEffect(() => {
        const albumId = props.uploadAlbumId();
        props.albums();
        if (uploadAlbumSelect && uploadAlbumSelect.value !== albumId) uploadAlbumSelect.value = albumId;
    });

    return (
        <>
            <Show when={props.dragOver()}>
                <div class="adm-draglay" aria-hidden="true">
                    <div class="adm-draglay-inner">
                        <Icon name="upload" size={26} />
                        <strong>松开以上传照片</strong>
                        <span>将归入当前选择的目标相册</span>
                    </div>
                </div>
            </Show>

            <Show when={props.uploadOpen() && props.authed()}>
                <section class="adm-uploader" role="dialog" aria-label="上传照片">
                    <header class="adm-uploader-head">
                        <h2>上传</h2>
                        <button type="button" class="adm-icon-btn" onClick={props.onClose} aria-label="关闭上传面板">
                            <Icon name="close" size={16} />
                        </button>
                    </header>
                    <div class="adm-uploader-body">
                        <label class="adm-field">
                            <span>目标相册</span>
                            <select
                                ref={uploadAlbumSelect}
                                value={props.uploadAlbumId()}
                                onChange={(event) => props.onUploadAlbumId(event.currentTarget.value)}
                                disabled={props.uploadRunning()}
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
                        <Show when={!props.uploadAlbumId()}>
                            <div class="adm-seg adm-seg-wide" role="group" aria-label="上传可见性">
                                <button
                                    type="button"
                                    classList={{ 'is-active': props.uploadVisibility() === 'public' }}
                                    aria-pressed={props.uploadVisibility() === 'public'}
                                    disabled={props.uploadRunning()}
                                    onClick={() => props.onUploadVisibility('public')}
                                >
                                    公开
                                </button>
                                <button
                                    type="button"
                                    classList={{ 'is-active': props.uploadVisibility() === 'private' }}
                                    aria-pressed={props.uploadVisibility() === 'private'}
                                    disabled={props.uploadRunning()}
                                    onClick={() => props.onUploadVisibility('private')}
                                >
                                    私密
                                </button>
                            </div>
                        </Show>

                        <Show when={props.uploads().length === 0}>
                            <button type="button" class="adm-dropzone" onClick={props.onTriggerFileInput}>
                                <Icon name="plus" size={18} />
                                <span>选择图片</span>
                                <span class="adm-muted">或拖到窗口任意位置</span>
                            </button>
                        </Show>

                        <Show when={props.restoredUploadCount() > 0}>
                            <p class="adm-muted">已恢复 {props.restoredUploadCount()} 张待处理图片，点「开始上传」或单张重试即可。</p>
                        </Show>

                        <Show when={props.uploads().length > 0}>
                            <div class="adm-up-list-head">
                                <span class="adm-muted">
                                    待传 {props.uploads().filter((item) => item.status === '排队').length} 张
                                    <Show when={failedUploadsOf(props.uploads()).length > 0}>
                                        {' · '}失败 {failedUploadsOf(props.uploads()).length} 张
                                    </Show>
                                </span>
                                <span>
                                    <Show when={failedUploadsOf(props.uploads()).length > 0}>
                                        <button type="button" class="adm-text-btn" disabled={props.uploadRunning()} onClick={props.onRetryAllFailed}>
                                            重试全部失败（{failedUploadsOf(props.uploads()).length}）
                                        </button>
                                    </Show>
                                    <button type="button" class="adm-text-btn" disabled={props.uploadRunning()} onClick={props.onTriggerFileInput}>
                                        添加图片
                                    </button>
                                </span>
                            </div>
                            <ul class="adm-up-list">
                                <For each={props.uploads()}>
                                    {(item) => (
                                        <li classList={{ 'adm-up-item': true, 'is-failed': item.status === '失败' }}>
                                            <div class="adm-up-row">
                                                <span class="adm-up-name" title={item.video ? `${item.name} + ${item.videoName || '视频'}` : item.name}>
                                                    {item.video ? `${item.name} + ${item.videoName || '视频'}` : item.name}
                                                </span>
                                                <span class="adm-up-status">{item.status}</span>
                                            </div>
                                            <div class="adm-progress">
                                                <span style={{ width: `${Math.max(0, Math.min(100, item.progress))}%` }} />
                                            </div>
                                            <Show when={item.status === '失败'}>
                                                <div class="adm-up-error">
                                                    第 {Math.max(1, item.attempts)} 次失败 · 停在：{item.failedStage || '未知阶段'}
                                                    {item.error ? ` · ${item.error}` : ''}
                                                </div>
                                            </Show>
                                            <Show when={item.status === '失败' && !props.uploadRunning()}>
                                                <div class="adm-up-actions">
                                                    <button type="button" class="adm-text-btn" onClick={() => props.onRetryUpload(item)}>
                                                        重试
                                                    </button>
                                                    <button type="button" class="adm-text-btn" onClick={() => props.onRemoveUpload(item)}>
                                                        移除
                                                    </button>
                                                </div>
                                            </Show>
                                        </li>
                                    )}
                                </For>
                            </ul>
                        </Show>
                    </div>
                    <footer class="adm-uploader-foot">
                        <span>
                            <button
                                type="button"
                                class="adm-text-btn"
                                disabled={props.uploadRunning() || !props.uploads().some((item) => item.status === '完成')}
                                onClick={props.onClearCompleted}
                            >
                                清除已完成
                            </button>
                            <button
                                type="button"
                                class="adm-text-btn"
                                disabled={props.uploadRunning() || failedUploadsOf(props.uploads()).length === 0}
                                onClick={props.onClearFailed}
                            >
                                清除失败
                            </button>
                        </span>
                        <button
                            type="button"
                            class="adm-btn is-primary"
                            disabled={props.uploadRunning() || !props.uploads().some((item) => item.status === '排队')}
                            onClick={props.onStartUploads}
                        >
                            {props.uploadRunning() ? '上传中…' : '开始上传'}
                        </button>
                    </footer>
                </section>
            </Show>
        </>
    );
}
