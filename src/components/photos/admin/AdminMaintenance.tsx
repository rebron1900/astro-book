import { Show, type Accessor } from 'solid-js';
import AiSettings from './AiSettings';
import { Icon } from './Icons';
import type { ApiClient } from './api';
import type { Health } from './types';

export interface AdminMaintenanceProps {
    health: Accessor<Health | null>;
    healthError: Accessor<string>;
    photoCount: Accessor<number>;
    publicCount: Accessor<number>;
    privateCount: Accessor<number>;
    unassignedCount: Accessor<number>;
    albumCount: Accessor<number>;
    busyPublish: Accessor<boolean>;
    busyBackup: Accessor<boolean>;
    busyRestore: Accessor<boolean>;
    publishResult: Accessor<string>;
    backupResult: Accessor<string>;
    restoreKey: Accessor<string>;
    restoreConfirm: Accessor<string>;
    endpointEditable: boolean;
    endpointDraft: Accessor<string>;
    apiBase: Accessor<string>;
    request: ApiClient['request'];
    toast: (text: string, kind?: 'info' | 'error') => void;
    drainRunning?: Accessor<boolean>;
    drainStopping?: Accessor<boolean>;
    drainRevision?: Accessor<number>;
    onStartDrain?: (options?: { initialRemaining?: number | null }) => void;
    onStopDrain?: () => void;
    onRestoreKey: (value: string) => void;
    onRestoreConfirm: (value: string) => void;
    onEndpointDraft: (value: string) => void;
    onApplyEndpoint: () => void;
    onPublish: (immediate: boolean) => void;
    onBackup: () => void;
    onRestore: () => void;
}

export default function AdminMaintenance(props: AdminMaintenanceProps) {
    return (
        <div class="adm-content adm-maint">
            <section class="adm-block">
                <h2>系统状态</h2>
                <Show when={props.healthError()}>
                    <p class="adm-inline-error">{props.healthError()}</p>
                </Show>
                <Show when={props.health()}>
                    {(info) => (
                        <dl class="adm-kv">
                            <div>
                                <dt>服务</dt>
                                <dd>{info().redis === 'ok' ? '正常' : '异常'}</dd>
                            </div>
                            <div>
                                <dt>R2 公开桶</dt>
                                <dd>{info().r2Public === 'configured' ? '已配置' : '未配置'}</dd>
                            </div>
                            <div>
                                <dt>R2 私有桶</dt>
                                <dd>{info().r2Private === 'configured' ? '已配置' : '未配置'}</dd>
                            </div>
                            <div>
                                <dt>管理鉴权</dt>
                                <dd>{info().adminAuth === 'configured' ? '已配置' : '未配置'}</dd>
                            </div>
                            <div>
                                <dt>同步通道</dt>
                                <dd>{info().syncHub === 'configured' ? '已配置' : '未配置'}</dd>
                            </div>
                            <div>
                                <dt>数据版本</dt>
                                <dd class="adm-mono">{info().rev ?? 0}</dd>
                            </div>
                            <div>
                                <dt>最近备份</dt>
                                <dd>{info().lastBackupAt ? new Date(info().lastBackupAt as string).toLocaleString() : '无记录'}</dd>
                            </div>
                            <div>
                                <dt>检查时间</dt>
                                <dd>{info().at ? new Date(info().at as string).toLocaleString() : '—'}</dd>
                            </div>
                        </dl>
                    )}
                </Show>
                <dl class="adm-kv">
                    <div>
                        <dt>照片总数</dt>
                        <dd class="adm-mono">{props.photoCount()}</dd>
                    </div>
                    <div>
                        <dt>公开</dt>
                        <dd class="adm-mono">{props.publicCount()}</dd>
                    </div>
                    <div>
                        <dt>私密</dt>
                        <dd class="adm-mono">{props.privateCount()}</dd>
                    </div>
                    <div>
                        <dt>未归类</dt>
                        <dd class="adm-mono">{props.unassignedCount()}</dd>
                    </div>
                    <div>
                        <dt>相册数</dt>
                        <dd class="adm-mono">{props.albumCount()}</dd>
                    </div>
                </dl>
            </section>

            <AiSettings
                request={props.request}
                toast={props.toast}
                drainRunning={props.drainRunning}
                drainStopping={props.drainStopping}
                drainRevision={props.drainRevision}
                onStartDrain={props.onStartDrain}
                onStopDrain={props.onStopDrain}
            />

            <section class="adm-block">
                <h2>站点发布</h2>
                <p class="adm-muted">排队发布会合并构建；立即发布直接触发线上构建。</p>
                <div class="adm-inline-actions">
                    <button type="button" class="adm-btn" disabled={props.busyPublish()} onClick={() => props.onPublish(false)}>
                        排队发布
                    </button>
                    <button type="button" class="adm-btn is-primary" disabled={props.busyPublish()} onClick={() => props.onPublish(true)}>
                        立即发布
                    </button>
                </div>
                <Show when={props.publishResult()}>
                    <p class="adm-result">{props.publishResult()}</p>
                </Show>
            </section>

            <section class="adm-block">
                <h2>数据备份</h2>
                <p class="adm-muted">把相册与照片元数据快照写入私有桶。</p>
                <div class="adm-inline-actions">
                    <button type="button" class="adm-btn" disabled={props.busyBackup()} onClick={props.onBackup}>
                        立即备份
                    </button>
                    <Show when={props.health()?.lastBackupAt}>
                        <span class="adm-muted">最近备份：{new Date(props.health()?.lastBackupAt as string).toLocaleString()}</span>
                    </Show>
                </div>
                <Show when={props.backupResult()}>
                    <p class="adm-result">{props.backupResult()}</p>
                </Show>

                <details class="adm-danger-zone">
                    <summary>
                        <Icon name="alert" size={14} />
                        从备份恢复（覆盖现有数据）
                    </summary>
                    <p class="adm-muted">
                        恢复前会自动备份当前状态。输入确认词 <code>RESTORE_OVERWRITE</code> 后执行。
                    </p>
                    <div class="adm-form-row">
                        <label class="adm-field">
                            <span>快照 Key</span>
                            <input value={props.restoreKey()} onInput={(event) => props.onRestoreKey(event.currentTarget.value)} />
                        </label>
                        <label class="adm-field">
                            <span>确认词</span>
                            <input
                                value={props.restoreConfirm()}
                                onInput={(event) => props.onRestoreConfirm(event.currentTarget.value)}
                                placeholder="RESTORE_OVERWRITE"
                            />
                        </label>
                    </div>
                    <div class="adm-inline-actions">
                        <button type="button" class="adm-btn is-danger" disabled={props.busyRestore()} onClick={props.onRestore}>
                            执行恢复
                        </button>
                    </div>
                </details>
            </section>

            <Show when={props.endpointEditable}>
                <section class="adm-block">
                    <h2>连接</h2>
                    <label class="adm-field">
                        <span>API 端点</span>
                        <input
                            type="url"
                            value={props.endpointDraft()}
                            onInput={(event) => props.onEndpointDraft(event.currentTarget.value)}
                            placeholder="http://127.0.0.1:8787/api/photos"
                        />
                    </label>
                    <p class="adm-muted">本地联调：http://127.0.0.1:8787/api/photos</p>
                    <div class="adm-inline-actions">
                        <button type="button" class="adm-btn" onClick={props.onApplyEndpoint}>
                            保存并重新连接
                        </button>
                        <span class="adm-mono adm-muted">{props.apiBase()}</span>
                    </div>
                </section>
            </Show>
        </div>
    );
}
