/** 真实语音运行端生命周期检查：直接使用发行包导出的 RuntimeManager，不模拟子进程。
 * input:  发行包 index.js、本机受管 Python、真实麦克风与屏幕采集
 * output: 并发启动、停止、意外退出与停用释放的原生断言和 JSON 结果
 * pos:    公开仓库集成检查；断言失败直接退出，使用隔离的数据目录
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
const waitFor = async (manager, wanted) => {
  const deadline = Date.now() + 30_000;
  while (manager.snapshot().state !== wanted) {
    if (Date.now() >= deadline) assert.fail(`等待 ${wanted} 超时：${JSON.stringify(manager.snapshot())}`);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return manager.snapshot();
};
const record = (name, extra) => {
  const value = { name, time: new Date().toISOString(), ...extra };
  records.push(value);
  process.stdout.write(`${JSON.stringify(value)}\n`);
};
const manager = new RuntimeManager();
try {
  const started = Date.now();
  const pending = manager.start();
  const firstPid = manager.child?.pid;
  assert.equal(typeof firstPid, 'number');
  assert.equal(manager.start().constructor, Promise);
  assert.equal(manager.child.pid, firstPid);
  record('single_process_on_concurrent_start', { pid: firstPid, snapshot: await pending });
  assert.equal((await waitFor(manager, 'running')).state, 'running');
  assert.equal(manager.child.pid, firstPid);
  const stopRequests = [manager.stop(), manager.stop()];
  assert.equal(stopRequests[0], stopRequests[1]);
  const firstStopped = await Promise.all(stopRequests);
  assert.equal(manager.child, null);
  assert.deepEqual(firstStopped, [firstStopped[0], firstStopped[0]]);
  record('concurrent_stop_releases', { pid: firstPid, elapsedMs: Date.now() - started, snapshot: firstStopped[0] });

  await manager.start();
  const secondPid = manager.child?.pid;
  assert.notEqual(secondPid, firstPid);
  await waitFor(manager, 'running');
  assert.equal((await manager.start()).state, 'running');
  assert.equal(manager.child.pid, secondPid);
  process.kill(secondPid, 'SIGTERM');
  const crashed = await waitFor(manager, 'error');
  assert.match(crashed.detail, /运行端已退出/);
  assert.equal(manager.child, null);
  record('unexpected_exit_enters_error', { pid: secondPid, snapshot: crashed });

  await manager.start();
  const thirdPid = manager.child?.pid;
  assert.notEqual(thirdPid, secondPid);
  await waitFor(manager, 'running');
  await manager.dispose();
  const disposed = manager.snapshot();
  assert.equal(manager.child, null);
  assert.deepEqual(disposed, { state: 'idle', detail: '插件已停用' });
  assert.throws(() => manager.start(), /已停用/);
  record('dispose_releases_worker', { pid: thirdPid, snapshot: disposed });
} finally {
  await manager.dispose();
  await rm(dataDir, { recursive: true, force: true });
}
