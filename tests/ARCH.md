<!--
input:  发行包导出的宿主管理器、受管 Python 与真实设备
output: tests 中两组真实进程断言脚本说明
pos:    公开仓库测试目录
-->

# tests · 架构说明

- `check_runtime_manager.mjs`：并发启停、外部终止、停用与再次启动的真实进程断言。
- `check_worker_failures.mjs`：真实设备错误、启动途中取消与恢复断言。
- `probe-mcp.mjs`：实际初始化九工具、查询任务并核对桥接退出。

> 一旦我所属的文件夹有所变化，请更新我。
