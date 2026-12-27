import { For, Show, type Accessor } from 'solid-js';
import { Icon } from './Icons';
import {
    batchEditFieldCount,
    batchEditIssue,
    clearsAllTags,
    type BatchEditDraft
} from './batch-edit';
import type { Album } from './types';

type ModeOption = { value: string; label: string };

/** 弹窗里的更新模式分段按钮（不更新 / 设为 / 清空 等）。 */
function ModeSeg(props: {
    label: string;
    value: string;
    options: ModeOption[];
    disabled?: boolean;
    onChange: (value: string) => void;
}) {
    return (
        <div class="adm-seg adm-seg-wide" role="group" aria-label={props.label}>
            <For each={props.options}>
                {(option) => (
                    <button
                        type="button"
                        classList={{ 'is-active': props.value === option.value }}
                        aria-pressed={props.value === option.value}
                        disabled={props.disabled}
                        onClick={() => props.onChange(option.value)}
                    >
                        {option.label}
                    </button>
                )}
            </For>
        </div>
    );
}

export interface AdminBatchDialogProps {
    open: Accessor<boolean>;
    selectedCount: Accessor<number>;
    draft: Accessor<BatchEditDraft>;
    tagInput: Accessor<string>;
    batchRunning: Accessor<boolean>;
    albums: Accessor<Album[]>;
    facetTags: Accessor<Array<{ tag: string; count: number }>>;
    onClose: () => void;
    onPatchDraft: <K extends keyof BatchEditDraft>(key: K, value: BatchEditDraft[K]) => void;
    onTagInput: (value: string) => void;
    onAddTag: () => void;
    onRemoveTag: (tag: string) => void;
    onSuggestTag: (tag: string) => void;
    onSave: () => void;
}

export default function AdminBatchDialog(props: AdminBatchDialogProps) {
    return (
        <Show when={props.open()}>
            <div class="adm-backdrop" onClick={props.onClose}>
                <div
                    class="adm-dialog adm-batch-dialog"
                    role="dialog"
                    aria-modal="true"
                    aria-label="批量编辑照片"
                    onClick={(event) => event.stopPropagation()}
                >
                    <header class="adm-dialog-head">
                        <h2>批量编辑 {props.selectedCount()} 张照片</h2>
                        <button type="button" class="adm-icon-btn" aria-label="关闭" disabled={props.batchRunning()} onClick={props.onClose}>
                            <Icon name="close" size={16} />
                        </button>
                    </header>
                    <div class="adm-form adm-batch-form">
                        <p class="adm-muted adm-batch-tip">
                            默认全部「不更新」；只有本次显式设置或清空的字段才会提交，其余保持原值。
                        </p>

                        <div class="adm-batch-field">
                            <div class="adm-batch-label">
                                <span>标题</span>
                                <ModeSeg
                                    label="标题更新方式"
                                    value={props.draft().title.mode}
                                    options={[
                                        { value: 'keep', label: '不更新' },
                                        { value: 'set', label: '设为新值' },
                                        { value: 'clear', label: '清空' }
                                    ]}
                                    disabled={props.batchRunning()}
                                    onChange={(mode) =>
                                        props.onPatchDraft('title', { ...props.draft().title, mode: mode as BatchEditDraft['title']['mode'] })
                                    }
                                />
                            </div>
                            <input
                                value={props.draft().title.value}
                                disabled={props.draft().title.mode === 'clear' || props.batchRunning()}
                                placeholder="填写新标题（输入即切换为设为新值）"
                                onInput={(event) => props.onPatchDraft('title', { mode: 'set', value: event.currentTarget.value })}
                            />
                        </div>

                        <div class="adm-batch-field">
                            <div class="adm-batch-label">
                                <span>描述</span>
                                <ModeSeg
                                    label="描述更新方式"
                                    value={props.draft().caption.mode}
                                    options={[
                                        { value: 'keep', label: '不更新' },
                                        { value: 'set', label: '设为新值' },
                                        { value: 'clear', label: '清空' }
                                    ]}
                                    disabled={props.batchRunning()}
                                    onChange={(mode) =>
                                        props.onPatchDraft('caption', { ...props.draft().caption, mode: mode as BatchEditDraft['caption']['mode'] })
                                    }
                                />
                            </div>
                            <textarea
                                rows={2}
                                value={props.draft().caption.value}
                                disabled={props.draft().caption.mode === 'clear' || props.batchRunning()}
                                placeholder="填写新描述（输入即切换为设为新值）"
                                onInput={(event) => props.onPatchDraft('caption', { mode: 'set', value: event.currentTarget.value })}
                            />
                        </div>

                        <div class="adm-form-row">
                            <div class="adm-batch-field">
                                <div class="adm-batch-label">
                                    <span>拍摄时间</span>
                                    <ModeSeg
                                        label="拍摄时间更新方式"
                                        value={props.draft().dateTaken.mode}
                                        options={[
                                            { value: 'keep', label: '不更新' },
                                            { value: 'set', label: '设为新值' },
                                            { value: 'clear', label: '清空' }
                                        ]}
                                        disabled={props.batchRunning()}
                                        onChange={(mode) =>
                                            props.onPatchDraft('dateTaken', {
                                                ...props.draft().dateTaken,
                                                mode: mode as BatchEditDraft['dateTaken']['mode']
                                            })
                                        }
                                    />
                                </div>
                                <input
                                    type="datetime-local"
                                    value={props.draft().dateTaken.value}
                                    disabled={props.draft().dateTaken.mode === 'clear' || props.batchRunning()}
                                    onInput={(event) => props.onPatchDraft('dateTaken', { mode: 'set', value: event.currentTarget.value })}
                                />
                            </div>
                            <div class="adm-batch-field">
                                <div class="adm-batch-label">
                                    <span>城市 / 地点</span>
                                    <ModeSeg
                                        label="城市更新方式"
                                        value={props.draft().city.mode}
                                        options={[
                                            { value: 'keep', label: '不更新' },
                                            { value: 'set', label: '设为新值' },
                                            { value: 'clear', label: '清空' }
                                        ]}
                                        disabled={props.batchRunning()}
                                        onChange={(mode) =>
                                            props.onPatchDraft('city', { ...props.draft().city, mode: mode as BatchEditDraft['city']['mode'] })
                                        }
                                    />
                                </div>
                                <input
                                    value={props.draft().city.value}
                                    disabled={props.draft().city.mode === 'clear' || props.batchRunning()}
                                    placeholder="填写新城市（输入即切换为设为新值）"
                                    onInput={(event) => props.onPatchDraft('city', { mode: 'set', value: event.currentTarget.value })}
                                />
                            </div>
                        </div>

                        <div class="adm-batch-field">
                            <div class="adm-batch-label">
                                <span>所属相册</span>
                                <ModeSeg
                                    label="所属相册更新方式"
                                    value={props.draft().albumId.mode}
                                    options={[
                                        { value: 'keep', label: '不更新' },
                                        { value: 'set', label: '移入指定相册' },
                                        { value: 'none', label: '移出相册（未归类）' }
                                    ]}
                                    disabled={props.batchRunning()}
                                    onChange={(mode) =>
                                        props.onPatchDraft('albumId', {
                                            ...props.draft().albumId,
                                            mode: mode as BatchEditDraft['albumId']['mode']
                                        })
                                    }
                                />
                            </div>
                            <select
                                value={props.draft().albumId.value}
                                disabled={props.draft().albumId.mode === 'none' || props.batchRunning()}
                                onChange={(event) => {
                                    const value = event.currentTarget.value;
                                    props.onPatchDraft('albumId', { mode: value ? 'set' : 'keep', value });
                                }}
                            >
                                <option value="">选择要移入的相册…</option>
                                <For each={props.albums()}>{(album) => <option value={album.id}>{album.title}</option>}</For>
                            </select>
                        </div>

                        <div class="adm-form-row">
                            <div class="adm-batch-field">
                                <div class="adm-batch-label">
                                    <span>排序权重</span>
                                    <ModeSeg
                                        label="排序权重更新方式"
                                        value={props.draft().sortOrder.mode}
                                        options={[
                                            { value: 'keep', label: '不更新' },
                                            { value: 'set', label: '设为统一数值' }
                                        ]}
                                        disabled={props.batchRunning()}
                                        onChange={(mode) =>
                                            props.onPatchDraft('sortOrder', {
                                                ...props.draft().sortOrder,
                                                mode: mode as BatchEditDraft['sortOrder']['mode']
                                            })
                                        }
                                    />
                                </div>
                                <input
                                    type="number"
                                    value={props.draft().sortOrder.value}
                                    disabled={props.batchRunning()}
                                    placeholder="例如 0 或 10（输入即切换为设为统一数值）"
                                    onInput={(event) => props.onPatchDraft('sortOrder', { mode: 'set', value: event.currentTarget.value })}
                                />
                            </div>
                            <div class="adm-batch-field">
                                <div class="adm-batch-label">
                                    <span>公开 GPS</span>
                                    <ModeSeg
                                        label="公开 GPS 更新方式"
                                        value={props.draft().exposeGps.mode}
                                        options={[
                                            { value: 'keep', label: '不更新' },
                                            { value: 'show', label: '公开' },
                                            { value: 'hide', label: '隐藏' }
                                        ]}
                                        disabled={props.batchRunning()}
                                        onChange={(mode) =>
                                            props.onPatchDraft('exposeGps', { mode: mode as BatchEditDraft['exposeGps']['mode'] })
                                        }
                                    />
                                </div>
                            </div>
                        </div>

                        <div class="adm-batch-field adm-batch-tags">
                            <div class="adm-batch-label">
                                <span>标签</span>
                                <ModeSeg
                                    label="标签更新方式"
                                    value={props.draft().tags.mode}
                                    options={[
                                        { value: 'keep', label: '不更新' },
                                        { value: 'append', label: '追加标签' },
                                        { value: 'remove', label: '移除指定标签' },
                                        { value: 'replace', label: '覆盖为指定标签' }
                                    ]}
                                    disabled={props.batchRunning()}
                                    onChange={(mode) =>
                                        props.onPatchDraft('tags', {
                                            ...props.draft().tags,
                                            mode: mode as BatchEditDraft['tags']['mode']
                                        })
                                    }
                                />
                            </div>
                            <Show when={props.draft().tags.mode !== 'keep'}>
                                <div class="adm-batch-tag-edit">
                                    <div class="adm-tag-list">
                                        <For each={props.draft().tags.value}>
                                            {(tag) => (
                                                <span class="adm-tag is-label">
                                                    {tag}
                                                    <button
                                                        type="button"
                                                        class="adm-tag-remove"
                                                        aria-label={`移除标签 ${tag}`}
                                                        disabled={props.batchRunning()}
                                                        onClick={() => props.onRemoveTag(tag)}
                                                    >
                                                        ×
                                                    </button>
                                                </span>
                                            )}
                                        </For>
                                        <Show when={props.draft().tags.value.length === 0}>
                                            <span class="adm-muted">还没有输入标签</span>
                                        </Show>
                                    </div>
                                    <div class="adm-tag-add">
                                        <input
                                            value={props.tagInput()}
                                            maxlength={64}
                                            disabled={props.batchRunning()}
                                            placeholder="输入标签后回车，可用逗号一次多个"
                                            onInput={(event) => props.onTagInput(event.currentTarget.value)}
                                            onKeyDown={(event) => {
                                                if (event.key !== 'Enter' || event.isComposing) return;
                                                event.preventDefault();
                                                props.onAddTag();
                                            }}
                                        />
                                        <button type="button" class="adm-btn is-sm" disabled={props.batchRunning()} onClick={props.onAddTag}>
                                            添加
                                        </button>
                                    </div>
                                </div>
                                <Show when={props.facetTags().length > 0}>
                                    <div class="adm-filter-chips adm-batch-tag-suggest">
                                        <For each={props.facetTags().slice(0, 12)}>
                                            {(item) => (
                                                <button type="button" class="adm-chip" disabled={props.batchRunning()} onClick={() => props.onSuggestTag(item.tag)}>
                                                    + {item.tag}
                                                </button>
                                            )}
                                        </For>
                                    </div>
                                </Show>
                                <p class="adm-muted adm-batch-hint">
                                    {props.draft().tags.mode === 'append'
                                        ? '在每张照片原有标签基础上并集去重追加，最多保留 10 个。'
                                        : props.draft().tags.mode === 'remove'
                                          ? '从每张照片原有标签中移除指定标签，忽略大小写。'
                                          : '用这里的标签替换每张照片原有的全部标签。'}
                                </p>
                            </Show>
                            <Show when={props.draft().tags.mode === 'replace'}>
                                <p classList={{ 'adm-batch-hint': true, 'is-danger': clearsAllTags(props.draft()) }}>
                                    {clearsAllTags(props.draft())
                                        ? '注意：未填写任何标签，将清空这些照片的全部标签。'
                                        : '覆盖会替换每张照片现有的全部标签，原有标签不会保留。'}
                                </p>
                            </Show>
                        </div>
                    </div>
                    <footer class="adm-dialog-foot adm-batch-foot">
                        <div class="adm-batch-foot-info">
                            <span>本次将更新 {batchEditFieldCount(props.draft())} 个字段，其余字段保持原值</span>
                            <Show when={batchEditIssue(props.draft())}>
                                <span class="adm-inline-error">{batchEditIssue(props.draft())}</span>
                            </Show>
                        </div>
                        <div class="adm-batch-foot-actions">
                            <button type="button" class="adm-btn" disabled={props.batchRunning()} onClick={props.onClose}>
                                取消
                            </button>
                            <button
                                type="button"
                                class="adm-btn is-primary"
                                disabled={
                                    batchEditFieldCount(props.draft()) === 0 ||
                                    Boolean(batchEditIssue(props.draft())) ||
                                    props.batchRunning()
                                }
                                onClick={props.onSave}
                            >
                                {props.batchRunning() ? '处理中…' : '保存修改'}
                            </button>
                        </div>
                    </footer>
                </div>
            </div>
        </Show>
    );
}
