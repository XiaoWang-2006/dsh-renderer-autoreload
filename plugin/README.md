# DSH Renderer 补丁

**DSH Renderer 补丁**是原生 renderer 自动恢复补丁的只读状态面板。界面完整名称为 **DSH Renderer 补丁**（英文 **DSH Renderer Patch**），右侧栏标签使用紧凑名称 **Renderer 补丁**（英文 **Renderer Patch**），DSH 包名为 `dsh-renderer-autoreload`。公开仓库根目录就是可安装 bundle，本目录保存面板的 Host/Client 实现与测试。

在 DSH 的 **插件 → 添加插件**粘贴 `https://github.com/XiaoWang-2006/dsh-renderer-autoreload` 即可安装；该方式已在全新的隔离 profile 中用真实 DSH `0.3.0-rc.5` 插件管理器实际拉取并安装 `1.1.0`，bundle 清单与 Host 入口验证通过。也可以离线选择仓库根目录。安装面板不会自动安装原生守护，请先按[主说明](../README.md#安装)运行 `node apply.mjs install` 并重启一次 DSH。

## 它做什么

- 检查 `app.asar` 中的 `lib/main.js` 是否是已安装的自动恢复版本。
- 检查当前运行的主进程是否已经加载原生守护模块。
- 显示本次运行已恢复的 renderer 次数、最近窗口的崩溃/恢复上限、上次恢复耗时和最近事件。
- 面板每 2.5 秒自动刷新（Host 每 3 秒采样一次）；状态来自原生补丁自己写入的安装记录、运行状态和事件日志。

## 在哪里看

插件启用后，右侧栏会出现 **Renderer 补丁** 标签，并在页面加载后自动打开一次；面板标题显示完整名称 **DSH Renderer 补丁**。也可以在右侧栏的标签入口中重新打开。

面板显示的主要状态：

| 状态 | 含义 |
| --- | --- |
| 保护中 / 已就绪 / 已恢复，继续守护 | 原生守护模块已在当前主进程中运行 |
| 已安装，等待重启 DSH | 磁盘补丁已写入，但当前主进程尚未加载它；完全退出并重开 DSH |
| 尚未安装原生补丁 | 当前 `main.js` 为原版，renderer 崩溃时不会自动重载 |
| 需要适配新版本 | 主程序哈希与安装记录不匹配，通常是 DSH 已升级；先适配并测试新版本，不要盲目重复安装 |
| 自动恢复失败 / 已停止自动恢复 | 自动重载失败，或短时间内崩溃次数超过上限 |

## 只读与限制

- 本插件**只读**：不会修改 `app.asar`、安装记录或配置，也不会调用模型或访问外部网络。
- 停用或卸载本插件只会隐藏/移除这个面板，**不会撤销已经写入主程序的原生补丁**，自动恢复仍然继续工作。
- 撤销原生补丁请在仓库根目录使用 [`node apply.mjs rollback`](../README.md#回滚与卸载)。
- 补丁只恢复 renderer 页面，不会修复底层硬件或系统问题。如果反复崩溃并伴随 WHEA、其他程序崩溃或意外重启，应先排查系统稳定性。
- DSH 升级后若 `main.js` 变化，面板会显示“需要适配新版本”；此时不要重复安装旧补丁。

## 默认读取位置

- 程序归档（默认值）：`D:\DeepSeek Harness\resources\app.asar`
- 补丁状态目录：`%USERPROFILE%\.dsh\renderer-autoreload`
- 状态接口：`GET /__dsh-patch/status`

可通过插件配置里的 `asarPath`、`stateDir` 或环境变量 `DSH_DESKTOP_ASAR`、`DSH_RENDERER_AUTORELOAD_DIR` 覆盖。宿主会自动探测正在运行的 DSH Desktop；需要指向其他安装时使用这些覆盖项。

## 开发与测试

```powershell
node --test test/*.test.mjs
```

测试只使用临时目录和内存中的归档夹具，不会改动真实的 `app.asar`。
