# MN Plugin Market

兼容 MarginNote 4 / MarginNote 5 的独立插件市场：支持直接追踪任意 GitHub 仓库的 Release、自动捕捉最新版本、下载校验与原子替换更新、历史版本回滚与更新提醒。

## 安装与订阅

从 [1.0.0 正式版](https://github.com/642827083/MN-Plugin-Market/releases/tag/v1.0.0) 下载 `MN Plugin Market-v1.0.0.mnaddon`，在 MarginNote 中打开并启用。最低支持 MarginNote 4.4.5。

打开「插件目录」，点「一键订阅乔木Joe的插件目录」。订阅后可按标签筛选，或点「绑定已安装插件」。[目录订阅链接](https://raw.githubusercontent.com/642827083/MN-Plugin-Market/main/catalog/plugins.json)

## 核心功能

- **GitHub 仓库直接追踪（Obsidian BRAT 模式）**：输入 `owner/repo` 或完整 GitHub 链接即可监控仓库最新 Release 与 `.mnaddon` 附件，无需依赖个人网盘或中心列表维护。
- **全盘扫描与本地绑定**：扫描 MarginNote 安装目录下的全部插件（兼容 `cn.marginnote.*`、`marginnote.extension.*` 等任意 `addonid`），支持自动识别 `mnaddon.json` 中的 `repository` / `homepage` 或手动绑定 GitHub 仓库。
- **安全下载与原子替换**：
  - 校验 ZIP 魔数与 `mnaddon.json` 中的 `addonid`，拦截代理返回的 HTML 假页面或不同插件的误覆盖；
  - 替换前自动备份旧版本目录，移动失败自动回滚，完成后提示重启 MarginNote 生效。
- **更新提醒与通道选择**：支持手动检查、启动检查与周期定时检查（`startup` / `6h` / `24h` / `7d` / `off`），有更新时工具栏图标切换提示徽标；支持 Formal（正式版）/ Pre-release（测试版）通道切换与多附件（正式包 vs `Test.mnaddon`）区分。
- **兼容回退与历史版本**：支持插件仓库根目录的 `versions.json` 版本兼容映射，以及直接在详情弹窗浏览历史 Releases 与本地备份快速回滚。
- **索引源、停用归档与备份**：支持订阅远程 `plugins.json` 索引源、在线渲染过滤安全的 `README.md`、插件停用归档区、收藏/分组/个人备注，以及配置合并导出导入与脱敏诊断日志。

在「插件目录」中可以订阅在线索引，也可以点「从文件导入」选择本机的 `plugins.json`。导入后，点该目录旁的「绑定已安装插件」即可批量关联本机插件。目录名称和作者相同的文件会更新原目录，没有目录名称时按文件名匹配。

## 开发者适配规范（推荐）

为了让插件在 MN Plugin Market 中获得最佳体验，插件仓库推荐遵循以下轻量约定：

1. 在 GitHub Releases 上传后缀为 `.mnaddon` 的安装包附件（建议正式包名不含 `Test` 字样，以便默认自动优先匹配）。
2. （可选）在 `mnaddon.json` 中增加 `"repository": "owner/repo"` 字段，用户本地安装后即可自动关联该 GitHub 仓库。
3. （可选）在仓库根目录放置 `versions.json`（键为插件版本号，值为最低 MarginNote 版本），当新版提高系统要求时，旧版 MarginNote 用户可自动匹配最高兼容版本：

```json
{
  "1.0.0": "4.4.5",
  "2.0.0": "5.0.0"
}
```

### 远程索引源 JSON 格式

支持托管在 GitHub Raw / CDN 上的 JSON 文件（数组或 `{ "name": "...", "plugins": [...] }` 对象）：

```json
{
  "name": "示例 MN 插件源",
  "plugins": [
    {
      "id": "cn.marginnote.focus-next",
      "name": "Focus Switch",
      "author": "乔木Joe",
      "summary": "快速切换卡片焦点与学习进度工具",
      "repo": "642827083/Focus-Next",
      "tags": ["效率", "卡片"]
    }
  ]
}
```

## 开发与构建

```sh
npm install
npm run check
npm test
npm run build
```

默认构建产物为仓库根目录的 `MN Plugin Market Test.mnaddon`。
