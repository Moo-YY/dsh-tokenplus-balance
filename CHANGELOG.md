# 变更日志

## 0.2.1（2026-12-27）

- **接入 DSH 宿主 HTTP 路由准入**：`widget.js`、`overview.json`、`settings.json` 三个 `webServer.register` 路由显式声明 `auth: 'required'`，不再依赖旧版宿主忽略鉴权字段的行为；跨站写请求的 Origin/Host/`Sec-Fetch-Site` 与 `Content-Type` 校验保留为纵深防御。
- **声明 DSH 版本要求**：`package.json` 增加 `engines.dsh: ">=0.2.3"`（该版本起 `WebRoute.auth` 生效，`<0.2.3` 的宿主会忽略路由鉴权字段，因此不再支持）。
- 补齐目录要求的“未接入路由准入”提示清理依据。

## 0.2.0（2026-12-24）

- **设置与详情面板自动贴合屏幕边缘**（参考 dsh-aliyun-balance 的 placePanel）：水平方向钳进视口，垂直方向比较挂件上下剩余空间自动向上/向下展开，动态 maxHeight（≤70vh、≤560px）超出在面板内滚动；设置表单展开、窗口 resize、数据刷新时重新计算。
- **面板不再显示 API Key 掩码**，改为显示当前 Key 的**名称**（未命名时显示「（未命名）」）；Key 匹配仍可用 `MOO_API_KEY` 或设置里的掩码（仅内部匹配，不显示）。
- **新增计价时段（忙/闲）**：按 DeepSeek 原厂口径（北京时间工作日 09:00–12:00、14:00–18:00 为忙时高峰价，其余时段及周末为闲时优惠价），显示当前忙闲与下次切换倒计时，挂件悬停提示同步显示。法定节假日前端无法单独判断，按工作日处理。
- **新增挂件背景不透明度调节**：设置里 0–100%（步进 5%），只淡出背景与投影，描边和文字不变（与 dsh-aliyun-balance 语义一致）；偏好存 localStorage。
- 新增「显示计价时段（忙/闲）」开关。
- 补齐发布元数据：LICENSE（MIT）、CHANGELOG.md、`package.json` 的 author/repository/homepage/bugs 与 `dshhub` 展示块，移除 `private`，版本升至 0.2.0。

## 0.1.0（2026-12-24）

- 首个可用版本：悬浮小标签显示当前 TokenPlus API Key 限额余量，点开详情面板（限额/已用/剩余/使用率/重置周期/下次重置/状态），支持手动刷新、拖动位置与设置（Key 掩码、刷新间隔、session cookie）。
