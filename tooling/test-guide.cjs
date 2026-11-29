const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { userscript } = require('./paths.cjs');

const url = 'https://www.douyin.com/?recommend=1';
const labels = ['展开与收起导航', '左滑打开评论', '右滑关闭评论', '上下滑切换视频', '拖动进度条', '全屏自动隐藏底栏'];
const active = '[data-e2e="feed-active-video"]';
const idle = 'data-douyin-touch-controls-idle';

const slide = id => `<article data-e2e="feed-item">
  <div class="basePlayerContainer" data-e2e="${id === 1 ? 'feed-active-video' : 'feed-video'}" data-e2e-vid="${id}">
    <div class="xgplayer">
      <xg-video-container><video></video></xg-video-container>
      <xg-controls><xg-progress><xg-outer class="xgplayer-progress-outer"></xg-outer></xg-progress>
        <button class="xgplayer-fullscreen">全屏</button>
      </xg-controls>
    </div>
    <div class="player-position-box-bottom">视频介绍</div>
    <div class="positionBox immersive-player-switch-on-hide-interaction-area">
      <div data-e2e="feed-comment-icon">评论</div>
    </div>
    <aside id="relatedVideoCard" hidden><div class="semi-tabs"><button role="tab" id="semiTabcomment" aria-selected="true">评论</button></div>
      <div><svg width="16" height="16"></svg></div>
      <div class="comment-mainContent">评论列表</div>
    </aside>
  </div>
</article>`;

const markup = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body{margin:0;background:#121215;color:white}
  #layout{display:flex}#douyin-navigation{flex:0 0 84px}#douyin-right-container{flex:1;min-width:0}
  #slidelist{position:relative;overflow:hidden}.isCssFullScreen{position:fixed!important;inset:0}
  article,[data-e2e="slideList"]{height:100vh}article{position:relative}
  .xgplayer{position:relative;height:100vh;background:#2b3149}
  xg-video-container{position:absolute;inset:0 0 48px}video{display:block;width:100%;height:100%}
  .player-position-box-bottom{position:absolute;left:14px;bottom:57px}
  [data-e2e="feed-comment-icon"]{position:absolute;right:14px;top:48%}
  [data-e2e="video-switch-next-arrow"],[data-e2e="video-switch-prev-arrow"]{position:absolute;right:5px;z-index:2}
  [data-e2e="video-switch-next-arrow"]{top:15%}
  [data-e2e="video-switch-prev-arrow"]{top:20%}
  #relatedVideoCard{position:absolute;right:12px;top:12%;width:min(240px,45%);height:72%;background:#20222d}
  .comment-mainContent{height:82%;overflow:auto}
  xg-controls{position:absolute;bottom:0;left:0;right:0;height:48px}
  xg-progress,xg-outer{display:block;height:12px;background:#999}
  .xgplayer-fullscreen{position:absolute;right:14px;bottom:4px}
  [data-e2e="recommend-guide-mask"]{position:fixed;inset:0;background:#16161e99;z-index:1000}
</style>
<div id="layout"><nav id="douyin-navigation">推荐</nav><main id="douyin-right-container">
  <div id="slidelist"><div data-e2e="slideList" data-active="true">
    <div id="track" style="transform:translate3d(0px,0px,0px)">${slide(1)}${slide(2)}</div>
    <button data-e2e="video-switch-next-arrow">下一条视频</button>
    <button data-e2e="video-switch-prev-arrow">上一条视频</button>
  </div><div id="douyin-web-recommend-guide-mask" data-e2e="recommend-guide-mask"><button id="native">我知道了</button></div></div>
</main></div>
<script>
  const feed = document.querySelector('#slidelist');
  document.querySelector('#native').onclick = event => { event.target.parentNode.hidden = true; };
  for (const media of feed.querySelectorAll('video')) {
    Object.defineProperty(media, 'readyState', { value: 4 });
    Object.defineProperty(media, 'duration', { value: 120 });
    media.onclick = () => { media.dataset.paused = 'true'; };
  }
  for (const article of feed.querySelectorAll('article')) {
    const comments = article.querySelector('#relatedVideoCard');
    article.querySelector('[data-e2e="feed-comment-icon"]').onclick = () => { comments.hidden = !comments.hidden; };
    article.querySelector('svg').onclick = () => { comments.hidden = true; };
    article.querySelector('.xgplayer-fullscreen').onclick = () => feed.classList.add('isCssFullScreen');
  }
  function switchTo(id) {
    feed.querySelector('[data-e2e="feed-active-video"]').dataset.e2e = 'feed-video';
    feed.querySelector('[data-e2e-vid="' + id + '"]').dataset.e2e = 'feed-active-video';
    document.querySelector('#track').style.transform = 'translate3d(0px,' + -innerHeight * (id - 1) + 'px,0px)';
  }
  feed.querySelector('[data-e2e="video-switch-next-arrow"]').onclick = () => switchTo(2);
  feed.querySelector('[data-e2e="video-switch-prev-arrow"]').onclick = () => switchTo(1);
</script>`;

async function main() {
  const browser = await chromium.launch({ channel:'chrome', headless:true });
  try {
    const context = await browser.newContext({ hasTouch:true, viewport:{width:1040,height:670} });
    await context.addInitScript({path:userscript});
    await context.route(url, route => route.fulfill({ contentType:'text/html', body:markup }));
    const page = await context.newPage();
    await page.goto(url);
    const cdp = await context.newCDPSession(page);
    const guide = page.locator('#douyin-touch-guide');
    const spot = guide.locator('.dt-guide-spot');
    const card = guide.locator('.dt-guide-card');
    async function step(index) {
      await guide.getByRole('heading', { name:labels[index], exact:true }).waitFor({ timeout:5000 });
      const [a,b] = await Promise.all([spot.boundingBox(), card.boundingBox()]);
      assert.ok(a && b);
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
      assert.equal(await spot.evaluate(el => getComputedStyle(el).borderTopStyle), 'dashed');
      assert.equal(await guide.locator('.dt-guide-icon').getAttribute('data-step'),String(index));
      assert.match(await guide.locator('.dt-guide-shade').evaluate(el => getComputedStyle(el).clipPath), /^inset\(/);
    }
    async function drag(dx,dy) {
      const r = await spot.boundingBox();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', {type,touchPoints});
      await send('touchStart', [{ x,y,id:1 }]);
      await send('touchMove', [{ x:x + dx,y:y + dy,id:1 }]);
      await send('touchEnd', []);
    }

    assert.equal(await guide.isVisible(), false);
    await page.locator('#native').click();
    await step(0);
    const sidebar = page.locator('#douyin-touch-sidebar-toggle');
    await sidebar.tap();
    await guide.getByText(/导航已展开/).waitFor();
    await sidebar.tap();
    await step(1);
    await drag(-130,0);
    await step(2);
    await drag(110,0);
    await step(3);
    await drag(0,-150);
    await step(4);
    await drag(155,0);
    await step(5);
    await page.locator('[data-e2e="feed-active-video"] .xgplayer-fullscreen').click();
    await guide.getByText(/停 3 秒/).waitFor({timeout:5000});
    await guide.waitFor({state:'detached',timeout:6000});
    assert.equal(await page.evaluate(() => localStorage.getItem('douyin-touch-guide-v1')), 'seen');

    const player = page.locator(`${active} .xgplayer`);
    const video = player.locator('video');
    const panels = page.locator(`${active} :is(xg-controls, .player-position-box-bottom, [data-e2e="feed-comment-icon"])`);
    async function checkPanels(hidden) {
      assert.equal(await player.getAttribute(idle) !== null, hidden);
      assert.deepEqual(await panels.evaluateAll(elements => elements.map(el => getComputedStyle(el).visibility)),
        Array(3).fill(hidden ? 'hidden' : 'visible'));
    }
    const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', {type,touchPoints});
    const bounds = await video.boundingBox();
    const y = Math.round(bounds.y + bounds.height * .45);
    for (const edge of [.13, .87]) {
      const x = Math.round(bounds.x + bounds.width * edge);
      await send('touchStart', [{x,y,id:1}]);
      await checkPanels(true);
      await page.waitForFunction(selector => document.querySelector(`${selector} video`).playbackRate === 2, active);
      await send('touchMove', [{x:x + 4,y:y + 2,id:1}]);
      await page.mouse.move(x + 5,y + 3);
      await checkPanels(true);
      await send('touchEnd', []);
      await checkPanels(true);
      assert.equal(await video.evaluate(el => el.playbackRate),1);
      assert.equal(await video.getAttribute('data-paused'),null);
    }

    await page.touchscreen.tap(Math.round(bounds.x + bounds.width * .5),y);
    assert.equal(await video.getAttribute('data-paused'),'true');
    await checkPanels(false);
    await page.locator(`${active} [${idle}]`).waitFor({timeout:4500});
    const x = Math.round(bounds.x + bounds.width * .5);
    const rail = await player.locator('xg-progress').boundingBox();
    const railY = Math.round(rail.y + rail.height * .5);
    await send('touchStart', [{x,y:railY,id:1}]);
    await checkPanels(true);
    await send('touchMove', [{x:x + 145,y:railY,id:1}]);
    await player.locator('.douyin-touch-scrub-preview').waitFor();
    await checkPanels(false);
    await send('touchEnd', []);
    await page.locator(`${active} [${idle}]`).waitFor({timeout:4500});
    await send('touchStart', [{x,y,id:1}]);
    await send('touchMove', [{x,y:y + 150,id:1}]);
    await send('touchEnd', []);
    assert.equal(await page.locator(active).getAttribute('data-e2e-vid'),'1');
    await checkPanels(false);

    await page.reload();
    await page.locator('#native').click();
    assert.equal(await guide.count(),0);
    await page.evaluate(() => localStorage.removeItem('douyin-touch-guide-v1'));
    await page.setViewportSize({width:470,height:430});
    await page.reload();
    await page.locator('#native').click();
    await step(0);
    await guide.getByRole('button',{name:'下一步'}).click();
    await step(1);
    await guide.getByRole('button',{name:'跳过'}).click();
    await guide.waitFor({state:'detached'});
    console.log('六步引导、窄屏布局、完成状态、全屏长按保持隐藏及点按、切换和拖动唤醒均通过');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode=1; });
