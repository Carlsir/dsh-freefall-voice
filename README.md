<!--
input:  DSH 插件包安装接口、Windows 受管 Python、Freefall 桌面语音运行端与本仓库验证结果
output: 可下载发行包的安装、启停、配置入口、隔离边界、许可与复核说明
pos:    dsh-freefall-voice 的公开项目首页
一旦我被更新，务必更新我的开头注释，以及所属文件夹的 md。
-->

# dsh-freefall-voice

DeepSeek Harness（DSH）的 Freefall 桌面语音控制插件。在 DSH 左侧栏点启动，运行端打开麦克风、读取屏幕、理解语音、规划任务，并把动作交给 Windows 鼠标键盘执行器。点停止结束运行端并释放桌面输入。

[![GitHub release](https://img.shields.io/github/v/release/Carlsir/dsh-freefall-voice)](https://github.com/Carlsir/dsh-freefall-voice/releases) ![Windows x64](https://img.shields.io/badge/platform-Windows%20x64-0078d4) ![License MIT](https://img.shields.io/badge/license-MIT-green)

![DSH 侧栏空闲状态](docs/screenshots/idle.png) ![DSH 侧栏启动状态](docs/screenshots/running.png)

左图是启动前的麦克风入口，右图是点击后宿主创建运行端的界面；启动完成后的页面与进程检查如下文所述。

## 功能

- **侧栏启停**：注册 `sidebar.panellist/freefall-voice`，位于「插件」与「自动化任务」之间。每次请求由宿主校验，页面每秒读取真实进程状态。
- **桌面语音**：声音由 `make_stt("deepseek:asr")` 转成指令，屏幕由 `make_backend("auto")` 送入规划模型。模型返回动作，经过 `SafetyGate` 后由实时 Windows 执行器处理。
- **运行端清理**：停止命令马上释放仍按住的键并取消后续分发；运行端退出时释放麦克风、屏幕捕获、任务库和遥测。插件停用同样执行清理。
- **九个 Freefall MCP 工具**：`freefall_observe`、`freefall_run_task`、`freefall_task_status`、`freefall_tasks`、`freefall_act`、`freefall_point`、`freefall_decide`、`freefall_stop`、`freefall_set_mode`。DSH 模型可用它们主动观察、规划和执行桌面任务；这些工具的启动由 `@deepseek-ai/dsh-mcp-client` 管理。

## 从 Release 安装

需要 Windows x64、可运行的 DeepSeek Harness 桌面版，以及 DSH 自带受管 Python 3.12。下载 [Releases](https://github.com/Carlsir/dsh-freefall-voice/releases) 的 `dsh-freefall-voice-0.2.0.tgz` 和 `SHA256SUMS.txt`。发行包携带 Windows x64 编译的运行时依赖，无需 npm 安装依赖或编译原生模块。

在带 `dsh` 命令的终端中，把归档装进所需 profile；下面用 `desktop` 举例：

```powershell
dsh plugin --profile desktop add .\dsh-freefall-voice-0.2.0.tgz
dsh --profile desktop
```

安装后重启对应 profile，在**插件**管理中启用 `dsh-freefall-voice`。旧版 DSH 的 `dsh plugin add` 省略 profile 参数，按已安装版本的 `dsh plugin --help` 使用对应形式。官方说明见 [打包与安装插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)。

安装来源是版本固定的本地 `.tgz`；标签发布后先核对 `SHA256SUMS.txt`。如果 DSH 已运行，重启只影响该 profile。撤销安装执行 `dsh plugin --profile desktop remove dsh-freefall-voice`，随后重启 DSH。

## 使用

1. 在左侧栏点击麦克风图标「启动桌面语音控制」。
2. 等状态进入「正在监听语音」。说出目标，例如「打开记事本」。画面进入任务阶段时按钮仍可停止。
3. 点击「停止桌面语音控制」释放输入。任务进行中按两次 Esc 也可停止。

运行端独立于浏览器页面；关闭页面不会停止正在执行的桌面任务，插件停用或停止按钮才会清理宿主运行端。需要停止模型请求时，使用侧栏停止按钮。

## 模型与凭据

发行包当前固定使用 DeepSeek：

| 工作 | 模型入口 |
|---|---|
| 语音识别 | `deepseek:asr` |
| 屏幕规划 | `deepseek:deepseek-flash` |
| 操作前安全决策 | `structured:deepseek:deepseek-flash` |

在启动 DSH 的环境中提供 `DEEPSEEK_API_KEY`，或提供已有的 `Deepseek_API`。宿主把需要的凭据显式传给子进程，运行端在必要时把 `Deepseek_API` 映射为 `DEEPSEEK_API_KEY`。凭据不写入发行包、页面或诊断消息。

模型名称与 `SafetyGate` 配置在 `runtime/voice_worker.py`。页面当前提供启停和状态，没有模型下拉框；替换模型需要修改运行端并重启插件。Freefall 的上游配置还支持 `~/.config/freefall/config.toml`；保持当前入口时，只有运行端实际读取的项会影响它。

## 配置项

| 宿主环境变量 | 默认值 | 作用 |
|---|---|---|
| `FREEFALL_PYTHON` | `%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe` | 选择 Python 3.12；语音运行端与 MCP 桥均使用它。DSH 安装在别的目录时设置显式路径。 |
| `FREEFALL_DATA_DIR` | `%USERPROFILE%\.dsh\freefall-voice` | 运行端工作目录；`runs/` 遥测与任务数据库在这里创建。测试给出独立临时目录。 |
| `FREEFALL_MIC_DEVICE` | 系统默认输入设备 | 指定 PortAudio 输入设备索引。语音运行端从宿主继承它。 |

安装后的运行端从**包目录**加载 `runtime/pydeps/` 与 `freefall/src/`，不依赖开发工作区。MCP 工具由 `cordis.patch.yml` 注册，使用独立 Node 桥透传 stdio。宿主进程的 Node 与 Electron 属性由 `cordis.patch.yml` 中动态表达式解析；其启动目标来自已安装的 profile，不使用某台开发机器的绝对目录。

## 输入、输出与边界

| 对象 | 实际行为 |
|---|---|
| 麦克风 | 真实 PortAudio 输入，16 kHz、单声道 PCM；发送到模型识别。 |
| 屏幕 | Freefall 通过所选显示后端捕获画面，交给规划模型；验证时使用 Windows 全屏采集。 |
| 模型请求 | 语音文本或音频特征、必要屏幕帧与规划上下文发送给已配置的服务；Freefall 源码可审计请求实现。 |
| 桌面动作 | `Executor(live=True)` 调用 Windows 输入后端；真实运行能打开应用。执行器与规划分发由 `KillSwitch` 控制。 |
| 遥测 | `FREEFALL_DATA_DIR/runs/` 保存任务记录，`tasks.sqlite` 保存任务状态；它们是可含任务上下文的数据文件。 |
| 控制桥 | `POST /api/dsh-freefall/control` 只在 DSH 已认证的同源请求内可用，JSON 动作为 `start`、`stop`、`status`。 |
| 诊断 | 运行端 stdout 使用 JSONL 状态；stderr 保留给依赖与错误，宿主只保留最后 6000 字符。 |

### 操作授权模型

这是会自动操作桌面的工具。`SafetyGate` 使用 `live=True`、`confirmations=False`、`confirm=None` 与危险动作检测。无需再次确认的动作在模型完成任务规划后直接输入；模型认为需要用户二次确认的动作保持未同意状态并被门控拒绝，因为侧栏入口没有交互确认终端。页面没有单独的确认队列，也没有针对任意第三方应用操作的沙箱。计划阶段可能读取所有可见屏幕内容；请在了解任务与数据的机器上启动。

## 兼容性与已知限制

- 已在 Windows 11 x64、DSH Desktop `0.3.0-rc.3`、受管 CPython 3.12.14 与 Node 24.22.3 上验证。原生依赖固定在 `runtime/pydeps` 与 `runtime/requirements.lock`，面向 Windows x64 CPython 3.12；其他系统或其他 Python ABI 需要安装对应的 Freefall `[voice,local-stt]` 依赖并复测。
- `sidebar.panellist` 原生行为把插件内容放入外层的行按钮。本包保留该结构，在内部注册真正的启停按钮，以样式隐藏外层重复标题。DSH 升级可能改变侧栏结构，安装后需核对按钮。
- 模型选择与凭据在启动环境中配置，未提供浏览器设置面板。要采用其他模型或供应商，需要修改运行端中的模型规格，并按所选供应商安装依赖、设置凭据及端点。
- 完整语音链路实测开放记事本，三次识别与执行成功。其他应用、键盘组合、长任务和中断正进行的模型请求尚未逐项实测。启动等待 30 秒后的超时、停止等待 8 秒后的强制终止、停用路径的 3 秒清理定时器及异常协议输出分支已经实现，尚未取得独立触发证据。
- 详情见 [验证记录](docs/verification.md)。

## 开发与重新打包

Git 仓库保存 JavaScript、Python 接入代码、Freefall 源码、测试、文档与许可；编译后的 `runtime/pydeps/` 仅随 Release 的 `.tgz` 交付，不写入 Git 历史。需要运行桌面语音或重新打包时，先取得对应版本的发行包：

```powershell
tar -xzf .\dsh-freefall-voice-0.2.0.tgz
Set-Location .\package
npm run check
$env:FREEFALL_PYTHON = "C:\Path\to\python.exe"
npm run test:runtime
npm run test:mcp
npm pack --pack-destination ..\release
```

解压目录已包含固定版本的依赖与发行清单；改写 `freefall/src` 或运行端后重新执行最后一条命令即可。更新第三方依赖时应从 Freefall 的依赖声明重新解析，通过受管 CPython 3.12 目标安装到 `runtime/pydeps`，并更新 `runtime/requirements.lock`、`THIRD_PARTY_NOTICES.md` 与许可材料。`tests/` 不进入发行归档；贡献代码先恢复匹配版本的运行依赖，再运行上述测试。

目录导航见 [根架构说明](ARCH.md)。测试运行时持有真实麦克风和屏幕访问；进程测试不发出语音指令，`test:mcp` 验证初次握手与九工具清单。开源贡献请附复现命令、平台版本和观察结果。

## 致谢与许可

桌面语音识别、屏幕规划、门控与执行能力来自 [Freefall](https://github.com/walidboulanouar/freefall)，本包固定导入其 0.2.0 源码基线 `4ddb9ab5ba59b7576f63ae4d8a7423344bd25bee`。本仓库的 DSH 接入与打包代码采用 [MIT](LICENSE)。Freefall 的 [MIT 许可](freefall/LICENSE) 与第三方组件清单及原文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)；第三方组件保留各自版权和许可。
