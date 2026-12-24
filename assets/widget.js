/**
 * TokenPlus 限额余量挂件（浏览器客户端，原生 DOM）。
 *
 * 形态：屏幕角落悬浮的小标签，点开是详细面板（自动贴合视口边缘）。
 * 数据：GET /dsh-tokenplus-balance/overview.json?refresh=1
 * 设置：GET/PUT /dsh-tokenplus-balance/settings.json
 * 偏好：localStorage（背景不透明度、是否显示计价时段）
 * 样式：优先使用 DSH 宿主 CSS 变量（--dsw-alias-*），带回退值，深/浅色都可用。
 */
(function () {
  'use strict'
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (window.__dshTokenPlusBalanceLoaded) return
  window.__dshTokenPlusBalanceLoaded = true

  var VERSION = '0.2.0'
  var API = {
    overview: '/dsh-tokenplus-balance/overview.json',
    widget: '/dsh-tokenplus-balance/widget.js',
    settings: '/dsh-tokenplus-balance/settings.json',
  }
  var POLL_MIN = 30000
  var CHIP_W = 150
  var CHIP_H = 30
  var DEFAULT_GAP = 84
  var MARGIN = 8

  var C = {
    card: 'var(--dsw-alias-bg-layer-2, rgba(28,32,42,.92))',
    panel: 'var(--dsw-alias-bg-layer-3, rgba(40,42,46,.98))',
    stroke: 'var(--dsw-alias-border-l1, rgba(127,127,127,.22))',
    text: 'var(--dsw-alias-label-primary, #e8ecf4)',
    text2: 'var(--dsw-alias-label-secondary, #aab4c6)',
    text3: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, #7c8798))',
    brand: 'var(--dsw-alias-brand-primary, #60a5fa)',
    ok: 'var(--dsw-alias-state-success-primary, #4ade80)',
    warn: 'var(--dsw-alias-state-warn-primary, #fbbf24)',
    err: 'var(--dsw-alias-state-error-primary, #f87171)',
    hover: 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.16))',
    input: 'var(--dsw-alias-bg-base, rgba(0,0,0,.25))',
    shadow: '0 4px 16px rgba(0,0,0,.22)',
    shadowLg: '0 12px 40px rgba(0,0,0,.35)',
  }

  var S = {
    payload: null,
    loading: true,
    open: false,
    settings: null,
    settingsOpen: false,
    busy: false,
    message: null,
    anchor: null,
    dragging: false,
    suppressClick: false,
    pollTimer: null,
  }

  // ---------- 用户偏好（localStorage） ----------
  // opacity: 0–100 整数，只淡出挂件背景与投影，描边与文字不动（同 dsh-aliyun-balance 的语义）。
  // showPeak: 是否显示「计价时段」行。
  var PREFS_KEY = 'dsh-tokenplus-balance:prefs'
  var prefs = { opacity: 100, showPeak: true }
  function loadPrefs() {
    try {
      var o = JSON.parse(lsGet(PREFS_KEY, 'null'))
      if (o && typeof o === 'object') {
        if (typeof o.opacity === 'number' && isFinite(o.opacity)) prefs.opacity = Math.max(0, Math.min(100, Math.round(o.opacity)))
        if (typeof o.showPeak === 'boolean') prefs.showPeak = o.showPeak
      }
    } catch (e) { /* 坏数据当默认 */ }
  }
  function savePrefs() {
    lsSet(PREFS_KEY, JSON.stringify(prefs))
  }

  function lsGet(key, fallback) {
    try {
      var v = window.localStorage.getItem(key)
      return v === null ? fallback : v
    } catch (e) { return fallback }
  }
  function lsSet(key, value) {
    try { window.localStorage.setItem(key, value) } catch (e) { /* 无 */ }
  }
  var POS_KEY = 'dsh-tokenplus-balance:pos'

  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }
  function money(v, cur) {
    var n = Number(v)
    if (!isFinite(n)) return '—'
    var c = cur || 'CNY'
    var sym = c === 'CNY' ? '¥' : c === 'USD' ? '$' : c + ' '
    return sym + n.toFixed(2)
  }

  // ---------- 颜色解析（不透明度用） ----------
  // 把 `var(--x, fallback)` 解析成实际颜色：读 body 计算样式里的自定义属性。
  function resolveColor(token) {
    var raw = String(token || '').trim()
    var m = /^var\(\s*(--[^,)\s]+)\s*(?:,\s*([\s\S]+))?\)$/.exec(raw)
    if (!m) return raw
    try {
      var v = window.getComputedStyle(document.body).getPropertyValue(m[1])
      if (v && v.trim()) return v.trim()
    } catch (e) { /* 无 */ }
    return (m[2] || '').trim()
  }
  function parseColor(str) {
    var s = String(str || '').trim()
    var h = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(s)
    if (h) {
      var x = h[1]
      if (x.length === 3) x = x[0] + x[0] + x[1] + x[1] + x[2] + x[2]
      var n = parseInt(x, 16)
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
    }
    var m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/.exec(s)
    if (m) return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) }
    return null
  }
  function withAlpha(color, alpha) {
    var c = parseColor(color)
    if (!c) return null
    var a = Math.round(c.a * alpha * 1000) / 1000
    return 'rgba(' + Math.round(c.r) + ',' + Math.round(c.g) + ',' + Math.round(c.b) + ',' + a + ')'
  }
  function applyChipVisual() {
    if (!el0.row) return
    var alpha = Math.max(0, Math.min(1, (typeof prefs.opacity === 'number' ? prefs.opacity : 100) / 100))
    var cs = el0.row.style
    if (alpha >= 1) {
      cs.background = ''
      cs.boxShadow = ''
    } else {
      cs.background = withAlpha(resolveColor(C.card), alpha) || withAlpha('#1c202a', alpha) || 'transparent'
      cs.boxShadow = alpha <= 0 ? 'none' : '0 4px 16px rgba(0,0,0,' + (0.22 * alpha).toFixed(3) + ')'
    }
  }

  function ensureStyle() {
    if (document.getElementById('dstpb-style')) return
    var st = document.createElement('style')
    st.id = 'dstpb-style'
    st.textContent = [
      '#dsh-tokenplus-balance-root{position:fixed;z-index:2147483000;background:transparent!important;border:0!important;box-shadow:none!important;outline:0!important;font:inherit;user-select:none}',
      '#dsh-tokenplus-balance-root::before,#dsh-tokenplus-balance-root::after{content:none!important}',
      '.dstpb-row{display:flex;align-items:center;gap:6px;padding:5px 9px;border-radius:9px;background:' + C.card + ';border:1px solid ' + C.stroke + ';color:' + C.text + ';font-size:12px;line-height:1.3;white-space:nowrap;cursor:pointer;box-shadow:' + C.shadow + ';transition:background .12s ease}',
      '.dstpb-row:hover{background-image:linear-gradient(' + C.hover + ',' + C.hover + ')}',
      '.dstpb-dot{width:7px;height:7px;border-radius:50%;flex:0 0 auto;background:' + C.brand + '}',
      '.dstpb-name{color:' + C.text2 + ';font-size:11px}',
      '.dstpb-val{font-variant-numeric:tabular-nums;color:' + C.text + ';font-weight:600}',
      '.dstpb-spin{width:9px;height:9px;border-radius:50%;border:1.5px solid ' + C.stroke + ';border-top-color:' + C.brand + ';animation:dstpb-spin .8s linear infinite;flex:0 0 auto}',
      '@keyframes dstpb-spin{to{transform:rotate(360deg)}}',
      '.dstpb-panel{position:fixed;z-index:2147483001;width:280px;box-sizing:border-box;padding:12px;border-radius:12px;background:' + C.panel + ';border:1px solid ' + C.stroke + ';color:' + C.text + ';font-size:12px;line-height:1.45;box-shadow:' + C.shadowLg + ';user-select:text;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain}',
      '.dstpb-panel h3{margin:0 0 8px;font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.dstpb-x{cursor:pointer;color:' + C.text3 + ';font-size:14px;line-height:1;padding:2px 4px;border-radius:5px}',
      '.dstpb-x:hover{color:' + C.text + ';background:' + C.hover + '}',
      '.dstpb-kv{display:flex;justify-content:space-between;gap:10px;padding:2px 0}',
      '.dstpb-kv span:first-child{color:' + C.text2 + ';flex:0 0 auto}',
      '.dstpb-kv span:last-child{font-variant-numeric:tabular-nums;text-align:right;min-width:0;word-break:break-word}',
      '.dstpb-bar{height:6px;border-radius:4px;background:' + C.hover + ';overflow:hidden;margin:6px 0 4px}',
      '.dstpb-bar i{display:block;height:100%;border-radius:4px;background:' + C.brand + ';transition:width .25s ease}',
      '.dstpb-bar.warn i{background:' + C.warn + '}',
      '.dstpb-bar.err i{background:' + C.err + '}',
      '.dstpb-meta{color:' + C.text3 + ';font-size:11px;margin-top:6px;word-break:break-all}',
      '.dstpb-err{color:' + C.err + ';font-size:11px;margin-top:6px;word-break:break-word}',
      '.dstpb-actions{display:flex;align-items:center;gap:8px;margin-top:10px}',
      '.dstpb-btn{cursor:pointer;border:1px solid ' + C.stroke + ';background:transparent;color:' + C.text + ';border-radius:7px;padding:4px 10px;font-size:12px;font-family:inherit}',
      '.dstpb-btn:hover{background:' + C.hover + '}',
      '.dstpb-btn.primary{background:' + C.brand + ';color:#fff;border-color:transparent}',
      '.dstpb-btn[disabled]{opacity:.5;cursor:default}',
      '.dstpb-link{color:' + C.brand + ';cursor:pointer;font-size:12px;margin-left:auto}',
      '.dstpb-form{margin-top:10px;border-top:1px solid ' + C.stroke + ';padding-top:10px;display:none}',
      '.dstpb-form.open{display:block}',
      '.dstpb-form label{display:block;color:' + C.text2 + ';font-size:11px;margin:6px 0 3px}',
      '.dstpb-form input{width:100%;box-sizing:border-box;background:' + C.input + ';border:1px solid ' + C.stroke + ';border-radius:7px;color:' + C.text + ';padding:5px 8px;font-size:12px;font-family:inherit}',
      '.dstpb-form input[type=range]{padding:0;border:0;background:transparent;accent-color:' + C.brand + '}',
      '.dstpb-check{display:flex!important;align-items:center;gap:6px;margin:4px 0 6px!important;color:' + C.text + '!important;font-size:12px!important;cursor:pointer}',
      '.dstpb-check input[type=checkbox]{width:auto;margin:0;accent-color:' + C.brand + '}',
      '.dstpb-op-row{display:flex;align-items:center;gap:8px;margin:6px 0}',
      '.dstpb-op-row input[type=range]{flex:1 1 auto;width:auto}',
      '.dstpb-op-row span:first-child{color:' + C.text2 + ';font-size:11px;flex:0 0 auto;margin:0}',
      '.dstpb-op-val{color:' + C.text3 + ';font-size:11px;font-variant-numeric:tabular-nums;flex:0 0 auto}',
      '.dstpb-msg{margin-top:8px;font-size:11px;word-break:break-word}',
      '.dstpb-ok{color:' + C.ok + '}',
      '.dstpb-warn{color:' + C.warn + '}',
      '.dstpb-muted{color:' + C.text3 + '}',
      '.dstpb-none{color:' + C.text2 + ';font-size:12px;padding:6px 0}',
    ].join('\n')
    document.head.appendChild(st)
  }

  // ---------- 挂件位置 ----------
  function clampPos(x, y, vw, vh) {
    var maxX = Math.max(0, vw - CHIP_W - 8)
    var maxY = Math.max(0, vh - CHIP_H - 8)
    return { x: Math.max(8, Math.min(x, maxX)), y: Math.max(8, Math.min(y, maxY)) }
  }
  function defaultAnchor() {
    var vw = window.innerWidth || 1024
    var vh = window.innerHeight || 768
    return clampPos(vw - CHIP_W - 16, vh - DEFAULT_GAP - CHIP_H, vw, vh)
  }
  function loadPos() {
    var raw = lsGet(POS_KEY, '')
    if (!raw) return null
    try {
      var p = JSON.parse(raw)
      if (p && typeof p.x === 'number' && typeof p.y === 'number') {
        var vw = window.innerWidth || 1024
        var vh = window.innerHeight || 768
        return clampPos(p.x, p.y, vw, vh)
      }
    } catch (e) { /* 无 */ }
    return null
  }

  // ---------- 计价时段（DeepSeek 原厂口径） ----------
  // 北京时间周一至周五（不含法定节假日）09:00–12:00、14:00–18:00 为高峰（忙时），
  // 其余时段含周末全天为闲时（空闲，价格约为高峰一半）。节假日无法在前端判断，按工作日处理。
  function peakWindow(atMs) {
    var MS_DAY = 86400000
    var OFF = 8 * 3600000
    var now = Number(atMs || Date.now())
    var local = new Date(now + OFF)
    var mins = local.getUTCHours() * 60 + local.getUTCMinutes()
    var day = local.getUTCDay()
    var isWeekday = day >= 1 && day <= 5
    var isPeak = isWeekday && ((mins >= 540 && mins < 720) || (mins >= 840 && mins < 1080))
    var base = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - OFF
    var BOUNDS = [540, 720, 840, 1080]
    var nextAt = null
    for (var d = 0; d <= 8 && nextAt === null; d++) {
      var dd = new Date(base + d * MS_DAY + OFF)
      var wd = dd.getUTCDay()
      if (wd === 0 || wd === 6) continue
      for (var i = 0; i < BOUNDS.length; i++) {
        var t = base + d * MS_DAY + BOUNDS[i] * 60000
        if (t > now) { nextAt = t; break }
      }
    }
    var minsLeft = nextAt ? Math.max(0, Math.round((nextAt - now) / 60000)) : 0
    return { isPeak: isPeak, mins: minsLeft, nextAt: nextAt, nextTo: isPeak ? '转闲' : '转忙' }
  }
  function fmtDur(mins) {
    var m = Math.max(0, Math.round(Number(mins) || 0))
    var hh = Math.floor(m / 60)
    var mm = m % 60
    if (hh <= 0) return mm + '分钟'
    return hh + '小时' + (mm > 0 ? mm + '分' : '')
  }
  function peakText(p) {
    return (p.isPeak ? '忙时（高峰价）' : '闲时（优惠价）') + ' · ' + fmtDur(p.mins) + '后' + p.nextTo
  }

  function derive(p) {
    var d = {
      kind: 'loading', stale: false, key: null, budget: null,
      errors: [], dataAsOf: null, settings: {},
    }
    if (!p || p.loading) return d
    d.stale = p.stale === true
    d.dataAsOf = p.dataAsOf || null
    d.settings = p.settings || {}
    d.errors = Array.isArray(p.errors) ? p.errors.filter(Boolean) : []
    var data = p.data || null
    if (data && data.ok) {
      d.key = data.key || null
      d.budget = data.budget || null
      d.kind = d.stale ? 'stale' : 'ok'
    } else if (d.errors.length) {
      var code = String(d.errors[0].code || '')
      if (code === 'SessionExpired' || code === 'NoSession' || code === 'no-cookie-db' || code === 'no-cookie' || code === 'sqlite-error') {
        d.kind = 'no-session'
      } else if (code === 'NoApiKey' || code === 'NoBudget') {
        d.kind = 'no-key'
      } else {
        d.kind = 'partial'
      }
    } else {
      d.kind = 'partial'
    }
    return d
  }

  function rowText(d) {
    if (d.kind === 'loading') return { val: '加载中…', color: C.text2, dot: C.brand }
    if (d.kind === 'no-session') return { val: '未登录', color: C.err, dot: C.err }
    if (d.kind === 'no-key') return { val: '无限额', color: C.warn, dot: C.warn }
    if (d.kind === 'partial') return { val: '—', color: C.warn, dot: C.warn }
    if (!d.budget || d.budget.remainingAmount === null || d.budget.remainingAmount === undefined) {
      return { val: '—', color: C.text2, dot: C.brand }
    }
    var pct = Number(d.budget.usagePercent)
    var dot = C.ok
    if (d.budget.isExceeded || pct >= 95) dot = C.err
    else if (pct >= 80) dot = C.warn
    return { val: money(d.budget.remainingAmount, d.budget.currency), color: d.stale ? C.text2 : dot, dot: dot }
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag)
    for (var k in (attrs || {})) {
      if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue
      if (k === 'text') node.textContent = attrs[k]
      else if (k === 'html') node.innerHTML = attrs[k]
      else if (k === 'class') node.className = attrs[k]
      else if (k === 'style') node.setAttribute('style', attrs[k])
      else node.setAttribute(k, attrs[k])
    }
    for (var i = 0; i < (children || []).length; i++) if (children[i]) node.appendChild(children[i])
    return node
  }

  // ---------- 渲染 ----------

  var el0 = {
    root: null, panel: null, row: null, dot: null, val: null, spin: null,
    body: null, form: null, msg: null,
  }

  function build() {
    ensureStyle()
    var root = el('div', { id: 'dsh-tokenplus-balance-root' })
    var row = el('div', { class: 'dstpb-row', role: 'button', tabindex: '0', title: 'TokenPlus 限额余量' }, [
      el('span', { class: 'dstpb-dot' }),
      el('span', { class: 'dstpb-name', text: 'TokenPlus' }),
      el('span', { class: 'dstpb-val', text: '加载中…' }),
    ])
    root.appendChild(row)
    document.body.appendChild(root)
    el0.root = root
    el0.row = row
    el0.dot = row.children[0]
    el0.val = row.children[2]

    root.addEventListener('click', function (e) {
      if (S.suppressClick) return
      openPanel()
    })
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPanel() }
    })
    attachDrag(root, row)
    applyPosition()
    applyChipVisual()
    window.addEventListener('resize', function () {
      if (S.anchor) {
        var c = clampPos(S.anchor.x, S.anchor.y, window.innerWidth || 1024, window.innerHeight || 768)
        S.anchor = c
        root.style.left = c.x + 'px'
        root.style.top = c.y + 'px'
      } else {
        var a = defaultAnchor()
        root.style.left = a.x + 'px'
        root.style.top = a.y + 'px'
      }
      if (S.open) { renderPanel(); positionPanel() }
    })
  }

  function applyPosition() {
    var a = loadPos() || defaultAnchor()
    S.anchor = a
    el0.root.style.left = a.x + 'px'
    el0.root.style.top = a.y + 'px'
  }

  function attachDrag(root, handle) {
    var start = null
    function down(e) {
      if (e.button !== 0) return
      start = { x: e.clientX, y: e.clientY, left: parseInt(root.style.left, 10) || 0, top: parseInt(root.style.top, 10) || 0, moved: false }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up, { once: true })
      window.addEventListener('pointercancel', up, { once: true })
      try { handle.setPointerCapture(e.pointerId) } catch (err) { /* 无 */ }
    }
    function move(e) {
      if (!start) return
      var dx = e.clientX - start.x
      var dy = e.clientY - start.y
      if (!start.moved && Math.abs(dx) + Math.abs(dy) < 4) return
      start.moved = true
      S.dragging = true
      var c = clampPos(start.left + dx, start.top + dy, window.innerWidth || 1024, window.innerHeight || 768)
      root.style.left = c.x + 'px'
      root.style.top = c.y + 'px'
      if (S.open) positionPanel()
    }
    function up() {
      window.removeEventListener('pointermove', move)
      if (start && start.moved) {
        var c = clampPos(parseInt(root.style.left, 10) || 0, parseInt(root.style.top, 10) || 0, window.innerWidth || 1024, window.innerHeight || 768)
        S.anchor = c
        lsSet(POS_KEY, JSON.stringify({ x: c.x, y: c.y }))
        S.suppressClick = true
        setTimeout(function () { S.suppressClick = false }, 60)
      }
      S.dragging = false
      start = null
    }
    handle.addEventListener('pointerdown', down)
  }

  function renderPanel() {
    if (!el0.panel) return
    var d = derive(S.payload)
    var body = el0.panel.querySelector('.dstpb-body')
    var form = el0.form
    var msg = el0.msg
    if (!body) return
    body.innerHTML = ''

    if (d.kind === 'loading') {
      body.appendChild(el('div', { class: 'dstpb-none', text: '读取中…' }))
    } else if (d.kind === 'no-session') {
      body.appendChild(el('div', { class: 'dstpb-none', text: '未找到 TokenPlus 登录态' }))
      body.appendChild(el('div', { class: 'dstpb-meta', text: '请在浏览器登录 tokenplus.cn，或在下方填写 session cookie。' }))
    } else if (d.kind === 'no-key') {
      body.appendChild(el('div', { class: 'dstpb-none', text: d.errors.length ? (d.errors[0].message || d.errors[0].code) : '没有可用的 API Key' }))
    } else if (d.key && d.budget) {
      var b = d.budget
      // Key 名称：只显示名称，不显示掩码
      var keyName = d.key.name && String(d.key.name).trim() ? String(d.key.name).trim() : '（未命名）'
      var rows = [
        ['当前 Key', keyName],
        ['限额', money(b.limitAmount, b.currency)],
        ['已用', money(b.usedAmount, b.currency)],
        ['剩余', money(b.remainingAmount, b.currency)],
        ['使用率', (b.usagePercent === null || b.usagePercent === undefined) ? '—' : Number(b.usagePercent).toFixed(1) + '%'],
      ]
      if (b.resetPeriod && b.resetPeriod !== 'none') {
        rows.push(['重置周期', resetLabel(b.resetPeriod)])
        if (b.nextResetAt) rows.push(['下次重置', fmtTime(b.nextResetAt)])
      }
      if (prefs.showPeak !== false) {
        var pw = peakWindow(Date.now())
        rows.push(['计价时段', peakText(pw), 'title:计价时段按 DeepSeek 原厂口径：工作日 09:00–12:00、14:00–18:00 为忙时（高峰价），其余时段及周末为闲时（优惠价）；法定节假日未单独判断'])
      }
      for (var i = 0; i < rows.length; i++) {
        var rowEl = el('div', { class: 'dstpb-kv' })
        rowEl.appendChild(el('span', { text: rows[i][0] }))
        var valAttrs = { text: String(rows[i][1]) }
        if (rows[i][2] && rows[i][2].indexOf('title:') === 0) valAttrs.title = rows[i][2].slice(6)
        var valSpan = el('span', valAttrs)
        if (rows[i][0] === '计价时段') {
          var pNow = peakWindow(Date.now())
          valSpan.style.color = pNow.isPeak ? C.warn : C.ok
        }
        rowEl.appendChild(valSpan)
        body.appendChild(rowEl)
      }
      if (b.isExceeded) {
        var stRow = el('div', { class: 'dstpb-kv' }, [
          el('span', { text: '状态' }),
          el('span', { text: '已超出限额', style: 'color:' + C.err }),
        ])
        body.appendChild(stRow)
      }
      var pct = Math.max(0, Math.min(100, Number(b.usagePercent) || 0))
      var barCls = 'dstpb-bar' + ((b.isExceeded || pct >= 95) ? ' err' : pct >= 80 ? ' warn' : '')
      var bar = el('div', { class: barCls }, [el('i', { style: 'width:' + pct + '%' })])
      body.appendChild(bar)
      if (d.stale) body.appendChild(el('div', { class: 'dstpb-meta', text: '数据可能过期（上次更新 ' + fmtTime(d.dataAsOf) + '）' }))
      else if (d.dataAsOf) body.appendChild(el('div', { class: 'dstpb-meta', text: '更新于 ' + fmtTime(d.dataAsOf) }))
      if (rows.length && !prefs.showPeak) { /* 未显示计价时段 */ }
    } else {
      body.appendChild(el('div', { class: 'dstpb-none', text: '暂无数据' }))
    }
    for (var j = 0; j < d.errors.length; j++) {
      var e = d.errors[j]
      if (!e || !e.message) continue
      if (d.kind === 'no-session' || d.kind === 'no-key') break
      body.appendChild(el('div', { class: 'dstpb-err', text: String(e.message) }))
    }

    var refreshBtn = el('button', { class: 'dstpb-btn', type: 'button', text: S.loading ? '刷新中…' : '刷新', disabled: S.loading ? 'disabled' : '' })
    refreshBtn.addEventListener('click', function (ev) { ev.stopPropagation(); refresh(true) })
    var settingsLink = el('span', { class: 'dstpb-link', text: S.settingsOpen ? '收起设置' : '设置' })
    settingsLink.addEventListener('click', function (ev) {
      ev.stopPropagation()
      S.settingsOpen = !S.settingsOpen
      if (form) {
        form.className = 'dstpb-form' + (S.settingsOpen ? ' open' : '')
        if (S.settingsOpen) fillForm(d)
      }
      settingsLink.textContent = S.settingsOpen ? '收起设置' : '设置'
      positionPanel()
    })
    var actions = el('div', { class: 'dstpb-actions' }, [refreshBtn, settingsLink])
    body.appendChild(actions)

    if (form) form.className = 'dstpb-form' + (S.settingsOpen ? ' open' : '')
    if (msg) msg.textContent = ''
    positionPanel()
  }

  function fillForm(d) {
    var form = el0.form
    if (!form) return
    var st = (d && d.settings) || S.settings || {}
    var maskEl = form.querySelector('[name=mask]')
    var refEl = form.querySelector('[name=refresh]')
    var cookieEl = form.querySelector('[name=cookie]')
    var opEl = form.querySelector('[name=opacity]')
    var opVal = form.querySelector('.dstpb-op-val')
    var peakEl = form.querySelector('[name=showPeak]')
    if (maskEl) maskEl.value = st.keyMask || ''
    if (refEl) refEl.value = Math.round((st.refreshMs || 60000) / 1000)
    if (cookieEl) cookieEl.value = ''
    if (opEl) opEl.value = String(typeof prefs.opacity === 'number' ? prefs.opacity : 100)
    if (opVal) opVal.textContent = Math.round(typeof prefs.opacity === 'number' ? prefs.opacity : 100) + '%'
    if (peakEl) peakEl.checked = prefs.showPeak !== false
    setFormMsg(form, '')
  }

  function setFormMsg(form, text, cls) {
    var m = form.querySelector('.dstpb-form-msg')
    if (!m) return
    m.textContent = text || ''
    m.className = 'dstpb-form-msg ' + (cls || '')
  }

  function resetLabel(p) {
    return { daily: '每日', weekly: '每周', monthly: '每月', yearly: '每年' }[p] || p
  }
  function fmtTime(ms) {
    if (!ms) return '—'
    try {
      var d = new Date(Number(ms))
      if (isNaN(d.getTime())) return '—'
      var pad = function (n) { return n < 10 ? '0' + n : '' + n }
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
    } catch (e) { return '—' }
  }

  function openPanel() {
    if (el0.panel) return
    ensureStyle()
    var panel = el('div', { class: 'dstpb-panel', role: 'dialog' })
    var head = el('h3', {}, [
      el('span', { text: 'TokenPlus 限额余量' }),
      el('span', { class: 'dstpb-x', text: '×', title: '关闭' }),
    ])
    head.querySelector('.dstpb-x').addEventListener('click', function (e) { e.stopPropagation(); closePanel() })
    var body = el('div', { class: 'dstpb-body' })
    var form = el('div', { class: 'dstpb-form' })
    form.innerHTML = [
      '<label>显示项</label>',
      '<label class="dstpb-check"><input type="checkbox" name="showPeak"> 显示计价时段（忙/闲）</label>',
      '<div class="dstpb-op-row">',
      '<span>挂件背景不透明度</span>',
      '<input name="opacity" type="range" min="0" max="100" step="5" value="100">',
      '<span class="dstpb-op-val">100%</span>',
      '</div>',
      '<label>Key 掩码（留空自动按 MOO_API_KEY 匹配，仅用于匹配，不显示）</label>',
      '<input name="mask" placeholder="sk-xxx...xxx" autocomplete="off">',
      '<label>刷新间隔（秒，最小 30）</label>',
      '<input name="refresh" type="number" min="30" step="1" value="60">',
      '<label>TokenPlus session cookie（可选，留空用 Firefox cookie）</label>',
      '<input name="cookie" type="password" placeholder="tokflow_session 的值" autocomplete="off">',
      '<div class="dstpb-actions">',
      '<button class="dstpb-btn" type="button" data-act="test">测试并保存</button>',
      '<button class="dstpb-btn" type="button" data-act="save">仅保存</button>',
      '</div>',
      '<div class="dstpb-form-msg dstpb-muted"></div>',
    ].join('')
    form.addEventListener('click', function (ev) {
      var t = ev.target
      if (!t || !t.getAttribute) return
      var act = t.getAttribute('data-act')
      if (!act) return
      ev.stopPropagation()
      saveSettings(act === 'test')
    })
    var opInput = form.querySelector('[name=opacity]')
    var opVal = form.querySelector('.dstpb-op-val')
    if (opInput) {
      opInput.addEventListener('input', function () {
        prefs.opacity = Number(opInput.value) || 0
        savePrefs()
        applyChipVisual()
        if (opVal) opVal.textContent = prefs.opacity + '%'
      })
    }
    var peakInput = form.querySelector('[name=showPeak]')
    if (peakInput) {
      peakInput.addEventListener('change', function () {
        prefs.showPeak = !!peakInput.checked
        savePrefs()
        renderPanel()
        positionPanel()
      })
    }
    panel.appendChild(head)
    panel.appendChild(body)
    panel.appendChild(form)
    document.body.appendChild(panel)
    el0.panel = panel
    el0.form = form
    el0.msg = form.querySelector('.dstpb-form-msg')
    S.open = true
    fillForm(derive(S.payload))
    renderPanel()
    positionPanel()
  }

  /**
   * 面板定位（参考 dsh-aliyun-balance 的 placePanel）：
   *  ① 水平：面板右缘对齐挂件右缘，并钳进视口，不越界；
   *  ② 垂直：比较挂件上/下剩余空间，向下不够就向上；面板不压住挂件；
   *  ③ 高度：按可用空间动态 maxHeight（≤70vh、≤560px），超出部分面板内滚动；
   *     设置表单展开、窗口 resize、内容更新时都会重新计算。
   */
  function positionPanel() {
    if (!el0.panel || !el0.root) return
    var r = el0.root.getBoundingClientRect()
    var vw = window.innerWidth || 1024
    var vh = window.innerHeight || 768
    var pw = Math.min(340, vw - MARGIN * 2)
    var downAvail = vh - r.bottom - MARGIN * 2
    var upAvail = r.top - MARGIN * 2
    var down = downAvail >= upAvail
    var avail = Math.max(80, down ? downAvail : upAvail)
    var maxH = Math.min(vh * 0.7, 560, avail)
    var st = el0.panel.style
    st.width = pw + 'px'
    st.maxHeight = Math.round(maxH) + 'px'
    st.right = Math.max(MARGIN, Math.min(Math.round(vw - r.right), Math.max(MARGIN, Math.round(vw - MARGIN - pw)))) + 'px'
    st.left = 'auto'
    st.transformOrigin = down ? 'top right' : 'bottom right'
    if (down) {
      st.top = Math.round(Math.min(r.bottom + MARGIN, Math.max(MARGIN, vh - 120))) + 'px'
      st.bottom = 'auto'
    } else {
      st.top = 'auto'
      st.bottom = Math.round(Math.max(MARGIN, Math.min(vh - r.top + MARGIN, vh - 120))) + 'px'
    }
  }

  function closePanel() {
    if (el0.panel) {
      try { el0.panel.remove() } catch (e) { /* 无 */ }
      el0.panel = null
    }
    el0.form = null
    el0.msg = null
    S.open = false
  }

  function renderChip() {
    if (!el0.val) return
    var d = derive(S.payload)
    var t = rowText(d)
    el0.val.textContent = t.val
    el0.val.style.color = t.color
    if (el0.dot) el0.dot.style.background = t.dot
    if (el0.row) {
      var tip = 'TokenPlus 限额余量，点击查看'
      if (prefs.showPeak !== false) {
        var pw = peakWindow(Date.now())
        tip += ' · ' + (pw.isPeak ? '忙时' : '闲时') + '（' + fmtDur(pw.mins) + '后' + pw.nextTo + '）'
      }
      el0.row.title = tip
    }
  }

  // ---------- 网络 ----------

  function fetchOverview(force) {
    S.loading = true
    if (S.open) renderPanel()
    var url = API.overview + (force ? '?refresh=1' : '')
    fetch(url, { credentials: 'same-origin' })
      .then(function (r) { return r.json() })
      .then(function (json) {
        S.payload = json
        S.loading = false
        renderChip()
        if (S.open) { renderPanel(); positionPanel() }
        schedulePoll()
      })
      .catch(function (err) {
        S.loading = false
        S.payload = { ok: false, errors: [{ scope: 'client', code: 'FetchError', message: String((err && err.message) || err) }] }
        renderChip()
        if (S.open) renderPanel()
        schedulePoll()
      })
  }

  function refresh(force) {
    fetchOverview(force === true)
  }

  function schedulePoll() {
    if (S.pollTimer) { clearTimeout(S.pollTimer); S.pollTimer = null }
    var p = S.payload || {}
    var st = p.settings || S.settings || {}
    var ms = Math.max(POLL_MIN, Number(st.refreshMs) || 60000)
    S.pollTimer = setTimeout(function () { fetchOverview(false) }, ms)
  }

  function saveSettings(doTest) {
    var form = el0.form
    if (!form) return
    var mask = form.querySelector('[name=mask]').value.trim()
    var refreshSec = Number(form.querySelector('[name=refresh]').value)
    var cookie = form.querySelector('[name=cookie]').value.trim()
    var body = { keyMask: mask, refreshMs: Math.max(POLL_MIN, (isFinite(refreshSec) ? refreshSec : 60) * 1000) }
    if (doTest) body.test = 'true'
    if (cookie) body.cookie = cookie
    setFormMsg(form, doTest ? '测试中…' : '保存中…', 'dstpb-muted')
    var btns = form.querySelectorAll('button')
    for (var i = 0; i < btns.length; i++) btns[i].disabled = true
    fetch(API.settings, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then(function (r) { return r.json() })
      .then(function (json) {
        for (var j = 0; j < btns.length; j++) btns[j].disabled = false
        if (json && json.ok) {
          if (doTest) setFormMsg(form, json.message || '连接正常', 'dstpb-ok')
          else setFormMsg(form, '已保存', 'dstpb-ok')
          if (json.settings) S.settings = json.settings
          fetchOverview(true)
        } else {
          setFormMsg(form, (json && (json.message || json.error)) || '保存失败', 'dstpb-err')
        }
      })
      .catch(function (err) {
        for (var k = 0; k < btns.length; k++) btns[k].disabled = false
        setFormMsg(form, String((err && err.message) || err), 'dstpb-err')
      })
  }

  // ---------- 启动 ----------

  function start() {
    loadPrefs()
    build()
    renderChip()
    fetchOverview(false)
    document.addEventListener('click', function (e) {
      if (!S.open || !el0.panel) return
      if (el0.panel.contains(e.target)) return
      if (el0.root && el0.root.contains(e.target)) return
      closePanel()
    })
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && S.open) closePanel()
    })
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()
