# TokenPlus 限额余量（dsh-tokenplus-balance）

## 1. 功能

在 DSH 界面提供一个悬浮小标签，显示当前 TokenPlus API Key 的**限额余量**。点击小标签展开详细面板，显示当前 Key 名称、限额、已用、剩余、使用率、重置周期、下次重置时间、是否已超出限额与计价时段（忙/闲）；支持手动刷新、拖动位置。

面板与设置弹窗自动贴合屏幕边缘：水平钳进视口，垂直按挂件上下可用空间自动展开，内容过多时面板内滚动。

## 2. 使用

- 小标签默认显示在窗口右下角，可拖动；位置记在 localStorage。
- 点击小标签 → 展开详情面板，面板自动避让屏幕边缘。
- 点击「刷新」立即重新拉取 TokenPlus 数据。
- 点击「设置」可配置：
  - 显示计价时段（忙/闲）开关；
  - 挂件背景不透明度（0–100%，步进 5%，只淡出背景与投影，文字与描边不变）；
  - Key 掩码（留空按凭据 `MOO_API_KEY` 自动匹配，仅内部匹配，**不显示**）；
  - 刷新间隔（最小 30 秒）；
  - TokenPlus session cookie（可选）。

## 3. 计价时段（忙/闲）

按 DeepSeek 原厂口径（北京时间，UTC+8）：

- **忙时（高峰价）**：工作日（周一至周五）09:00–12:00、14:00–18:00；
- **闲时（优惠价）**：其余时段及周末全天，价格约为高峰一半。

面板显示当前状态与「多少小时/分钟后转忙/转闲」倒计时，挂件悬停提示同步显示。法定节假日无法在前端判断，按工作日处理；面板中在「计价时段」一行注明口径。

## 4. 数据来源与配置

- TokenPlus 没有用 API Key 查询限额的公开接口，插件通过网页登录态只读查询：`tokflow_session` cookie → `GET /portal/api/v1/auth/session` → `GET /portal/api/v1/accounts/{id}/api-keys`，读取对应 Key 的 `budget`。
- `tokflow_session` 优先读凭据 `TOKENPLUS_SESSION`，未设置时自动读取本机 Firefox 的 `cookies.sqlite`（profile 默认 `67lykcek.default`）。
- 用凭据 `MOO_API_KEY` 的前 6 位与后 3 位生成掩码匹配 API Key；也可在设置里手动填写 Key 掩码。匹配到的 Key 只在面板显示名称，不显示掩码。
- 设置文件：`~/.dsh/.dsh-tokenplus-balance-settings.json`；日志：`~/.dsh/.dsh-tokenplus-balance.log`。

## 5. 限制

- 依赖 TokenPlus 网页登录态，cookie 过期后需要重新登录或更新 `TOKENPLUS_SESSION`。
- 仅显示单个 API Key 的限额余量，不做历史统计。
- 计价时段不判断法定节假日。
- 只读查询，不修改 TokenPlus 任何数据。

## 6. 开发与发布

- 源代码：`lib/index.js`（宿主端，注册路由与注入脚本）、`assets/widget.js`（浏览器端挂件）。
- 发布前检查：`node --check assets/widget.js`、`node --check lib/index.js`。
- `package.json` 已含 `dsh.bundle.patch`、`dshhub` 展示块、`author/repository/homepage/bugs`，并附 MIT `LICENSE` 与 `CHANGELOG.md`。
- 上架步骤见 `docs/PUBLISHING.md`。
