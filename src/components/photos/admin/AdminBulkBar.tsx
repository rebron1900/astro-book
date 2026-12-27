import { For, Show, type Accessor } from 'solid-js';
import type { Album, BatchState } from './types';

export interface AdminBulkBarProps {
    visible: Accessor<boolean>;
    selectedCount: Accessor<number>;
    filteredCount: Accessor<number>;
    batch: Accessor<BatchState | null>;
    albums: Accessor<Album[]>;
    onSelectCurrentPage: () => void;
    onSelectAllFiltered: () => void;
    onClearSelection: () => void;
    onMoveSelected: (albumId: string) => void;
    onRemoveSelected: () => void;
    onOpenBatchEdit: () => void;
    onRetagSelected: () => void;
    onBatchDelete: () => void;
}

export default function AdminBulkBar(props: AdminBulkBarProps) {
    return (
        <Show when={props.visible()}>
            <div class="adm-bulk" role="toolbar" aria-label="批量操作">
                <span class="adm-bulk-count">已选 {props.selectedCount()} 张</span>
                <button type="button" class="adm-text-btn" onClick={props.onSelectCurrentPage}>
                    全选当前页
                </button>
                <button type="button" class="adm-text-btn" onClick={props.onSelectAllFiltered}>
                    全选筛选结果（{props.filteredCount()} 张）
                </button>
                <button type="button" class="adm-text-btn" onClick={props.onClearSelection}>
                    取消
                </button>
                <span class="adm-bulk-sep" aria-hidden="true" />
                <select
                    class="adm-select is-small"
                    aria-label="移入相册"
                    disabled={Boolean(props.batch())}
                    value=""
                    onChange={(event) => {
                        const value = event.currentTarget.value;
                        event.currentTarget.value = '';
                        if (value) props.onMoveSelected(value);
                    }}
                >
                    <option value="">移入相册…</option>
                    <For each={props.albums()}>{(album) => <option value={album.id}>{album.title}</option>}</For>
                </select>
                <button type="button" class="adm-btn is-sm" disabled={Boolean(props.batch())} onClick={props.onRemoveSelected}>
                    移出相册
                </button>
                <button type="button" class="adm-btn is-sm" disabled={Boolean(props.batch())} onClick={props.onOpenBatchEdit}>
                    批量编辑
                </button>
                <button type="button" class="adm-btn is-sm" disabled={Boolean(props.batch())} onClick={props.onRetagSelected}>
                    AI 重新识别
                </button>
                <button type="button" class="adm-btn is-sm is-danger" disabled={Boolean(props.batch())} onClick={props.onBatchDelete}>
                    批量删除
                </button>
                <Show when={props.batch()}>
                    {(state) => (
                        <span class="adm-bulk-progress">
                            {state().label} {state().done}/{state().total}
                        </span>
                    )}
                </Show>
                <Show when={props.selectedCount() > 0 && props.batch() === null}>
                    <span class="adm-bulk-hint" aria-hidden="true" />
                </Show>
            </div>
        </Show>
    );
}
