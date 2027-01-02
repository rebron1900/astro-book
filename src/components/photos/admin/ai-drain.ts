/**
 * 相册管理台 AI 打标后台连续消费器（纯 TypeScript，可在 Node/Vitest 单测）。
 *
 * - 单实例防重入：运行中再次触发 start() 会标记复查，不会并行打两路 /admin/ai/process；
 * - 遇 locked 短退避重试最多 3 次；遇 disabled / paused / remaining===0 / 停止 / 网络错误 / 60 轮上限温和收尾；
 * - 每轮结束回调 onRoundComplete，由外层静默刷新列表与 AI 运行状态。
 */

export const AI_DRAIN_MAX_ROUNDS = 60;
export const AI_DRAIN_LOCK_BACKOFF_MS = 2500;
export const AI_DRAIN_MAX_LOCK_RETRIES = 3;
export const AI_DRAIN_MAX_NETWORK_RETRIES = 2;
export const AI_DRAIN_NETWORK_BACKOFF_MS = 1200;

export interface AiProcessRoundSummary {
    ok?: boolean;
    processed?: number;
    tagged?: number;
    failed?: number;
    retried?: number;
    publicTagged?: number;
    viaPrimary?: number;
    viaFallback?: number;
    remaining?: number;
    elapsedMs?: number;
    concurrency?: number;
    avgThumbMs?: number;
    avgModelMs?: number;
    avgLatencyMs?: number;
    paused?: boolean;
    disabled?: boolean;
    skipped?: string;
    errors?: string[];
}

export type AiDrainStopReason =
    | ''
    | 'drained'
    | 'disabled'
    | 'paused'
    | 'locked'
    | 'stopped'
    | 'error'
    | 'max_rounds';

export interface AiDrainSnapshot {
    running: boolean;
    stopping: boolean;
    rounds: number;
    processed: number;
    tagged: number;
    failed: number;
    retried: number;
    remaining: number | null;
    avgLatencyMs: number;
    avgThumbMs: number;
    avgModelMs: number;
    viaPrimary: number;
    viaFallback: number;
    lockedRetries: number;
    stopReason: AiDrainStopReason;
    lastError: string;
    errors: string[];
}

export const emptyAiDrainSnapshot = (): AiDrainSnapshot => ({
    running: false,
    stopping: false,
    rounds: 0,
    processed: 0,
    tagged: 0,
    failed: 0,
    retried: 0,
    remaining: null,
    avgLatencyMs: 0,
    avgThumbMs: 0,
    avgModelMs: 0,
    viaPrimary: 0,
    viaFallback: 0,
    lockedRetries: 0,
    stopReason: '',
    lastError: '',
    errors: []
});

export interface AiDrainRunnerOptions {
    processRound: () => Promise<AiProcessRoundSummary>;
    onStateChange?: (snapshot: AiDrainSnapshot) => void;
    onRoundComplete?: (round: AiProcessRoundSummary, snapshot: AiDrainSnapshot) => Promise<void> | void;
    onFinish?: (snapshot: AiDrainSnapshot) => void;
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
    maxRounds?: number;
    lockBackoffMs?: number;
    maxLockRetries?: number;
    maxNetworkRetries?: number;
    networkBackoffMs?: number;
}

export interface AiDrainStartOptions {
    initialRemaining?: number | null;
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            resolve();
        };
        signal.addEventListener('abort', onAbort, { once: true });
    });
}

function weightedAverage(prevAvg: number, prevCount: number, roundAvg: number, roundCount: number): number {
    if (roundCount <= 0 || roundAvg <= 0) return prevAvg;
    if (prevCount <= 0 || prevAvg <= 0) return Math.round(roundAvg);
    return Math.round((prevAvg * prevCount + roundAvg * roundCount) / (prevCount + roundCount));
}

const PAUSE_REASON_LABELS: Record<string, string> = {
    primary_minute_limit: '主模型每分钟限流',
    primary_daily_limit: '主模型每日限流',
    fallback_daily_limit: '备用模型每日硬上限',
    no_fallback_model: '未配置备用模型'
};

export function formatAiPauseReason(reason: string | undefined): string {
    if (!reason) return '触发限流或暂停条件';
    return PAUSE_REASON_LABELS[reason] || reason;
}

export function formatDurationCompact(ms: number): string {
    const safe = Math.max(0, Number(ms) || 0);
    if (safe < 1000) return `${Math.round(safe)}ms`;
    return `${(safe / 1000).toFixed(safe >= 10000 ? 0 : 1)}s`;
}

export function formatAiDrainSummary(snapshot: AiDrainSnapshot): { text: string; kind: 'info' | 'error' } {
    const stats = `共处理 ${snapshot.processed} 张：成功 ${snapshot.tagged}${snapshot.failed ? `，失败 ${snapshot.failed}` : ''}${
        snapshot.retried ? `，待重试 ${snapshot.retried}` : ''
    }`;
    const latency = snapshot.avgLatencyMs > 0 ? `，均耗 ${formatDurationCompact(snapshot.avgLatencyMs)}` : '';
    const remain = snapshot.remaining !== null && snapshot.remaining > 0 ? `，剩余 ${snapshot.remaining} 张` : '';

    switch (snapshot.stopReason) {
        case 'disabled':
            return { text: 'AI 打标尚未启用，已停止后台处理', kind: 'info' };
        case 'paused': {
            const reason = formatAiPauseReason(snapshot.errors[0]);
            return { text: `AI 识别已暂停（${reason}）；${stats}${remain}`, kind: 'error' };
        }
        case 'locked':
            return { text: `另一轮打标持续占用锁，已停止等待；${stats}${remain}`, kind: 'info' };
        case 'stopped':
            return { text: `已停止 AI 识别；${stats}${remain}${latency}`, kind: 'info' };
        case 'error':
            return {
                text: `AI 识别因网络或接口错误中断${snapshot.lastError ? `（${snapshot.lastError}）` : ''}；${stats}${remain}`,
                kind: 'error'
            };
        case 'max_rounds':
            return { text: `已达单次连续处理上限；${stats}${remain}${latency}`, kind: 'info' };
        default:
            if (snapshot.processed === 0) return { text: 'AI 识别队列已清空，没有待处理照片', kind: 'info' };
            return {
                text: `AI 识别已完成；${stats}${latency}`,
                kind: snapshot.failed > 0 ? 'error' : 'info'
            };
    }
}

export function createAiDrainRunner(options: AiDrainRunnerOptions) {
    const sleep = options.sleep ?? defaultSleep;
    const maxRounds = options.maxRounds ?? AI_DRAIN_MAX_ROUNDS;
    const lockBackoffMs = options.lockBackoffMs ?? AI_DRAIN_LOCK_BACKOFF_MS;
    const maxLockRetries = options.maxLockRetries ?? AI_DRAIN_MAX_LOCK_RETRIES;
    const maxNetworkRetries = options.maxNetworkRetries ?? AI_DRAIN_MAX_NETWORK_RETRIES;
    const networkBackoffMs = options.networkBackoffMs ?? AI_DRAIN_NETWORK_BACKOFF_MS;

    let running = false;
    let stopRequested = false;
    let recheckRequested = false;
    let disposed = false;
    let sleepAbort: AbortController | null = null;
    let snapshot: AiDrainSnapshot = emptyAiDrainSnapshot();
    let currentPromise: Promise<AiDrainSnapshot> | null = null;

    const emit = () => {
        options.onStateChange?.({ ...snapshot, errors: [...snapshot.errors] });
    };

    const stop = () => {
        if (!running) return;
        stopRequested = true;
        recheckRequested = false;
        snapshot = { ...snapshot, stopping: true };
        emit();
        sleepAbort?.abort();
    };

    const dispose = () => {
        disposed = true;
        stopRequested = true;
        recheckRequested = false;
        sleepAbort?.abort();
    };

    const runLoop = async (): Promise<AiDrainSnapshot> => {
        let lockedStreak = 0;
        let networkStreak = 0;
        let latencyWeightCount = 0;
        let stopReason: AiDrainStopReason = 'drained';

        try {
            while (!stopRequested && !disposed) {
                if (snapshot.rounds >= maxRounds) {
                    stopReason = 'max_rounds';
                    break;
                }
                let round: AiProcessRoundSummary;
                try {
                    round = await options.processRound();
                    networkStreak = 0;
                } catch (error) {
                    networkStreak += 1;
                    const message = error instanceof Error ? error.message : String(error || '请求失败');
                    snapshot = { ...snapshot, lastError: message };
                    if (stopRequested || disposed) {
                        stopReason = 'stopped';
                        break;
                    }
                    if (networkStreak >= maxNetworkRetries) {
                        stopReason = 'error';
                        break;
                    }
                    emit();
                    sleepAbort = new AbortController();
                    await sleep(networkBackoffMs, sleepAbort.signal);
                    sleepAbort = null;
                    continue;
                }

                if (round.skipped === 'locked') {
                    lockedStreak += 1;
                    snapshot = { ...snapshot, lockedRetries: snapshot.lockedRetries + 1 };
                    if (lockedStreak >= maxLockRetries) {
                        stopReason = 'locked';
                        break;
                    }
                    if (stopRequested || disposed) {
                        stopReason = 'stopped';
                        break;
                    }
                    emit();
                    sleepAbort = new AbortController();
                    await sleep(lockBackoffMs, sleepAbort.signal);
                    sleepAbort = null;
                    continue;
                }

                lockedStreak = 0;
                const roundProcessed = Math.max(0, Number(round.processed) || 0);
                const roundTagged = Math.max(0, Number(round.tagged) || 0);
                const roundFailed = Math.max(0, Number(round.failed) || 0);
                const roundRetried = Math.max(0, Number(round.retried) || 0);
                const roundViaPrimary = Math.max(0, Number(round.viaPrimary) || 0);
                const roundViaFallback = Math.max(0, Number(round.viaFallback) || 0);
                const remaining = typeof round.remaining === 'number' ? Math.max(0, round.remaining) : null;
                const nextErrors = Array.isArray(round.errors)
                    ? [...new Set([...snapshot.errors, ...round.errors.filter(Boolean)])]
                    : snapshot.errors;

                const roundHandled = roundTagged + roundFailed + roundRetried;
                const avgLatencyMs = weightedAverage(
                    snapshot.avgLatencyMs,
                    latencyWeightCount,
                    Number(round.avgLatencyMs) || 0,
                    roundHandled
                );
                const avgThumbMs = weightedAverage(
                    snapshot.avgThumbMs,
                    latencyWeightCount,
                    Number(round.avgThumbMs) || 0,
                    roundHandled
                );
                const avgModelMs = weightedAverage(
                    snapshot.avgModelMs,
                    latencyWeightCount,
                    Number(round.avgModelMs) || 0,
                    roundHandled
                );
                if (roundHandled > 0 && (Number(round.avgLatencyMs) || 0) > 0) {
                    latencyWeightCount += roundHandled;
                }

                snapshot = {
                    ...snapshot,
                    rounds: snapshot.rounds + 1,
                    processed: snapshot.processed + roundProcessed,
                    tagged: snapshot.tagged + roundTagged,
                    failed: snapshot.failed + roundFailed,
                    retried: snapshot.retried + roundRetried,
                    viaPrimary: snapshot.viaPrimary + roundViaPrimary,
                    viaFallback: snapshot.viaFallback + roundViaFallback,
                    remaining,
                    avgLatencyMs,
                    avgThumbMs,
                    avgModelMs,
                    errors: nextErrors
                };
                emit();

                if (!disposed) {
                    await options.onRoundComplete?.(round, { ...snapshot, errors: [...snapshot.errors] });
                }

                if (stopRequested || disposed) {
                    stopReason = 'stopped';
                    break;
                }
                if (round.disabled) {
                    stopReason = 'disabled';
                    break;
                }
                if (round.paused) {
                    stopReason = 'paused';
                    break;
                }
                if (remaining === 0 || (remaining === null && roundProcessed === 0)) {
                    if (recheckRequested) {
                        recheckRequested = false;
                        continue;
                    }
                    stopReason = 'drained';
                    break;
                }
                // 防御：后端异常返回 remaining > 0 但本轮零处理且未暂停/锁，避免空转打爆 API。
                if (remaining !== null && remaining > 0 && roundProcessed === 0) {
                    stopReason = nextErrors.length > 0 ? 'error' : 'drained';
                    break;
                }
            }
            if (stopRequested || disposed) stopReason = 'stopped';
        } finally {
            running = false;
            stopRequested = false;
            recheckRequested = false;
            sleepAbort = null;
            snapshot = { ...snapshot, running: false, stopping: false, stopReason };
            emit();
            if (!disposed) options.onFinish?.({ ...snapshot, errors: [...snapshot.errors] });
            currentPromise = null;
        }
        return { ...snapshot, errors: [...snapshot.errors] };
    };

    const start = (startOptions: AiDrainStartOptions = {}): boolean => {
        if (disposed) return false;
        if (running) {
            recheckRequested = true;
            if (typeof startOptions.initialRemaining === 'number' && startOptions.initialRemaining > 0) {
                const nextRemaining = Math.max(snapshot.remaining ?? 0, startOptions.initialRemaining);
                snapshot = { ...snapshot, remaining: nextRemaining };
                emit();
            }
            return false;
        }
        running = true;
        stopRequested = false;
        recheckRequested = false;
        snapshot = {
            ...emptyAiDrainSnapshot(),
            running: true,
            remaining: typeof startOptions.initialRemaining === 'number' ? Math.max(0, startOptions.initialRemaining) : null
        };
        emit();
        currentPromise = runLoop();
        return true;
    };

    return {
        start,
        stop,
        dispose,
        isRunning: () => running,
        getSnapshot: () => ({ ...snapshot, errors: [...snapshot.errors] }),
        waitForIdle: () => currentPromise ?? Promise.resolve({ ...snapshot, errors: [...snapshot.errors] })
    };
}
