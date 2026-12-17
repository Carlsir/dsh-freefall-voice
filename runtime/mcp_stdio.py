"""通过发行包内 Freefall 源码启动 MCP stdio 服务。

input:  发行包内 Freefall 源码、runtime/pydeps 与 DSH 宿主进程
output: 标准输出上报 MCP JSON-RPC，提供九个 Freefall 桌面工具
pos:    独立于侧栏运行端的 MCP 子进程入口，由发行包挂载配置调用
一旦我被更新，务必更新我的开头注释，以及所属文件夹的 md。
"""

from freefall.cli import main

raise SystemExit(main(["mcp"]))
