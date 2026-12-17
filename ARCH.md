<!--
input:  DSH 插件接口、Freefall 上游源码和 Windows 运行时依赖
output: 仓库各目录的职责导航
pos:    dsh-freefall-voice 根目录的架构说明
-->

# 架构说明

- `index.js`、`client.js`、`cordis.patch.yml`、`locale/`、`icon.svg`：宿主控制、侧栏按钮、挂载与本地化。
- `runtime/voice_worker.py`、`runtime/pydeps/`、`runtime/requirements.lock`：真实语音运行端和固定依赖；`runtime/mcp_bridge.mjs`、`runtime/mcp_stdio.py`：九工具入口。
- `freefall/src/`、`freefall/LICENSE`：Freefall 0.2.0 源码副本与许可；`THIRD_PARTY_NOTICES.md`、`third_party_licenses/`：第三方许可原文。
- `tests/`：真实进程的生命周期与设备错误检查；`docs/`：验证记录与真实页面截图；`package.json` 与发行归档用于安装和版本发布。

> 一旦我所属的文件夹有所变化，请更新我。
