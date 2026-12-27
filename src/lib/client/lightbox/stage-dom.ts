/**
 * 沉浸灯箱静态 DOM 骨架构建（不持有打开/播放状态，事件回调由协调层注入）。
 */
import { el } from './dom';
import { icon } from './icons';
import { bindSlidePlaceholder } from './slide-placeholder';

export type StageLayer = {
    el: HTMLDivElement;
    img: HTMLImageElement;
    hiImg: HTMLImageElement;
    video: HTMLVideoElement;
};

export interface StageDomRefs {
    root: HTMLDivElement;
    ambientLayers: [HTMLImageElement, HTMLImageElement];
    veil: HTMLDivElement;
    count: HTMLSpanElement;
    stage: HTMLDivElement;
    frame: HTMLDivElement;
    layers: [StageLayer, StageLayer];
    prevNav: HTMLButtonElement;
    nextNav: HTMLButtonElement;
    liveBadge: HTMLButtonElement;
    copyBtn: HTMLButtonElement;
    closeBtn: HTMLButtonElement;
    sideToggle: HTMLButtonElement;
    zoomDial: HTMLDivElement;
    zoomOut: HTMLButtonElement;
    zoomIn: HTMLButtonElement;
    zoomTrack: HTMLDivElement;
    progress: HTMLDivElement;
    progressPct: HTMLSpanElement;
    progressBytes: HTMLSpanElement;
    progressTitle: HTMLSpanElement;
    sideHead: HTMLDivElement;
    sheetGrabber: HTMLButtonElement;
    infoTab: HTMLButtonElement;
    commentTab: HTMLButtonElement;
    infoBody: HTMLDivElement;
    paneInfo: HTMLDivElement;
    paneComments: HTMLDivElement;
    commentsEl: HTMLDivElement;
    filmTrack: HTMLDivElement;
    toast: HTMLDivElement;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function clearStageLayer(layer: StageLayer): void {
    layer.img.alt = '';
    layer.img.classList.remove('is-thumb');
    layer.img.removeAttribute('src');
    layer.hiImg.alt = '';
    layer.hiImg.hidden = true;
    layer.hiImg.classList.remove('is-ready');
    layer.hiImg.removeAttribute('src');
    try {
        layer.video.pause();
    } catch {
        // 合成环境忽略
    }
    layer.video.classList.remove('is-playing');
    layer.video.hidden = true;
    layer.video.removeAttribute('src');
    delete layer.video.dataset.photoId;
}

export function createStageDom(handlers: {
    onVideoEnded: (video: HTMLVideoElement) => void;
    onVideoError: (video: HTMLVideoElement) => void;
}): StageDomRefs {
    document.querySelectorAll('.plb').forEach((node) => node.remove());

    const root = el('div', 'plb');
    root.hidden = true;
    root.tabIndex = -1;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '照片查看');

    const ambientWrap = el('div', 'plb-ambient');
    ambientWrap.setAttribute('aria-hidden', 'true');
    const ambientA = el('img', 'plb-ambient-layer');
    const ambientB = el('img', 'plb-ambient-layer');
    for (const layer of [ambientA, ambientB]) {
        layer.alt = '';
        layer.decoding = 'async';
        layer.draggable = false;
    }
    ambientWrap.append(ambientA, ambientB);

    const veil = el('div', 'plb-veil');
    const count = el('span', 'plb-counter');
    const topActions = el('div', 'plb-actions');
    const stageTop = el('div', 'plb-stage-top');

    const copyBtn = el('button', 'plb-glass');
    copyBtn.type = 'button';
    copyBtn.title = '分享';
    copyBtn.setAttribute('aria-label', '分享');
    copyBtn.append(icon('share'));

    const closeBtn = el('button', 'plb-glass is-close');
    closeBtn.type = 'button';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.append(icon('close'));

    const sideToggle = el('button', 'plb-glass is-side-toggle');
    sideToggle.type = 'button';
    sideToggle.setAttribute('aria-label', '收起信息栏');
    sideToggle.setAttribute('aria-expanded', 'true');
    sideToggle.append(icon('panel-right'));

    const liveBadge = el('button', 'plb-live-btn');
    liveBadge.type = 'button';
    liveBadge.hidden = true;
    liveBadge.setAttribute('aria-label', '播放实况');
    liveBadge.setAttribute('aria-pressed', 'false');
    const liveIconWrap = el('span', 'plb-live-icon-wrap');
    const liveIcon = icon('live', 20);
    liveIcon.classList.add('plb-live-icon');
    liveIconWrap.append(liveIcon);
    liveBadge.append(liveIconWrap);

    stageTop.append(count, topActions);

    const body = el('div', 'plb-body');
    const stage = el('div', 'plb-stage');
    const frame = el('div', 'plb-frame');

    const makeLayer = (): StageLayer => {
        const layer = el('div', 'plb-slide');
        const img = el('img', 'plb-img');
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        const hiImg = el('img', 'plb-img is-hi');
        hiImg.alt = '';
        hiImg.decoding = 'async';
        hiImg.draggable = false;
        hiImg.hidden = true;
        const video = el('video', 'plb-video');
        video.muted = true;
        video.playsInline = true;
        video.preload = 'none';
        video.setAttribute('muted', '');
        video.setAttribute('playsinline', '');
        video.setAttribute('aria-hidden', 'true');
        video.hidden = true;
        video.addEventListener('ended', () => handlers.onVideoEnded(video));
        video.addEventListener('error', () => handlers.onVideoError(video));
        layer.append(img, hiImg, video);
        const created: StageLayer = { el: layer, img, hiImg, video };
        bindSlidePlaceholder(created);
        return created;
    };
    const layerA = makeLayer();
    const layerB = makeLayer();
    frame.append(layerA.el, layerB.el);

    const prevNav = el('button', 'plb-nav is-prev');
    prevNav.type = 'button';
    prevNav.setAttribute('aria-label', '上一张');
    prevNav.append(icon('left', 22));
    const nextNav = el('button', 'plb-nav is-next');
    nextNav.type = 'button';
    nextNav.setAttribute('aria-label', '下一张');
    nextNav.append(icon('right', 22));

    const zoomDial = el('div', 'plb-zoom-dial');
    const zoomOut = el('button', 'plb-zoom-step');
    zoomOut.type = 'button';
    zoomOut.setAttribute('aria-label', '缩小');
    zoomOut.append(icon('minus', 12));
    const zoomTrack = el('div', 'plb-zoom-track');
    zoomTrack.setAttribute('role', 'slider');
    zoomTrack.tabIndex = 0;
    zoomTrack.setAttribute('aria-label', '照片缩放比例');
    zoomTrack.setAttribute('aria-orientation', 'horizontal');
    zoomTrack.setAttribute('aria-valuemin', '100');
    zoomTrack.setAttribute('aria-valuemax', '500');
    zoomTrack.setAttribute('aria-valuenow', '100');
    zoomTrack.setAttribute('aria-valuetext', '100%');
    const zoomTicks = el('span', 'plb-zoom-ticks');
    zoomTicks.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 7; i += 1) {
        const tick = document.createElement('i');
        if (i === 0 || i === 3 || i === 6) tick.className = 'is-major';
        zoomTicks.append(tick);
    }
    const zoomRail = el('span', 'plb-zoom-rail');
    zoomRail.setAttribute('aria-hidden', 'true');
    const zoomFill = el('span', 'plb-zoom-fill');
    zoomFill.setAttribute('aria-hidden', 'true');
    const zoomThumb = el('span', 'plb-zoom-thumb');
    zoomThumb.setAttribute('aria-hidden', 'true');
    const zoomReadout = el('span', 'plb-zoom-readout');
    zoomReadout.setAttribute('data-zoom-readout', '');
    zoomReadout.setAttribute('aria-hidden', 'true');
    zoomReadout.textContent = '100%';
    zoomTrack.append(zoomTicks, zoomRail, zoomFill, zoomThumb, zoomReadout);
    const zoomIn = el('button', 'plb-zoom-step');
    zoomIn.type = 'button';
    zoomIn.setAttribute('aria-label', '放大');
    zoomIn.append(icon('plus', 12));
    zoomDial.append(zoomOut, zoomTrack, zoomIn);

    const progress = el('div', 'plb-progress');
    progress.hidden = true;
    progress.setAttribute('role', 'status');
    progress.setAttribute('aria-live', 'polite');
    const spinner = document.createElementNS(SVG_NS, 'svg');
    spinner.setAttribute('viewBox', '0 0 24 24');
    spinner.setAttribute('width', '18');
    spinner.setAttribute('height', '18');
    spinner.setAttribute('fill', 'none');
    spinner.setAttribute('stroke', 'currentColor');
    spinner.setAttribute('stroke-width', '2');
    spinner.setAttribute('stroke-linecap', 'round');
    spinner.setAttribute('aria-hidden', 'true');
    spinner.classList.add('plb-progress-spin');
    const arc = document.createElementNS(SVG_NS, 'path');
    arc.setAttribute('d', 'M12 3a9 9 0 1 0 9 9');
    spinner.append(arc);
    const progressBody = el('div', 'plb-progress-body');
    const progressRow = el('div', 'plb-progress-row');
    const progressTitle = el('span', 'plb-progress-title');
    progressTitle.textContent = '加载中';
    const progressPct = el('span', 'plb-progress-pct');
    progressPct.hidden = true;
    progressRow.append(progressTitle, progressPct);
    const progressBytes = el('span', 'plb-progress-bytes');
    progressBytes.hidden = true;
    progressBody.append(progressRow, progressBytes);
    progress.append(spinner, progressBody);

    stage.append(stageTop, frame, prevNav, nextNav, zoomDial, progress);

    const side = el('aside', 'plb-side');
    const sheetGrabber = el('button', 'plb-sheet-grabber');
    sheetGrabber.type = 'button';
    sheetGrabber.setAttribute('aria-label', '展开照片信息');
    sheetGrabber.title = '展开照片信息';
    const sideHead = el('div', 'plb-side-head');
    const tabs = el('div', 'plb-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '照片详情');
    const infoTab = el('button', 'plb-tab is-active');
    infoTab.type = 'button';
    infoTab.setAttribute('role', 'tab');
    infoTab.setAttribute('aria-selected', 'true');
    infoTab.append(document.createTextNode('照片信息'));
    const commentTab = el('button', 'plb-tab');
    commentTab.type = 'button';
    commentTab.setAttribute('role', 'tab');
    commentTab.setAttribute('aria-selected', 'false');
    commentTab.append(document.createTextNode('评论'));
    tabs.append(infoTab, commentTab);
    topActions.append(liveBadge, copyBtn, closeBtn, sideToggle);
    sideHead.append(tabs);

    const paneInfo = el('div', 'plb-pane plb-pane-info');
    paneInfo.setAttribute('role', 'tabpanel');
    const infoBody = el('div', 'plb-scroll');
    paneInfo.append(infoBody);
    const paneComments = el('div', 'plb-pane plb-pane-comments');
    paneComments.setAttribute('role', 'tabpanel');
    paneComments.hidden = true;
    const commentsEl = el('div', 'plb-comments');
    const commentsHint = el('p', 'plb-comments-hint');
    commentsHint.textContent = '评论由 Artalk 提供，切到本页时按需加载。';
    paneComments.append(commentsEl, commentsHint);
    side.append(sheetGrabber, sideHead, paneInfo, paneComments);

    body.append(stage);

    const film = el('footer', 'plb-film');
    const filmTrack = el('div', 'plb-film-track');
    film.append(filmTrack);

    const toast = el('div', 'plb-toast');
    toast.hidden = true;

    root.append(ambientWrap, veil, body, side, film, toast);
    document.body.appendChild(root);

    return {
        root,
        ambientLayers: [ambientA, ambientB],
        veil,
        count,
        stage,
        frame,
        layers: [layerA, layerB],
        prevNav,
        nextNav,
        liveBadge,
        copyBtn,
        closeBtn,
        sideToggle,
        zoomDial,
        zoomOut,
        zoomIn,
        zoomTrack,
        progress,
        progressPct,
        progressBytes,
        progressTitle,
        sideHead,
        sheetGrabber,
        infoTab,
        commentTab,
        infoBody,
        paneInfo,
        paneComments,
        commentsEl,
        filmTrack,
        toast
    };
}
