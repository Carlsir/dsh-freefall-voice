/** 真实设备错误与启动途中停止检查：由发行包 RuntimeManager 启动真实 Python。
 * input:  发行包、本机受管 Python、真实语音运行端与无效的设备索引
 * output: 真实 PortAudio 错误、再次启动、途中取消和恢复的原生断言及 JSON 结果
 * pos:    公开仓库集成检查；失败立即退出，运行数据存放在临时目录
 * 一旦我被更新，务必更新我的开头注释，以及所属文件夹的 md。
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = await mkdtemp(join(tmpdir(), 'dsh-freefall-voice-check-'));
process.env.FREEFALL_DATA_DIR = dataDir;
const { RuntimeManager } = await import('../index.js');
const records = [];
const record = (name, value) => {
  records.push({ name, time: new Date().toISOString(), ...value });
  process.stdout.write(`${name} ${JSON.stringify(value)}\n`);
};
const waitState = async (manager, wanted) => {
  const deadline = Date.now() + 30_000;
  while (manager.snapshot().state !== wanted) {
    if (Date.now() >= deadline) assert.fail(`等待 ${wanted} 超时：${JSON.stringify(manager.snapshot())}`);
    await new Promise((resolve) => setTimeout(resolve, 35));
  }
  return manager.snapshot();
};
const previous = process.env.FREEFALL_MIC_DEVICE;
const manager = new RuntimeManager();
try {
  process.env.FREEFALL_MIC_DEVICE = '999999';
  const failed = await manager.start();
  assert.equal(failed.state, 'error');
  assert.match(failed.detail, /运行端退出/);
  assert.equal(manager.child, null);
  record('start_failure_reported', { snapshot: failed });
  await assert.rejects(() => manager.start().then(async () => {
    const state = await waitState(manager, 'error');
    throw new Error(state.detail);
  }), /运行端退出/);
  record('start_failure_can_retry_and_reports_again', { state: manager.snapshot() });
  delete process.env.FREEFALL_MIC_DEVICE;
  const starting = manager.start();
  const pid = manager.child.pid;
  const rapidStop = manager.stop();
  assert.equal(manager.snapshot().state, 'stopping');
  const stopped = await Promise.all([starting, rapidStop]);
  assert.equal(stopped[0].state, 'stopping');
  assert.equal(stopped[1].state, 'idle');
  assert.equal(manager.child, null);
  record('stop_while_starting_releases_child', { pid, snapshots: stopped });
  const restarted = await manager.start();
  const newPid = manager.child.pid;
  assert.notEqual(newPid, pid);
  assert.equal(restarted.state, 'running');
  const after = await manager.stop();
  assert.equal(after.state, 'idle');
  record('restart_after_cancel_succeeds', { pid: newPid, snapshot: after });
} finally {
  if (previous === undefined) delete process.env.FREEFALL_MIC_DEVICE;
  else process.env.FREEFALL_MIC_DEVICE = previous;
  await manager.dispose();
  await rm(dataDir, { recursive: true, force: true });
}
