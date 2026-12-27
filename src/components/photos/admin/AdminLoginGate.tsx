import type { Accessor } from 'solid-js';
import { Show } from 'solid-js';

export interface AdminLoginGateProps {
    authChecked: Accessor<boolean>;
    authed: Accessor<boolean>;
    busyLogin: Accessor<boolean>;
    passphrase: Accessor<string>;
    endpointEditable: boolean;
    endpointOpen: Accessor<boolean>;
    endpointDraft: Accessor<string>;
    apiBase: Accessor<string>;
    onPassphrase: (value: string) => void;
    onLogin: () => void;
    onEndpointDraft: (value: string) => void;
    onToggleEndpoint: () => void;
    onApplyEndpoint: () => void;
}

export default function AdminLoginGate(props: AdminLoginGateProps) {
    return (
        <>
            <Show when={!props.authChecked()}>
                <div class="adm-center">
                    <span class="adm-spinner" aria-hidden="true" />
                    <p class="adm-muted">正在校验登录状态…</p>
                </div>
            </Show>

            <Show when={props.authChecked() && !props.authed()}>
                <div class="adm-login">
                    <form
                        class="adm-login-form"
                        onSubmit={(event) => {
                            event.preventDefault();
                            props.onLogin();
                        }}
                    >
                        <h1>相册管理</h1>
                        <label class="adm-field">
                            <span>管理口令</span>
                            <input
                                type="password"
                                value={props.passphrase()}
                                onInput={(event) => props.onPassphrase(event.currentTarget.value)}
                                autocomplete="current-password"
                                required
                            />
                        </label>
                        <button type="submit" class="adm-btn is-primary is-block" disabled={props.busyLogin()}>
                            {props.busyLogin() ? '验证中…' : '登录'}
                        </button>
                        <Show when={props.endpointEditable && props.endpointOpen()}>
                            <label class="adm-field">
                                <span>API 端点</span>
                                <input
                                    type="url"
                                    value={props.endpointDraft()}
                                    onInput={(event) => props.onEndpointDraft(event.currentTarget.value)}
                                    placeholder="http://127.0.0.1:8787/api/photos"
                                />
                            </label>
                            <button type="button" class="adm-btn is-block" onClick={props.onApplyEndpoint}>
                                保存并重新连接
                            </button>
                        </Show>
                        <Show when={props.endpointEditable}>
                            <div class="adm-login-foot">
                                <button type="button" class="adm-text-btn" onClick={props.onToggleEndpoint}>
                                    {props.endpointOpen() ? '收起端点设置' : props.apiBase()}
                                </button>
                            </div>
                        </Show>
                    </form>
                </div>
            </Show>
        </>
    );
}
