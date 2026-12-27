/**
 * 地图操作的安全执行与异常降级工具（纯函数 / 无顶层 DOM 依赖）。
 *
 * 原则：
 * - 样式切换、地图销毁过程中常见的瞬时不可用错误静默降级，不刷警告；
 * - 非预期异常不抛出导致页面崩溃，返回 fallback 并输出脱敏后的 console.warn；
 * - label 只传固定操作名，禁止拼入精确经纬度；detail 也会再过滤坐标与 URL。
 */

const EXPECTED_MAP_ERROR_RE =
    /(style (is )?not (loaded|done|ready)|style .*not.*load|source .* (not found|does not exist|already exists)|layer .* (not found|does not exist)|map (has been|was) (removed|destroyed)|webgl context (lost|destroyed)|removed map|style .* is undefined|cannot read propert(y|ies) of undefined \(reading '(getSource|getLayer|removeLayer|removeSource)'\))/i;

/** 判断是否为切样式 / 销毁阶段可预期的瞬时异常（这类只静默降级，不打 warn）。 */
export function isExpectedMapOperationError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error ?? '');
    return EXPECTED_MAP_ERROR_RE.test(message);
}

/** 脱敏异常详情：去掉小数坐标、URL 查询串与过长文本。 */
export function sanitizeMapErrorDetail(error: unknown): string {
    const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? 'unknown error');
    return raw
        .replace(/-?\d{2,3}\.\d{3,}/g, '[coord]')
        .replace(/(https?:\/\/|mapbox:\/\/)[^\s)'"<>]+/g, '[url]')
        .slice(0, 180);
}

/** 对非预期异常输出一次带脱敏上下文的告警。 */
export function reportMapOpError(label: string, error: unknown): void {
    if (isExpectedMapOperationError(error)) return;
    const safeLabel = label.replace(/-?\d{2,3}\.\d{3,}/g, '[coord]').slice(0, 80);
    console.warn(`[map-op] ${safeLabel} 已降级：${sanitizeMapErrorDetail(error)}`);
}

/** 同步地图操作：成功返回返回值，异常时返回 fallback。 */
export function safeMapOp<T>(label: string, run: () => T, fallback?: T): T | undefined {
    try {
        return run();
    } catch (error) {
        reportMapOpError(label, error);
        return fallback;
    }
}

/** 异步地图操作（如 loadMapbox / fetch 轨迹）：异常时返回 fallback。 */
export async function safeMapOpAsync<T>(label: string, run: () => Promise<T>, fallback?: T): Promise<T | undefined> {
    try {
        return await run();
    } catch (error) {
        reportMapOpError(label, error);
        return fallback;
    }
}
