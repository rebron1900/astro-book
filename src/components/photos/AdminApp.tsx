/**
 * /photos/admin/ 的 SolidJS 交互岛装配壳。
 *
 * 只在后台路由按需加载；exifr / thumbhash / Canvas 预处理都在 admin/ 控制器里，
 * 不进入公开相册页的首屏包体。
 *
 * 登录态只写 sessionStorage（绝不 localStorage）；最终切同源 /photos-api 反代时，
 * 后端也接受 HttpOnly Cookie，这里继续用 Bearer 即可零返工。
 */
import { Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { albumCountMapOf } from './admin/state';
import type { Photo } from './admin/types';
import { ACCEPT_ATTR } from './admin/image-pipeline';
import { Icon } from './admin/Icons';
import { albumNamesOf } from './admin/view-model';
import { bindAdminKeyboard, resolveAdminKeyAction } from './admin/keyboard';
import {
    createAiDrainRunner,
    emptyAiDrainSnapshot,
    formatAiDrainSummary,
    type AiDrainSnapshot,
    type AiProcessRoundSummary
} from './admin/ai-drain';
import { ENDPOINT_EDITABLE, createAuthController } from './admin/auth-controller';
import { createAdminUiController } from './admin/ui-controller';
import { createLibraryController } from './admin/library-controller';
import { createListViewController } from './admin/list-view';
import { createSelectionBatchController } from './admin/selection-batch-controller';
import { createInspectorController } from './admin/inspector-controller';
import { createAlbumDialogController } from './admin/album-dialog-controller';
import { createConfirmDialogController } from './admin/confirm-dialog-controller';
import { createUploadController } from './admin/upload-controller';
import AdminAiProgressBar from './admin/AdminAiProgressBar';
import AdminLoginGate from './admin/AdminLoginGate';
import AdminSidebar from './admin/AdminSidebar';
import AdminToolbar, { AdminMaintenanceToolbar } from './admin/AdminToolbar';
import AdminFilterPanel from './admin/AdminFilterPanel';
import AdminPhotoList from './admin/AdminPhotoList';
import AdminMaintenance from './admin/AdminMaintenance';
import AdminBulkBar from './admin/AdminBulkBar';
import AdminUploadPanel from './admin/AdminUploadPanel';
import AdminInspector from './admin/AdminInspector';
import AdminAlbumDialog from './admin/AdminAlbumDialog';
import AdminBatchDialog from './admin/AdminBatchDialog';
import AdminConfirmDialog from './admin/AdminConfirmDialog';

export default function AdminApp() {
    let fileInput: HTMLInputElement | undefined;
    const triggerFileInput = () => fileInput?.click();

    const ui = createAdminUiController({
        onClearSelection: () => selection.clearSelection(),
        onLoadHealth: () => {
            void library.loadHealth();
        }
    });

    const [drainState, setDrainState] = createSignal<AiDrainSnapshot>(emptyAiDrainSnapshot());
    const [drainRevision, setDrainRevision] = createSignal(0);

    const auth = createAuthController({
        onAuthenticated: async () => {
            await library.loadLibrary();
            void library.loadRatings();
        },
        onLoggedOut: () => {
            aiDrain.stop();
            library.abortAndClearLibrary();
            selection.clearSelection();
            ui.setView({ kind: 'all' });
            upload.resetUploadsOnLogout();
            inspector.closeInspector();
            confirmDialog.setConfirmState(null);
            albumDialog.closeAlbumModal();
            library.setHealth(null);
        }
    });

    const aiDrain = createAiDrainRunner({
        processRound: () => auth.request<AiProcessRoundSummary>('/admin/ai/process', { method: 'POST' }),
        onStateChange: (snapshot) => setDrainState(snapshot),
        onRoundComplete: async () => {
            if (!auth.authed()) return;
            setDrainRevision((n) => n + 1);
            await library.loadLibrary({ silent: true });
        },
        onFinish: (snapshot) => {
            if (!auth.authed()) return;
            setDrainRevision((n) => n + 1);
            const summary = formatAiDrainSummary(snapshot);
            auth.toastMessage(summary.text, summary.kind);
        }
    });

    const startAiDrain = (startOptions?: { initialRemaining?: number | null }) => {
        aiDrain.start(startOptions);
    };

    const library = createLibraryController({
        request: auth.request,
        toastMessage: auth.toastMessage,
        busyOf: auth.busyOf,
        begin: auth.begin,
        end: auth.end,
        reconcilePersistedUi: ui.reconcilePersistedUi,
        filterSelectedToLoaded: (list) => selection.setSelected((ids) => ids.filter((id) => list.some((photo) => photo.id === id))),
        isMaintenanceView: () => ui.viewKind() === 'maintenance'
    });

    const list = createListViewController({
        ui,
        albums: library.albums,
        photos: library.photos,
        ratings: library.ratings
    });

    const selection = createSelectionBatchController({
        request: auth.request,
        toastMessage: auth.toastMessage,
        loadLibrary: library.loadLibrary,
        photos: library.photos,
        albumTitleOf: (albumId) => library.albumById().get(albumId)?.title,
        sorted: list.sorted,
        visible: list.visible,
        filtered: list.filtered,
        onStartAiDrain: startAiDrain
    });

    const inspector = createInspectorController({
        request: auth.request,
        busyOf: auth.busyOf,
        begin: auth.begin,
        end: auth.end,
        toastMessage: auth.toastMessage,
        photos: library.photos,
        sorted: list.sorted,
        patchPhoto: library.patchPhoto,
        loadAlbums: library.loadAlbums,
        loadLibrary: library.loadLibrary,
        onStartAiDrain: () => startAiDrain()
    });

    const albumDialog = createAlbumDialogController({
        request: auth.request,
        busyOf: auth.busyOf,
        begin: auth.begin,
        end: auth.end,
        toastMessage: auth.toastMessage,
        albumSlugs: () => library.albums().map((album) => album.slug),
        loadLibrary: library.loadLibrary,
        onCreatedShowAlbum: (album) => ui.showAlbum(album)
    });

    const confirmDialog = createConfirmDialogController({
        request: auth.request,
        busyOf: auth.busyOf,
        begin: auth.begin,
        end: auth.end,
        toastMessage: auth.toastMessage,
        batch: selection.batch,
        runBatch: selection.runBatch,
        selectedAlbumId: ui.selectedAlbumId,
        onAlbumDeletedCurrentView: () => ui.setView({ kind: 'all' }),
        onPhotoDeleted: (photoId) => inspector.clearIfInspecting(photoId),
        loadLibrary: library.loadLibrary
    });

    const upload = createUploadController({
        request: auth.request,
        toastMessage: auth.toastMessage,
        authed: auth.authed,
        albumById: library.albumById,
        viewKind: ui.viewKind,
        selectedAlbumId: ui.selectedAlbumId,
        uploadAlbumId: ui.uploadAlbumId,
        setUploadAlbumId: ui.setUploadAlbumId,
        uploadVisibility: ui.uploadVisibility,
        setUploadVisibility: ui.setUploadVisibility,
        onUploadBatchJump: (albumId) => {
            ui.setView(albumId ? { kind: 'album', albumId } : { kind: 'unassigned' });
            ui.resetPaging();
        },
        loadLibrary: library.loadLibrary,
        onUploadAiReady: (pendingCount) => startAiDrain({ initialRemaining: pendingCount })
    });

    const albumCountMap = createMemo(() => albumCountMapOf(library.photos()));
    const albumCountOf = (id: string) => albumCountMap().get(id) || 0;
    const albumNamesOfPhoto = (photo: Photo) => albumNamesOf(photo, library.albumById());
    const requestPhotoDelete = (ids: string[], title: string) => confirmDialog.requestPhotoDelete(ids, title);

    onMount(() => {
        const unbind = bindAdminKeyboard(document, (event) => {
            const action = resolveAdminKeyAction(event, {
                confirmOpen: Boolean(confirmDialog.confirmState()),
                albumModalOpen: albumDialog.albumModalOpen(),
                batchEditOpen: selection.batchEditOpen(),
                uploadOpen: upload.uploadOpen(),
                inspectorOpen: inspector.inspectorOpen()
            });
            switch (action) {
                case 'close-confirm':
                    confirmDialog.setConfirmState(null);
                    break;
                case 'close-album-modal':
                    albumDialog.setAlbumModal({ kind: 'closed' });
                    break;
                case 'close-batch-edit':
                    selection.closeBatchEdit();
                    break;
                case 'close-upload':
                    upload.setUploadOpen(false);
                    break;
                case 'close-inspector':
                    inspector.closeInspector();
                    break;
                case 'inspector-prev':
                    event.preventDefault();
                    inspector.navigateInspector(-1);
                    break;
                case 'inspector-next':
                    event.preventDefault();
                    inspector.navigateInspector(1);
                    break;
            }
        });
        onCleanup(() => {
            unbind();
            aiDrain.dispose();
        });
    });

    return (
        <div class="adm-app">
            <AdminLoginGate
                authChecked={auth.authChecked}
                authed={auth.authed}
                busyLogin={() => auth.busyOf('login')}
                passphrase={auth.passphrase}
                endpointEditable={ENDPOINT_EDITABLE}
                endpointOpen={auth.endpointOpen}
                endpointDraft={auth.endpointDraft}
                apiBase={auth.apiBase}
                onPassphrase={auth.setPassphrase}
                onLogin={() => void auth.login()}
                onEndpointDraft={auth.setEndpointDraft}
                onToggleEndpoint={() => auth.setEndpointOpen(!auth.endpointOpen())}
                onApplyEndpoint={auth.applyEndpoint}
            />

            <Show when={auth.authed()}>
                <div class="adm-shell">
                    <AdminSidebar
                        sidebarOpen={ui.sidebarOpen}
                        viewKind={ui.viewKind}
                        selectedAlbumId={ui.selectedAlbumId}
                        photosCount={() => library.photos().length}
                        unassignedCount={library.unassignedCount}
                        albums={library.albums}
                        albumCountOf={albumCountOf}
                        onShowAll={ui.showAll}
                        onShowUnassigned={ui.showUnassigned}
                        onShowAlbum={ui.showAlbum}
                        onShowMaintenance={ui.showMaintenance}
                        onCloseSidebar={() => ui.setSidebarOpen(false)}
                        onCreateAlbum={albumDialog.startCreateAlbum}
                        onEditAlbum={albumDialog.startEditAlbum}
                        onDeleteAlbum={confirmDialog.requestAlbumDelete}
                        onLogout={() => void auth.logout()}
                    />

                    <main class="adm-main">
                        <AdminAiProgressBar state={drainState} onStop={aiDrain.stop} />
                        <Show
                            when={ui.viewKind() !== 'maintenance'}
                            fallback={
                                <AdminMaintenanceToolbar
                                    busyHealth={() => auth.busyOf('health')}
                                    onOpenSidebar={() => ui.setSidebarOpen(true)}
                                    onLoadHealth={() => void library.loadHealth()}
                                />
                            }
                        >
                            <AdminToolbar
                                viewTitle={list.viewTitle()}
                                scopedCount={list.scoped().length}
                                filteredCount={list.filtered().length}
                                activeFilterCount={ui.activeFilterCount()}
                                targetAlbum={list.targetAlbumOfView}
                                filtersOpen={ui.filtersOpen}
                                search={ui.filters().search}
                                visibility={ui.filters().visibility}
                                sortKey={ui.sortKey()}
                                sortDir={ui.sortDir()}
                                layout={ui.layout()}
                                busyPublish={() => auth.busyOf('publish')}
                                onOpenSidebar={() => ui.setSidebarOpen(true)}
                                onEditAlbum={albumDialog.startEditAlbum}
                                onSearch={ui.setSearch}
                                onVisibility={ui.setVisibility}
                                onToggleFilters={() => ui.setFiltersOpen(!ui.filtersOpen())}
                                onResetFilters={ui.resetFilters}
                                onSortKey={ui.changeSortKey}
                                onToggleSortDir={ui.toggleSortDir}
                                onLayout={ui.setLayout}
                                onTriggerUpload={triggerFileInput}
                                onPublish={() => void library.publish(false)}
                            />

                            <Show when={ui.filtersOpen()}>
                                <AdminFilterPanel
                                    scopedCount={list.scoped().length}
                                    filteredCount={list.filtered().length}
                                    activeFilterCount={ui.activeFilterCount()}
                                    filters={ui.filters}
                                    facets={list.facets}
                                    ratingsState={library.ratingsState}
                                    albums={library.albums}
                                    onUpdateFilters={ui.updateFilters}
                                    onResetFilters={ui.resetFilters}
                                    onClose={() => ui.setFiltersOpen(false)}
                                    onToggleTag={ui.toggleFilterTag}
                                    hasSelectedTag={ui.hasSelectedTag}
                                />
                            </Show>

                            <AdminPhotoList
                                loadError={library.loadError}
                                loading={library.loading}
                                photoCount={() => library.photos().length}
                                filteredCount={list.filtered().length}
                                scopedCount={list.scoped().length}
                                activeFilterCount={ui.activeFilterCount()}
                                layout={ui.layout()}
                                visible={list.visible}
                                selectedSet={selection.selectedSet}
                                currentAlbum={list.currentAlbum}
                                viewKind={ui.viewKind}
                                albumNamesOf={albumNamesOfPhoto}
                                onRetryLoad={() => void library.loadLibrary()}
                                onOpenInspector={inspector.openInspector}
                                onToggleSelect={selection.toggleSelect}
                                onRequestDeletePhoto={requestPhotoDelete}
                                onLoadMore={ui.loadMore}
                            />
                        </Show>

                        <Show when={ui.viewKind() === 'maintenance'}>
                            <AdminMaintenance
                                health={library.health}
                                healthError={library.healthError}
                                photoCount={() => library.photos().length}
                                publicCount={library.publicCount}
                                privateCount={library.privateCount}
                                unassignedCount={library.unassignedCount}
                                albumCount={() => library.albums().length}
                                busyPublish={() => auth.busyOf('publish')}
                                busyBackup={() => auth.busyOf('backup')}
                                busyRestore={() => auth.busyOf('restore')}
                                publishResult={library.publishResult}
                                backupResult={library.backupResult}
                                restoreKey={library.restoreKey}
                                restoreConfirm={library.restoreConfirm}
                                endpointEditable={ENDPOINT_EDITABLE}
                                endpointDraft={auth.endpointDraft}
                                apiBase={auth.apiBase}
                                request={auth.request}
                                toast={auth.toastMessage}
                                drainRunning={() => drainState().running}
                                drainStopping={() => drainState().stopping}
                                drainRevision={drainRevision}
                                onStartDrain={startAiDrain}
                                onStopDrain={aiDrain.stop}
                                onRestoreKey={library.setRestoreKey}
                                onRestoreConfirm={library.setRestoreConfirm}
                                onEndpointDraft={auth.setEndpointDraft}
                                onApplyEndpoint={auth.applyEndpoint}
                                onPublish={(immediate) => void library.publish(immediate)}
                                onBackup={() => void library.backup()}
                                onRestore={() => void library.restore()}
                            />
                        </Show>
                    </main>
                </div>
            </Show>

            <AdminBulkBar
                visible={() => auth.authed() && selection.selectedCount() > 0 && ui.viewKind() !== 'maintenance'}
                selectedCount={selection.selectedCount}
                filteredCount={() => list.filtered().length}
                batch={selection.batch}
                albums={library.albums}
                onSelectCurrentPage={selection.selectCurrentPage}
                onSelectAllFiltered={selection.selectAllFiltered}
                onClearSelection={selection.clearSelection}
                onMoveSelected={(albumId) => void selection.moveSelected(albumId)}
                onRemoveSelected={() => void selection.removeSelected()}
                onOpenBatchEdit={selection.openBatchEdit}
                onRetagSelected={() => void selection.retagSelected()}
                onBatchDelete={() => requestPhotoDelete([...selection.selected()], `选中的 ${selection.selectedCount()} 张照片`)}
            />

            <AdminUploadPanel
                dragOver={upload.dragOver}
                uploadOpen={upload.uploadOpen}
                authed={auth.authed}
                albums={library.albums}
                uploadAlbumId={ui.uploadAlbumId}
                uploadVisibility={ui.uploadVisibility}
                uploadRunning={upload.uploadRunning}
                uploads={upload.uploads}
                restoredUploadCount={upload.restoredUploadCount}
                onClose={() => upload.setUploadOpen(false)}
                onUploadAlbumId={ui.setUploadAlbumId}
                onUploadVisibility={ui.setUploadVisibility}
                onTriggerFileInput={triggerFileInput}
                onStartUploads={() => void upload.startUploads()}
                onRetryUpload={upload.retryUpload}
                onRetryAllFailed={upload.retryAllFailedUploads}
                onRemoveUpload={upload.removeUpload}
                onClearCompleted={upload.clearCompletedUploads}
                onClearFailed={upload.clearFailedUploads}
            />

            <AdminInspector
                inspectorOpen={inspector.inspectorOpen}
                photo={inspector.inspectorPhoto}
                inspectorIndex={inspector.inspectorIndex}
                sortedCount={() => list.sorted().length}
                photoForm={inspector.photoForm}
                tagDraft={inspector.tagDraft}
                albums={library.albums}
                busyPhoto={() => auth.busyOf('photo')}
                batchRunning={() => selection.batch() !== null}
                onClose={inspector.closeInspector}
                onNavigate={inspector.navigateInspector}
                onPhotoForm={inspector.setPhotoForm}
                onTagDraft={inspector.setTagDraft}
                onAddTag={inspector.addTagDraft}
                onSave={() => void inspector.savePhoto()}
                onRetryTag={(photo) => void inspector.retryTag(photo)}
                onSetCover={(albumId) => void inspector.setCover(albumId)}
                onDelete={(photo) => requestPhotoDelete([photo.id], `「${photo.title || '未命名'}」`)}
            />

            <AdminAlbumDialog
                open={albumDialog.albumModalOpen}
                editingAlbumId={albumDialog.editingAlbumId}
                albumForm={albumDialog.albumForm}
                albumFormError={albumDialog.albumFormError}
                busyAlbum={() => auth.busyOf('album')}
                onClose={albumDialog.closeAlbumModal}
                onTitleInput={albumDialog.onAlbumTitleInput}
                onSlugInput={albumDialog.onAlbumSlugInput}
                onSlugBlur={albumDialog.normalizeAlbumSlugInput}
                onUpdateForm={albumDialog.updateAlbumForm}
                onSave={albumDialog.saveAlbum}
            />

            <AdminBatchDialog
                open={selection.batchEditOpen}
                selectedCount={selection.selectedCount}
                draft={selection.batchDraft}
                tagInput={selection.batchTagInput}
                batchRunning={() => selection.batch() !== null}
                albums={library.albums}
                facetTags={() => list.facets().tags}
                onClose={selection.closeBatchEdit}
                onPatchDraft={selection.patchBatchDraft}
                onTagInput={selection.setBatchTagInput}
                onAddTag={selection.addBatchDraftTag}
                onRemoveTag={selection.removeBatchDraftTag}
                onSuggestTag={selection.suggestBatchDraftTag}
                onSave={() => void selection.saveBatchEdit()}
            />

            <AdminConfirmDialog
                confirmState={confirmDialog.confirmState}
                confirmAlbum={confirmDialog.confirmAlbum}
                confirmMode={confirmDialog.confirmMode}
                confirmPhotoTitle={confirmDialog.confirmPhotoTitle}
                confirmPhotoIds={confirmDialog.confirmPhotoIds}
                albumPhotosCount={albumCountOf}
                busyAlbum={() => auth.busyOf('album')}
                batch={selection.batch}
                onClose={confirmDialog.closeConfirm}
                onModeChange={confirmDialog.setAlbumDeleteMode}
                onRun={() => void confirmDialog.runConfirm()}
            />

            <input
                ref={fileInput}
                type="file"
                accept={ACCEPT_ATTR}
                multiple
                class="adm-file"
                onChange={(event) => {
                    const files = event.currentTarget.files;
                    if (files?.length) upload.queueFiles(Array.from(files));
                    event.currentTarget.value = '';
                }}
            />

            <Show when={auth.toast()}>
                {(item) => (
                    <div classList={{ 'adm-toast': true, 'is-error': item().kind === 'error' }} role="status">
                        <span>{item().text}</span>
                        <button type="button" class="adm-icon-btn is-small" aria-label="关闭提示" onClick={() => auth.setToast(null)}>
                            <Icon name="close" size={14} />
                        </button>
                    </div>
                )}
            </Show>
        </div>
    );
}
