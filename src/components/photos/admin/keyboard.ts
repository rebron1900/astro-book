/**
 * 管理台全局键盘快捷键判定与绑定（判定纯函数，绑定函数显式返回解绑器）。
 */
export type AdminKeyAction =
    | 'close-confirm'
    | 'close-album-modal'
    | 'close-batch-edit'
    | 'close-upload'
    | 'close-inspector'
    | 'inspector-prev'
    | 'inspector-next'
    | null;

export interface AdminKeyState {
    confirmOpen: boolean;
    albumModalOpen: boolean;
    batchEditOpen: boolean;
    uploadOpen: boolean;
    inspectorOpen: boolean;
}

export interface AdminKeyEventLike {
    key: string;
    target?: object | null;
}

/** Esc 分层关闭顺序：确认框 → 相册弹窗 → 批量编辑 → 上传面板 → 检视器。 */
export function resolveAdminKeyAction(event: AdminKeyEventLike, state: AdminKeyState): AdminKeyAction {
    if (event.key === 'Escape') {
        if (state.confirmOpen) return 'close-confirm';
        if (state.albumModalOpen) return 'close-album-modal';
        if (state.batchEditOpen) return 'close-batch-edit';
        if (state.uploadOpen) return 'close-upload';
        if (state.inspectorOpen) return 'close-inspector';
        return null;
    }
    const target = event.target;
    const tagName = target && 'tagName' in target ? String(target.tagName) : '';
    const isContentEditable = target && 'isContentEditable' in target ? Boolean(target.isContentEditable) : false;
    const typing = tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || isContentEditable;
    if (!state.inspectorOpen || typing) return null;
    if (event.key === 'ArrowLeft') return 'inspector-prev';
    if (event.key === 'ArrowRight') return 'inspector-next';
    return null;
}

export function bindAdminKeyboard(
    doc: Pick<Document, 'addEventListener' | 'removeEventListener'>,
    handler: (event: KeyboardEvent) => void
): () => void {
    doc.addEventListener('keydown', handler);
    return () => doc.removeEventListener('keydown', handler);
}
