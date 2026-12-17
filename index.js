/**
 * input:  DSH 宿主 webServer 路由、包内语音运行端与依赖、受管 Python 3.12 与模型环境变量
 * output: 提供 /api/dsh-freefall/control，单实例启动、查询、停止真实桌面语音运行端并在插件卸载时清理
 * pos:    dsh-freefall-voice 的宿主入口，连接侧栏 Client 按钮与独立 Python 运行进程
 * 一旦我被更新，务必更新我的开头注释，以及所属文件夹的 md。
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const inject = ['webServer'];

const ROUTE = '/api/dsh-freefall/control';
const READY_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 4096;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PYTHON = process.env.FREEFALL_PYTHON || path.join(homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe');
const WORKER = path.join(HERE, 'runtime', 'voice_worker.py');
const DATA_DIR = path.resolve(process.env.FREEFALL_DATA_DIR || path.join(homedir(), '.dsh', 'freefall-voice'));

/** 单个宿主的运行端状态；所有 HTTP 请求只访问这一个实例。 */
export class RuntimeManager {
  constructor() {
    this.state = 'idle';
    this.detail = '尚未启动';
    this.child = null;
    this.id = null;
    this.input = null;
    this.stderr = '';
    this.disposed = false;
    this.ready = null;
    this.stopping = null;
    this.stopFinish = null;
    this.stdoutRest = '';
  }

  snapshot() {
    return { state: this.state, detail: this.detail };
  }

  settleReady() {
    if (this.ready === null) return;
    this.ready(this.snapshot());
    this.ready = null;
  }

  start() {
    if (this.disposed) throw new Error('Freefall 插件已停用');
    if (this.state === 'running' || this.state === 'starting' || this.state === 'stopping') return Promise.resolve(this.snapshot());

    this.stopping = null;
    this.stopFinish = null;
    this.state = 'starting';
    this.detail = '正在启动语音与桌面运行端';
    this.stderr = '';
    this.stdoutRest = '';
    this.id = randomUUID();
    mkdirSync(DATA_DIR, { recursive: true });
    const child = spawn(PYTHON, ['-u', WORKER], {
      cwd: DATA_DIR,
      env: {
        ...process.env,
        PYTHONPATH: [path.join(HERE, 'runtime', 'pydeps'), path.join(HERE, 'freefall', 'src')].join(path.delimiter),
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        PYTHONUNBUFFERED: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.input = child.stdin;
    const id = this.id;
    child.stdin.on('error', () => {});
    child.stdout.on('error', () => {});
    child.stderr.on('error', () => {});

    return new Promise((resolve) => {
      this.ready = resolve;
      const timer = setTimeout(() => {
        if (this.id !== id || this.state !== 'starting') return;
        this.fail('启动超时：运行端没有报告麦克风和屏幕已经就绪');
        child.kill();
      }, READY_TIMEOUT_MS);
      timer.unref();

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        if (this.id !== id) return;
        this.consumeProtocol(chunk);
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        if (this.id !== id) return;
        this.stderr = (this.stderr + chunk).slice(-6000);
      });
      child.on('error', (error) => {
        if (this.id !== id) return;
        this.stderr = `${this.stderr}\n${error.message}`.slice(-6000);
        this.fail(`运行端错误：${error.message}`);
      });
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        if (this.id !== id) return;
        const wasStopping = this.state === 'stopping';
        const reason = this.lastDiagnostic();
        this.child = null;
        this.input = null;
        this.id = null;
        this.stdoutRest = '';
        if (this.disposed || wasStopping) {
          this.state = 'idle';
          this.detail = '已停止，麦克风和桌面输入已释放';
        } else {
          this.state = 'error';
          this.detail = reason || `运行端已退出（${signal ?? `退出码 ${code}`}）`;
        }
        this.settleReady();
        if (this.stopFinish !== null) this.stopFinish();
        this.stopping = null;
        this.stopFinish = null;
      });
    });
  }

  stop() {
    if (this.child === null || this.state === 'idle' || this.state === 'error') return this.snapshot();
    if (this.stopping !== null) return this.stopping;
    this.state = 'stopping';
    this.detail = '正在停止语音与桌面输入';
    const child = this.child;
    const id = this.id;
    this.settleReady();
    let stopping;
    let finish;
    stopping = new Promise((resolve) => {
      let settled = false;
      let timer;
      finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.stopping === stopping) this.stopping = null;
        if (this.stopFinish === finish) this.stopFinish = null;
        resolve(this.snapshot());
      };
      timer = setTimeout(() => {
        if (this.id !== id) {
          finish();
          return;
        }
        this.fail('运行端未在限时内停止，已请求强制结束');
        child.kill();
      }, STOP_TIMEOUT_MS);
      timer.unref();
      child.once('close', finish);
    });
    this.stopping = stopping;
    this.stopFinish = finish;
    this.send('stop');
    return this.stopping;
  }

  send(line) {
    if (this.input === null || this.input.destroyed) return;
    this.input.write(`${line}\n`);
  }

  fail(detail) {
    if (this.id === null || this.disposed) return;
    const child = this.child;
    this.id = null;
    this.child = null;
    this.input = null;
    this.state = 'error';
    this.detail = detail;
    this.settleReady();
    if (this.stopFinish !== null) this.stopFinish();
    if (child !== null) {
      child.stdin.destroy();
      child.kill();
    }
  }

  lastDiagnostic() {
    const lines = this.stderr.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const line = lines.findLast((item) => /(?:Error|Exception|Traceback|DENIED|错误|异常)/i.test(item)) ?? lines.at(-1);
    return line ? `运行端退出：${line.slice(0, 500)}` : '';
  }

  consumeProtocol(chunk) {
    const combined = this.stdoutRest + chunk;
    const lines = combined.split(/\r?\n/);
    this.stdoutRest = lines.pop() ?? '';
    if (this.stdoutRest.length > 65536) {
      this.fail('运行端协议输出超出限制');
      return;
    }
    for (const line of lines) {
      if (line.trim() === '') continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        this.fail('运行端发送了无法解析的协议消息');
        return;
      }
      if (message === null || typeof message !== 'object' || Array.isArray(message)) {
        this.fail('运行端发送了无效的协议消息');
        return;
      }
      this.consumeMessage(message);
      if (this.id === null) return;
    }
  }

  consumeMessage(message) {
    switch (message.type) {
      case 'stage':
        if (this.state === 'starting' || this.state === 'running') {
          this.detail = `正在启动：${String(message.detail ?? '')}`.slice(0, 300);
        }
        break;
      case 'activity':
        if (this.state === 'stopping') break;
        if (message.state === 'listening') {
          if (this.state === 'starting') {
            this.state = 'running';
            this.detail = '正在监听语音';
            this.settleReady();
          } else if (this.state === 'running') {
            this.detail = '正在监听语音';
          }
        } else if (message.state === 'busy' && this.state === 'running') {
          this.detail = '正在理解屏幕并执行指令';
        }
        break;
      case 'transcript':
      case 'result':
      case 'log':
      case 'microphone_status':
      case 'stopped':
        break;
      default:
        this.fail(`运行端发送了未知协议消息：${String(message.type).slice(0, 80)}`);
    }
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.child !== null) {
      const done = this.stop();
      const timer = setTimeout(() => {
        if (this.child !== null) this.child.kill();
      }, 3000);
      timer.unref();
      await done;
      clearTimeout(timer);
    }
    this.settleReady();
    this.state = 'idle';
    this.detail = '插件已停用';
  }
}

function writeJson(res, code, payload) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error('控制请求超出大小限制');
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('控制请求必须为 JSON 对象');
  return value;
}

export function apply(ctx) {
  const manager = new RuntimeManager();
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE,
    auth: 'required',
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        writeJson(res, 405, { error: '控制接口只接受 POST' });
        return;
      }
      try {
        const body = await readJson(req);
        let snapshot;
        switch (body.action) {
          case 'status':
            snapshot = manager.snapshot();
            break;
          case 'start':
            snapshot = await manager.start();
            break;
          case 'stop':
            snapshot = await manager.stop();
            break;
          default:
            throw new Error('未知控制动作');
        }
        writeJson(res, 200, snapshot);
      } catch (error) {
        writeJson(res, 400, { error: error.message });
      }
    },
  }), 'freefall-control: authenticated route');
  ctx.effect(() => () => manager.dispose(), 'freefall-control: voice runtime lifecycle');
}
