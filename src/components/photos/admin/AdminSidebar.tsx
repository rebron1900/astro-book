import { For, Show, type Accessor } from 'solid-js';
import { Icon } from './Icons';
import type { Album } from './types';

export interface AdminSidebarProps {
    sidebarOpen: Accessor<boolean>;
    viewKind: () => string;
    selectedAlbumId: () => string;
    photosCount: Accessor<number>;
    unassignedCount: Accessor<number>;
    albums: Accessor<Album[]>;
    albumCountOf: (id: string) => number;
    onShowAll: () => void;
    onShowUnassigned: () => void;
    onShowAlbum: (album: Album) => void;
    onShowMaintenance: () => void;
    onCloseSidebar: () => void;
    onCreateAlbum: () => void;
    onEditAlbum: (album: Album) => void;
    onDeleteAlbum: (album: Album) => void;
    onLogout: () => void;
}

export default function AdminSidebar(props: AdminSidebarProps) {
    return (
        <>
            <Show when={props.sidebarOpen()}>
                <button type="button" class="adm-sidebar-scrim" aria-label="关闭目录" onClick={props.onCloseSidebar} />
            </Show>

            <aside classList={{ 'adm-sidebar': true, 'is-open': props.sidebarOpen() }}>
                <div class="adm-sidebar-head">
                    <a class="adm-brand" href="/photos/" title="返回公开相册">
                        相册管理
                        <Icon name="external" size={14} />
                    </a>
                </div>

                <nav class="adm-nav" aria-label="图库视图">
                    <button
                        type="button"
                        classList={{ 'adm-nav-item': true, 'is-active': props.viewKind() === 'all' }}
                        onClick={props.onShowAll}
                    >
                        <span class="adm-nav-label">全部照片</span>
                        <span class="adm-nav-count">{props.photosCount()}</span>
                    </button>
                    <button
                        type="button"
                        classList={{ 'adm-nav-item': true, 'is-active': props.viewKind() === 'unassigned' }}
                        onClick={props.onShowUnassigned}
                    >
                        <span class="adm-nav-label">未归类</span>
                        <span class="adm-nav-count">{props.unassignedCount()}</span>
                    </button>
                </nav>

                <div class="adm-side-section">
                    <span>相册</span>
                    <button type="button" class="adm-icon-btn is-small" onClick={props.onCreateAlbum} aria-label="新建相册" title="新建相册">
                        <Icon name="plus" size={15} />
                    </button>
                </div>

                <ul class="adm-album-list">
                    <For each={props.albums()}>
                        {(album) => (
                            <li classList={{ 'adm-album': true, 'is-active': props.viewKind() === 'album' && props.selectedAlbumId() === album.id }}>
                                <button type="button" class="adm-album-main" onClick={() => props.onShowAlbum(album)}>
                                    <Show when={album.visibility !== 'public'}>
                                        <Icon name="lock" size={13} />
                                    </Show>
                                    <span class="adm-album-title">{album.title}</span>
                                    <span class="adm-album-count">{props.albumCountOf(album.id)}</span>
                                </button>
                                <span class="adm-album-tools">
                                    <button type="button" class="adm-icon-btn is-small" onClick={() => props.onEditAlbum(album)} aria-label={`编辑相册 ${album.title}`} title="编辑相册">
                                        <Icon name="edit" size={14} />
                                    </button>
                                    <button
                                        type="button"
                                        class="adm-icon-btn is-small is-danger"
                                        onClick={() => props.onDeleteAlbum(album)}
                                        aria-label={`删除相册 ${album.title}`}
                                        title="删除相册"
                                    >
                                        <Icon name="trash" size={14} />
                                    </button>
                                </span>
                            </li>
                        )}
                    </For>
                    <Show when={props.albums().length === 0}>
                        <li class="adm-album-empty">还没有相册</li>
                    </Show>
                </ul>

                <div class="adm-sidebar-foot">
                    <button
                        type="button"
                        classList={{ 'adm-nav-item': true, 'is-active': props.viewKind() === 'maintenance' }}
                        onClick={props.onShowMaintenance}
                    >
                        <span class="adm-nav-label">发布与维护</span>
                    </button>
                    <button type="button" class="adm-nav-item" onClick={props.onLogout}>
                        <span class="adm-nav-label">退出登录</span>
                        <Icon name="logout" size={14} />
                    </button>
                </div>
            </aside>
        </>
    );
}
