/**
 * input:  发行包 MCP 桥、受管 Python、包内 Freefall 依赖与源码、宿主进程环境
 * output: MCP 初始化、九个工具名称与一次真实 freefall_tasks 查询结果
 * pos:    公开仓库 MCP 连通性验证，不模拟 JSON-RPC 响应
 * 一旦我被更新，务必更新我的开头注释，以及所属文件夹的 md。
 */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const child = spawn(process.execPath, ['runtime/mcp_bridge.mjs'], { env: process.env, stdio: ['pipe', 'pipe', 'inherit'] });
child.stdout.setEncoding('utf8');
let buffer = '';
const waiting = new Map();
const exited = new Promise((resolveExit, rejectExit) => {
  child.once('error', rejectExit);
  child.once('close', (code, signal) => resolveExit({ code, signal }));
});
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    const waiter = waiting.get(message.id);
    if (waiter) { waiting.delete(message.id); waiter(message); }
  }
});
child.once('close', (code) => { for (const waiter of waiting.values()) waiter.reject(new Error(`MCP 桥退出 ${code}`)); waiting.clear(); });
function request(method, params) {
  const id = waiting.size + 1;
  return new Promise((resolveRequest, rejectRequest) => {
    const timer = setTimeout(() => { waiting.delete(id); rejectRequest(new Error(`MCP 请求超时：${method}`)); }, 38_000);
    waiting.set(id, (message) => { clearTimeout(timer); if (message.error) rejectRequest(new Error(JSON.stringify(message.error))); else resolveRequest(message.result); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  }).catch((error) => { child.kill(); throw error; });
}
const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'dsh-freefall-voice-test', version: '0.2.0' } });
assert.ok(init.serverInfo?.name);
child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
const list = await request('tools/list', {});
const names = list.tools.map((tool) => tool.name);
assert.equal(names.length, 9);
assert.ok(names.includes('freefall_tasks'));
const call = await request('tools/call', { name: 'freefall_tasks', arguments: {} });
assert.equal(call.isError, false);
assert.ok(Array.isArray(call.structuredContent?.result));
process.stdout.write(`${JSON.stringify({ init, names, tasksResult: call.structuredContent.result })}\n`);
child.stdin.end();
const outcome = await Promise.race([exited, new Promise((resolveTimeout) => setTimeout(() => resolveTimeout({ code: null, signal: null }), 5000))]);
if (outcome.code === null) { child.kill(); assert.fail('MCP 桥未随标准输入关闭结束'); }
assert.equal(outcome.code, 0);
