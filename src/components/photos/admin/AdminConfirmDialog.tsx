import { Show, type Accessor } from 'solid-js';
import { Icon } from './Icons';
import type { Album, BatchState } from './types';
import type { ConfirmState } from './state';

export interface AdminConfirmDialogProps {
    confirmState: Accessor<ConfirmState | null>;
    confirmAlbum: Accessor<Album | null>;
    confirmMode: () => string;
    confirmPhotoTitle: Accessor<string>;
    confirmPhotoIds: Accessor<string[]>;
    albumPhotosCount: (albumId: string) => number;
    busyAlbum: Accessor<boolean>;
    batch: Accessor<BatchState | null>;
    onClose: () => void;
    onModeChange: (mode: 'detach' | 'purge') => void;
    onRun: () => void;
}

export default function AdminConfirmDialog(props: AdminConfirmDialogProps) {
    return (
        <Show when={props.confirmState()}>
            <div class="adm-backdrop" onClick={props.onClose}>
                <div class="adm-dialog" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
                    <header class="adm-dialog-head">
                        <h2>{props.confirmAlbum() ? '删除相册' : '删除照片'}</h2>
                        <button type="button" class="adm-icon-btn" aria-label="关闭" onClick={props.onClose}>
                            <Icon name="close" size={16} />
                        </button>
                    </header>
                    <Show when={props.confirmAlbum()}>
                        {(album) => (
                            <div class="adm-form">
                                <p>
                                    <strong>{album().title}</strong>
                                </p>
                                <label class="adm-radio">
                                    <input
                                        type="radio"
                                        name="confirm-mode"
                                        checked={props.confirmMode() === 'detach'}
                                        onChange={() => props.onModeChange('detach')}
                                    />
                                    <span>
                                        仅删除相册（{props.albumPhotosCount(album().id)} 张照片保留为未归类）
                                    </span>
                                </label>
                                <label class="adm-radio is-danger">
                                    <input
                                        type="radio"
                                        name="confirm-mode"
                                        checked={props.confirmMode() === 'purge'}
                                        onChange={() => props.onModeChange('purge')}
                                    />
                                    <span>
                                        连同相册内 {props.albumPhotosCount(album().id)} 张照片与 R2 文件永久删除
                                    </span>
                                </label>
                                <p class="adm-muted">此操作不可撤销。</p>
                            </div>
                        )}
                    </Show>
                    <Show when={!props.confirmAlbum()}>
                        <div class="adm-form">
                            <p>
                                将删除 <strong>{props.confirmPhotoIds().length}</strong> 张照片
                                {props.confirmPhotoIds().length === 1 ? `：${props.confirmPhotoTitle()}` : ''}
                            </p>
                            <p class="adm-muted">R2 原图与缩略图会一起删除，且无法恢复。</p>
                        </div>
                    </Show>
                    <footer class="adm-dialog-foot">
                        <button type="button" class="adm-btn" disabled={props.busyAlbum() || props.batch() !== null} onClick={props.onClose}>
                            取消
                        </button>
                        <button
                            type="button"
                            class="adm-btn is-danger"
                            disabled={props.busyAlbum() || props.batch() !== null}
                            onClick={props.onRun}
                        >
                            {props.busyAlbum() || props.batch() !== null ? '处理中…' : props.confirmAlbum() && props.confirmMode() === 'detach' ? '删除相册' : '永久删除'}
                        </button>
                    </footer>
                </div>
            </div>
        </Show>
    );
}
