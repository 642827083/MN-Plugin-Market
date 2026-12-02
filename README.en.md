<p align="center">
  <img src="assets/readme-banner.webp" alt="MN Plugin Market: subscribe to catalogs, link plugins, check for updates, and restore backups" width="100%">
</p>

<p align="center">
  <a href="LICENSE"><img alt="Noncommercial License" src="https://img.shields.io/badge/license-Noncommercial-285dc5?style=flat-square"></a>
  <a href="https://github.com/642827083/MN-Plugin-Market/releases/latest"><img alt="Release 1.0.0" src="https://img.shields.io/badge/release-v1.0.0-285dc5?style=flat-square"></a>
  <img alt="MarginNote 4.4.5+" src="https://img.shields.io/badge/MarginNote-4.4.5%2B-142344?style=flat-square">
  <img alt="macOS | iPadOS" src="https://img.shields.io/badge/platform-macOS%20%7C%20iPadOS-1d2a4a?style=flat-square">
</p>

<p align="center"><a href="README.md">简体中文</a> · <b>English</b></p>

<h1 align="center">MN Plugin Market</h1>

**MN Plugin Market** is a standalone plugin manager for MarginNote 4 and 5. Subscribe to catalogs, link installed extensions, and track compatible GitHub releases from MarginNote. The manager backs up the installed version before replacing it so you can roll back later.

## ✨ Features

| Feature | What it does |
| --- | --- |
| **Catalog subscriptions** | Subscribe to Joe233333's catalog, add a remote `plugins.json`, or import a local file. Filter by tag and link installed extensions in bulk. |
| **Direct GitHub tracking** | Enter `owner/repo` or a GitHub repository URL to track releases with `.mnaddon` installers. The manager can identify sources using `repository` or `homepage` in an installed extension's manifest, or you can link a repository manually. |
| **Update reminders and channels** | Check manually, on startup, or on a schedule. Choose stable or prerelease versions and find an update compatible with your MarginNote version. |
| **Package validation and rollback** | Check the downloaded package format and extension ID. Back up the installed version before replacing it and try to restore it if replacement fails. Restore a local backup or reinstall an older GitHub release from the details view. |
| **Organization and backups** | Use favorites, groups, personal notes, an archive for disabled extensions, configuration import and export, and redacted diagnostic logs. |

## 🚀 Installation

1. Use **MarginNote 4.4.5 or later** and turn on **Allow uncertified extensions** in the extension settings.
2. Download the latest **.mnaddon** from [GitHub Releases](https://github.com/642827083/MN-Plugin-Market/releases/latest), open it with MarginNote, and follow the prompts.
3. Open **MN Plugin Market** and subscribe to Joe233333's catalog from the **Plugin Catalog** tab. You can also add the [catalog subscription URL](https://raw.githubusercontent.com/642827083/MN-Plugin-Market/main/catalog/plugins.json) manually.

## 🧭 Quick reference

| To do this | Use these controls |
| --- | --- |
| **Import a catalog file** | In **Plugin Catalog**, choose **Import from File** and open a local `plugins.json`. |
| **Link installed extensions** | Choose **Link Installed Extensions** beside the catalog, or scan local extensions and link a GitHub repository manually. |
| **Track an individual extension** | Add the GitHub repository URL or `owner/repo`, then check the available releases. |
| **Update or roll back** | Open the extension's details and choose a compatible update, an earlier release, or a local backup. Restart MarginNote when prompted after installation or replacement. |

## 🔒 Data and limitations

- The optional GitHub token is stored locally and used for GitHub API requests. Configuration exports and diagnostic logs omit the plaintext token.
- Catalog subscriptions, update checks, and downloads depend on network access and installers attached to releases. Installation depends on each release's MarginNote requirements.

## 🧩 Publishing a compatible extension

- Attach the release `.mnaddon` file to the GitHub release. Keep `Test` out of the stable installer's name.
- For automatic linking from an installed extension, add `"repository": "owner/repo"` to `mnaddon.json`.
- If different versions have different requirements, add `versions.json` at the repository root with the minimum MarginNote version for each supported release.

```json
{
  "1.0.0": "4.4.5",
  "2.0.0": "5.0.0"
}
```

A remote catalog can be a plugin array or an object with `name` and `plugins`. Host the file on GitHub Raw or a CDN.

```json
{
  "name": "Example MarginNote catalog",
  "plugins": [
    {
      "id": "cn.marginnote.focus-next",
      "name": "Focus Switch",
      "author": "Joe233333",
      "summary": "Mind-map card navigation",
      "repo": "642827083/Focus-Switch",
      "tags": ["Study", "Cards"]
    }
  ]
}
```

## 🛠 Development

```bash
npm ci
npm run check
npm test
npm run build
npm run build:release
```

The development build creates `MN Plugin Market Test.mnaddon`. The release build creates `MN Plugin Market-v<version>.mnaddon`. Joe233333's catalog is available in [catalog/plugins.json](catalog/plugins.json).

## 🙏 Acknowledgments

- [mn-docs](https://mn-docs.museday.top), the community-maintained MarginNote extension API documentation.
- The MarginNote team and the [MarginNote Chinese community](https://bbs.marginnote.com.cn).

## 📄 License

[Noncommercial License](LICENSE) © 2026 [Joe233333](https://github.com/642827083).
