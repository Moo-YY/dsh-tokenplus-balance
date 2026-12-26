# dsh-tokenplus-balance

TokenPlus API Key 限额余量看板（DSH 插件）。在 DSH 界面悬浮一个小标签，一眼看到**当前 API Key 在 TokenPlus 平台上的限额余量**，点开是详细面板。

```
● 当前 Key  12.34     ← 界面上浮着这一行（数字是你自己的）
```

## 功能

- **悬浮小标签**：显示当前 API Key 限额余量（例：`¥12.34`），颜色随使用率变化（绿/黄/红），悬停提示带当前计价时段（忙/闲）与倒计时。
- **详细面板**：当前 Key **名称**（不显示掩码）、限额、已用、剩余、使用率、重置周期、下次重置、状态、计价时段（忙时/闲时 + 多久后切换）、更新时间。
- **自动贴合屏幕边缘**：面板水平钳进视口，垂直方向按挂件上下可用空间自动向上/向下展开，高度超出可在面板内滚动；设置展开、窗口 resize、数据刷新时重新计算（参考 dsh-aliyun-balance）。
- **计价时段（忙/闲）**：按 DeepSeek 原厂口径——北京时间**工作日 09:00–12:00、14:00–18:00 为忙时（高峰价）**，其余时段及周末全天为闲时（优惠价，约半价）；显示忙闲状态与下次切换倒计时。前端无法判断法定节假日，按工作日处理（面板中标注口径）。
- **挂件背景不透明度**：设置里 0–100%（步进 5%），只淡出背景与投影，描边和文字不变（同 dsh-aliyun-balance 语义），偏好存 localStorage。
- **可配置**：是否显示计价时段、Key 掩码（仅内部匹配用，不显示；留空按凭据 `MOO_API_KEY` 自动匹配）、刷新间隔（最小 30 秒）、TokenPlus session cookie（可选）。
- **手动刷新、可拖动位置**（位置记在 localStorage）。

## 数据来源

TokenPlus 没有用 API Key 读限额的公开接口，插件用**网页登录态**只读查询：

1. `tokflow_session` cookie：优先凭据 `TOKENPLUS_SESSION`，否则读 Firefox 的 `cookies.sqlite`（profile 默认 `67lykcek.default`）。
2. `GET /portal/api/v1/auth/session` → 当前账户 id、csrf_token。
3. `GET /portal/api/v1/accounts/{id}/api-keys` → 各 Key 的 `budget`（`limit_amount`、`current_period_used_amount`、`usage_percent` 等）。
4. 用凭据 `MOO_API_KEY` 的前 6 位/后 3 位生成掩码匹配对应 API Key；匹配不到时用设置里的 Key 掩码；再不行用唯一带限额的 Key。

只读（仅 GET），不修改 TokenPlus 任何数据。

## 安装

需要 DSH `>= 0.2.3`：插件通过宿主 `webServer` 路由准入（每条路由声明 `auth: 'required'`，由 DSH 校验登录态）暴露前端资源与设置接口；旧版 DSH 会忽略该字段，因此已在 `package.json` 的 `engines.dsh` 中限制最低版本。

在 DSH 中用 Plugin Manager 安装（本地目录或 npm 包）：

- 本地目录：把本目录放到固定位置，然后对 DSH 说「装上这个插件」或调用 `plugin_manager install_bundle`。
- npm 包（发布后）：`dsh plugin --profile desktop add dsh-tokenplus-balance@latest`。
- 插件市场（上架后）：在插件市场搜索「TokenPlus 限额余量」一键安装。

安装后在 profile 的 `cordis.patch.yml` 中启用（entryId 带前缀：`include:dsh-tokenplus-balance`）。升级或改代码后刷新 DSH GUI 即可生效（widget.js 由服务端每次现读，`Cache-Control: no-store`）。

## 配置

- 界面面板里的「设置」：
  - 显示项 → 是否显示计价时段（忙/闲）；
  - 挂件背景不透明度（0–100%）；
  - Key 掩码（留空按 `MOO_API_KEY` 自动匹配，仅用于匹配，不显示）；
  - 刷新间隔（秒，最小 30）；
  - TokenPlus session cookie（可选，留空用 Firefox cookie）。
- 凭据：`TOKENPLUS_SESSION`（可选，覆盖 Firefox cookie）、`MOO_API_KEY`（用于匹配 Key）。
- 本地设置文件：`~/.dsh/.dsh-tokenplus-balance-settings.json`。
- 日志：`~/.dsh/.dsh-tokenplus-balance.log`（最多 200 行，节流写入）。

## 限制

- 依赖浏览器的 TokenPlus 登录态，cookie 过期后需要重新登录或更新 `TOKENPLUS_SESSION`。
- 仅显示单个 API Key 的限额余量，不做历史统计。
- 计价时段按 DeepSeek 原厂口径推算，不判断法定节假日。
- 只读查询，不改 TokenPlus 任何数据。

## 发布

本插件已按 DSH 插件市场要求在 `package.json` 中补充 `author`、`repository`、`homepage`、`bugs`、`dshhub` 展示块与 `dsh.bundle`，并附带 `LICENSE`（MIT）与 `CHANGELOG.md`。发布步骤见 `docs/PUBLISHING.md`。

## 许可证

MIT
