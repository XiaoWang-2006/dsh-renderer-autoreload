# DSH Renderer AutoReload — DeepSeek Harness 渲染进程自动恢复

<div align="center">

**Renderer 崩了，页面自己回来。**

为 DeepSeek Harness Desktop 打造的原生 renderer 自动恢复补丁与右侧栏状态面板：**只重载崩溃的页面**，不模拟点击，不重启整个 Harness。

[![License: MIT](https://img.shields.io/badge/License-MIT-d43f4f.svg)](LICENSE)
[![DSH Desktop](https://img.shields.io/badge/DSH%20Desktop-0.3.0--rc.5%20%C2%B7%20Windows-a52a3d.svg)](#兼容性)
[![Tests](https://img.shields.io/badge/tests-21%20passing-e05252.svg)](#测试)
[![Local only](https://img.shields.io/badge/local--only-no%20telemetry-6b7280.svg)](#隐私与本地数据)

[English overview](#english-overview) · [安装](#安装) · [状态面板](plugin/README.md) · [安全边界](SECURITY.md) · [MIT](LICENSE)

</div>

![DSH Renderer AutoReload：Renderer 崩了，页面自己回来](docs/social-preview.png)

> [!IMPORTANT]
> 这是一个**会修改本机 DSH Desktop 程序归档**的实验性原生补丁，不是 DeepSeek 官方功能，也不会修复驱动、硬件或 DSH 自身缺陷。当前只对 **Windows DSH Desktop `0.3.0-rc.5`** 的已验证 `lib/main.js` 开放安装；其他版本会安全拒绝。

> [!TIP]
> **DSH 插件安装地址（复制到“插件 → 添加插件”）：**
> `https://github.com/XiaoWang-2006/dsh-renderer-autoreload`
>
> 仓库根目录本身就是可安装的 DSH bundle，不用填 `/plugin`。插件负责只读状态面板；要先获得自动恢复能力，请完成下方[第一步：原生守护安装](#第一步安装原生守护)，再重启 DSH。

## 没有它 vs 装了它：同一个崩溃，两种体验

### 未安装：先弹“无法使用”，只能手动处理

![真实设备截图：原版 DSH Desktop 的 renderer 崩溃弹窗](docs/assets/crash-popup.png)

*真实设备截图（未启用原生守护）：页面进程崩溃后，原版 DSH Desktop 弹出“DeepSeek Harness 无法使用 / 应用无法启动或已意外停止”，提示 `Desktop renderer exited: crashed`。此时用户只能退出、重启或禁用插件并重启，正在进行的任务会被打断。*

### 已安装并重启一次：弹窗还没来得及出现，页面已经回来

安装原生守护并重新打开 DSH 后，renderer 再次崩溃时会先经过主进程里的 `render-process-gone` 守护：它按 300 ms 起步的退避时间重新加载**仅受影响的页面**；`did-finish-load` 后记录 `renderer-ready`，右侧栏随即显示 **“已恢复，继续守护”**。因此通常不会再走到原版致命错误路径——**你看到的是页面自动恢复，而不是那个“无法使用”的阻断弹窗**。

只有 60 秒窗口超过 6 次、页面正在关闭或 reload 本身失败时，守护才会停止并把控制交回原版致命错误处理；这不是“永不弹窗”的承诺，而是有边界的自动恢复。

## 它解决什么问题

DSH Desktop 偶发 renderer 崩溃时（例如页面白屏、`STATUS_ACCESS_VIOLATION` 或 `STATUS_BREAKPOINT`），默认处理会走原版致命错误路径并弹出“无法使用”提示，需要人工处理。对于正在跑长任务的人来说，这很令人沮丧。

**DSH Renderer AutoReload** 在原版 `render-process-gone` 的位置加入一个小型原生守护：

```mermaid
flowchart LR
    A["renderer 异常退出"] --> B{"clean-exit / 正在退出？"}
    B -- 是 --> C["正常关闭，不干预"]
    B -- 否 --> D["仅对崩溃的 webContents 重载"]
    D --> E["did-finish-load：记录恢复耗时"]
    D --> F{"60 秒内超过 6 次？"}
    F -- 是 --> G["停止自动恢复并报告致命错误"]
    F -- 否 --> H["下一次恢复继续，指数退避 300ms → 5s"]
```

它不模拟鼠标或键盘，不偷偷点击“重启”，也不会重启整个 Harness 主进程。恢复行为完全发生在 Electron 主进程内。

配套的 **DSH Renderer Patch** 是一个只读的 DSH 右侧栏面板，用中文或英文实时展示：补丁是否已安装、当前主进程是否已加载守护、本次运行恢复次数、最近事件和失败状态。

## 亮点

- **真原生恢复**：`window.webContents.reload()` 由 Electron 主进程直接执行。
- **有边界的自动化**：指数退避，60 秒窗口最多 6 次；超限或 reload 失败即停止并交给原版 `reportFatal`，不陷入无限刷新。
- **谨慎写入**：只接受白名单中的原版 `lib/main.js` SHA-256；未知版本、未知补丁一律不写。
- **备份与可回滚**：写入前保存并通过哈希校验原始 `main.js`；回滚同样验证安装记录。
- **写入后自检**：安装后重新读取归档中的 `main.js` 并逐字节比较，`doctor` 可进一步校验整个归档。
- **可观测**：状态 JSON + 追加式事件日志（超过 1 MB 自动截尾），右侧栏面板每 2.5 秒刷新。
- **本地优先**：零网络请求、零遥测、零模型调用；纯 Node.js 内置模块。
- **测试可复现**：21 项自动化测试只在临时目录/归档夹具上运行，不碰真实 `app.asar`。

## 仓库结构

| 路径 | 职责 |
| --- | --- |
| [`package.json`](package.json) · [`cordis.patch.yml`](cordis.patch.yml) | 仓库根的公开 DSH bundle 清单：可从 GitHub URL 直接安装，同时保留原生 CLI |
| [`apply.mjs`](apply.mjs) | 原生补丁 CLI：`status` / `install` / `rollback` / `doctor` |
| [`lib/asar.cjs`](lib/asar.cjs) | ASAR 归档读取、哈希校验、原地追加与头恢复 |
| [`lib/patch.cjs`](lib/patch.cjs) | 生成并验证注入 Electron 主进程的守护源码 |
| [`plugin/`](plugin/README.md) | **DSH Renderer Patch** 实现：右侧栏只读状态面板、中英文本地化、宿主桥接；由根包导出 |
| [`test/`](test/patch.test.cjs) · [`plugin/test/`](plugin/test/plugin.test.mjs) | 原生运行时夹具 + 面板/状态解析测试 |
| [`tools/`](tools/analyze-asar.cjs) | 维护者诊断脚本：查看归档布局与完整性，只读 |
| [`SECURITY.md`](SECURITY.md) | 写入范围、备份、升级与漏洞报告 |

## 兼容性

| 项目 | 状态 |
| --- | --- |
| 操作系统 | **Windows** 上实测；本发布不支持 macOS/Linux 自动安装 |
| DSH Desktop | **`0.3.0-rc.5`** 已实测安装并捕获真实 renderer 崩溃后恢复 |
| 可补丁原版指纹 | `lib/main.js` SHA-256 `70bd4320625b0237c1842e571d10aedfa1cd174e07c5a97555c345916e5ba5ab` |
| Node.js（CLI/测试） | **24.x**，实测 `v24.13.0`；运行时零 npm 依赖 |
| 状态面板 | Windows 实测；已用 DSH `0.3.0-rc.5` 自带插件管理器在**全新隔离 profile 从 GitHub URL 实际拉取并安装 `1.1.0`**，bundle 清单、Host 入口与 Client 导出验证通过 |

> [!NOTE]
> 兼容的是**主程序特定构建**，不是“所有 rc.5 安装”这一模糊范围。DSH 升级、重装或切到其他语言包后，`main.js` 可能变化，`doctor` / `install` 会报告不支持并拒绝覆盖。请等待明确适配。

本仓库发布前的实测结果：`doctor` 校验 **21,463** 个归档条目全部通过；当前主进程加载原生守护；实际 renderer 崩溃后约半秒内自动回到就绪状态，右侧栏面板显示“已恢复，继续守护”。

**GitHub URL 安装独立复验：** 使用真实 DSH Desktop `0.3.0-rc.5` 自带的 `dsh plugin --profile smoke-renderer add https://github.com/XiaoWang-2006/dsh-renderer-autoreload`，在没有历史插件、没有本地源码的空隔离 profile 中完成下载安装。pnpm 报告 `+ dsh-renderer-autoreload 1.1.0`；profile 的 `dsh.profile.bundles` 自动加入 `dsh-renderer-autoreload`，依赖记录为 `github:XiaoWang-2006/dsh-renderer-autoreload`，安装目录包含根 `package.json`、`cordis.patch.yml`、`plugin/index.js` 与 `plugin/client.js`，Host 入口成功导入且包版本为 `1.1.0`。验证只使用临时隔离目录，没有改动你正在使用的 DSH profile。

## 安装

需要 **Windows + Node.js 24+** 和已安装的 DSH Desktop `0.3.0-rc.5`。安装分为两步：先运行一次原生守护安装，再把仓库作为 DSH 插件从 GitHub URL 加入。**只在 DSH 里添加插件不会自动写入 `app.asar`**；想让页面在崩溃后自动回来，必须完成第一步。先完全退出正在运行的 DSH，保存好工作。

### 第一步：安装原生守护

```powershell
git clone https://github.com/XiaoWang-2006/dsh-renderer-autoreload.git
cd dsh-renderer-autoreload

# 只读检查：先看指纹、完整性、补丁状态
node apply.mjs doctor
node apply.mjs status

# 只对白名单原版执行；会自动备份原始 main.js
node apply.mjs install
```

安装成功后**重新打开 DSH Desktop 一次**，让主进程加载新模块。之后：

```powershell
node apply.mjs status
# 或在仓库根目录
npm run status
```

默认程序路径是 `D:\DeepSeek Harness\resources\app.asar`。安装在其他位置时，显式传入 `--app-dir` 或 `--asar`，安装、查看、回滚要用同一个路径：

```powershell
node apply.mjs install --app-dir "E:\Apps\DeepSeek Harness"
node apply.mjs status  --app-dir "E:\Apps\DeepSeek Harness"
node apply.mjs rollback --app-dir "E:\Apps\DeepSeek Harness"
```

也可以通过 `DSH_DESKTOP_APP_DIR`、`DSH_DESKTOP_ASAR` 或 `DSH_RENDERER_AUTORELOAD_DIR` 环境变量配置。

> [!WARNING]
> 不要把 `node apply.mjs install` 当成通用 DSH 升级脚本。它**不是** npm 的 `install` 生命周期；只有显式运行这个命令才会写入。首次使用请先看 [`SECURITY.md`](SECURITY.md)。

### 第二步：安装右侧栏状态面板

原生守护负责恢复，状态面板负责让你看见它在做什么。二者相互独立：

1. 确保已经完成上面的原生安装并重启过 DSH。
2. 打开 DSH 的 **插件 → 添加插件**，粘贴 **`https://github.com/XiaoWang-2006/dsh-renderer-autoreload`** 并安装。不要加 `/plugin`：根包已经通过 `dsh.bundle`、`exports` 和 `cordis.patch.yml` 声明 Host 插件、右侧栏 Client、图标与双语文案。DSH 会从 GitHub 拉取仓库到本机 profile，无需预先克隆或单独 npm 安装。
3. 启用 **DSH Renderer Patch / DSH Renderer 补丁**。右侧栏会出现 **Renderer 补丁 / Renderer Patch** 标签，并在页面加载后打开一次。
4. 离线或本地开发也可以选择本地目录：指向**仓库根目录**（与 URL 安装相同），或指向 [`plugin/`](plugin/README.md) 实现目录。推荐用根目录或上面的 URL，和公开安装路径完全一致。
5. 面板只读：停用或卸载它**不会**撤销已写入的原生补丁。要移除原生守护，请执行下一节的回滚。

> 上面的 GitHub URL 安装方式已独立复验：在全新的隔离 profile 中由真实 DSH 插件管理器拉取 `v1.1.0`，自动加入 bundle 与依赖列表，并成功导入 Host 入口。首次安装仍需要网络；若你的网络无法访问 GitHub，请使用第 4 步的本地目录方式。

状态含义：

| 面板状态 | 含义 |
| --- | --- |
| 保护中 / 已就绪 / 已恢复，继续守护 | 原生守护正在当前主进程工作 |
| 已安装，等待重启 DSH | 磁盘补丁已写入，但当前进程尚未加载；完全退出并重开 DSH |
| 尚未安装原生补丁 | `main.js` 仍是原版，崩溃时不会自动重载 |
| 需要适配新版本 | 原版或补丁指纹与记录不匹配，通常发生在 DSH 升级后；不要强行覆盖 |
| 自动恢复失败 / 已停止自动恢复 | 重载失败，或 60 秒窗口超过 6 次；按原版致命错误处理 |

更多面板细节（接口 `/__dsh-patch/status`、配置键、本地化）见 [`plugin/README.md`](plugin/README.md)。

## 回滚与卸载

先完全退出 DSH，然后在**仓库根目录**执行：

```powershell
node apply.mjs rollback
# 自定义安装路径时加相同的 --app-dir / --asar
node apply.mjs status
```

回滚只会恢复“本工具安装且哈希仍一致”的原版页面入口；若安装记录、备份或当前归档对不上，会拒绝继续，避免把其他版本写坏。成功后重新打开 DSH，行为回到安装前。之后可以在 DSH 插件管理中停用或卸载 **DSH Renderer Patch**（包名 `dsh-renderer-autoreload`），并在确认不再需要后自行删除 `%USERPROFILE%\.dsh\renderer-autoreload`。

## CLI 参考

| 命令 | 写入？ | 用途 |
| --- | --- | --- |
| `node apply.mjs status [--json]` | 否 | 查看 `lib/main.js` 指纹、补丁状态、当前主进程是否加载、本次运行统计和最近事件 |
| `node apply.mjs doctor [--json]` | 否 | 校验归档完整性（条目数、失败项）并显示状态 |
| `node apply.mjs install` | **是** | 只有受支持的原版指纹才继续：备份 → 生成补丁 → 原地追加 → 回读验证 → 写安装记录 |
| `node apply.mjs rollback` | **是** | 校验记录、备份和归档后恢复原版，写入 `rolledBackAt`，清理运行状态与事件 |
| `node apply.mjs help` | 否 | 显示用法 |

通用选项：`--asar <app.asar>`、`--app-dir <安装目录>`、`--json`。`DSH_RENDERER_AUTORELOAD_DIR` 可重定向状态、备份和日志目录。

## 如何工作

1. **检查**：读取 `app.asar` 的 `lib/main.js`，计算 SHA-256，只接受表中原版构建或本工具已有管理记录的补丁。
2. **生成**：在靠近原始 `render-process-gone` 处理器的位置替换为自包含的 ESM 兼容 JavaScript，并调用 `node --check` 验证语法。
3. **备份**：把原始 `main.js` 字节写入状态目录的 `main.original.js`，写后核验哈希。
4. **原地更新**：DSH Desktop 在 Windows 上保持 `app.asar` 打开，重命名归档常会失败。因此追加新的 `main.js` 数据，并只重定向目录条目；事务与失败恢复逻辑在 `lib/asar.cjs`。
5. **自检**：重新读取 `lib/main.js` 并与补丁字节比较，写 `installation.json`。不匹配则报错，不会静默成功。
6. **运行时守护**：监听 `render-process-gone`；忽略正常 `clean-exit`、退出中或已销毁窗口；清理共享纹理状态后按退避安排 `webContents.reload()`。`did-finish-load` 记录恢复耗时；每 60 秒超过 6 次或重载抛错则写 `gave-up` / `reload-failed` 并调用原版 `reportFatal`。

### 状态文件

默认位于 `%USERPROFILE%\.dsh\renderer-autoreload`：

| 文件 | 内容 |
| --- | --- |
| `installation.json` | 版本、原版/补丁 SHA-256、大小、归档哈希、安装时间、回滚时间 |
| `main.original.js` | 写入前的原始 `lib/main.js` 精确备份 |
| `status.json` | 原生守护的当前状态、PID、恢复次数、上次恢复耗时 |
| `events.jsonl` | 最近事件（如 `renderer-gone`、`reload-scheduled`、`reload-requested`、`renderer-ready`）；超过 1 MB 保留尾段 |

## 隐私与本地数据

- 守护只写本地状态目录；面板只向同源 DSH 宿主端点 `/__dsh-patch/status` 读取摘要。
- 没有 HTTP 客户端、遥测、更新检查或第三方依赖。
- 不上传会话、日志、API Key 或任何用户内容。
- 状态/事件会包含进程 PID、崩溃原因、退出码、耗时等技术字段，不包含聊天内容。

## 测试

```powershell
npm test
# 或按部分执行：
node --test test/*.test.cjs
node --test plugin/test/*.test.mjs
```

当前 **21 / 21** 通过：原生引擎 **6** 项、DSH 状态面板/解析 **15** 项。测试只在临时目录和内存归档夹具上运行，不读取真实凭据，也不会修改真实 `app.asar`。覆盖包括：

- 受支持原版夹具可生成语法有效补丁；
- renderer 崩溃只触发单次原生重载、正常退出不处理；
- 连续崩溃采用有上限的指数退避，超过安全次数后停止；
- 窗口关闭/取消时可清除待执行重载；
- 安装/回滚记录、版本/哈希不匹配、缺归档、损坏事件与缓存失效；
- DSH 面板路由、本地化、客户端注册与导出元数据。

## 故障排查

- **“不在已验证版本列表中”**：`main.js` 已变化。不要绕过校验；查看 `doctor --json`，等待兼容适配或使用其他安装。
- **已安装但运行状态未显示“正在保护”**：完全退出 DSH 再打开；托盘驻留不算退出。
- **反复白屏/自动恢复很快达到上限**：先彻底退出 DSH 并执行 `node apply.mjs rollback`。若同时有 WHEA、显卡驱动复位、其他程序崩溃或蓝屏，请排查硬件/驱动，本补丁不是根因修复工具。
- **归档完整性检查失败**：停止安装/回滚，保留状态目录并先恢复原版 DSH 安装；不要继续让工具写入。

## Contributing

欢迎兼容性报告与带夹具的 PR：新 DSH 版本适配、ASAR 边界测试、弹窗/提示体验和更多只读诊断。请勿提交真实 `app.asar`、凭据或私人日志；所有示例数据应脱敏或合成。

## English overview

**DSH Renderer AutoReload** is a local-first recovery tool for DeepSeek Harness Desktop on Windows. Without it, a crashed renderer reaches DSH's fatal-error dialog (“DeepSeek Harness cannot be used”) and needs manual recovery. With the native guard active, the main process handles `render-process-gone`, reloads **only the crashed renderer**, and brings the page back before that dialog has a chance to appear. Exponential backoff (300 ms → 5 s) and a cap of six reloads per 60 seconds bound the automation. The repository root is also a DSH plugin bundle: paste `https://github.com/XiaoWang-2006/dsh-renderer-autoreload` in **Plugins → Add plugin** to install the bilingual, read-only sidebar status panel; install the native guard first and restart DSH once. URL installation of v1.1.0 was verified in a fresh isolated profile with the real DSH 0.3.0-rc.5 plugin manager.

The installer refuses unknown builds, backs up the exact original `lib/main.js`, patches only a SHA-256-whitelisted DSH Desktop `0.3.0-rc.5` archive, verifies the written payload, and provides a hash-checked rollback. It does not call a model, use the network, restart the whole app, synthesize input, or repair hardware/driver faults. Verified on Windows DSH Desktop `0.3.0-rc.5` with Node.js `24.13.0`; 21 automated tests pass. Start with `node apply.mjs doctor`, then read [Security & safety](SECURITY.md) before installing. Other DSH builds and platforms are not yet supported.

## 许可证与声明

[MIT](LICENSE)。这是社区项目，不是 DeepSeek 官方产品或官方支持功能；“DeepSeek”“DeepSeek Harness”仅用于说明兼容对象。原生修改存在风险，请阅读 [`SECURITY.md`](SECURITY.md) 并保留备份与回滚记录。
