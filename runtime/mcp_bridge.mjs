/**
 * input:  DSH 宿主提供的 Node 与受管 Python、发行包内依赖与 Freefall 源码、MCP 标准输入输出
 * output: 将 stdio 透传给真实 Freefall MCP 服务端，提供九个桌面智能体工具
 * pos:    发行包内 MCP 启动桥，独立于侧栏语音运行端
 * 一旦我被更新，务必更新我的开头注释，以及所属文件夹的 md。
 */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const runtime = dirname(fileURLToPath(import.meta.url));
const root = dirname(runtime);
const python = process.env.FREEFALL_PYTHON || join(homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe');
const pydeps = join(runtime, 'pydeps');
const child = spawn(python, ['-B', join(runtime, 'mcp_stdio.py')], {
  env: {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    PYTHONPATH: [pydeps, join(root, 'freefall', 'src'), join(pydeps, 'win32'), join(pydeps, 'win32', 'lib')].join(';'),
  },
  stdio: ['inherit', 'inherit', 'pipe'],
});
child.stderr.setEncoding('utf8');
child.stderr.on('data', (chunk) => process.stderr.write(chunk));
process.stdin.on('close', () => child.stdin?.end());
process.stdin.on('end', () => child.stdin?.end());
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
child.on('error', (error) => {
  process.stderr.write(`Freefall MCP 启动失败：${error.message}\n`);
  process.exitCode = 1;
});
child.on('close', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
