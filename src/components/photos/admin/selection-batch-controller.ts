/**
 * 多选（含 Shift 范围）、批量进度锁与批量编辑草稿/AI 重新识别控制器。
 */
import { createEffect, createMemo, createSignal, type Accessor } from 'solid-js';
import { friendlyMessage, type ApiClient } from './api';
import {
    batchEditFieldCount,
    batchEditIssue,
    buildBatchEditPayload,
    cleanTagList,
    createBatchEditDraft,
    type BatchEditDraft
} from './batch-edit';
import { pruneSelectedIds } from './filter';
import { appendBatchTags, removeBatchTag } from './forms';
import type { BatchState, Photo } from './types';
import type { ToastKind } from './controller-types';
import { nextSelectionState } from './view-model';

export interface SelectionBatchControllerOptions {
    request: ApiClient['request'];
    toastMessage: (text: string, kind?: ToastKind) => void;
    loadLibrary: () => Promise<void>;
    photos: Accessor<Photo[]>;
    albumTitleOf: (albumId: string) => string | undefined;
    sorted: Accessor<Photo[]>;
    visible: Accessor<Photo[]>;
    filtered: Accessor<Photo[]>;
}

type AiProcessSummary = {
    ok?: boolean;
    processed?: number;
    tagged?: number;
    failed?: number;
    disabled?: boolean;
    paused?: boolean;
    skipped?: string;
    errors?: string[];
};

export function createSelectionBatchController(options: SelectionBatchControllerOptions) {
    const { request, toastMessage } = options;
    const [selected, setSelected] = createSignal<string[]>([]);
    const [lastClicked, setLastClicked] = createSignal(-1);
    const [batch, setBatch] = createSignal<BatchState | null>(null);
    const [batchEditOpen, setBatchEditOpen] = createSignal(false);
    const [batchDraft, setBatchDraft] = createSignal<BatchEditDraft>(createBatchEditDraft());
    const [batchTagInput, setBatchTagInput] = createSignal('');

    const selectedSet = createMemo(() => new Set(selected()));
    const selectedCount = () => selected().length;

    createEffect(() => {
        const next = pruneSelectedIds(selected(), options.filtered());
        if (next !== selected()) setSelected(next);
    });

    function toggleSelect(id: string, shiftKey: boolean) {
        const next = nextSelectionState(
            selected(),
            options.sorted().map((photo) => photo.id),
            id,
            shiftKey,
            lastClicked()
        );
        setSelected(next.selected);
        setLastClicked(next.lastClicked);
    }

    function selectCurrentPage() {
        setSelected(options.visible().map((photo) => photo.id));
    }

    function selectAllFiltered() {
        setSelected(options.sorted().map((photo) => photo.id));
    }

    function clearSelection() {
        setSelected([]);
    }

    async function runBatch(label: string, ids: string[], task: (id: string) => Promise<void>) {
        if (ids.length === 0) return;
        let done = 0;
        const failures: string[] = [];
        const queue = [...ids];
        setBatch({ label, done, total: ids.length });
        const worker = async () => {
            for (;;) {
                const id = queue.shift();
                if (!id) return;
                try {
                    await task(id);
                } catch (error) {
                    failures.push(`${id}：${friendlyMessage(error)}`);
                }
                done += 1;
                setBatch({ label, done, total: ids.length });
            }
        };
        await Promise.all(Array.from({ length: Math.min(3, ids.length) }, worker));
        setBatch(null);
        await options.loadLibrary();
        setSelected([]);
        if (failures.length) {
            toastMessage(`${label}：成功 ${ids.length - failures.length} 张，失败 ${failures.length} 张（${failures[0]}）`, 'error');
        } else {
            toastMessage(`${label}：${ids.length} 张已完成`);
        }
    }

    function openBatchEdit() {
        if (!selectedCount()) return;
        setBatchDraft(createBatchEditDraft());
        setBatchTagInput('');
        setBatchEditOpen(true);
    }

    function closeBatchEdit() {
        if (batch() !== null) return;
        setBatchEditOpen(false);
    }

    function patchBatchDraft<K extends keyof BatchEditDraft>(key: K, value: BatchEditDraft[K]) {
        setBatchDraft((prev) => ({ ...prev, [key]: value }));
    }

    function addBatchDraftTag() {
        const result = appendBatchTags(batchDraft().tags, batchTagInput());
        if (!result.added) return;
        patchBatchDraft('tags', result.draft);
        setBatchTagInput('');
    }

    function removeBatchDraftTag(tag: string) {
        patchBatchDraft('tags', removeBatchTag(batchDraft().tags, tag));
    }

    function suggestBatchDraftTag(tag: string) {
        const current = batchDraft().tags;
        patchBatchDraft('tags', {
            mode: current.mode === 'keep' ? 'append' : current.mode,
            value: cleanTagList([...current.value, tag])
        });
    }

    async function saveBatchEdit() {
        const draft = batchDraft();
        const issue = batchEditIssue(draft);
        if (issue) {
            toastMessage(issue, 'error');
            return;
        }
        const ids = [...selected()];
        if (!ids.length) return;
        if (batchEditFieldCount(draft) === 0) return;
        setBatchEditOpen(false);
        await runBatch('批量编辑', ids, async (id) => {
            const photo = options.photos().find((item) => item.id === id);
            if (!photo) return;
            const body = buildBatchEditPayload(draft, photo);
            if (Object.keys(body).length === 0) return;
            await request(`/admin/photos/${encodeURIComponent(id)}`, { method: 'PATCH', body });
        });
    }

    async function processAiOnce(): Promise<AiProcessSummary | null> {
        try {
            return await request<AiProcessSummary>('/admin/ai/process', { method: 'POST' });
        } catch {
            return null;
        }
    }

    async function retagSelected() {
        const ids = [...selected()];
        if (!ids.length || batch() !== null) return;
        setBatch({ label: 'AI 重新识别', done: 0, total: ids.length });
        try {
            const result = await request<{ ok?: boolean; queued?: number; skipped?: number }>('/admin/photos/retag', {
                method: 'POST',
                body: { photoIds: ids, force: true }
            });
            setBatch({ label: 'AI 重新识别', done: ids.length, total: ids.length });
            const summary = await processAiOnce();
            await options.loadLibrary();
            setSelected([]);
            const parts = [`已加入打标队列 ${result.queued || 0} 张`];
            if (result.skipped) parts.push(`跳过 ${result.skipped} 张`);
            if (!summary) parts.push('本轮未取得处理结果');
            else if (summary.disabled) parts.push('AI 打标尚未启用');
            else if (summary.skipped === 'locked') parts.push('另一轮打标进行中，稍后自动处理');
            else if (summary.paused) parts.push('AI 打标已暂停');
            else if ((summary.tagged || 0) > 0) parts.push(`本轮已重新识别 ${summary.tagged} 张`);
            else if ((summary.failed || 0) > 0) parts.push('本轮识别失败，可稍后重试');
            toastMessage(parts.join('，'), summary && (summary.failed || 0) > 0 ? 'error' : 'info');
        } catch (error) {
            toastMessage(friendlyMessage(error), 'error');
        } finally {
            setBatch(null);
        }
    }

    async function moveSelected(albumId: string) {
        const ids = [...selected()];
        if (!ids.length || !albumId) return;
        const title = options.albumTitleOf(albumId);
        await runBatch(`移入「${title || '相册'}」`, ids, async (id) => {
            await request(`/admin/photos/${encodeURIComponent(id)}`, { method: 'PATCH', body: { albumId } });
        });
    }

    async function removeSelected() {
        const ids = [...selected()];
        if (!ids.length) return;
        await runBatch('移出相册', ids, async (id) => {
            await request(`/admin/photos/${encodeURIComponent(id)}`, { method: 'PATCH', body: { albumId: '' } });
        });
    }

    return {
        selected,
        setSelected,
        selectedSet,
        selectedCount,
        batch,
        setBatch,
        batchEditOpen,
        batchDraft,
        batchTagInput,
        setBatchTagInput,
        toggleSelect,
        selectCurrentPage,
        selectAllFiltered,
        clearSelection,
        runBatch,
        openBatchEdit,
        closeBatchEdit,
        patchBatchDraft,
        addBatchDraftTag,
        removeBatchDraftTag,
        suggestBatchDraftTag,
        saveBatchEdit,
        retagSelected,
        moveSelected,
        removeSelected
    };
}

export type SelectionBatchController = ReturnType<typeof createSelectionBatchController>;
