// ==UserScript==
// @name         抖音触屏优化GPD Pocket 4专版
// @namespace    local.douyin-touch-swipe
// @version      1.4.8
// @homepageURL  https://github.com/molinla/douyin-touch-swipe-gpd-pocket-4
// @supportURL   https://github.com/molinla/douyin-touch-swipe-gpd-pocket-4/issues
// @description  为 GPD Pocket 4 优化抖音网页版推荐页。首次触控引导，滑动切换视频或开关评论，长按倍速、拖动进度、自动开声和全屏自动隐藏底栏。
// @match        https://www.douyin.com/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  const LIST = '[data-e2e="slideList"], #slidelist';
  const SLIDE = '[data-e2e="feed-item"], .dySwiperSlide.page-recommend-container';
  const ACTIVE_VIDEO = '[data-e2e="feed-active-video"]';
  const LIVE = '[data-e2e="feed-live"]';
  const SITE_GUIDE = '#douyin-web-recommend-guide-mask, [data-e2e="recommend-guide-mask"]';
  const COMMENT_BUTTON = '[data-e2e="feed-comment-icon"]';
  const SPEED_BUTTONS = `${COMMENT_BUTTON}, [data-e2e="video-player-collect"], [data-e2e="video-avatar"]`;
  const COMMENT_PANEL = '#relatedVideoCard';
  const COMMENT_LIST = '[data-e2e="comment-list"], .comment-mainContent';
  const COMMENT_AREA = '[data-e2e^="comment-"], .comment-mainContent';
  const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"]';
  const CONTROLS = [
    'a[href]:not([data-e2e="live-slider"])', 'button', EDITABLE,
    '[role="button"]', '[role="dialog"]', '[role="tablist"]',
    'xg-controls', 'xg-inner-controls', 'xg-outer-controls', 'xg-progress', 'xg-icon',
    '.xgplayer-controls', '.xgplayer-progress', '.douyin-player-controls',
    '[data-e2e^="feed-comment-"]', '.comment-input-container',
  ].join(', ');
  const DRAG_START = 8;
  const VERTICAL_SWIPE_PX = 48;
  const CONTROLS_IDLE_MS = 3000;
  const FULLSCREEN_PLAYER = 'data-douyin-touch-fullscreen';
  const HIDE_CONTROLS = 'data-douyin-touch-controls-idle';
  const PROGRESS = 'xg-progress, .xgplayer-progress';
  const PLAYER_CONTROLS = `xg-controls, .xgplayer-controls, xg-inner-controls, xg-outer-controls,
    ${PROGRESS}, .xg-mini-progress, .xgplayer-mini-progress`;
  const FEED_OVERLAYS = '.player-position-box-bottom, .positionBox.immersive-player-switch-on-hide-interaction-area';
  const SEEK_TOUCH_SCALE = 1.8;
  const SEEK_DRAG_START = 4;
  const SEEK_CANCEL_DISTANCE = 48;
  const SEEK_CANCEL_RETURN = 34;
  const SCRUBBING = 'data-douyin-touch-scrubbing';
  const FULLSCREEN_DISPLAY = matchMedia('(display-mode: fullscreen)');
  const AXIS_RATIO = 1.35;
  const HOLD_MS = 330;
  const EDGE_FRACTION = 0.20;
  const MOTION_ID = 'douyin-touch-swipe';

  let gesture = null;
  let waitingTrack = null;
  let seeking = null;
  let seekTouchId = null;

  function isRecommendPage() {
    return location.pathname === '/' && new URLSearchParams(location.search).get('recommend') === '1';
  }

  function installInitialAudio() {
    const selector = `#slidelist ${ACTIVE_VIDEO} .xgplayer video`;
    const controller = new AbortController();
    const options = { capture: true, passive: true, signal: controller.signal };
    let pending = false;
    let needsInteraction = false;
    let retryOnInteraction = false;

    function currentVideo() {
      return isRecommendPage() && !document.hidden ? document.querySelector(selector) : null;
    }

    async function enableAudio(video, fromInteraction = false) {
      if (controller.signal.aborted || !video || video.paused || video.volume === 0
        || (needsInteraction && !fromInteraction)) return;
      const player = window.player;
      if (player?.video === video && player.musicMute) return;
      if (pending) {
        if (fromInteraction) retryOnInteraction = true;
        return;
      }
      if (!video.muted) {
        controller.abort();
        return;
      }

      pending = true;
      video.muted = false;
      try {
        await video.play();
        if (currentVideo() === video && !video.muted) controller.abort();
      } catch (error) {
        if (controller.signal.aborted) return;
        needsInteraction = error.name === 'NotAllowedError';
        video.muted = true;
        if (currentVideo() === video && video.paused) void video.play().catch(() => {});
      } finally {
        pending = false;
        if (retryOnInteraction) {
          retryOnInteraction = false;
          void enableAudio(currentVideo(), true);
        }
      }
    }

    window.addEventListener('timeupdate', (event) => {
      if (event.target instanceof HTMLVideoElement && event.target.matches(selector)
        && isRecommendPage() && !document.hidden) void enableAudio(event.target);
    }, options);
    function onInteraction(event) {
      if (!event.isTrusted) return;
      const video = currentVideo();
      if (!video) return;
      if (event.target instanceof Element && event.target.closest('xg-volume, .xgplayer-volume')) {
        if (event.type === 'click' || (event.type === 'keydown' && ['Enter', ' '].includes(event.key))) {
          controller.abort();
        }
        return;
      }
      if (!navigator.userActivation || navigator.userActivation.isActive) void enableAudio(video, true);
    }
    for (const name of ['pointerup', 'touchend', 'keydown', 'click']) {
      window.addEventListener(name, onInteraction, options);
    }
  }

  installInitialAudio();

  function installSidebarToggle() {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'douyin-touch-sidebar-toggle';
    button.setAttribute('aria-controls', 'douyin-navigation');
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);

    const style = document.createElement('style');
    const idle = `.xgplayer[${HIDE_CONTROLS}]`;
    const idlePlayer = `#slidelist ${idle}`;
    const videoContainer = ':is(xg-video-container, .xg-video-container)';
    const idleControls = `${idlePlayer} :is(${PLAYER_CONTROLS}),
      #slidelist :is(${ACTIVE_VIDEO}, .basePlayerContainer):has(${idle}) :is(${FEED_OVERLAYS})`;
    style.textContent = `
      [data-douyin-touch-nav="collapsed"] {
        --navigation-width: 52px;
        --navigation-expend-width: 52px;
      }
      [data-douyin-touch-nav="collapsed"] > #douyin-navigation {
        flex: 0 0 52px !important;
        visibility: hidden !important;
      }
      [data-douyin-touch-nav] :is(.playerContainer, .slider-video, .xgplayer, [data-e2e="feed-live"]) {
        touch-action: pinch-zoom;
      }
      #slidelist:is(:fullscreen, .isCssFullScreen, .isFullScreen) { touch-action: pinch-zoom; }
      #slidelist :is([data-e2e="comment-list"], .comment-mainContent) { touch-action: pan-y pinch-zoom; }
      :is(${idleControls}) {
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
        transition: none !important;
      }
      :is(${idleControls}) * {
        visibility: hidden !important;
        pointer-events: none !important;
      }
      @media (prefers-reduced-motion: no-preference) {
        #slidelist .xgplayer[${FULLSCREEN_PLAYER}] ${videoContainer} {
          transition: bottom 220ms ease-in-out !important;
        }
      }
      /* 调整底部留距，让视频尺寸随过渡等比变化。 */
      ${idlePlayer} ${videoContainer} {
        bottom: 0 !important;
      }
      ${idlePlayer} video {
        object-fit: contain !important;
        object-position: center !important;
      }
      #slidelist [${SCRUBBING}] :is(xg-progress, .xgplayer-progress) { opacity: 0 !important; }
      .douyin-touch-scrub-preview {
        position: absolute;
        z-index: 200;
        height: 8px;
        translate: 0 -50%;
        border-radius: 999px;
        background: rgba(254, 44, 85, .38);
        box-shadow: 0 1px 5px rgba(0, 0, 0, .45);
        pointer-events: none;
      }
      .douyin-touch-scrub-fill, .douyin-touch-scrub-thumb {
        position: absolute;
        border-radius: 999px;
        background: #fe2c55;
      }
      .douyin-touch-scrub-fill { inset: 0 auto 0 0; width: var(--douyin-touch-seek-position); }
      .douyin-touch-scrub-thumb {
        top: 50%;
        left: clamp(9px, var(--douyin-touch-seek-position), calc(100% - 9px));
        translate: -50% -50%;
        box-sizing: border-box;
        width: 18px;
        height: 18px;
        border: 2px solid #fff;
        box-shadow: 0 1px 6px rgba(0, 0, 0, .55);
      }
      .douyin-touch-scrub-label {
        position: absolute;
        bottom: calc(100% + 14px);
        left: clamp(56px, var(--douyin-touch-seek-position), calc(100% - 56px));
        translate: -50% 0;
        display: grid;
        justify-items: center;
        gap: 3px;
        padding: 7px 12px;
        border-radius: 10px;
        background: rgba(20, 21, 30, .94);
        color: #fff;
        white-space: nowrap;
        box-shadow: 0 2px 10px rgba(0, 0, 0, .35);
      }
      .douyin-touch-scrub-time { font: 700 16px/1.2 system-ui, sans-serif; font-variant-numeric: tabular-nums; }
      .douyin-touch-scrub-hint { color: rgba(255, 255, 255, .76); font: 12px/1.2 system-ui, sans-serif; }
      .douyin-touch-scrub-preview[data-cancelled] :is(.douyin-touch-scrub-fill, .douyin-touch-scrub-thumb) { opacity: .52; }
      .douyin-touch-scrub-preview[data-cancelled] .douyin-touch-scrub-hint { color: #ffb1c1; font-weight: 700; }
      #douyin-touch-sidebar-toggle {
        position: fixed;
        z-index: 503;
        top: 6px;
        left: calc(var(--navigation-width, 72px) + 4px);
        display: grid;
        place-items: center;
        width: 44px;
        height: 44px;
        padding: 0;
        border: 0;
        border-radius: 12px;
        color: var(--color-text-t1, #f2f2f4);
        background: var(--color-bg-comp-Fill_hover, rgba(242, 242, 244, .08));
        cursor: pointer;
        touch-action: manipulation;
      }
      #douyin-touch-sidebar-toggle[aria-expanded="false"] { left: 4px; }
      #douyin-touch-sidebar-toggle:hover,
      #douyin-touch-sidebar-toggle:active { background: var(--semi-color-fill-1, rgba(242, 242, 244, .16)); }
      #douyin-touch-sidebar-toggle:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
      #douyin-touch-sidebar-toggle > span {
        position: relative;
        box-sizing: border-box;
        width: 22px;
        height: 17px;
        border: 1.5px solid currentColor;
        border-radius: 4px;
        pointer-events: none;
      }
      #douyin-touch-sidebar-toggle > span::before,
      #douyin-touch-sidebar-toggle > span::after { content: ''; position: absolute; }
      #douyin-touch-sidebar-toggle > span::before { top: 0; bottom: 0; left: 5px; border-left: 1.5px solid currentColor; }
      #douyin-touch-sidebar-toggle > span::after {
        top: 50%;
        left: 12px;
        width: 4px;
        height: 4px;
        border-top: 1.5px solid currentColor;
        border-right: 1.5px solid currentColor;
        transform: translate(-50%, -50%) rotate(45deg);
      }
      #douyin-touch-sidebar-toggle[aria-expanded="true"] > span::after { transform: translate(-50%, -50%) rotate(225deg); }
    `;

    let expanded = false;
    let layout = null;
    let sidebar = null;

    function render() {
      layout.setAttribute('data-douyin-touch-nav', expanded ? 'expanded' : 'collapsed');
      const label = expanded ? '收起左侧导航' : '展开左侧导航';
      button.setAttribute('aria-expanded', String(expanded));
      button.setAttribute('aria-label', label);
      button.title = label;
    }

    button.addEventListener('click', () => {
      expanded = !expanded;
      render();
    });
    window.addEventListener('keydown', (event) => {
      if (event.target !== button || (event.key !== 'Enter' && event.key !== ' ')) return;
      consume(event);
      if (!event.repeat) button.click();
    }, { capture: true });

    function sync() {
      if (!isRecommendPage()) {
        if (!layout) return;
        button.remove();
        layout.removeAttribute('data-douyin-touch-nav');
        layout = null;
        sidebar = null;
        expanded = false;
        return;
      }
      if (document.head && !style.isConnected) document.head.append(style);
      if (button.isConnected && sidebar?.isConnected) return;

      const navigation = document.getElementById('douyin-navigation');
      const nextLayout = navigation?.parentElement;
      if (!nextLayout?.querySelector(':scope > #douyin-right-container')) return;
      if (layout !== nextLayout) layout?.removeAttribute('data-douyin-touch-nav');
      layout = nextLayout;
      sidebar = navigation;
      render();
      sidebar.after(button);
    }

    new MutationObserver(sync).observe(document, { childList: true, subtree: true });
    window.navigation?.addEventListener('navigatesuccess', sync);
    window.addEventListener('popstate', sync);
    sync();
  }

  installSidebarToggle();

  function isFeedFullscreen(root) {
    if (!root) return false;
    const full = document.fullscreenElement;
    const player = window.player;
    const activePlayer = player?.root instanceof Element && root.contains(player.root);
    return root.classList.contains('isCssFullScreen') || root.classList.contains('isFullScreen')
      || Boolean(full && (full.contains(root) || root.contains(full)))
      || (activePlayer && (player.fullscreen === true || player.isPageFullScreen === true))
      || FULLSCREEN_DISPLAY.matches;
  }

  function installFullscreenControls() {
    let player = null;
    let timer = 0;
    let lastActivity = 0;
    const heldMousePointers = new Set();
    const directPointers = new Set();

    function hideWhenIdle() {
      timer = 0;
      if (!player || heldMousePointers.size || (seeking?.player === player && seeking.preview)) return;
      const remaining = CONTROLS_IDLE_MS - (performance.now() - lastActivity);
      if (remaining > 0) {
        timer = setTimeout(hideWhenIdle, remaining);
      } else {
        player.setAttribute(HIDE_CONTROLS, '');
      }
    }

    function resumeIdle() {
      if (player && !timer && !player.hasAttribute(HIDE_CONTROLS)) hideWhenIdle();
    }

    function reveal() {
      if (!player) return;
      player.removeAttribute(HIDE_CONTROLS);
      lastActivity = performance.now();
      resumeIdle();
    }

    function sync() {
      const root = document.getElementById('slidelist');
      const next = isRecommendPage() && isFeedFullscreen(root) ? root.querySelector(`${ACTIVE_VIDEO} .xgplayer`) : null;
      if (player === next) return;
      clearTimeout(timer);
      timer = 0;
      player?.removeAttribute(FULLSCREEN_PLAYER);
      player?.removeAttribute(HIDE_CONTROLS);
      player = next;
      player?.setAttribute(FULLSCREEN_PLAYER, '');
      heldMousePointers.clear();
      reveal();
    }

    function pointerActivity(event) {
      const start = event.type === 'pointerdown';
      const end = event.type === 'pointerup' || event.type === 'pointercancel';
      if (event.pointerType !== 'mouse') {
        if (start) directPointers.add(event.pointerId);
        if (end) directPointers.delete(event.pointerId);
        return;
      }
      if (end) heldMousePointers.delete(event.pointerId);
      // 触屏接触和兼容鼠标事件可能先于长按识别，只在手势确认后唤醒。
      if (!player || directPointers.size || gesture?.releaseSpeed || event.sourceCapabilities?.firesTouchEvents) {
        if (end) resumeIdle();
        return;
      }
      if (start) heldMousePointers.add(event.pointerId);
      reveal();
    }

    const options = { capture: true, passive: true };
    for (const event of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
      window.addEventListener(event, pointerActivity, options);
    }
    window.addEventListener('click', (event) => {
      if (event.isTrusted && player?.closest('#slidelist')?.contains(event.target)) reveal();
    }, options);
    for (const event of ['keydown', 'wheel']) {
      window.addEventListener(event, reveal, options);
    }
    window.addEventListener('blur', () => {
      heldMousePointers.clear();
      directPointers.clear();
      resumeIdle();
    });
    document.addEventListener('fullscreenchange', sync);
    FULLSCREEN_DISPLAY.addEventListener('change', sync);
    window.navigation?.addEventListener('navigatesuccess', sync);
    new MutationObserver(sync).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-e2e'] });
    sync();
    return { reveal, resumeIdle };
  }

  function getSwitchAction(swipe, next) {
    const selector = next
      ? '[data-e2e="video-switch-next-arrow"], .xgplayer-playswitch-next'
      : '[data-e2e="video-switch-prev-arrow"], .xgplayer-playswitch-prev';
    const visible = (arrow) => arrow.getClientRects().length > 0 && getComputedStyle(arrow).visibility === 'visible';
    const arrow = (swipe.fullscreen && [...swipe.card.querySelectorAll(selector)].find(visible))
      || [...swipe.list.querySelectorAll(selector)].find(visible)
      || [...document.querySelectorAll(selector)].find(visible);
    const key = next ? 'ArrowDown' : 'ArrowUp';
    const keyCode = next ? 40 : 38;
    const target = swipe.card.querySelector(ACTIVE_VIDEO) || swipe.card;
    const keyboard = () => target.dispatchEvent(new KeyboardEvent('keydown', {
      key, code: key, keyCode, which: keyCode, bubbles: true, cancelable: true,
    }));
    if (!arrow) return { run: keyboard };
    if (arrow.matches(':disabled, .disabled, [aria-disabled="true"]')) {
      return swipe.fullscreen && (next ? swipe.hasNext : swipe.hasPrevious) ? { run: keyboard } : null;
    }
    return { run: () => arrow.click(), fallback: swipe.fullscreen ? keyboard : null };
  }

  function setComments(video, open) {
    if (!video?.isConnected || !video.matches(ACTIVE_VIDEO)) return;
    const panel = video.querySelector(COMMENT_PANEL);
    const shell = panel?.closest('#videoSideCard, #videoSideBar') || panel;
    const bounds = shell?.getBoundingClientRect();
    const visible = bounds?.width > 24 && bounds.height > 0 && getComputedStyle(shell).visibility === 'visible';
    const commentTab = visible && panel.querySelector('[role="tab"][id="semiTabcomment"]');
    const commentSelected = commentTab && commentTab.getAttribute('aria-selected') === 'true';

    if (open) {
      if (!commentSelected) (commentTab || video.querySelector(COMMENT_BUTTON))?.click();
      return;
    }
    if (!visible) return;

    // 关闭图标与标签栏相邻，点击原控件以保留抖音自身的面板状态。
    const close = panel.querySelector('.semi-tabs + div > svg');
    if (close) close.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    else if (commentSelected) video.querySelector(COMMENT_BUTTON)?.click();
  }

  function getDragAxis(dx, dy) {
    const x = Math.abs(dx);
    const y = Math.abs(dy);
    if (x >= DRAG_START && x >= y * AXIS_RATIO) return 'horizontal';
    if (y >= DRAG_START && y >= x * AXIS_RATIO) return 'vertical';
    return null;
  }

  function allowsAxis(swipe, axis, dx) {
    if (axis === 'vertical') return !swipe.fromPanel;
    return swipe.fromPanel ? dx > 0 : swipe.hasCommentButton;
  }

  function followFinger(swipe, dy) {
    const { track, height } = swipe;
    const hasNeighbor = dy < 0 ? swipe.hasNext : swipe.hasPrevious;
    const max = height * 0.9;
    const extent = height * 2;
    const expected = Math.max(-max, Math.min(max, hasNeighbor ? dy : dy * 0.24));
    const drift = track.style.transform === swipe.nativeTransform ? 0
      : transformY(getComputedStyle(track).transform) - swipe.nativeY;
    swipe.offset = Math.max(-extent, Math.min(extent, expected - drift));
    if (!swipe.preview) {
      // 独立的 translate 叠加到抖音的滚动轨道上，保留页面自己的 transform。
      swipe.preview = track.animate({ translate: [`0px ${-extent}px`, `0px ${extent}px`] }, {
        duration: extent * 2, fill: 'both', composite: 'add',
      });
      swipe.preview.pause();
    }
    swipe.preview.currentTime = extent + swipe.offset;
  }

  function settleOffset(swipe, offset = swipe.offset) {
    swipe.preview?.cancel();
    if (!offset || !swipe.track.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    swipe.track.animate({ translate: [`0px ${offset}px`, '0px 0px'] }, {
      id: MOTION_ID,
      duration: 210,
      easing: 'cubic-bezier(.2,.75,.25,1)',
      composite: 'add',
    });
  }

  function transformY(transform) {
    return transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m42 : 0;
  }

  function nativeAlreadySwitched(swipe) {
    const { track } = swipe;
    if (track.style.transform === swipe.nativeTransform) return false;
    // 抖音触控也会推移轨道。只有接近一整张卡片的移动才算原生切换。
    return Math.abs(transformY(track.style.transform) - swipe.nativeY) >= swipe.height * 0.8;
  }

  function returnToOrigin(swipe) {
    const { track } = swipe;
    if (swipe.axis !== 'vertical' || !track.isConnected || track.style.transform === swipe.nativeTransform
      || nativeAlreadySwitched(swipe)) {
      settleOffset(swipe);
      return;
    }

    const before = transformY(getComputedStyle(track).transform);
    track.style.transform = swipe.nativeTransform;
    const after = transformY(getComputedStyle(track).transform);
    settleOffset(swipe, swipe.offset + before - after);
  }

  function finishSwipe(swipe, action) {
    if (!action) {
      returnToOrigin(swipe);
      return;
    }
    if (!swipe.preview) {
      action.run();
      return;
    }

    const { track } = swipe;
    const cssTransform = getComputedStyle(track).transform;
    const matrix = cssTransform === 'none' ? new DOMMatrixReadOnly() : new DOMMatrixReadOnly(cssTransform);
    const previousTransition = track.style.getPropertyValue('transition-property');
    const previousPriority = track.style.getPropertyPriority('transition-property');

    // 把跟手时的位移交给原生轨道，从当前位置开始只播放抖音自身的切换动画。
    track.style.setProperty('transition-property', 'none', 'important');
    swipe.preview.cancel();
    track.style.transform = matrix.translate(0, swipe.offset).toString();
    track.getBoundingClientRect();
    if (previousTransition) track.style.setProperty('transition-property', previousTransition, previousPriority);
    else track.style.removeProperty('transition-property');

    const beforeSwitch = track.style.transform;
    let fallback = action.fallback;
    let timeout;
    const observer = new MutationObserver(() => {
      if (track.style.transform === beforeSwitch) return;
      clearTimeout(timeout);
      observer.disconnect();
      waitingTrack = null;
    });
    function finishWaiting() {
      const stillOnSlide = track.isConnected && track.style.transform === beforeSwitch
        && (!swipe.activeVideo || swipe.activeVideo.matches(ACTIVE_VIDEO));
      if (fallback && stillOnSlide && isRecommendPage() && isFeedFullscreen(swipe.root)) {
        const retry = fallback;
        fallback = null;
        timeout = setTimeout(finishWaiting, 250);
        retry();
        return;
      }
      observer.disconnect();
      waitingTrack = null;
      if (track.isConnected && track.style.transform === beforeSwitch) track.style.transform = swipe.nativeTransform;
    }
    timeout = setTimeout(finishWaiting, fallback ? 350 : 250);
    waitingTrack = track;
    observer.observe(track, { attributes: true, attributeFilter: ['style'] });
    action.run();
  }

  function getSpeedVideo(card, x, y, fromSpeedButton) {
    if (card.querySelector(LIVE)) return null;
    const video = card.querySelector(`${ACTIVE_VIDEO} .xgplayer video`);
    if (!video || fromSpeedButton) return video;
    const rect = video.getBoundingClientRect();
    if (!rect.width || x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return null;
    const fraction = (x - rect.left) / rect.width;
    return fraction <= EDGE_FRACTION || fraction >= 1 - EDGE_FRACTION ? video : null;
  }

  function engageSpeed(video) {
    const previousRate = video.playbackRate;
    if (previousRate === 2) return () => {};

    const player = window.player;
    const keyboard = player?.video === video ? player.getPlugin?.('keyboard') || player.plugins?.keyboard : null;
    if (keyboard?.config?.playbackRate === 2 && typeof keyboard.changePlaybackRate === 'function'
      && typeof keyboard.handleKeyUp === 'function') {
      // 复用方向键的长按阶段，跳过会改变进度的短按阶段。
      keyboard.changePlaybackRate();
      if (video.playbackRate === 2) return () => keyboard.handleKeyUp();
      keyboard.handleKeyUp();
    }

    video.playbackRate = 2;
    return () => { video.playbackRate = previousRate; };
  }

  function startSpeed(swipe) {
    const video = swipe.speedVideo;
    if (gesture !== swipe || !isRecommendPage() || !video.isConnected
      || !video.closest(ACTIVE_VIDEO) || swipe.track.style.transform !== swipe.nativeTransform) return;

    swipe.releaseSpeed = engageSpeed(video);
    const indicator = document.createElement('div');
    indicator.textContent = '2×';
    indicator.setAttribute('aria-hidden', 'true');
    Object.assign(indicator.style, {
      position: 'absolute', zIndex: '100', top: '18px', left: '50%', translate: '-50% 0',
      padding: '4px 12px', borderRadius: '16px', background: 'rgba(0,0,0,.72)', color: 'white',
      font: '600 15px/1.4 system-ui, sans-serif', pointerEvents: 'none',
    });
    swipe.speedIndicator = indicator;
    swipe.card.append(indicator);
  }

  function stopSpeed(swipe) {
    clearTimeout(swipe.speedTimer);
    if (!swipe.releaseSpeed) return false;
    const release = swipe.releaseSpeed;
    swipe.releaseSpeed = null;
    try {
      release();
    } finally {
      swipe.speedIndicator.remove();
    }
    return true;
  }

  function consume(event) {
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  }

  function cancelGesture() {
    if (!gesture) return;
    const swipe = gesture;
    gesture = null;
    stopSpeed(swipe);
    returnToOrigin(swipe);
  }

  function seekFraction(scrub, x) {
    return Math.max(0, Math.min(1, (x - scrub.rail.left) / scrub.rail.width));
  }

  function seekAt(scrub, x) {
    const { media } = scrub;
    const duration = media.duration;
    if (!isRecommendPage() || !media.isConnected || !media.closest(ACTIVE_VIDEO)
      || !Number.isFinite(duration) || duration <= 0) return;
    const time = seekFraction(scrub, x) * duration;
    if (Math.abs(media.currentTime - time) > 0.05) media.currentTime = time;
  }

  function formatSeekTime(time) {
    const seconds = Math.floor(time);
    const hours = Math.floor(seconds / 3600);
    const parts = [Math.floor(seconds / 60) % 60, seconds % 60].map(part => String(part).padStart(2, '0'));
    if (hours) parts.unshift(String(hours));
    return parts.join(':');
  }

  function scrubPart(className) {
    const part = document.createElement('span');
    part.className = `douyin-touch-scrub-${className}`;
    return part;
  }

  function showScrub(scrub, x) {
    if (!scrub.preview) {
      const { player, rail, bar } = scrub;
      const rect = player.getBoundingClientRect();
      const preview = document.createElement('div');
      preview.className = 'douyin-touch-scrub-preview';
      preview.setAttribute('aria-hidden', 'true');
      Object.assign(preview.style, { left: `${rail.left - rect.left}px`, top: `${bar.top + bar.height / 2 - rect.top}px`, width: `${rail.width}px` });
      const label = scrubPart('label');
      scrub.time = scrubPart('time');
      scrub.hint = scrubPart('hint');
      label.append(scrub.time, scrub.hint);
      preview.append(scrubPart('fill'), scrubPart('thumb'), label);
      scrub.preview = preview;
      player.append(preview);
      player.setAttribute(SCRUBBING, '');
    }
    if (!scrub.cancelled || scrub.fraction === undefined) scrub.fraction = seekFraction(scrub, x);
    scrub.preview.style.setProperty('--douyin-touch-seek-position', `${scrub.fraction * 100}%`);
    scrub.preview.toggleAttribute('data-cancelled', scrub.cancelled);
    const time = formatSeekTime(scrub.fraction * scrub.duration);
    const hint = scrub.cancelled ? '松手取消' : '上滑取消';
    if (scrub.time.textContent !== time) scrub.time.textContent = time;
    if (scrub.hint.textContent !== hint) scrub.hint.textContent = hint;
  }

  function cancelScrub() {
    if (!seeking) return;
    const scrub = seeking;
    seeking = null;
    scrub.preview?.remove();
    scrub.player.removeAttribute(SCRUBBING);
    fullscreenControls.resumeIdle();
  }

  function isScrubCancelled(scrub, y) {
    const distance = scrub.cancelled ? SEEK_CANCEL_RETURN : SEEK_CANCEL_DISTANCE;
    return scrub.startY - y >= distance;
  }

  function beginScrub(event) {
    if (seeking || !event.isPrimary || (event.pointerType !== 'touch' && event.pointerType !== 'pen')
      || !isRecommendPage() || !(event.target instanceof Element)) return;
    if (event.target.closest(`${COMMENT_PANEL}, ${SPEED_BUTTONS}`)) return;
    const card = event.target.closest(ACTIVE_VIDEO);
    const player = card?.querySelector('.xgplayer');
    if (!player) return;
    const progress = player.querySelector(PROGRESS);
    const media = player.querySelector('video');
    if (!progress || !media || !Number.isFinite(media.duration) || media.duration <= 0) return;
    const control = event.target.closest(`button, a[href], ${EDITABLE}, [role="button"], xg-icon`);
    if (control && !progress.contains(control)) return;

    const bar = progress.getBoundingClientRect();
    const rail = (progress.querySelector('.xgplayer-progress-outer') || progress).getBoundingClientRect();
    const padding = bar.height * (SEEK_TOUCH_SCALE - 1) / 2;
    const { clientX: x, clientY: y } = event;
    if (!bar.height || !rail.width || x < rail.left || x > rail.right || y < bar.top - padding || y > bar.bottom + padding) return;
    const hidden = player.hasAttribute(HIDE_CONTROLS) || getComputedStyle(progress).visibility !== 'visible';
    cancelGesture();
    seeking = {
      player, media, rail, bar, duration: media.duration, pointerId: event.pointerId, startX: x, startY: y,
      seekOnTap: !hidden && y >= bar.top && y <= bar.bottom,
      moved: false, cancelled: false,
    };
    consume(event);
    progress.setPointerCapture(event.pointerId);
  }

  function moveScrub(event) {
    const scrub = seeking;
    if (!scrub || event.pointerId !== scrub.pointerId) return;
    consume(event);
    if (!scrub.media.isConnected || !scrub.media.closest(ACTIVE_VIDEO)) {
      cancelScrub();
      return;
    }
    if (Math.abs(event.clientX - scrub.startX) >= SEEK_DRAG_START) scrub.moved = true;
    scrub.cancelled = isScrubCancelled(scrub, event.clientY);
    if (scrub.moved || scrub.cancelled || scrub.preview) {
      fullscreenControls.reveal();
      showScrub(scrub, event.clientX);
    }
  }

  function endScrub(event) {
    const scrub = seeking;
    if (!scrub || event.pointerId !== scrub.pointerId) return;
    consume(event);
    const shouldSeek = event.type === 'pointerup' && !isScrubCancelled(scrub, event.clientY)
      && (scrub.moved || (scrub.seekOnTap && !scrub.preview)
        || Math.abs(event.clientX - scrub.startX) >= SEEK_DRAG_START);
    if (shouldSeek || (scrub.preview && event.type === 'pointerup')) fullscreenControls.reveal();
    cancelScrub();
    if (shouldSeek) {
      seekAt(scrub, event.clientX);
      if (scrub.moved) touchGuide?.seeked();
    }
  }

  function isSeekTouch(event, end = false) {
    if (seekTouchId === null || ![...event.changedTouches].some(touch => touch.identifier === seekTouchId)) return false;
    if (end) seekTouchId = null;
    consume(event);
    return true;
  }

  const scrubOptions = { capture: true, passive: false };
  window.addEventListener('pointerdown', beginScrub, scrubOptions);
  window.addEventListener('pointermove', moveScrub, scrubOptions);
  window.addEventListener('pointerup', endScrub, scrubOptions);
  window.addEventListener('pointercancel', endScrub, scrubOptions);
  window.addEventListener('blur', () => {
    cancelScrub();
    seekTouchId = null;
  });
  window.addEventListener('pagehide', cancelScrub);
  const fullscreenControls = installFullscreenControls();

  function installTouchGuide() {
    const storageKey = 'douyin-touch-guide-v1';
    if (!navigator.maxTouchPoints) return;
    try {
      if (localStorage.getItem(storageKey)) return;
    } catch {}

    const overlay = document.createElement('div');
    overlay.id = 'douyin-touch-guide';
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="dt-guide-shade" aria-hidden="true"><div class="dt-guide-cutout"></div></div>
      <div class="dt-guide-spot" aria-hidden="true"></div>
      <section class="dt-guide-card" aria-labelledby="dt-guide-title">
        <div class="dt-guide-icon" aria-hidden="true"></div>
        <div class="dt-guide-progress"></div>
        <div aria-live="polite" aria-atomic="true">
          <h2 id="dt-guide-title"></h2>
          <p class="dt-guide-copy"></p>
        </div>
        <div class="dt-guide-actions">
          <button type="button" data-guide="skip">跳过</button>
          <button type="button" data-guide="back">上一步</button>
          <button type="button" data-guide="next">下一步</button>
        </div>
      </section>`;
    const style = document.createElement('style');
    style.textContent = `
      #douyin-touch-guide { position: fixed; inset: 0; z-index: 2147483646; pointer-events: none; overflow: hidden; }
      #douyin-touch-guide [hidden] { display: none !important; }
      .dt-guide-shade { position: absolute; inset: 0; }
      .dt-guide-cutout { position: absolute; border-radius: 12px; box-shadow: 0 0 0 150vmax rgba(4, 5, 10, .74); }
      .dt-guide-shade[data-no-spot] { background: rgba(4, 5, 10, .74); }
      .dt-guide-spot {
        position: absolute; box-sizing: border-box; border: 2px dashed rgba(255, 255, 255, .94);
        border-radius: 12px;
      }
      .dt-guide-card {
        position: absolute; box-sizing: border-box; width: min(400px, calc(100% - 24px)); max-height: calc(100% - 24px);
        overflow: auto; padding: 8px 14px; color: #fff; text-align: center;
        background: radial-gradient(ellipse, rgba(5, 6, 11, .83) 32%, transparent 73%);
        font: 15px/1.45 system-ui, sans-serif; text-shadow: 0 1px 6px #000, 0 1px 14px #000;
      }
      .dt-guide-icon {
        display: grid; place-items: center; width: 58px; height: 58px; margin: 0 auto 7px; box-sizing: border-box;
        border-radius: 18px; border: 1px solid rgba(255, 255, 255, .48); background: rgba(22, 22, 32, .78);
        font: 700 36px/1 system-ui, sans-serif; color: #fff;
      }
      .dt-guide-icon[data-step="0"]::before {
        content: ''; width: 28px; height: 20px; border: 2px solid currentColor; border-radius: 5px;
        background: linear-gradient(to right, transparent 7px, currentColor 7px 9px, transparent 9px);
      }
      .dt-guide-icon[data-step="4"]::before {
        content: ''; width: 35px; height: 15px;
        background: radial-gradient(circle, #fff 0 4px, transparent 5px),
          linear-gradient(to right, #ff3c63 50%, #92929c 50%) center / 100% 3px no-repeat;
      }
      .dt-guide-card h2 { margin: 3px 0 6px; color: inherit; font: 750 22px/1.25 system-ui, sans-serif; }
      .dt-guide-progress, .dt-guide-copy { color: #dedfe7; }
      .dt-guide-progress { font-size: 12px; }
      .dt-guide-copy { margin: 0; }
      .dt-guide-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin-top: 12px; }
      .dt-guide-actions button {
        min-height: 40px; padding: 0 13px; border: 0; border-radius: 12px; touch-action: manipulation; pointer-events: auto;
        color: #fff; background: #292a34; font: 600 14px system-ui, sans-serif; cursor: pointer;
      }
      .dt-guide-actions button[data-guide="next"] { background: #d91d48; }
      .dt-guide-actions button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
      @media (max-height: 560px) {
        .dt-guide-card { width: min(350px, calc(100% - 24px)); font-size: 14px; }
        .dt-guide-icon { width: 42px; height: 42px; margin-bottom: 4px; border-radius: 12px; font-size: 26px; }
        .dt-guide-card h2 { font-size: 18px; }
        .dt-guide-actions { margin-top: 7px; }
      }
      @media (max-height: 330px) {
        .dt-guide-card { pointer-events: auto; }
        .dt-guide-icon { display: none; }
      }
    `;
    const shade = overlay.querySelector('.dt-guide-shade');
    const cutout = shade.firstElementChild;
    const spot = overlay.querySelector('.dt-guide-spot');
    const card = overlay.querySelector('.dt-guide-card');
    const icon = card.querySelector('.dt-guide-icon');
    const progressText = card.querySelector('.dt-guide-progress');
    const title = card.querySelector('h2');
    const copy = card.querySelector('p');
    const back = card.querySelector('[data-guide="back"]');
    const next = card.querySelector('[data-guide="next"]');
    const controller = new AbortController();
    const options = { passive: true, signal: controller.signal };
    let pendingFrame = 0;
    let step = 0;
    let sawExpanded = false;
    let sawComments = false;
    let initialVideo = null;
    let sawFullscreenControls = false;
    let rendered = '';
    let measuredPlayer = null;
    let startDelay = 0;
    let readyToStart = false;

    const steps = [
      { title: '展开与收起导航', icon: '', detail: '点左上角虚线框里的按钮，展开导航。' },
      { title: '左滑打开评论', icon: '←', detail: '在视频画面上向左滑，打开评论区。' },
      { title: '右滑关闭评论', icon: '→', detail: '在评论列表或视频画面上向右滑，收起评论区。' },
      { title: '上下滑切换视频', icon: '↕', detail: '上滑看下一条，下滑回到上一条。普通视频两侧长按可临时开启 2 倍速。' },
      { title: '拖动进度条', icon: '', detail: '按住底部虚线框里的进度条左右拖动，松手跳到对应时间。向上滑可取消。' },
      { title: '全屏自动隐藏底栏', icon: '⛶', detail: '点全屏按钮。全屏空闲 3 秒后，进度条、底部信息和右侧按钮会自动隐藏。轻触画面可再次显示。' },
    ];

    function rect(element, includeHidden = false) {
      if (!element || (!includeHidden && getComputedStyle(element).visibility !== 'visible')) return null;
      const bounds = element.getBoundingClientRect();
      const left = Math.max(0, bounds.left);
      const top = Math.max(0, bounds.top);
      const width = Math.min(innerWidth, bounds.right) - left;
      const height = Math.min(innerHeight, bounds.bottom) - top;
      return width > 2 && height > 2 ? { left, top, width, height } : null;
    }

    function swipeArea(area) {
      return area && { left: area.left + area.width * .12, top: area.top + area.height * .22,
        width: area.width * .76, height: area.height * .48 };
    }

    function place(area, frame) {
      const width = card.offsetWidth;
      const height = card.offsetHeight;
      const clamp = (value, max) => Math.max(12, Math.min(max - 12, value));
      let left = clamp(frame.left + (frame.width - width) / 2, innerWidth - width);
      let top = clamp(frame.top + (frame.height - height) / 2, innerHeight - height);
      const rightInset = innerWidth - frame.left - frame.width;
      const bottomInset = innerHeight - frame.top - frame.height;
      shade.style.clipPath = `inset(${frame.top}px ${rightInset}px ${bottomInset}px ${frame.left}px round 12px)`;
      if (area) {
        const { left: x, top: y, width: w, height: h } = area;
        const centerX = clamp(x + (w - width) / 2, innerWidth - width);
        const centerY = clamp(y + (h - height) / 2, innerHeight - height);
        const candidates = [[left, top], [centerX, y + h + 12], [centerX, y - height - 12],
          [x + w + 12, centerY], [x - width - 12, centerY]];
        const unobstructed = candidates.find(([cx, cy]) => cx >= 12 && cy >= 12
          && cx + width <= innerWidth - 12 && cy + height <= innerHeight - 12
          && (cx + width + 8 <= x || cx >= x + w + 8 || cy + height + 8 <= y || cy >= y + h + 8));
        if (unobstructed) {
          [left, top] = unobstructed;
        } else {
          left = centerX;
          const putBelow = y + h / 2 < innerHeight / 2;
          top = putBelow ? innerHeight - height - 12 : 12;
          const start = putBelow ? y : Math.max(y, top + height + 8);
          const end = putBelow ? Math.min(y + h, top - 8) : y + h;
          area = end > start + 2 ? { ...area, top: start, height: end - start } : null;
        }
      }
      spot.hidden = !area;
      cutout.hidden = !area;
      shade.toggleAttribute('data-no-spot', !area);
      if (area) {
        const position = { left: area.left + 'px', top: area.top + 'px', width: area.width + 'px', height: area.height + 'px' };
        Object.assign(spot.style, position);
        Object.assign(cutout.style, position);
      }
      card.style.left = clamp(left, innerWidth - width) + 'px';
      card.style.top = clamp(top, innerHeight - height) + 'px';
    }

    function stop() {
      controller.abort();
      observer.disconnect();
      resizeObserver.disconnect();
      cancelAnimationFrame(pendingFrame);
      clearTimeout(startDelay);
      overlay.remove();
      style.remove();
      try { localStorage.setItem(storageKey, 'seen'); } catch {}
    }

    function move(delta) {
      if (step + delta >= steps.length) {
        stop();
        return;
      }
      step = Math.max(0, step + delta);
      sawExpanded = sawComments = sawFullscreenControls = false;
      initialVideo = null;
      schedule();
    }

    function refresh() {
      pendingFrame = 0;
      const feed = document.getElementById('slidelist');
      const sidebar = document.getElementById('douyin-touch-sidebar-toggle');
      const siteGuide = document.querySelector(SITE_GUIDE);
      const login = document.querySelector('#douyin_login_landing_flat_container, .trust-login-dialog-button-cancel');
      if (!isRecommendPage() || !feed || !sidebar || rect(siteGuide) || rect(login)) {
        overlay.hidden = true;
        return;
      }
      const active = feed.querySelector(ACTIVE_VIDEO);
      const player = active?.querySelector('.xgplayer');
      const video = player?.querySelector('video');
      if (!readyToStart) {
        const media = video || feed.querySelector(`${LIVE} video`);
        if (!startDelay && media?.readyState >= 2) {
          startDelay = setTimeout(() => { readyToStart = true; schedule(); }, 350);
        }
        return;
      }
      const measured = player || feed;
      if (measured !== measuredPlayer) {
        resizeObserver.disconnect();
        resizeObserver.observe(measured);
        measuredPlayer = measured;
      }
      const panel = active?.querySelector(COMMENT_PANEL);
      const comments = Boolean(rect(panel) && panel.querySelector('#semiTabcomment[aria-selected="true"]'));
      const fullscreen = isFeedFullscreen(feed);
      const frame = rect(player) || rect(feed);
      if (!frame) {
        overlay.hidden = true;
        return;
      }
      const stage = swipeArea(rect(video) || rect(feed));
      const rail = rect(player?.querySelector(PROGRESS), true);
      let area;
      let detail = steps[step].detail;
      if (step === 0) {
        area = fullscreen ? null : rect(sidebar);
        const expanded = sidebar.getAttribute('aria-expanded') === 'true';
        if (expanded) {
          sawExpanded = true;
          detail = '导航已展开。再点一次虚线框里的按钮收起。';
        } else if (sawExpanded) return move(1);
        if (fullscreen) detail = '退出全屏后，点左上角的按钮展开或收起导航。';
      } else if (step === 1) {
        if (comments) return move(1);
        area = stage;
        if (!active?.querySelector(COMMENT_BUTTON)) detail = '先滑到一条带评论按钮的视频，再在画面上向左滑。';
      } else if (step === 2) {
        if (comments) sawComments = true;
        else if (sawComments) return move(1);
        area = comments ? swipeArea(rect(panel.querySelector(COMMENT_LIST)) || rect(panel)) : stage;
        if (!comments) detail = '先左滑打开评论，再在评论列表或视频画面上右滑关闭。';
      } else if (step === 3) {
        const key = active?.getAttribute('data-e2e-vid') || active
          || [...feed.querySelectorAll(SLIDE)].find(el => {
            const r = el.getBoundingClientRect();
            return r.top <= innerHeight / 2 && r.bottom > innerHeight / 2;
          });
        if (key && initialVideo && key !== initialVideo) return move(1);
        initialVideo = key || initialVideo;
        area = stage;
      } else if (step === 4) {
        if (rail && Number.isFinite(video?.duration) && video.duration > 0) {
          area = { ...rail, top: Math.max(0, rail.top - 7), height: rail.height + 14 };
        } else {
          area = stage;
          detail = '先滑到一条可拖动进度的普通视频，再沿底部的进度条左右拖动。';
        }
      } else if (fullscreen && player) {
        area = rail;
        if (!player.hasAttribute(HIDE_CONTROLS)) {
          sawFullscreenControls = true;
          detail = '试着停 3 秒，底栏和右侧按钮会自动隐藏。之后轻触画面可再次显示。';
        } else if (sawFullscreenControls) return stop();
        else detail = '轻触画面唤醒底栏，再停 3 秒观察自动隐藏。';
      } else {
        area = [...player?.querySelectorAll('.xgplayer-fullscreen, .xgplayer-page-full-screen') || []]
          .map(button => rect(button, true)).find(Boolean);
        if (!area) detail = '先滑到普通视频再点全屏。全屏空闲 3 秒后，底栏和右侧按钮会自动隐藏。';
      }

      const host = document.fullscreenElement || document.body;
      if (!host || !document.head) return;
      if (!style.isConnected) document.head.append(style);
      if (overlay.parentNode !== host) host.append(overlay);
      overlay.hidden = false;
      const content = step + ':' + detail;
      if (rendered !== content) {
        rendered = content;
        progressText.textContent = '触控引导 ' + (step + 1) + ' / ' + steps.length;
        icon.dataset.step = step;
        icon.textContent = steps[step].icon;
        title.textContent = steps[step].title;
        copy.textContent = detail;
        back.hidden = step === 0;
        next.textContent = step === steps.length - 1 ? '完成' : '下一步';
      }
      place(area, frame);
    }

    function schedule() {
      if (!pendingFrame && !controller.signal.aborted) pendingFrame = requestAnimationFrame(refresh);
    }

    back.addEventListener('click', () => move(-1));
    next.addEventListener('click', () => move(1));
    card.querySelector('[data-guide="skip"]').addEventListener('click', stop);
    const observer = new MutationObserver(records => {
      if (records.some(record => !overlay.contains(record.target))) schedule();
    });
    const resizeObserver = new ResizeObserver(schedule);
    observer.observe(document, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'aria-expanded', 'aria-selected', 'class', 'data-e2e', 'data-e2e-vid', HIDE_CONTROLS] });
    window.addEventListener('resize', schedule, options);
    for (const event of ['loadeddata', 'durationchange']) {
      window.addEventListener(event, schedule, { ...options, capture: true });
    }
    window.addEventListener('scroll', schedule, { ...options, capture: true });
    window.addEventListener('transitionend', schedule, { ...options, capture: true });
    document.addEventListener('fullscreenchange', schedule, options);
    window.navigation?.addEventListener('navigatesuccess', schedule, options);
    schedule();
    return { seeked: () => { if (step === 4 && overlay.isConnected && !overlay.hidden) move(1); } };
  }

  const touchGuide = installTouchGuide();

  window.addEventListener('touchstart', (event) => {
    if (seeking || seekTouchId !== null) {
      if (seekTouchId === null) seekTouchId = event.changedTouches[0]?.identifier ?? null;
      consume(event);
      return;
    }
    if (event.touches.length > 1 && gesture) {
      stopSpeed(gesture);
      settleOffset(gesture);
      gesture.preview = null;
      gesture.offset = 0;
      gesture.multitouch = true;
      return;
    }
    cancelGesture();
    if (!isRecommendPage() || event.touches.length !== event.changedTouches.length) return;

    const target = event.target;
    if (!(target instanceof Element)) return;
    const fromPanel = Boolean(target.closest(COMMENT_PANEL));
    const fromSpeedButton = !fromPanel && Boolean(target.closest(SPEED_BUTTONS));
    const inCommentList = fromPanel && target.closest(COMMENT_LIST);
    if (target.closest(inCommentList || fromSpeedButton ? EDITABLE : CONTROLS)) return;
    if (!fromPanel && target.closest(COMMENT_AREA)) return;
    const root = target.closest('#slidelist');
    const fullscreen = isFeedFullscreen(root);
    const card = target.closest(SLIDE) || (fullscreen ? root.querySelector(ACTIVE_VIDEO)?.closest(SLIDE) : null);
    const list = card?.closest(LIST);
    const track = card?.parentElement;
    if (!list || list === track || (!fullscreen && list.getAttribute('data-active') === 'false')) return;
    if (track === waitingTrack || track.getAnimations().some((animation) =>
      animation.id === MOTION_ID || animation.transitionProperty === 'transform')) return;

    const touch = event.touches[0];
    const height = card.getBoundingClientRect().height;
    if (!height) return;
    const slides = [...track.children].filter((child) => child.matches(SLIDE));
    const index = slides.indexOf(card);
    const activeVideo = card.querySelector(ACTIVE_VIDEO);
    const swipe = {
      card, list, root, fullscreen, track, height, hasNext: index + 1 < slides.length, hasPrevious: index > 0,
      nativeTransform: track.style.transform, id: touch.identifier, x: touch.clientX, y: touch.clientY,
      nativeY: transformY(getComputedStyle(track).transform),
      started: performance.now(), offset: 0, axis: null, multitouch: event.touches.length > 1,
      fromPanel, fromSpeedButton, activeVideo, hasCommentButton: Boolean(activeVideo?.querySelector(COMMENT_BUTTON)),
    };
    gesture = swipe;
    if (swipe.multitouch || fromPanel) return;
    if (!fromSpeedButton) event.stopPropagation();
    swipe.speedVideo = getSpeedVideo(card, swipe.x, swipe.y, fromSpeedButton);
    if (swipe.speedVideo) swipe.speedTimer = setTimeout(() => startSpeed(swipe), HOLD_MS);
  }, { capture: true, passive: false });

  window.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch' && gesture && !gesture.fromPanel && !gesture.fromSpeedButton
      && !gesture.multitouch) event.stopPropagation();
  }, { capture: true, passive: true });

  window.addEventListener('touchmove', (event) => {
    if (isSeekTouch(event)) return;
    const swipe = gesture;
    if (!swipe) return;
    if (swipe.multitouch) {
      event.stopPropagation();
      return;
    }
    if (swipe.releaseSpeed) {
      consume(event);
      return;
    }
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.identifier !== swipe.id || nativeAlreadySwitched(swipe)) {
      cancelGesture();
      return;
    }

    const dx = touch.clientX - swipe.x;
    const dy = touch.clientY - swipe.y;
    if (Math.hypot(dx, dy) >= DRAG_START) clearTimeout(swipe.speedTimer);
    if (swipe.fromSpeedButton) return;
    const axis = swipe.axis || getDragAxis(dx, dy);
    if (swipe.fromPanel && (!axis || axis === 'vertical')) {
      swipe.axis = axis;
      // 评论滚动交给浏览器，避免外层推荐流接管纵向手势。
      event.stopPropagation();
      return;
    }
    if (!axis) {
      event.stopPropagation();
      return;
    }
    if (!allowsAxis(swipe, axis, dx)) {
      cancelGesture();
      return;
    }
    swipe.axis = axis;
    consume(event);
    if (axis === 'vertical') followFinger(swipe, dy);
  }, { capture: true, passive: false });

  window.addEventListener('touchend', (event) => {
    if (isSeekTouch(event, true)) return;
    const swipe = gesture;
    if (!swipe) return;
    if (swipe.multitouch) {
      if (!event.touches.length) gesture = null;
      event.stopPropagation();
      return;
    }
    gesture = null;
    if (stopSpeed(swipe)) {
      consume(event);
      return;
    }
    if (swipe.fromSpeedButton) return;

    const touch = [...event.changedTouches].find((point) => point.identifier === swipe.id);
    if (!touch || event.touches.length) {
      returnToOrigin(swipe);
      return;
    }
    const dx = touch.clientX - swipe.x;
    const dy = touch.clientY - swipe.y;
    const axis = swipe.axis || getDragAxis(dx, dy);
    if (swipe.fromPanel && axis === 'vertical') {
      event.stopPropagation();
      return;
    }
    if (!axis || !allowsAxis(swipe, axis, dx)) return;
    const horizontal = axis === 'horizontal';
    const distance = Math.abs(horizontal ? dx : dy);
    const crossDistance = Math.abs(horizontal ? dy : dx);
    const threshold = horizontal ? 64 : VERTICAL_SWIPE_PX;
    const flick = distance >= 42 && performance.now() - swipe.started <= 200;
    const shouldSwitch = (distance >= threshold || flick) && distance >= crossDistance * AXIS_RATIO;
    if (!swipe.axis && !shouldSwitch) return;
    consume(event);

    const canSwitch = shouldSwitch && isRecommendPage() && swipe.card.isConnected
      && !nativeAlreadySwitched(swipe);
    if (horizontal) {
      if (canSwitch) {
        fullscreenControls.reveal();
        setComments(swipe.activeVideo, dx < 0);
      }
      return;
    }
    const action = canSwitch ? getSwitchAction(swipe, dy < 0) : null;
    if (action) fullscreenControls.reveal();
    finishSwipe(swipe, action);
  }, { capture: true, passive: false });

  window.addEventListener('contextmenu', (event) => {
    if (gesture?.releaseSpeed && gesture.card.contains(event.target)) consume(event);
  }, { capture: true });
  window.addEventListener('touchcancel', (event) => {
    if (isSeekTouch(event, true)) cancelScrub();
    else cancelGesture();
  }, { capture: true, passive: false });
  window.addEventListener('blur', cancelGesture);
  window.addEventListener('pagehide', cancelGesture);
})();
