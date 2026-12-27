/**
 * AI 设置面板的类型、表单映射与提交体构造（纯函数，可在 Node 单测）。
 * 安全约定：apiKey 仅在非空输入时写入保存/测试请求体；clearApiKey 显式勾选才提交。
 */

export interface AiModelOption {
    id: string;
    ownedBy?: string;
}

export interface AiConfigView {
    enabled: boolean;
    apiBaseUrl: string;
    apiKeyConfigured: boolean;
    apiKeyHint: string;
    primaryModel: string;
    fallbackModel: string;
    prompt: string;
    defaultPrompt: string;
    maxTags: number;
    autoPublishOnDrain: boolean;
    timeoutMs: number;
    failureThreshold: number;
    cooldownMinutes: number;
    cooldownStepsMinutes: number[];
    primaryPerMinute: number;
    primaryPerDay: number;
    primaryLimitAction: 'fallback' | 'pause';
    fallbackPerDay: number;
    maxRetries: number;
}

export interface AiRuntimeView {
    queue: number;
    stats: { total: number; done: number; pending: number; failed: number; processing: number; untagged: number };
    primary: { cooling: boolean; cooldownUntil: string | null; cooldownLevel: number; halfOpen: boolean; consecutiveFailures: number };
    usage: {
        minute: string;
        primaryPerMinute: number;
        fallbackPerMinute: number;
        day: string;
        primaryPerDay: number;
        fallbackPerDay: number;
    };
    lastAlert: { kind: string; message: string; at: string } | null;
    alerts: Array<{ kind: string; message: string; at: string }>;
    lastError: string;
    cronLastAt: string | null;
}

export interface AiForm {
    enabled: boolean;
    apiBaseUrl: string;
    apiKey: string;
    clearApiKey: boolean;
    primaryModel: string;
    fallbackModel: string;
    prompt: string;
    maxTags: string;
    autoPublishOnDrain: boolean;
    timeoutMs: string;
    failureThreshold: string;
    cooldownMinutes: string;
    primaryPerMinute: string;
    primaryPerDay: string;
    primaryLimitAction: 'fallback' | 'pause';
    fallbackPerDay: string;
    maxRetries: string;
}

export type AiTestResult = {
    ok: boolean;
    head: string;
    title: string;
    tags: string[];
    caption: string;
};

export const emptyAiForm = (): AiForm => ({
    enabled: false,
    apiBaseUrl: '',
    apiKey: '',
    clearApiKey: false,
    primaryModel: '',
    fallbackModel: '',
    prompt: '',
    maxTags: '3',
    autoPublishOnDrain: true,
    timeoutMs: '15000',
    failureThreshold: '3',
    cooldownMinutes: '15',
    primaryPerMinute: '5',
    primaryPerDay: '200',
    primaryLimitAction: 'fallback',
    fallbackPerDay: '100',
    maxRetries: '3'
});

export const beijingTime = (iso: string | null | undefined): string => {
    if (!iso) return '—';
    const time = Date.parse(iso);
    if (Number.isNaN(time)) return '—';
    return new Date(time).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
};

export const clampMaxTags = (value: string | number): number => {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return 3;
    return Math.min(10, Math.max(1, n));
};

export const aiKeyHintLabel = (config: Pick<AiConfigView, 'apiKeyConfigured' | 'apiKeyHint'>): string =>
    config.apiKeyConfigured ? `已配置 ${config.apiKeyHint}` : '未配置';

export function aiFormFromConfig(config: AiConfigView): AiForm {
    return {
        enabled: config.enabled,
        apiBaseUrl: config.apiBaseUrl,
        apiKey: '',
        clearApiKey: false,
        primaryModel: config.primaryModel,
        fallbackModel: config.fallbackModel,
        prompt: config.prompt,
        maxTags: String(config.maxTags),
        autoPublishOnDrain: config.autoPublishOnDrain,
        timeoutMs: String(config.timeoutMs),
        failureThreshold: String(config.failureThreshold),
        cooldownMinutes: String(config.cooldownMinutes),
        primaryPerMinute: String(config.primaryPerMinute),
        primaryPerDay: String(config.primaryPerDay),
        primaryLimitAction: config.primaryLimitAction,
        fallbackPerDay: String(config.fallbackPerDay),
        maxRetries: String(config.maxRetries)
    };
}

export function buildAiSavePayload(current: AiForm): Record<string, unknown> {
    return {
        enabled: current.enabled,
        apiBaseUrl: current.apiBaseUrl,
        primaryModel: current.primaryModel,
        fallbackModel: current.fallbackModel,
        prompt: current.prompt,
        maxTags: clampMaxTags(current.maxTags),
        autoPublishOnDrain: current.autoPublishOnDrain,
        timeoutMs: Number(current.timeoutMs) || 15000,
        failureThreshold: Number(current.failureThreshold) || 3,
        cooldownMinutes: Number(current.cooldownMinutes) || 15,
        primaryPerMinute: Number(current.primaryPerMinute) || 0,
        primaryPerDay: Number(current.primaryPerDay) || 0,
        primaryLimitAction: current.primaryLimitAction,
        fallbackPerDay: Number(current.fallbackPerDay) || 0,
        maxRetries: Number(current.maxRetries) || 3,
        ...(current.apiKey.trim() ? { apiKey: current.apiKey.trim() } : {}),
        ...(current.clearApiKey ? { clearApiKey: true } : {})
    };
}

export function buildAiModelsPayload(current: AiForm): Record<string, unknown> {
    return {
        apiBaseUrl: current.apiBaseUrl.trim(),
        timeoutMs: Number(current.timeoutMs) || 15000,
        ...(current.apiKey.trim() ? { apiKey: current.apiKey.trim() } : {})
    };
}

export function buildAiTestPayload(current: AiForm): Record<string, unknown> {
    return {
        apiBaseUrl: current.apiBaseUrl,
        primaryModel: current.primaryModel,
        model: current.primaryModel,
        maxTags: clampMaxTags(current.maxTags),
        timeoutMs: Number(current.timeoutMs) || 15000,
        ...(current.apiKey.trim() ? { apiKey: current.apiKey.trim() } : {})
    };
}

export function modelIdsWithCurrent(models: AiModelOption[], current: string): string[] {
    const ids = models.map((item) => item.id);
    if (current && !ids.includes(current)) ids.unshift(current);
    return ids;
}

export function formatAiProcessToast(result: {
    processed: number;
    tagged: number;
    failed: number;
    paused: boolean;
    disabled: boolean;
    skipped?: string;
}): string {
    return result.skipped === 'locked'
        ? '已有消费在运行，稍后再试'
        : `本轮处理 ${result.processed} 张：成功 ${result.tagged}，失败 ${result.failed}${result.paused ? '，队列已暂停' : ''}${result.disabled ? '（AI 未启用）' : ''}`;
}
