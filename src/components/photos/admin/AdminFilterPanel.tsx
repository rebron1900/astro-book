import { For, Show, type Accessor } from 'solid-js';
import { UNASSIGNED_ALBUM, type AdminFacets, type AdminFilters } from './filter';
import type { Album } from './types';

export interface AdminFilterPanelProps {
    scopedCount: number;
    filteredCount: number;
    activeFilterCount: number;
    filters: Accessor<AdminFilters>;
    facets: Accessor<AdminFacets>;
    ratingsState: Accessor<'idle' | 'loading' | 'ready' | 'error'>;
    albums: Accessor<Album[]>;
    onUpdateFilters: (patch: Partial<AdminFilters>) => void;
    onResetFilters: () => void;
    onClose: () => void;
    onToggleTag: (tag: string) => void;
    hasSelectedTag: (tag: string) => boolean;
}

export default function AdminFilterPanel(props: AdminFilterPanelProps) {
    return (
        <section class="adm-filter-panel" id="adm-filter-panel" aria-label="筛选条件">
            <div class="adm-filter-head">
                <span class="adm-filter-summary">
                    筛选命中 <strong>{props.filteredCount}</strong> / {props.scopedCount} 张
                </span>
                <div class="adm-filter-head-actions">
                    <button type="button" class="adm-text-btn" disabled={props.activeFilterCount === 0} onClick={props.onResetFilters}>
                        重置全部
                    </button>
                    <button type="button" class="adm-text-btn" onClick={props.onClose}>
                        收起
                    </button>
                </div>
            </div>
            <div class="adm-filter-grid">
                <label class="adm-field">
                    <span>相册</span>
                    <select value={props.filters().albumId} onChange={(event) => props.onUpdateFilters({ albumId: event.currentTarget.value })}>
                        <option value="">全部相册</option>
                        <option value={UNASSIGNED_ALBUM}>未归类</option>
                        <For each={props.albums()}>{(album) => <option value={album.id}>{album.title}</option>}</For>
                    </select>
                </label>
                <label class="adm-field">
                    <span>年份</span>
                    <select value={props.filters().year} onChange={(event) => props.onUpdateFilters({ year: event.currentTarget.value })}>
                        <option value="">全部年份</option>
                        <For each={props.facets().years}>{(year) => <option value={year}>{year}</option>}</For>
                    </select>
                </label>
                <label class="adm-field">
                    <span>相机</span>
                    <select value={props.filters().camera} onChange={(event) => props.onUpdateFilters({ camera: event.currentTarget.value })}>
                        <option value="">全部相机</option>
                        <For each={props.facets().cameras}>{(camera) => <option value={camera}>{camera}</option>}</For>
                    </select>
                </label>
                <label class="adm-field">
                    <span>镜头</span>
                    <select value={props.filters().lens} onChange={(event) => props.onUpdateFilters({ lens: event.currentTarget.value })}>
                        <option value="">全部镜头</option>
                        <For each={props.facets().lenses}>{(lens) => <option value={lens}>{lens}</option>}</For>
                    </select>
                </label>
                <label class="adm-field">
                    <span>焦段</span>
                    <select value={props.filters().focal} onChange={(event) => props.onUpdateFilters({ focal: event.currentTarget.value })}>
                        <option value="">全部焦段</option>
                        <For each={props.facets().focals}>{(focal) => <option value={focal}>{focal}</option>}</For>
                    </select>
                </label>
                <label class="adm-field">
                    <span>
                        评分
                        {props.ratingsState() === 'loading'
                            ? '（读取中…）'
                            : props.ratingsState() === 'ready' && props.facets().ratedCount === 0
                              ? '（暂无评分）'
                              : ''}
                    </span>
                    <select
                        value={props.filters().rating}
                        disabled={props.ratingsState() === 'error'}
                        onChange={(event) => props.onUpdateFilters({ rating: event.currentTarget.value })}
                    >
                        <option value="">{props.ratingsState() === 'error' ? '评分数据暂不可用' : '全部评分'}</option>
                        <For each={['5', '4', '3', '2', '1']}>{(star) => <option value={star}>{star} 星</option>}</For>
                        <option value="0">未评分</option>
                    </select>
                </label>
                <label class="adm-field">
                    <span>AI 打标状态</span>
                    <select
                        value={props.filters().tagStatus}
                        onChange={(event) => props.onUpdateFilters({ tagStatus: event.currentTarget.value as AdminFilters['tagStatus'] })}
                    >
                        <option value="">全部状态</option>
                        <option value="done">已完成</option>
                        <option value="pending">待打标</option>
                        <option value="processing">处理中</option>
                        <option value="failed">失败</option>
                    </select>
                </label>
                <label class="adm-field">
                    <span>标签来源</span>
                    <select
                        value={props.filters().tagSource}
                        onChange={(event) => props.onUpdateFilters({ tagSource: event.currentTarget.value as AdminFilters['tagSource'] })}
                    >
                        <option value="">全部来源</option>
                        <option value="ai">AI</option>
                        <option value="manual">手工</option>
                        <option value="xmp">XMP</option>
                        <option value="none">无来源</option>
                    </select>
                </label>
            </div>
            <div class="adm-filter-tags">
                <div class="adm-filter-tags-head">
                    <span class="adm-filter-label">标签</span>
                    <div class="adm-seg" role="group" aria-label="标签匹配方式">
                        <button
                            type="button"
                            classList={{ 'is-active': props.filters().tagMode === 'or' }}
                            aria-pressed={props.filters().tagMode === 'or'}
                            onClick={() => props.onUpdateFilters({ tagMode: 'or' })}
                        >
                            任一（OR）
                        </button>
                        <button
                            type="button"
                            classList={{ 'is-active': props.filters().tagMode === 'and' }}
                            aria-pressed={props.filters().tagMode === 'and'}
                            onClick={() => props.onUpdateFilters({ tagMode: 'and' })}
                        >
                            全部（AND）
                        </button>
                    </div>
                    <button
                        type="button"
                        classList={{ 'adm-chip': true, 'is-active': props.filters().untagged }}
                        aria-pressed={props.filters().untagged}
                        onClick={() => props.onUpdateFilters({ untagged: !props.filters().untagged })}
                    >
                        无标签
                    </button>
                </div>
                <div class="adm-filter-chips">
                    <Show when={props.facets().tags.length === 0}>
                        <span class="adm-muted">当前视图暂无标签</span>
                    </Show>
                    <For each={props.facets().tags}>
                        {(item) => (
                            <button
                                type="button"
                                classList={{ 'adm-chip': true, 'is-active': props.hasSelectedTag(item.tag) }}
                                aria-pressed={props.hasSelectedTag(item.tag)}
                                onClick={() => props.onToggleTag(item.tag)}
                            >
                                {item.tag}
                                <span class="adm-chip-count">{item.count}</span>
                            </button>
                        )}
                    </For>
                </div>
            </div>
        </section>
    );
}
