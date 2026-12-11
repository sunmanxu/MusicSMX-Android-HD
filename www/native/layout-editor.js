/* ============================================================================
   layout-editor.js —— 沉浸态左列的「可视化布局调整」

   用户要「直观地控制每个按钮元素的位置」：按住哪个就拖哪个，拖着实时跟着走，
   松手当场生效，退出 App 也还在。

   实现上不动 DOM、不动现有的 flex / absolute 布局结构，只给每个可调元素多挂
   一条 transform: translate(var(--lay-xxx-dx), var(--lay-xxx-dy))。
   拖动只改这两个 CSS 变量，所以不触发重排 —— 封面尺寸、歌词滚动位置、
   #pf-immo-ctl 里随机键的锚点都不会被搞乱。

   入口：沉浸态里长按封面 0.7 秒（移动超过 12px 视为滑动，不触发）。
   编辑态底部浮一条工具栏：重置 / 完成。拖动时顶部显示当前 dx / dy，
   屏幕中线会亮起来并吸附（±8px）。

   数据存 localStorage，key = smx.immoLayout.v1。
   ============================================================================ */
(function () {
  'use strict';

  var STORE_KEY = 'smx.immoLayout.v1';

  // 可调单元。key 对应 CSS 里的 --lay-<key>-dx / -dy
  var ITEMS = [
    { key: 'cover', label: '封面',     sel: '#player-full .pf-cover-wrap' },
    { key: 'meta',  label: '歌名',     sel: '#player-full .pf-meta' },
    { key: 'seek',  label: '进度条',   sel: '#pf-immo-seek' },
    { key: 'ctl',   label: '播放键',   sel: '#pf-immo-ctl' },
    { key: 'foot',  label: '收藏音量', sel: '#pf-immo-foot' }
  ];

  var layout = {};     // { key: { dx, dy } }
  var editing = false;
  var toolbar = null;
  var readout = null;
  var guideV = null;

  function pf() { return document.getElementById('player-full'); }
  function say(msg) { try { if (typeof toast === 'function') toast(msg); } catch (e) {} }

  /* ---------------- 存储与变量 ---------------- */

  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      layout = raw ? (JSON.parse(raw) || {}) : {};
    } catch (e) { layout = {}; }
    applyAll();
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(layout)); } catch (e) {}
  }

  function setVar(key, dx, dy) {
    var root = pf();
    if (!root) return;
    root.style.setProperty('--lay-' + key + '-dx', (dx || 0) + 'px');
    root.style.setProperty('--lay-' + key + '-dy', (dy || 0) + 'px');
  }

  function applyAll() {
    ITEMS.forEach(function (it) {
      var v = layout[it.key] || { dx: 0, dy: 0 };
      setVar(it.key, v.dx || 0, v.dy || 0);
    });
  }

  function apply(key, dx, dy) {
    layout[key] = { dx: Math.round(dx), dy: Math.round(dy) };
    setVar(key, layout[key].dx, layout[key].dy);
  }

  /* ---------------- 编辑态 UI ---------------- */

  function ensureUI() {
    if (toolbar) return;
    var root = pf() || document.body;

    toolbar = document.createElement('div');
    toolbar.id = 'lay-toolbar';
    toolbar.innerHTML =
      '<span class="lay-tip">拖动元素调整位置</span>' +
      '<button class="lay-btn" data-act="reset" type="button">重置</button>' +
      '<button class="lay-btn lay-btn-primary" data-act="done" type="button">完成</button>';
    root.appendChild(toolbar);

    readout = document.createElement('div');
    readout.id = 'lay-readout';
    root.appendChild(readout);

    guideV = document.createElement('div');
    guideV.id = 'lay-guide-v';
    root.appendChild(guideV);

    toolbar.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      e.stopPropagation();
      var act = b.getAttribute('data-act');
      if (act === 'done') {
        exitEdit();
      } else if (act === 'reset') {
        layout = {};
        applyAll();
        save();
        say('位置已重置');
      }
    });
    ['pointerdown', 'mousedown', 'touchstart'].forEach(function (ev) {
      toolbar.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true });
    });
  }

  function showReadout(it, v) {
    if (!readout) return;
    readout.textContent = it.label + '   x ' + v.dx + '   y ' + v.dy;
    readout.classList.add('on');
  }

  function hideReadout() { if (readout) readout.classList.remove('on'); }
  function showGuide(on) { if (guideV) guideV.classList.toggle('on', !!on); }

  /* ---------------- 拖动 ---------------- */

  function bindItem(it) {
    var el = document.querySelector(it.sel);
    if (!el || el.__layBound) return;
    el.__layBound = true;
    el.classList.add('lay-target');

    el.addEventListener('pointerdown', function (e) {
      if (!editing) return;
      if (typeof e.button === 'number' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      var rect = el.getBoundingClientRect();
      var cur = layout[it.key] || { dx: 0, dy: 0 };
      // rect 已经含了当前偏移，减掉才是「没偏移时的中心」，
      // 吸附要拿这个基准算，否则拖第二次会越吸越歪
      var baseCx = rect.left + rect.width / 2 - (cur.dx || 0);
      var baseCy = rect.top + rect.height / 2 - (cur.dy || 0);
      var baseL = baseCx - rect.width / 2;
      var baseT = baseCy - rect.height / 2;
      var startX = e.clientX, startY = e.clientY;
      var vw = window.innerWidth, vh = window.innerHeight;
      // 别让元素被拖出屏幕再也抓不回来
      var minDx = 8 - baseL;
      var maxDx = vw - 8 - (baseL + rect.width);
      var minDy = 8 - baseT;
      var maxDy = vh - 8 - (baseT + rect.height);

      el.classList.add('lay-dragging');
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
      showGuide(true);

      function onMove(ev) {
        var dx = (cur.dx || 0) + (ev.clientX - startX);
        var dy = (cur.dy || 0) + (ev.clientY - startY);
        if (maxDx >= minDx) dx = Math.min(maxDx, Math.max(minDx, dx));
        if (maxDy >= minDy) dy = Math.min(maxDy, Math.max(minDy, dy));
        // 水平中线吸附
        if (Math.abs(baseCx + dx - vw / 2) <= 8) {
          dx = vw / 2 - baseCx;
          if (guideV) guideV.classList.add('snap');
        } else if (guideV) {
          guideV.classList.remove('snap');
        }
        apply(it.key, dx, dy);
        showReadout(it, layout[it.key]);
      }

      function onUp() {
        el.classList.remove('lay-dragging');
        if (guideV) guideV.classList.remove('snap');
        showGuide(false);
        hideReadout();
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
        save();
      }

      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
    }, { passive: false });

    // 编辑态里别让这几个元素把点击冒到 #player-full（那是「退出沉浸」）
    ['click', 'mousedown', 'touchstart'].forEach(function (ev) {
      el.addEventListener(ev, function (e) {
        if (editing) { e.stopPropagation(); }
      }, { passive: true });
    });
  }

  /* ---------------- 进出编辑态 ---------------- */

  function enterEdit() {
    var root = pf();
    if (editing || !root) return;
    if (!root.classList.contains('pf-immo')) return;   // 只在沉浸态开
    editing = true;
    ensureUI();
    root.classList.add('lay-editing');
    ITEMS.forEach(bindItem);
    say('布局调整：拖动元素，完成后点「完成」');
  }

  function exitEdit() {
    var root = pf();
    if (!editing) return;
    editing = false;
    if (root) root.classList.remove('lay-editing');
    if (guideV) guideV.classList.remove('snap');
    showGuide(false);
    hideReadout();
    save();
    say('位置已保存');
  }

  /* ---------------- 入口：长按封面 / 双击封面 ---------------- */

  function bindEntry() {
    var cover = document.querySelector('#player-full .pf-cover-wrap');
    if (!cover || cover.__layEntry) return;
    cover.__layEntry = true;

    var timer = null, sx = 0, sy = 0, lastTap = 0;

    function cancel() { clearTimeout(timer); timer = null; }

    // 长按 500ms 左右 WebView 会弹原生上下文菜单 / 起文本选择，紧接着发 pointercancel
    // 把我们的长按计时打断。这两个都要按死。
    cover.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    cover.addEventListener('pointerdown', function (e) {
      if (editing) return;
      sx = e.clientX; sy = e.clientY;
      cancel();
      timer = setTimeout(function () { timer = null; enterEdit(); }, 600);
    });

    cover.addEventListener('pointermove', function (e) {
      if (!timer) return;
      if (Math.abs(e.clientX - sx) > 12 || Math.abs(e.clientY - sy) > 12) cancel();
    });

    ['pointerup', 'pointercancel'].forEach(function (ev) {
      cover.addEventListener(ev, cancel);
    });

    // 双击是备用的硬入口：万一某一版 WebView 又把长按吃掉，双击一定能进
    cover.addEventListener('click', function () {
      if (editing) return;
      var now = Date.now();
      if (now - lastTap < 420) {
        lastTap = 0;
        enterEdit();
        return;
      }
      lastTap = now;
    });
  }

  /* ---------------- 启动 ---------------- */

  function init() {
    load();
    bindEntry();
    // 沉浸态重建 / 切歌后节点可能换掉，点一次就补一次监听
    document.addEventListener('click', function () { setTimeout(bindEntry, 30); }, true);

    // 编辑态里点到歌词空白仍然会退出沉浸（那是 #player-full 自己的手势），
    // 一旦 pf-immo 被摘掉，编辑器立刻收摊，免得工具栏孤零零留在普通态上
    var root = pf();
    if (root) {
      try {
        new MutationObserver(function () {
          if (editing && !root.classList.contains('pf-immo')) exitEdit();
        }).observe(root, { attributes: true, attributeFilter: ['class'] });
      } catch (e) {}
    }
  }

  // 给外部（CDP 调试 / 以后想加按钮）留个口子
  window.__smxLayout = {
    enter: enterEdit,
    exit: exitEdit,
    dump: function () { return JSON.stringify(layout); },
    clear: function () { layout = {}; applyAll(); save(); }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
