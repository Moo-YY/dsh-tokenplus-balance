# 发布到插件市场（dsh-tokenplus-balance）

本文记录本插件的上架步骤（查证日期 2026-12-24）。各市场规则可能变化，操作前以对应仓库的 `CONTRIBUTING.md` 为准。

## 前置条件（本仓库已满足）

- [x] 公开 GitHub 仓库，默认分支有 `package.json`
- [x] `package.json` 声明非空 `dsh.bundle.patch`（`./cordis.patch.yml`）
- [x] `cordis.patch.yml` 在仓库根目录
- [x] 中英文展示元数据 `locale/en.json` / `locale/zh.json`
- [x] MIT `LICENSE`、`README.md`、`docs/DETAIL.md`、图标 `icon.svg`
- [x] `package.json` 含 `dshhub` 展示块（`schemaVersion: 1`）与 `keywords`（含 `dsh-plugin`、`deepseek-harness`）
- [x] 已移除 `private: true`，版本 `0.2.1`
- [x] `engines.dsh: ">=0.2.3"`，所有 `webServer` 路由声明 `auth: 'required'`（可清除目录中的 HTTP 路由风险披露）

## 渠道一：GitHub 仓库 + topic（自动发现）

1. 建公开仓库 `Moo-YY/dsh-tokenplus-balance`，推送本目录。
2. 给仓库加 topic `dsh-plugin`（可再加 `deepseek-harness`）。
3. 多个市场（1024 Store、dsh 社区商店、dsh-plugin-shop 等）会自动抓取带该 topic 的公开仓库并做静态校验，通过后自动收录。

```bash
gh repo create Moo-YY/dsh-tokenplus-balance --public --source=. --remote=origin --push
gh repo edit Moo-YY/dsh-tokenplus-balance --add-topic dsh-plugin --add-topic deepseek-harness
```

## 渠道二：npm 发布（解锁一键安装）

市场的一键安装命令读的是 npm 包，不发 npm 就只能「浏览模式」。

```bash
npm login          # 这台机器目前未登录 npm（npm whoami 报 ENEEDAUTH）
npm publish --access public
```

发布前确认 `package.json` 的 `name`（`dsh-tokenplus-balance`）在 npm 上未被占用、`version` 已递增，且 `files` 包含 `lib/assets/locale/docs/cordis.patch.yml/icon.svg/README.md/CHANGELOG.md/LICENSE`。

## 渠道三：awesome-dsh-plugin 目录（PR 投稿）

市场（dsh-market）读的是 `awesome-dsh-plugin/awesome-dsh-plugin` 生成的 `plugins.json`，**不接收投稿**；唯一投稿渠道是向该仓库提 PR：

1. 在 `data/plugins/` 新建 `Moo-YY__dsh-tokenplus-balance.yml`：

```yaml
url: https://github.com/Moo-YY/dsh-tokenplus-balance
name: Moo-YY/dsh-tokenplus-balance
category: usage
description:
  en: Show the remaining quota of the current TokenPlus API key as a floating widget with peak/off-peak pricing status.
  zh: 悬浮显示当前 TokenPlus API Key 的限额余量，并显示计价时段（忙/闲）与背景不透明度调节。
```

2. 一个 PR 最多 3 条；两个 README 由 `npm ci && node scripts/generate-readme.mjs` 生成，提交结果需与数据源一致。

## 发布后

- 在 DSH 中安装验证：`dsh plugin --profile desktop add dsh-tokenplus-balance@latest`（或插件市场一键安装）。
- 升级插件后刷新 DSH GUI；`widget.js` 每次现读，`Cache-Control: no-store`。
