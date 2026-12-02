<p align="center">
  <img src="assets/readme-banner.webp" alt="MN Plugin Market：订阅目录、绑定插件、检查更新及备份回滚" width="100%">
</p>

<p align="center">
  <a href="LICENSE"><img alt="非商业许可" src="https://img.shields.io/badge/license-Noncommercial-285dc5?style=flat-square"></a>
  <a href="https://github.com/642827083/MN-Plugin-Market/releases/latest"><img alt="正式版 1.0.0" src="https://img.shields.io/badge/release-v1.0.0-285dc5?style=flat-square"></a>
  <img alt="MarginNote 4.4.5+" src="https://img.shields.io/badge/MarginNote-4.4.5%2B-142344?style=flat-square">
  <img alt="macOS | iPadOS" src="https://img.shields.io/badge/platform-macOS%20%7C%20iPadOS-1d2a4a?style=flat-square">
</p>

<p align="center"><b>简体中文</b> · <a href="README.en.md">English</a></p>

<h1 align="center">MN Plugin Market</h1>

**MN Plugin Market** 是兼容 MarginNote 4 和 5 的独立插件市场。在 MarginNote 里订阅插件目录、关联已安装的插件，并跟踪 GitHub 发布的兼容更新。更新前会备份旧版本，方便需要时回滚。

## ✨ 功能

| 功能 | 说明 |
| --- | --- |
| **订阅插件目录** | 一键订阅乔木Joe的插件目录，也可订阅远程 `plugins.json` 或导入本地文件。支持按标签筛选，并批量绑定本机已安装的插件。 |
| **直接追踪 GitHub** | 输入 `owner/repo` 或 GitHub 仓库链接，追踪该仓库的 Release 和 `.mnaddon` 安装包。可根据已安装插件清单中的 `repository` 或 `homepage` 识别来源，也可手动绑定。 |
| **更新提醒与通道** | 支持手动、启动时或定期检查。可选正式版或预发布通道，按照最低 MarginNote 版本选择可用的兼容更新。 |
| **安装校验与回滚** | 校验下载包格式和插件 ID，替换前备份旧版本。替换失败时尝试恢复。可从本地备份回滚，也可在详情里重新安装旧版 Release。 |
| **整理与备份** | 支持收藏、分组、个人备注、停用归档、配置导入导出和脱敏诊断日志。 |

## 🚀 安装

1. 使用 **MarginNote 4.4.5 或以上**，在扩展设置开启「允许未认证的扩展」。
2. 从 [GitHub Releases](https://github.com/642827083/MN-Plugin-Market/releases/latest) 下载最新 **.mnaddon**，用 MarginNote 打开并按提示安装。
3. 打开 **MN Plugin Market**。在「插件目录」点击「一键订阅乔木Joe的插件目录」。也可手动添加 [目录订阅地址](https://raw.githubusercontent.com/642827083/MN-Plugin-Market/main/catalog/plugins.json)。

## 🧭 用法速查

| 我要做什么 | 在哪里操作 |
| --- | --- |
| **从文件添加目录** | 在「插件目录」选择「从文件导入」，打开本机的 `plugins.json`。 |
| **关联已经安装的插件** | 在目录旁选择「绑定已安装插件」，或扫描本机插件后手动绑定 GitHub 仓库。 |
| **追踪单个插件** | 添加 GitHub 仓库链接或 `owner/repo`，再检查该仓库的可用版本。 |
| **更新或回滚** | 在插件详情里选择兼容更新、旧版 Release 或本地备份。安装或替换完成后，按提示重启 MarginNote。 |

## 🔒 数据与限制

- GitHub Token 可选，在本机保存，用于 GitHub API 请求。配置导出和诊断日志不包含明文 Token。
- 目录订阅、检查更新和下载依赖网络及仓库发布的安装包。是否能安装某个版本取决于该版本对 MarginNote 的要求。

## 🧩 插件仓库接入

- 将正式 `.mnaddon` 添加到 GitHub Release 附件，正式包名避免使用 `Test`。
- 想让已安装插件自动关联仓库，可在 `mnaddon.json` 设置 `"repository": "owner/repo"`。
- 若不同插件版本要求不同的 MarginNote 版本，可在仓库根目录用 `versions.json` 声明最低兼容版本。

```json
{
  "1.0.0": "4.4.5",
  "2.0.0": "5.0.0"
}
```

远程目录支持插件数组，也支持包含 `name` 和 `plugins` 的对象。目录文件可托管在 GitHub Raw 或 CDN 上。

```json
{
  "name": "示例 MarginNote 插件目录",
  "plugins": [
    {
      "id": "cn.marginnote.focus-next",
      "name": "Focus Switch",
      "author": "乔木Joe",
      "summary": "切换脑图卡片焦点",
      "repo": "642827083/Focus-Switch",
      "tags": ["学习", "卡片"]
    }
  ]
}
```

## 🛠 开发

```bash
npm ci
npm run check
npm test
npm run build
npm run build:release
```

开发构建生成 `MN Plugin Market Test.mnaddon`。正式构建生成 `MN Plugin Market-v<版本号>.mnaddon`。乔木Joe的目录文件保存在 [catalog/plugins.json](catalog/plugins.json)。

## 🙏 致谢

- [mn-docs](https://mn-docs.museday.top)——社区维护的 MarginNote 插件 API 文档。
- MarginNote 团队与 [MarginNote 中文社区](https://bbs.marginnote.com.cn)。

## 📄 许可

[非商业许可](LICENSE) © 2026 [乔木Joe](https://github.com/642827083)。
