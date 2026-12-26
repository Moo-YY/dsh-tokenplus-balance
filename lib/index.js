/**
 * TokenPlus 限额余量：取当前 API Key 的限额与已用量，算剩余额度。
 *
 * 数据来源（TokenPlus 没有用 API Key 读余额的接口，只能用网页登录态）：
 *   1. tokflow_session cookie（Firefox cookies.sqlite 或凭据 TOKENPLUS_SESSION）
 *   2. GET /portal/api/v1/auth/session            → 当前账户 id + csrf_token
 *   3. GET /portal/api/v1/accounts/{id}/api-keys   → 各 Key 的 budget
 *   4. 用 MOO_API_KEY（凭据）的前 6 位/后 3 位拼出 mask，匹配对应 Key
 *
 * 只读，仅 GET；不改 TokenPlus 任何数据。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const WIDGET_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'widget.js')
export const WIDGET_PATH = '/dsh-tokenplus-balance/widget.js'
export const OVERVIEW_PATH = '/dsh-tokenplus-balance/overview.json'
export const SETTINGS_PATH = '/dsh-tokenplus-balance/settings.json'

export const API_KEY_REF = 'MOO_API_KEY'
export const SESSION_REF = 'TOKENPLUS_SESSION'
const BASE = 'https://www.tokenplus.cn'
const POLL_MIN_MS = 30000
const DEFAULT_SETTINGS = {
  apiKeyRef: API_KEY_REF,
  keyMask: '',
  cookieDb: '',
  firefoxProfile: '67lykcek.default',
  refreshMs: 60000,
}
const WRITABLE_KEYS = new Set(['apiKeyRef', 'keyMask', 'cookieDb', 'firefoxProfile', 'refreshMs'])
const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export function paths() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return {
    settings: path.join(home, '.dsh-tokenplus-balance-settings.json'),
    log: path.join(home, '.dsh-tokenplus-balance.log'),
  }
}

const LOG_MAX_LINES = 200
export function logLine(obj) {
  try {
    const file = paths().log
    let lines = []
    try { lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) } catch { /* 首次运行 */ }
    lines.push(JSON.stringify({ ts: Date.now(), ...obj }))
    if (lines.length > LOG_MAX_LINES) lines = lines.slice(-LOG_MAX_LINES)
    fs.writeFileSync(file, lines.join('\n') + '\n', 'utf8')
  } catch { /* 日志失败不影响主流程 */ }
}

const logThrottle = new Map()
function throttled(key, ms) {
  const now = Date.now()
  const last = logThrottle.get(key) || 0
  if (now - last < ms) return false
  logThrottle.set(key, now)
  if (logThrottle.size > 500) logThrottle.clear()
  return true
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8')
    return true
  } catch { return false }
}

export function loadSettings() {
  const raw = readJson(paths().settings, {})
  const merged = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) }
  const out = {}
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in merged) out[k] = merged[k]
  return out
}
export function saveSettings(patch) {
  const next = { ...loadSettings(), ...(patch || {}) }
  writeJson(paths().settings, next)
  return next
}
export function isValidSetting(key, value) {
  switch (key) {
    case 'apiKeyRef':
      return typeof value === 'string' && REF_PATTERN.test(value)
    case 'keyMask':
      return typeof value === 'string' && value.length <= 64
    case 'cookieDb':
      return typeof value === 'string' && value.length <= 512
    case 'firefoxProfile':
      return typeof value === 'string' && value.length <= 128 && !/[\/\\]/.test(value)
    case 'refreshMs': {
      const n = Number(value)
      return Number.isFinite(n) && n >= POLL_MIN_MS
    }
    default:
      return false
  }
}

// ---------- cookie 读取 ----------

function firefoxCookieDb(settings) {
  const candidates = []
  if (settings.cookieDb) candidates.push(settings.cookieDb)
  if (settings.firefoxProfile) {
    const home = os.homedir()
    candidates.push(
      path.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox', settings.firefoxProfile, 'cookies.sqlite'),
      path.join(home, '.mozilla', 'firefox', settings.firefoxProfile, 'cookies.sqlite'),
    )
  }
  return candidates.find((p) => { try { return fs.statSync(p).isFile() } catch { return false } }) || null
}

/** 读 Firefox cookies.sqlite 里的 tokflow_session。Firefox 运行时库被锁，先复制副本再读。 */
async function readFirefoxSession(settings) {
  const src = firefoxCookieDb(settings)
  if (!src) return { ok: false, reason: 'no-cookie-db', path: null }
  const tmp = path.join(os.tmpdir(), 'dsh-tp-cookie-' + process.pid + '-' + Date.now() + '.sqlite')
  try {
    fs.copyFileSync(src, tmp)
    if (fs.existsSync(src + '-wal')) fs.copyFileSync(src + '-wal', tmp + '-wal')
    if (fs.existsSync(src + '-shm')) fs.copyFileSync(src + '-shm', tmp + '-shm')
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(tmp, { readOnly: true })
    try {
      const row = db.prepare(
        "select value, expiry from moz_cookies where host like '%tokenplus.cn' and name = 'tokflow_session' order by expiry desc limit 1"
      ).get()
      if (!row || !row.value) return { ok: false, reason: 'no-cookie', path: src }
      const expiry = Number(row.expiry) > 0 ? Number(row.expiry) * 1000 : null
      return { ok: true, value: String(row.value), expiry, path: src }
    } finally {
      try { db.close() } catch { /* 无 */ }
    }
  } catch (err) {
    return { ok: false, reason: 'sqlite-error', message: String((err && err.message) || err), path: src }
  } finally {
    for (const f of [tmp, tmp + '-wal', tmp + '-shm']) { try { fs.rmSync(f, { force: true }) } catch { /* 无 */ } }
  }
}

async function resolveSessionCookie(ctx, settings, override) {
  if (override) return { ok: true, value: String(override), source: 'credential', expiry: null }
  // 优先凭据（用户手动粘贴覆盖），其次 Firefox cookie 库
  try {
    const svc = ctx && ctx.credentials
    if (svc && typeof svc.resolve === 'function') {
      const r = await svc.resolve(SESSION_REF)
      if (r && r.value) return { ok: true, value: String(r.value), source: 'credential', expiry: null }
    }
  } catch { /* 忽略，回退 */ }
  const ff = await readFirefoxSession(settings)
  if (ff.ok) return { ok: true, value: ff.value, source: 'firefox', expiry: ff.expiry }
  return ff
}

// ---------- TokenPlus 请求 ----------

function maskOfKey(key) {
  const s = String(key || '').trim()
  if (s.length < 10) return ''
  return s.slice(0, 6) + '...' + s.slice(-3)
}

async function fetchJson(url, { cookie, csrf, timeoutMs = 15000 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const headers = {
      'Cookie': 'tokflow_session=' + cookie,
      'Accept': 'application/json',
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) dsh-tokenplus-balance',
    }
    if (csrf) headers['x-csrf-token'] = csrf
    const res = await fetch(url, { headers, signal: ctrl.signal })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* 非 JSON */ }
    return { status: res.status, ok: res.ok, json, text: text.slice(0, 500) }
  } finally {
    clearTimeout(timer)
  }
}

async function resolveApiKey(ctx, settings) {
  try {
    const svc = ctx && ctx.credentials
    if (svc && typeof svc.resolve === 'function') {
      const r = await svc.resolve(settings.apiKeyRef || API_KEY_REF)
      if (r && r.value) return String(r.value)
    }
  } catch { /* 忽略 */ }
  return null
}

async function fetchTokenPlusUsage(ctx, state, settings, cookieOverride) {
  const cookie = await resolveSessionCookie(ctx, settings, cookieOverride)
  if (!cookie.ok) {
    return { ok: false, code: cookie.reason || 'NoSession', message: '未找到 TokenPlus 登录态（Firefox cookie 或凭据 TOKENPLUS_SESSION）' }
  }
  const sess = await fetchJson(BASE + '/portal/api/v1/auth/session', { cookie: cookie.value })
  if (sess.status === 401 || (sess.json && sess.json.error && sess.json.error.code === 'unauthorized')) {
    return { ok: false, code: 'SessionExpired', message: 'TokenPlus 登录态已失效，请在浏览器重新登录或更新凭据 TOKENPLUS_SESSION' }
  }
  if (!sess.ok || !sess.json || sess.json.status !== 'ok' || !sess.json.data) {
    return { ok: false, code: 'SessionHttp' + sess.status, message: '读取 TokenPlus 会话失败：' + sess.text }
  }
  const data = sess.json.data
  const accountId = data.current_account && data.current_account.id
  const csrf = data.csrf_token
  if (!accountId) return { ok: false, code: 'NoAccount', message: 'TokenPlus 会话里没有当前账户 id' }

  const list = await fetchJson(
    `${BASE}/portal/api/v1/accounts/${encodeURIComponent(accountId)}/api-keys?page=1&page_size=50`,
    { cookie: cookie.value, csrf },
  )
  if (list.status === 401) {
    return { ok: false, code: 'SessionExpired', message: 'TokenPlus 登录态已失效' }
  }
  if (!list.ok || !list.json || list.json.status !== 'ok' || !list.json.data) {
    return { ok: false, code: 'ListHttp' + list.status, message: '读取 TokenPlus API Key 列表失败：' + list.text }
  }
  const keys = Array.isArray(list.json.data.api_keys) ? list.json.data.api_keys : []

  // 选 Key：MOO_API_KEY 的 mask 优先 → settings.keyMask → 唯一带 budget 的 Key
  const apiKey = await resolveApiKey(ctx, settings)
  const wantMask = apiKey ? maskOfKey(apiKey) : ''
  let key = null
  let matchedBy = ''
  if (wantMask) {
    key = keys.find((k) => k && k.api_key_masked === wantMask)
    if (key) matchedBy = 'apiKey'
  }
  if (!key && settings.keyMask) {
    key = keys.find((k) => k && k.api_key_masked === settings.keyMask)
    if (key) matchedBy = 'keyMask'
  }
  if (!key) {
    const budgeted = keys.filter((k) => k && k.budget && k.budget.enabled)
    if (budgeted.length === 1) { key = budgeted[0]; matchedBy = 'onlyBudgeted' }
  }
  if (!key && keys.length) { key = keys[0]; matchedBy = 'first' }

  if (!key) return { ok: false, code: 'NoApiKey', message: 'TokenPlus 账户下没有 API Key' }
  const b = key.budget
  if (!b || !b.enabled) return { ok: false, code: 'NoBudget', message: `API Key ${key.api_key_masked} 没有设置限额`, keyMask: key.api_key_masked }

  const limit = Number(b.limit_amount)
  const used = Number(b.current_period_used_amount)
  const remaining = Number.isFinite(limit) && Number.isFinite(used) ? Math.max(0, limit - used) : null
  const percent = Number.isFinite(Number(b.usage_percent)) ? Number(b.usage_percent) : (limit > 0 ? (used / limit) * 100 : null)

  return {
    ok: true,
    key: {
      mask: key.api_key_masked,
      name: key.name || '',
      status: key.status || '',
      matchedBy,
      apiKeyMask: wantMask || null,
    },
    budget: {
      currency: b.currency_code || 'CNY',
      limitAmount: Number.isFinite(limit) ? limit : null,
      usedAmount: Number.isFinite(used) ? used : null,
      remainingAmount: remaining,
      usagePercent: percent,
      isExceeded: b.is_exceeded === true,
      resetPeriod: b.reset_period || 'none',
      nextResetAt: b.next_reset_at || null,
      periodStartedAt: b.current_period_started_at || null,
      platformUsedAmount: Number.isFinite(Number(b.current_period_platform_used_amount)) ? Number(b.current_period_platform_used_amount) : null,
    },
    account: { id: accountId, name: (data.current_account && data.current_account.name) || '' },
    session: { source: cookie.source, expiry: cookie.expiry || null },
    keysCount: keys.length,
  }
}

// ---------- 状态与刷新 ----------

const liveDisposers = []
function disposeLive() {
  const list = liveDisposers.splice(0)
  for (const d of list) { try { if (typeof d === 'function') d() } catch { /* 忽略 */ } }
}

function createState(settings) {
  return {
    settings,
    at: 0,
    data: null,
    error: null,
    inflight: null,
    busy: false,
  }
}

async function refresh(ctx, state) {
  if (state.inflight) return state.inflight
  const run = (async () => {
    try {
      const res = await fetchTokenPlusUsage(ctx, state, state.settings)
      if (res.ok) {
        state.data = res
        state.at = Date.now()
        state.error = null
      } else {
        state.error = { scope: 'tokenplus', code: res.code || 'Error', message: res.message || '' }
        if (throttled('refresh-fail:' + (res.code || ''), 300000)) {
          logLine({ event: 'refresh-fail', code: res.code, message: String(res.message || '').slice(0, 200) })
        }
      }
    } catch (err) {
      state.error = { scope: 'tokenplus', code: 'Error', message: String((err && err.message) || err) }
      if (throttled('refresh-throw', 300000)) logLine({ event: 'refresh-throw', message: String((err && err.message) || err).slice(0, 200) })
    }
  })()
  state.inflight = run
  try { await run } finally { state.inflight = null }
}

function buildPayload(state) {
  const now = Date.now()
  const s = state.settings
  const stale = !state.at || (now - state.at) > Math.max(POLL_MIN_MS, Number(s.refreshMs) || 60000) * 2
  return {
    ok: !state.error || !!state.data,
    stale: !!state.at && stale,
    generatedAt: now,
    dataAsOf: state.at || null,
    data: state.data,
    errors: state.error ? [state.error] : [],
    settings: { keyMask: s.keyMask || '', hasSessionCredential: !!(state.data && state.data.session && state.data.session.source === 'credential') },
  }
}

async function settingsPayload(ctx, state) {
  let hasFirefox = false
  try {
    const ff = await readFirefoxSession(state.settings)
    hasFirefox = ff.ok
  } catch { /* 无 */ }
  let hasCredential = false
  try {
    const r = await ctx.credentials.resolve(SESSION_REF)
    hasCredential = !!(r && r.value)
  } catch { /* 无 */ }
  return {
    ok: true,
    settings: {
      ...state.settings,
      hasFirefoxSession: hasFirefox,
      hasSessionCredential: hasCredential,
    },
  }
}

function originHostOf(req) {
  const raw = req && req.headers ? req.headers.origin : undefined
  if (raw === undefined || raw === null || raw === '') return null
  try { return new URL(String(raw)).host || '' } catch { return '' }
}
function loopbackHost(host) {
  const name = String(host || '').replace(/^\[|\]$/g, '').split(':')[0]
  return name === 'localhost' || name === '127.0.0.1' || name === '::1'
}
function portOf(host) {
  const i = String(host || '').lastIndexOf(':')
  return i < 0 ? '' : String(host).slice(i + 1)
}
function sameSiteHost(a, b) {
  if (!a || !b) return false
  if (a === b) return true
  if (loopbackHost(a) && loopbackHost(b)) return portOf(a) === portOf(b)
  return false
}
function writeGuardReason(req) {
  const headers = (req && req.headers) || {}
  const site = String(headers['sec-fetch-site'] || '').toLowerCase()
  if (site && site !== 'same-origin') return 'sec-fetch-site=' + site
  const origin = originHostOf(req)
  if (origin !== null) {
    const host = String(headers.host || '')
    if (!origin || !sameSiteHost(origin, host)) return 'origin=' + (origin || '(unparsable)')
  }
  const ct = String(headers['content-type'] || '').split(';')[0].trim().toLowerCase()
  if (ct !== 'application/json') return 'content-type=' + (ct || '(none)')
  return null
}
async function readBody(req, max = 16384) {
  if (req && req.body && typeof req.body === 'object') return req.body
  let size = 0
  const chunks = []
  try {
    for await (const chunk of req) {
      size += chunk.length
      if (size > max) break
      chunks.push(chunk)
    }
  } catch { return {} }
  if (!chunks.length) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return {} }
}

const DESKTOP_WIDGET_ROW_TEXT =
  '(function(){try{var d=document.body||document.head||document.documentElement;if(!d)return;'
  + 'var s=document.createElement("script");s.src="' + WIDGET_PATH + '";'
  + 's.onerror=function(){};d.appendChild(s)}catch(e){}})()'

function serveWidget(req, res) {
  try {
    const body = fs.readFileSync(WIDGET_FILE, 'utf8')
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(body)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('widget not found')
  }
}

export function apply(root, config = {}) {
  const state = createState({ ...loadSettings(), ...(config && config.settings ? config.settings : {}) })
  logLine({ event: 'apply', profile: process.env.DSH_PROFILE || null, seq: liveDisposers.length === 0 ? 1 : 2 })
  disposeLive()
  const disposers = []

  if (typeof root.on === 'function') {
    disposers.push(root.on('webserver/index-inject', (table) => {
      try {
        if (!Array.isArray(table)) return
        for (const row of table) {
          if (!row) continue
          if (row.kind === 'script-src' && row.src === WIDGET_PATH) return
          if (row.kind === 'script' && typeof row.text === 'string' && row.text.indexOf(WIDGET_PATH) >= 0) return
        }
        table.push({ kind: 'script', placement: 'body', text: DESKTOP_WIDGET_ROW_TEXT })
      } catch { /* 注入失败不影响宿主 */ }
    }))
  }

  const start = (ctx) => {
    disposers.push(ctx.webServer.register({ kind: 'exact', path: WIDGET_PATH, auth: 'required', handler: serveWidget }))

    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: OVERVIEW_PATH,
      auth: 'required',
      handler: async (req, res) => {
        try {
          const url = new URL(req.url || OVERVIEW_PATH, 'http://localhost')
          const force = url.searchParams.get('refresh') === '1'
          const ttl = Math.max(POLL_MIN_MS, Number(state.settings.refreshMs) || 60000)
          if (force || !state.at || (Date.now() - state.at) > ttl) await refresh(ctx, state)
          const payload = buildPayload(state)
          if (throttled('overview:' + (payload.ok ? 'ok' : 'bad') + ':' + (force ? 'f' : 'n'), 30000)) {
            logLine({ event: 'overview', ok: payload.ok, stale: payload.stale, refresh: force, errors: (payload.errors || []).map((e) => `${e.scope}:${e.code}`) })
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(payload))
        } catch (err) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, errors: [{ scope: 'overview', code: 'Error', message: String((err && err.message) || err) }] }))
        }
      },
    }))

    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: SETTINGS_PATH,
      auth: 'required',
      handler: async (req, res) => {
        try {
          const method = (req.method || 'GET').toUpperCase()
          if (method === 'PUT' || method === 'POST') {
            const guard = writeGuardReason(req)
            if (guard) {
              if (throttled('settings-guard', 10000)) logLine({ event: 'settings-guard', reason: guard, method })
              res.writeHead(guard.startsWith('content-type') ? 415 : 403, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: false, error: 'Forbidden', message: '跨站写请求已被拒绝' }))
              return
            }
            const body = await readBody(req)
            let next = { ...state.settings }
            const rejected = []
            for (const [k, v] of Object.entries(body || {})) {
              if (k === 'cookie' || k === 'test') continue
              if (!WRITABLE_KEYS.has(k) || !isValidSetting(k, v)) { rejected.push(k); continue }
              next[k] = v
            }
            if (rejected.length && throttled('settings-reject', 10000)) logLine({ event: 'settings-reject', keys: rejected.join(',') })
            const isTest = !!(body && body.test === 'true')
            const cookieDraft = body && typeof body.cookie === 'string' ? body.cookie.trim() : ''

            const doWrite = async () => {
              const fail = []
              if (cookieDraft) {
                try { await ctx.credentials.set(SESSION_REF, cookieDraft) }
                catch (err) { fail.push(String((err && err.message) || err)) }
              }
              state.settings = saveSettings(next)
              return fail
            }

            if (!isTest) {
              const fail = await doWrite()
              const out = await settingsPayload(ctx, state)
              if (fail.length) {
                out.ok = false
                out.error = 'CredWriteFailed'
                out.message = '凭据写入失败（其余设置已保存）：' + fail.join(' / ')
              } else {
                state.at = 0
              }
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify(out))
              return
            }

            // 测试：用表单里的 cookie（或已保存的）调用一次 TokenPlus；通过才写盘
            const savedCookie = cookieDraft || null
            const probeSettings = { ...next }
            let probeRes
            try {
              // 临时使用草稿 cookie 走一次查询，不落盘
              probeRes = await fetchTokenPlusUsage(ctx, state, probeSettings, savedCookie)
            } catch (err) {
              probeRes = { ok: false, code: 'Error', message: String((err && err.message) || err) }
            }
            const send = (obj) => {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify(obj))
            }
            if (!probeRes.ok) {
              send({ ok: false, error: probeRes.code, message: probeRes.message, saved: false })
              return
            }
            const fail = await doWrite()
            if (fail.length) {
              send({ ok: false, error: 'CredWriteFailed', saved: false, message: '连接正常，但凭据写入失败：' + fail.join(' / ') })
              return
            }
            state.data = probeRes
            state.at = Date.now()
            state.error = null
            send({ ok: true, error: null, message: '连接正常', saved: !!cookieDraft })
            return
          }
          const out = await settingsPayload(ctx, state)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(out))
        } catch (err) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: String((err && err.message) || err) }))
        }
      },
    }))

    const schedule = (fn, ttl) => {
      const timer = setInterval(async () => {
        try { await fn() } catch { /* 忽略 */ }
      }, Math.max(POLL_MIN_MS, Number(ttl) || 60000))
      if (timer && typeof timer.unref === 'function') timer.unref()
      return () => clearInterval(timer)
    }
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => {
        const stop = schedule(() => refresh(ctx, state), state.settings.refreshMs)
        disposers.push(stop)
        return stop
      })
    }
  }

  const cleanup = () => { for (const d of disposers) { try { d && d() } catch { /* 忽略 */ } } }
  liveDisposers.push(cleanup)

  if (typeof root.inject === 'function') {
    const fiber = root.inject(['webServer', 'credentials'], start)
    const cancel = typeof fiber === 'function' ? fiber
      : (fiber && typeof fiber.dispose === 'function') ? () => fiber.dispose()
        : null
    if (cancel) disposers.push(cancel)
  } else start(root)

  return cleanup
}
