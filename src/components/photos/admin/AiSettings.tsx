/**
 * 后台「AI 标签设置」面板：Magpie 网关配置、熔断/限流参数、队列状态与手动操作。
 *
 * 密钥只写不回显：输入框留空 = 保留旧值，勾选「清空」才会删除；界面只显示尾号。
 */
import { For, Show, createEffect, createMemo, createSignal, onMount, type Accessor } from 'solid-js';
import { formatDurationCompact } from './ai-drain';
import { friendlyMessage, type ApiClient } from './api';
import {
    aiFormFromConfig,
    aiKeyHintLabel,
    beijingTime,
    buildAiModelsPayload,
    buildAiSavePayload,
    buildAiTestPayload,
    clampMaxTags,
    emptyAiForm,
    formatAiProcessToast,
    modelIdsWithCurrent,
    normalizeImageDetail,
    primaryMinuteLimitWarning,
    type AiConfigView,
    type AiForm,
    type AiModelOption,
    type AiRuntimeView,
    type AiTestResult
} from './ai-settings-model';

interface Props {
    request: ApiClient['request'];
    toast: (text: string, kind?: 'info' | 'error') => void;
    drainRunning?: Accessor<boolean>;
    drainStopping?: Accessor<boolean>;
    drainRevision?: Accessor<number>;
    onStartDrain?: (options?: { initialRemaining?: number | null }) => void;
    onStopDrain?: () => void;
}

export default function AiSettings(props: Props) {
    const [form, setForm] = createSignal<AiForm>(emptyAiForm());
    const [runtime, setRuntime] = createSignal<AiRuntimeView | null>(null);
    const [hint, setHint] = createSignal('未配置');
    const [defaultPrompt, setDefaultPrompt] = createSignal('');
    const [loading, setLoading] = createSignal(false);
    const [busy, setBusy] = createSignal<'' | 'save' | 'test' | 'process' | 'backfill'>('');
    const [testResult, setTestResult] = createSignal<AiTestResult | null>(null);
    const [models, setModels] = createSignal<AiModelOption[]>([]);
    const [modelsBusy, setModelsBusy] = createSignal(false);
    const [modelsHint, setModelsHint] = createSignal('');
    const [manualModel, setManualModel] = createSignal(false);

    const patch = (next: Partial<AiForm>) => setForm({ ...form(), ...next });
    const isDraining = () => Boolean(props.drainRunning?.());
    const isStopping = () => Boolean(props.drainStopping?.());
    const minuteWarning = createMemo(() => primaryMinuteLimitWarning(form().primaryPerMinute, form().concurrency));

    const modelIds = (current: string): string[] => modelIdsWithCurrent(models(), current);

    async function load(options?: { silent?: boolean }) {
        const silent = options?.silent === true;
        if (!silent) setLoading(true);
        try {
            const result = await props.request<{ config: AiConfigView; runtime: AiRuntimeView }>('/admin/ai/config');
            const config = result.config;
            if (!silent) {
                setForm(aiFormFromConfig(config));
                setHint(aiKeyHintLabel(config));
                setDefaultPrompt(config.defaultPrompt || '');
                if (config.apiBaseUrl) void pullModels(true);
            }
            setRuntime(result.runtime);
        } catch (error) {
            if (!silent) props.toast(friendlyMessage(error), 'error');
        } finally {
            if (!silent) setLoading(false);
        }
    }

    async function save() {
        setBusy('save');
        try {
            const current = form();
            const body = buildAiSavePayload(current);
            const result = await props.request<{ config: AiConfigView; runtime: AiRuntimeView }>('/admin/ai/config', {
                method: 'PUT',
                body
            });
            setHint(aiKeyHintLabel(result.config));
            if (result.config.defaultPrompt) setDefaultPrompt(result.config.defaultPrompt);
            setRuntime(result.runtime);
            setForm({ ...form(), apiKey: '', clearApiKey: false });
            props.toast('AI 标签设置已保存');
        } catch (error) {
            props.toast(friendlyMessage(error), 'error');
        } finally {
            setBusy('');
        }
    }

    async function pullModels(silent = false) {
        const current = form();
        if (!current.apiBaseUrl.trim()) {
            if (!silent) props.toast('请先填写 Magpie API Base URL', 'error');
            return;
        }
        setModelsBusy(true);
        if (!silent) setModelsHint('');
        try {
            const result = await props.request<{ ok: boolean; models: AiModelOption[]; error?: string }>('/admin/ai/models', {
                method: 'POST',
                body: buildAiModelsPayload(current)
            });
            if (result.ok) {
                setModels(result.models);
                if (result.models.length === 0) {
                    if (!silent) setModelsHint('接口返回了空列表，可手动输入模型 ID');
                } else {
                    setModelsHint(`已获取 ${result.models.length} 个模型`);
                    if (!form().primaryModel.trim()) patch({ primaryModel: result.models[0].id });
                    if (!silent) props.toast(`已获取 ${result.models.length} 个模型`);
                }
            } else if (!silent) {
                setModelsHint(result.error || '拉取失败，可手动输入模型 ID');
            }
        } catch (error) {
            if (!silent) setModelsHint(friendlyMessage(error));
        } finally {
            setModelsBusy(false);
        }
    }

    async function testConnection() {
        setBusy('test');
        setTestResult(null);
        try {
            const current = form();
            const result = await props.request<{
                ok: boolean;
                model: string;
                latencyMs: number;
                sample: string;
                title?: string;
                tags?: string[];
                caption?: string;
                error?: string;
            }>('/admin/ai/test', {
                method: 'POST',
                body: buildAiTestPayload(current)
            });
            setTestResult(
                result.ok
                    ? {
                          ok: true,
                          head: `连接成功：${result.model} · ${result.latencyMs}ms`,
                          title: result.title || '',
                          tags: Array.isArray(result.tags) ? result.tags : [],
                          caption: result.caption || ''
                      }
                    : {
                          ok: false,
                          head: `连接失败：${result.error || '未知错误'}${result.sample ? `（模型原文：${result.sample}）` : ''}`,
                          title: '',
                          tags: [],
                          caption: ''
                      }
            );
        } catch (error) {
            setTestResult({ ok: false, head: `连接失败：${friendlyMessage(error)}`, title: '', tags: [], caption: '' });
        } finally {
            setBusy('');
        }
    }

    async function processNow() {
        if (isDraining()) {
            props.onStopDrain?.();
            return;
        }
        if (props.onStartDrain) {
            props.onStartDrain({ initialRemaining: runtime()?.queue ?? null });
            return;
        }
        setBusy('process');
        try {
            const result = await props.request<{ processed: number; tagged: number; failed: number; paused: boolean; disabled: boolean; skipped?: string }>(
                '/admin/ai/process',
                { method: 'POST' }
            );
            props.toast(formatAiProcessToast(result));
            await load({ silent: true });
        } catch (error) {
            props.toast(friendlyMessage(error), 'error');
        } finally {
            setBusy('');
        }
    }

    async function backfill() {
        setBusy('backfill');
        try {
            const result = await props.request<{ queued: number; skipped: number }>('/admin/ai/backfill', {
                method: 'POST',
                body: { includeFailed: true }
            });
            if (result.queued > 0 && props.onStartDrain) {
                props.toast(`已入队 ${result.queued} 张，跳过 ${result.skipped} 张，开始后台连续处理…`);
                props.onStartDrain({ initialRemaining: result.queued });
            } else {
                props.toast(`已入队 ${result.queued} 张，跳过 ${result.skipped} 张（已有标签或手工标签）`);
            }
            await load({ silent: true });
        } catch (error) {
            props.toast(friendlyMessage(error), 'error');
        } finally {
            setBusy('');
        }
    }

    let lastSeenRevision = 0;
    createEffect(() => {
        const rev = props.drainRevision?.() ?? 0;
        if (rev > lastSeenRevision) {
            lastSeenRevision = rev;
            void load({ silent: true });
        }
    });

    onMount(() => {
        void load();
    });

    return (
        <details class="adm-block adm-ai" open>
            <summary>
                <h2>AI 标签设置</h2>
                <span class="adm-muted">{loading() ? '读取中…' : hint()}</span>
            </summary>

            <p class="adm-muted">
                上传带 XMP 标签的照片会直接完成；没有标签的进入队列，由 Callit Cron 或手动触发的视觉模型打标。
                模型按权重返回最多{' '}
                {clampMaxTags(form().maxTags)}
                {' '}个核心标签，同时给出简短中文标题与一句描述（已有标题/描述不会被覆盖；只有空标题或文件名、相机默认占位标题才用 AI 标题回填）。密钥只写不回显。
            </p>

            <div class="adm-form-row">
                <label class="adm-switch">
                    <input type="checkbox" checked={form().enabled} onChange={(event) => patch({ enabled: event.currentTarget.checked })} />
                    <span>启用 AI 打标</span>
                </label>
                <label class="adm-switch">
                    <input
                        type="checkbox"
                        checked={form().autoPublishOnDrain}
                        onChange={(event) => patch({ autoPublishOnDrain: event.currentTarget.checked })}
                    />
                    <span>队列清空后自动发布（180s 防抖）</span>
                </label>
            </div>

            <label class="adm-field">
                <span>Magpie API Base URL</span>
                <input
                    value={form().apiBaseUrl}
                    placeholder="https://your-gateway.example/v1 或完整 /v1/chat/completions"
                    onInput={(event) => patch({ apiBaseUrl: event.currentTarget.value })}
                />
            </label>

            <div class="adm-form-row">
                <label class="adm-field">
                    <span>API Key（{hint()}）</span>
                    <input
                        type="password"
                        autocomplete="new-password"
                        value={form().apiKey}
                        placeholder="留空保留已保存密钥"
                        onInput={(event) => patch({ apiKey: event.currentTarget.value })}
                    />
                </label>
                <label class="adm-switch">
                    <input
                        type="checkbox"
                        checked={form().clearApiKey}
                        onChange={(event) => patch({ clearApiKey: event.currentTarget.checked })}
                    />
                    <span>清空已保存密钥</span>
                </label>
            </div>

            <div class="adm-form-row">
                <label class="adm-field">
                    <span>主模型 ID</span>
                    <Show
                        when={!manualModel() && models().length > 0}
                        fallback={
                            <input value={form().primaryModel} onInput={(event) => patch({ primaryModel: event.currentTarget.value })} />
                        }
                    >
                        <select value={form().primaryModel} onChange={(event) => patch({ primaryModel: event.currentTarget.value })}>
                            <option value="">（未选择）</option>
                            <For each={modelIds(form().primaryModel)}>
                                {(id) => <option value={id}>{id}</option>}
                            </For>
                        </select>
                    </Show>
                </label>
                <label class="adm-field">
                    <span>备用模型 ID</span>
                    <Show
                        when={!manualModel() && models().length > 0}
                        fallback={
                            <input value={form().fallbackModel} onInput={(event) => patch({ fallbackModel: event.currentTarget.value })} />
                        }
                    >
                        <select value={form().fallbackModel} onChange={(event) => patch({ fallbackModel: event.currentTarget.value })}>
                            <option value="">（未选择）</option>
                            <For each={modelIds(form().fallbackModel)}>
                                {(id) => <option value={id}>{id}</option>}
                            </For>
                        </select>
                    </Show>
                </label>
            </div>

            <div class="adm-inline-actions">
                <button type="button" class="adm-btn" disabled={modelsBusy()} onClick={() => void pullModels(false)}>
                    {modelsBusy() ? '拉取中…' : '拉取模型列表'}
                </button>
                <label class="adm-switch">
                    <input
                        type="checkbox"
                        checked={manualModel()}
                        onChange={(event) => setManualModel(event.currentTarget.checked)}
                    />
                    <span>手动输入模型 ID</span>
                </label>
                <Show when={modelsHint()}>
                    <span class="adm-muted">{modelsHint()}</span>
                </Show>
            </div>

            <label class="adm-field">
                <span>标签 Prompt</span>
                <textarea rows={4} value={form().prompt} onInput={(event) => patch({ prompt: event.currentTarget.value })} />
                <em class="adm-muted">
                    用 {'{maxTags}'} 占位标签数上限，会自动替换成当前值；需同时返回 title 标题、tags 数组与 caption 描述。
                </em>
            </label>

            <div class="adm-form-row">
                <label class="adm-field">
                    <span>单张 AI 标签上限（1-10）</span>
                    <input
                        type="number"
                        min="1"
                        max="10"
                        value={form().maxTags}
                        onInput={(event) => patch({ maxTags: event.currentTarget.value })}
                    />
                    <em class="adm-muted">默认 3；只限 AI 生成，手工编辑与 XMP 仍最多 10 个</em>
                </label>
                <div class="adm-inline-actions">
                    <button type="button" class="adm-btn" disabled={Boolean(busy())} onClick={() => patch({ prompt: defaultPrompt() })}>
                        恢复默认提示词
                    </button>
                    <Show when={defaultPrompt()}>
                        <span class="adm-muted">没自定义过旧默认提示词时，后端读取也会自动升级</span>
                    </Show>
                </div>
            </div>

            <h3 class="adm-ai-sub">并发与推理</h3>
            <div class="adm-form-row adm-form-row-3">
                <label class="adm-field">
                    <span>并发数（1-6）</span>
                    <input
                        type="number"
                        min="1"
                        max="6"
                        value={form().concurrency}
                        onInput={(event) => patch({ concurrency: event.currentTarget.value })}
                    />
                    <em class="adm-muted">默认 3；如网关 429 频发可调至 1-2</em>
                </label>
                <label class="adm-field">
                    <span>单轮上限（1-20）</span>
                    <input
                        type="number"
                        min="1"
                        max="20"
                        value={form().roundMaxItems}
                        onInput={(event) => patch({ roundMaxItems: event.currentTarget.value })}
                    />
                    <em class="adm-muted">默认 12；受 23s 安全预算动态约束</em>
                </label>
                <label class="adm-field">
                    <span>视觉精度（detail）</span>
                    <select
                        value={form().imageDetail}
                        onChange={(event) => patch({ imageDetail: normalizeImageDetail(event.currentTarget.value) })}
                    >
                        <option value="auto">自动（默认兼容）</option>
                        <option value="low">极速（low）</option>
                        <option value="high">精细（high）</option>
                    </select>
                    <em class="adm-muted">自动模式省略 detail 字段；可点「测试连接」对比耗时</em>
                </label>
            </div>

            <h3 class="adm-ai-sub">熔断与限流</h3>
            <div class="adm-form-row adm-form-row-3">
                <label class="adm-field">
                    <span>超时（ms）</span>
                    <input type="number" value={form().timeoutMs} onInput={(event) => patch({ timeoutMs: event.currentTarget.value })} />
                </label>
                <label class="adm-field">
                    <span>失败阈值</span>
                    <input
                        type="number"
                        value={form().failureThreshold}
                        onInput={(event) => patch({ failureThreshold: event.currentTarget.value })}
                    />
                </label>
                <label class="adm-field">
                    <span>冷却基数（分钟）</span>
                    <input
                        type="number"
                        value={form().cooldownMinutes}
                        onInput={(event) => patch({ cooldownMinutes: event.currentTarget.value })}
                    />
                    <em class="adm-muted">
                        冷却阶梯 {Number(form().cooldownMinutes) || 15} → {(Number(form().cooldownMinutes) || 15) * 2} →{' '}
                        {(Number(form().cooldownMinutes) || 15) * 4}
                    </em>
                </label>
            </div>
            <div class="adm-form-row adm-form-row-3">
                <label class="adm-field">
                    <span>主模型 / 分钟</span>
                    <input
                        type="number"
                        value={form().primaryPerMinute}
                        onInput={(event) => patch({ primaryPerMinute: event.currentTarget.value })}
                    />
                </label>
                <label class="adm-field">
                    <span>主模型 / 天</span>
                    <input type="number" value={form().primaryPerDay} onInput={(event) => patch({ primaryPerDay: event.currentTarget.value })} />
                </label>
                <label class="adm-field">
                    <span>主模型触顶动作</span>
                    <select
                        value={form().primaryLimitAction}
                        onChange={(event) => patch({ primaryLimitAction: event.currentTarget.value === 'pause' ? 'pause' : 'fallback' })}
                    >
                        <option value="fallback">切备用模型</option>
                        <option value="pause">暂停本轮</option>
                    </select>
                </label>
            </div>
            <div class="adm-form-row">
                <label class="adm-field">
                    <span>备用模型 / 天（硬上限）</span>
                    <input type="number" value={form().fallbackPerDay} onInput={(event) => patch({ fallbackPerDay: event.currentTarget.value })} />
                </label>
                <label class="adm-field">
                    <span>单张最大重试</span>
                    <input type="number" value={form().maxRetries} onInput={(event) => patch({ maxRetries: event.currentTarget.value })} />
                </label>
            </div>
            <Show when={minuteWarning()}>
                {(text) => <p class="adm-inline-warn">{text()}</p>}
            </Show>

            <div class="adm-inline-actions">
                <button type="button" class="adm-btn is-primary" disabled={Boolean(busy())} onClick={() => void save()}>
                    {busy() === 'save' ? '保存中…' : '保存设置'}
                </button>
                <button type="button" class="adm-btn" disabled={Boolean(busy())} onClick={() => void testConnection()}>
                    {busy() === 'test' ? '测试中…' : '测试连接'}
                </button>
                <button
                    type="button"
                    class={isDraining() ? 'adm-btn is-danger' : 'adm-btn'}
                    disabled={Boolean(busy()) || isStopping()}
                    onClick={() => void processNow()}
                >
                    {isDraining() ? (isStopping() ? '停止中…' : '停止处理') : busy() === 'process' ? '处理中…' : '连续处理队列'}
                </button>
                <button type="button" class="adm-btn" disabled={Boolean(busy())} onClick={() => void backfill()}>
                    {busy() === 'backfill' ? '入队中…' : '一键为无标签老图补标'}
                </button>
            </div>
            <Show when={testResult()}>
                {(result) => (
                    <div class="adm-result">
                        <p>{result().head}</p>
                        {result().title ? <p>标题：{result().title}</p> : null}
                        {result().tags.length > 0 ? <p>标签：{result().tags.join('、')}</p> : null}
                        {result().caption ? <p>描述：{result().caption}</p> : null}
                    </div>
                )}
            </Show>

            <Show when={runtime()}>
                {(info) => (
                    <div class="adm-ai-runtime">
                        <h3 class="adm-ai-sub">实时状态</h3>
                        <dl class="adm-kv">
                            <div>
                                <dt>待处理队列</dt>
                                <dd class="adm-mono">{info().queue}</dd>
                            </div>
                            <div>
                                <dt>已完成 / 待打标 / 失败</dt>
                                <dd class="adm-mono">
                                    {info().stats.done} / {info().stats.pending} / {info().stats.failed}
                                </dd>
                            </div>
                            <div>
                                <dt>主模型状态</dt>
                                <dd>
                                    {info().primary.cooling
                                        ? `冷却中（第 ${info().primary.cooldownLevel} 级，至 ${beijingTime(info().primary.cooldownUntil)}）`
                                        : info().primary.halfOpen
                                          ? '半开试探'
                                          : '正常'}
                                    {info().primary.consecutiveFailures > 0 ? ` · 连续失败 ${info().primary.consecutiveFailures}` : ''}
                                </dd>
                            </div>
                            <div>
                                <dt>今日主 / 备用</dt>
                                <dd class="adm-mono">
                                    {info().usage.primaryPerDay} / {info().usage.fallbackPerDay}（{info().usage.day || '—'}）
                                </dd>
                            </div>
                            <div>
                                <dt>本分钟主 / 备用</dt>
                                <dd class="adm-mono">
                                    {info().usage.primaryPerMinute} / {info().usage.fallbackPerMinute}
                                </dd>
                            </div>
                            <div>
                                <dt>最近 Cron</dt>
                                <dd>{beijingTime(info().cronLastAt)}</dd>
                            </div>
                            <div class="adm-kv-wide">
                                <dt>最近均耗（总 / 模型 / 拉图）</dt>
                                <dd class="adm-mono">
                                    <Show
                                        when={info().metrics && info().metrics!.samples > 0}
                                        fallback={<span>—</span>}
                                    >
                                        {formatDurationCompact(info().metrics!.avgTotalMs)} / {formatDurationCompact(info().metrics!.avgModelMs)} /{' '}
                                        {formatDurationCompact(info().metrics!.avgThumbMs)}
                                        <span class="adm-muted">（近 {info().metrics!.samples} 张）</span>
                                    </Show>
                                </dd>
                            </div>
                        </dl>
                        <Show when={info().lastAlert}>
                            {(alert) => (
                                <p class="adm-inline-error">
                                    最近告警：{alert().message}（{beijingTime(alert().at)}）
                                </p>
                            )}
                        </Show>
                        <Show when={!info().lastAlert && info().lastError}>
                            <p class="adm-inline-error">最近错误：{info().lastError}</p>
                        </Show>
                    </div>
                )}
            </Show>
        </details>
    );
}
