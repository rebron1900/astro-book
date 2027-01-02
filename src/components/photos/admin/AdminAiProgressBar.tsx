/**
 * 后台 AI 识别连续消费进度条（非阻塞轻量条，支持桌面与移动端）。
 */
import { Show, type Accessor } from 'solid-js';
import { formatDurationCompact, type AiDrainSnapshot } from './ai-drain';

export interface AdminAiProgressBarProps {
    state: Accessor<AiDrainSnapshot>;
    onStop: () => void;
}

export default function AdminAiProgressBar(props: AdminAiProgressBarProps) {
    return (
        <Show when={props.state().running}>
            <div class="adm-ai-progress" role="status" aria-live="polite">
                <span class="adm-spinner adm-ai-progress-spin" aria-hidden="true" />
                <div class="adm-ai-progress-text">
                    <strong>{props.state().stopping ? '正在停止 AI 识别…' : 'AI 识别中'}</strong>
                    <span class="adm-mono">
                        已完成 {props.state().tagged}
                        {props.state().failed > 0 ? `（失败 ${props.state().failed}）` : ''}
                    </span>
                    <Show when={props.state().remaining !== null}>
                        <span class="adm-mono">剩余 {props.state().remaining}</span>
                    </Show>
                    <Show when={props.state().avgLatencyMs > 0}>
                        <span class="adm-mono adm-muted">均耗 {formatDurationCompact(props.state().avgLatencyMs)}</span>
                    </Show>
                    <Show when={props.state().viaFallback > 0}>
                        <span class="adm-muted">备用 {props.state().viaFallback}</span>
                    </Show>
                    <Show when={props.state().lockedRetries > 0 && props.state().rounds === 0}>
                        <span class="adm-muted">等待锁释放…</span>
                    </Show>
                </div>
                <button
                    type="button"
                    class="adm-btn is-sm"
                    disabled={props.state().stopping}
                    onClick={props.onStop}
                >
                    {props.state().stopping ? '停止中…' : '停止'}
                </button>
            </div>
        </Show>
    );
}
