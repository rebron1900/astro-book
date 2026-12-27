import { Show, type Accessor } from 'solid-js';
import { Icon } from './Icons';
import type { Album, SortKey } from './types';

export interface AdminMaintenanceToolbarProps {
    busyHealth: Accessor<boolean>;
    onOpenSidebar: () => void;
    onLoadHealth: () => void;
}

export function AdminMaintenanceToolbar(props: AdminMaintenanceToolbarProps) {
    return (
        <header class="adm-toolbar">
            <button type="button" class="adm-icon-btn adm-menu-btn" onClick={props.onOpenSidebar} aria-label="打开目录">
                <Icon name="menu" />
            </button>
            <div class="adm-title">
                <h1>发布与维护</h1>
            </div>
            <div class="adm-tools">
                <button type="button" class="adm-btn is-sm" disabled={props.busyHealth()} onClick={props.onLoadHealth}>
                    <Icon name="refresh" size={14} />
                    刷新状态
                </button>
            </div>
        </header>
    );
}

export interface AdminToolbarProps {
    viewTitle: string;
    scopedCount: number;
    filteredCount: number;
    activeFilterCount: number;
    targetAlbum: Accessor<Album | null>;
    filtersOpen: Accessor<boolean>;
    search: string;
    visibility: 'all' | 'public' | 'private';
    sortKey: SortKey;
    sortDir: 'desc' | 'asc';
    layout: 'grid' | 'list';
    busyPublish: Accessor<boolean>;
    onOpenSidebar: () => void;
    onEditAlbum: (album: Album) => void;
    onSearch: (value: string) => void;
    onVisibility: (value: 'all' | 'public' | 'private') => void;
    onToggleFilters: () => void;
    onResetFilters: () => void;
    onSortKey: (key: SortKey) => void;
    onToggleSortDir: () => void;
    onLayout: (layout: 'grid' | 'list') => void;
    onTriggerUpload: () => void;
    onPublish: () => void;
}

export default function AdminToolbar(props: AdminToolbarProps) {
    return (
        <header class="adm-toolbar">
            <button type="button" class="adm-icon-btn adm-menu-btn" onClick={props.onOpenSidebar} aria-label="打开目录">
                <Icon name="menu" />
            </button>
            <div class="adm-title">
                <h1>{props.viewTitle}</h1>
                <span class="adm-title-count">{props.scopedCount}</span>
                <Show when={props.activeFilterCount > 0}>
                    <span class="adm-title-hit">命中 {props.filteredCount}</span>
                </Show>
                <Show when={props.targetAlbum()}>
                    {(album) => (
                        <>
                            <Show when={album().visibility === 'public'}>
                                <a
                                    class="adm-icon-btn"
                                    href={`/photos/?album=${encodeURIComponent(album().slug)}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    title="打开公开页"
                                    aria-label="打开公开页"
                                >
                                    <Icon name="external" size={15} />
                                </a>
                            </Show>
                            <button
                                type="button"
                                class="adm-icon-btn"
                                onClick={() => props.onEditAlbum(album())}
                                title="相册设置"
                                aria-label="相册设置"
                            >
                                <Icon name="settings" size={15} />
                            </button>
                        </>
                    )}
                </Show>
            </div>

            <div class="adm-tools">
                <label class="adm-search">
                    <Icon name="search" size={15} />
                    <input
                        type="search"
                        value={props.search}
                        placeholder="搜索标题 / 描述 / 城市 / 相机 / 标签 / 文件名"
                        aria-label="搜索照片"
                        onInput={(event) => props.onSearch(event.currentTarget.value)}
                    />
                </label>
                <select
                    class="adm-select"
                    aria-label="可见性筛选"
                    value={props.visibility}
                    onChange={(event) => props.onVisibility(event.currentTarget.value as 'all' | 'public' | 'private')}
                >
                    <option value="all">全部可见性</option>
                    <option value="public">公开</option>
                    <option value="private">私密</option>
                </select>
                <button
                    type="button"
                    classList={{
                        'adm-btn': true,
                        'is-sm': true,
                        'adm-filter-toggle': true,
                        'is-active': props.filtersOpen() || props.activeFilterCount > 0
                    }}
                    aria-expanded={props.filtersOpen()}
                    aria-controls="adm-filter-panel"
                    onClick={props.onToggleFilters}
                >
                    <Icon name="filter" size={14} />
                    筛选
                    <Show when={props.activeFilterCount > 0}>
                        <span class="adm-filter-badge">{props.activeFilterCount}</span>
                    </Show>
                </button>
                <Show when={props.activeFilterCount > 0}>
                    <button type="button" class="adm-text-btn adm-filter-reset" onClick={props.onResetFilters}>
                        重置全部
                    </button>
                </Show>
                <select
                    class="adm-select"
                    aria-label="排序方式"
                    value={props.sortKey}
                    onChange={(event) => props.onSortKey(event.currentTarget.value as SortKey)}
                >
                    <option value="createdAt">上传时间</option>
                    <option value="dateTaken">拍摄时间</option>
                    <option value="sortOrder">排序权重</option>
                </select>
                <button
                    type="button"
                    class="adm-icon-btn"
                    title={props.sortDir === 'desc' ? '当前降序' : '当前升序'}
                    aria-label={props.sortDir === 'desc' ? '切换为升序' : '切换为降序'}
                    onClick={props.onToggleSortDir}
                >
                    <Icon name={props.sortDir === 'desc' ? 'sort-desc' : 'sort-asc'} size={15} />
                </button>
                <div class="adm-seg" role="group" aria-label="视图方式">
                    <button
                        type="button"
                        classList={{ 'is-active': props.layout === 'grid' }}
                        aria-pressed={props.layout === 'grid'}
                        title="网格视图"
                        onClick={() => props.onLayout('grid')}
                    >
                        <Icon name="grid" size={15} />
                    </button>
                    <button
                        type="button"
                        classList={{ 'is-active': props.layout === 'list' }}
                        aria-pressed={props.layout === 'list'}
                        title="列表视图"
                        onClick={() => props.onLayout('list')}
                    >
                        <Icon name="list" size={15} />
                    </button>
                </div>
                <button type="button" class="adm-btn is-primary is-sm" onClick={props.onTriggerUpload}>
                    <Icon name="upload" size={15} />
                    上传照片
                </button>
                <button
                    type="button"
                    class="adm-btn is-sm adm-publish-btn"
                    disabled={props.busyPublish()}
                    onClick={props.onPublish}
                    title="排队发布（合并构建）"
                    aria-label="排队发布"
                >
                    <Icon name="send" size={15} />
                    <span class="adm-btn-label">发布</span>
                </button>
            </div>
        </header>
    );
}
