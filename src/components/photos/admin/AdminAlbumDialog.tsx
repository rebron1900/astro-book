import { Show, type Accessor } from 'solid-js';
import { Icon } from './Icons';
import type { AlbumForm, AlbumVisibility } from './types';

export interface AdminAlbumDialogProps {
    open: Accessor<boolean>;
    editingAlbumId: () => string;
    albumForm: Accessor<AlbumForm>;
    albumFormError: Accessor<string>;
    busyAlbum: Accessor<boolean>;
    onClose: () => void;
    onTitleInput: (value: string) => void;
    onSlugInput: (value: string) => void;
    onSlugBlur: (value: string) => void;
    onUpdateForm: (patch: Partial<AlbumForm>) => void;
    onSave: (event: Event) => void;
}

export default function AdminAlbumDialog(props: AdminAlbumDialogProps) {
    return (
        <Show when={props.open()}>
            <div class="adm-backdrop" onClick={props.onClose}>
                <div class="adm-dialog" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
                    <header class="adm-dialog-head">
                        <h2>{props.editingAlbumId() ? '编辑相册' : '新建相册'}</h2>
                        <button type="button" class="adm-icon-btn" aria-label="关闭" onClick={props.onClose}>
                            <Icon name="close" size={16} />
                        </button>
                    </header>
                    <form class="adm-form" onSubmit={(event) => void props.onSave(event)}>
                        <div class="adm-form-row">
                            <label class="adm-field">
                                <span>标题</span>
                                <input value={props.albumForm().title} onInput={(event) => props.onTitleInput(event.currentTarget.value)} required />
                            </label>
                            <label class="adm-field">
                                <span>Slug</span>
                                <input
                                    value={props.albumForm().slug}
                                    onInput={(event) => props.onSlugInput(event.currentTarget.value)}
                                    onBlur={(event) => props.onSlugBlur(event.currentTarget.value)}
                                    placeholder={props.editingAlbumId() ? '可手动修改' : '由标题自动生成'}
                                    pattern="[a-z0-9][a-z0-9\-]*"
                                    required
                                />
                            </label>
                        </div>
                        <label class="adm-field">
                            <span>简介</span>
                            <textarea
                                rows={2}
                                value={props.albumForm().description}
                                onInput={(event) => props.onUpdateForm({ description: event.currentTarget.value })}
                            />
                        </label>
                        <div class="adm-form-row">
                            <label class="adm-field">
                                <span>可见性</span>
                                <select
                                    value={props.albumForm().visibility}
                                    onChange={(event) => props.onUpdateForm({ visibility: event.currentTarget.value as AlbumVisibility })}
                                >
                                    <option value="private">私密</option>
                                    <option value="public">公开</option>
                                    <option value="owner_only">仅主人</option>
                                </select>
                            </label>
                            <label class="adm-field">
                                <span>排序权重</span>
                                <input
                                    type="number"
                                    value={props.albumForm().sortOrder}
                                    placeholder="留空自动"
                                    onInput={(event) => props.onUpdateForm({ sortOrder: event.currentTarget.value })}
                                />
                            </label>
                        </div>
                        <label class="adm-field">
                            <span>访问口令（可选）</span>
                            <input
                                type="password"
                                value={props.albumForm().passphrase}
                                onInput={(event) => props.onUpdateForm({ passphrase: event.currentTarget.value })}
                                placeholder={props.editingAlbumId() ? '留空表示不修改' : '可选'}
                            />
                        </label>
                        <label class="adm-switch">
                            <input
                                type="checkbox"
                                checked={props.albumForm().exposeGps}
                                onChange={(event) => props.onUpdateForm({ exposeGps: event.currentTarget.checked })}
                            />
                            <span>公开清单保留脱敏 GPS（城市级）</span>
                        </label>
                        <Show when={props.albumFormError()}>
                            <p class="adm-inline-error">{props.albumFormError()}</p>
                        </Show>
                        <footer class="adm-dialog-foot">
                            <button type="button" class="adm-btn" onClick={props.onClose}>
                                取消
                            </button>
                            <button type="submit" class="adm-btn is-primary" disabled={props.busyAlbum()}>
                                {props.busyAlbum() ? '保存中…' : '保存相册'}
                            </button>
                        </footer>
                    </form>
                </div>
            </div>
        </Show>
    );
}
