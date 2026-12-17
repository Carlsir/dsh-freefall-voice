"""Freefall 桌面语音运行端。

input:  Freefall 的 microphone、VAD、STT、屏幕采集、SafetyGate、Brain、Executor 与模型服务
output: 通过标准输出上报 JSON 状态；把语音意图交给真实 Windows 鼠标键盘执行器
pos:    DSH 插件 runtime 的独立 Python 进程，由宿主按钮启动和停止
一旦我被更新，务必更新我的开头注释，以及所属文件夹的 md。
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import os
import sys
import threading
from pathlib import Path

import numpy as np
import sounddevice as sd

from freefall.act.backend import make_input_backend
from freefall.act.executor import Executor
from freefall.act.interrupt import UserInputMonitor
from freefall.audio.stt import make_stt
from freefall.audio.vad import EnergyVAD
from freefall.brain import Brain, BrainConfig
from freefall.capture.backends import make_backend
from freefall.capture.capturer import Capturer
from freefall.capture.displays import cursor_position, pick_display
from freefall.capture.gate import ChangeGate
from freefall.capture.ring import FrameRing
from freefall.clock import SessionClock
from freefall.config import load_config
from freefall.decide import get_decider
from freefall.providers import get_provider
from freefall.providers._http import aclose_all
from freefall.safety import KillSwitch, SafetyGate
from freefall.tasks import TaskStore
from freefall.telemetry import Telemetry

_PROTOCOL_OUT = sys.stdout
_RATE = 16000
_CHUNK_MS = 100


def emit(kind: str, **fields) -> None:
    """向宿主发送一行协议消息，记录状态、识别文本与任务结果，不写入凭据。"""
    message = {"type": kind, **fields}
    _PROTOCOL_OUT.write(json.dumps(message, ensure_ascii=False) + "\n")
    _PROTOCOL_OUT.flush()


def microphone_device():
    configured = os.environ.get("FREEFALL_MIC_DEVICE", "").strip()
    if not configured:
        return None
    return int(configured) if configured.isdigit() else configured


async def microphone_chunks(rate: int, chunk_ms: int, device):
    """从真实 sounddevice 输入流取得 PCM，停止时关闭采集回调。"""
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[bytes] = asyncio.Queue()

    def callback(indata, frames, timestamp, status):
        if status:
            loop.call_soon_threadsafe(queue.put_nowait, status)
        else:
            loop.call_soon_threadsafe(queue.put_nowait, bytes(indata))

    blocksize = rate * chunk_ms // 1000
    stream = sd.RawInputStream(
        samplerate=rate, channels=1, dtype="int16", blocksize=blocksize, device=device, callback=callback
    )
    stream.start()
    try:
        while True:
            try:
                value = await asyncio.wait_for(queue.get(), timeout=0.25)
            except TimeoutError:
                if not stream.active:
                    raise RuntimeError("麦克风采集中断") from None
                continue
            if isinstance(value, sd.CallbackAbort):
                raise RuntimeError("麦克风采集中断")
            if isinstance(value, sd.CallbackStop):
                raise RuntimeError("麦克风采集已经停止")
            if isinstance(value, sd.CallbackFlags):
                emit("microphone_status", detail=str(value))
                continue
            yield value, rate
    finally:
        stream.stop()
        stream.close()


async def desktop_worker() -> None:
    """打开麦克风与屏幕，持续接收语音并按顺序执行桌面任务。"""
    # 使用系统已有 DeepSeek 凭据；插件宿主可显式提供标准环境变量。
    if not os.environ.get("DEEPSEEK_API_KEY") and os.environ.get("Deepseek_API"):
        os.environ["DEEPSEEK_API_KEY"] = os.environ["Deepseek_API"]

    cfg = load_config()
    steps = [
        ("speech", "识别模型"),
        ("decider", "安全检查决策器"),
        ("provider", "屏幕规划模型"),
    ]
    for key, label in steps:
        emit("stage", detail=label)
        if key == "speech":
            stt_spec = "deepseek:asr"
            stt = make_stt(stt_spec, cfg)
        elif key == "decider":
            decider = get_decider("structured:deepseek:deepseek-flash", cfg)
        else:
            provider = get_provider("deepseek:deepseek-flash", cfg)

    emit("stage", detail="全屏幕采集")
    capture_backend = make_backend("auto", cfg.exclude_bundle_ids)
    display = pick_display(cfg.display)
    clock = SessionClock()
    killswitch = KillSwitch()
    stop = asyncio.Event()
    arm_capture_stop_soon = asyncio.get_running_loop().call_soon_threadsafe

    def capture_lost() -> None:
        killswitch.trigger("屏幕采集中断")
        arm_capture_stop_soon(stop.set)

    ring = FrameRing(cfg.ring_size)
    capturer = Capturer(
        capture_backend,
        display,
        clock,
        ring,
        fps=cfg.fps,
        max_edge=cfg.max_edge,
        jpeg_quality=cfg.jpeg_quality,
        gate=ChangeGate(cfg.change_threshold, cfg.heartbeat_s),
        on_capture_lost=capture_lost,
    )

    live_backend = make_input_backend(True)
    executor = Executor(live_backend, clock, killswitch, live=True)
    # 配置显式关闭人工确认；危险命令仍由规则和屏幕风险评分拦截。
    # 此运行端没有交互式确认终端，需要确认的命令不会当作已获同意。
    gate = SafetyGate(
        decider,
        threshold=cfg.risk_threshold,
        timeout_s=cfg.risk_timeout_s,
        mode=cfg.risk_check,
        confirm=None,
        live=True,
        confirmations=False,
        fast_path=cfg.risk_fast_path,
    )
    telemetry = Telemetry(cfg.runs_dir, clock)
    tasks = TaskStore(Path(cfg.data_dir) / "tasks.sqlite", session=telemetry.session_id)
    brain = Brain(
        provider=provider,
        decider=decider,
        ring=ring,
        executor=executor,
        gate=gate,
        clock=clock,
        telemetry=telemetry,
        tasks=tasks,
        killswitch=killswitch,
        cursor=cursor_position,
        config=BrainConfig(
            max_turns=cfg.turns_for("drive"),
            max_seconds=cfg.max_seconds,
            max_tokens=cfg.max_tokens,
            frames_per_turn=cfg.frames_per_turn,
            app_response_timeout_s=cfg.app_response_timeout_s,
            coordinate_space=cfg.coordinate_space,
            language=cfg.stt_language,
            dry_run=False,
            show_events=False,
            platform="windows",
            draw=False,
        ),
        printer=lambda message: emit("log", detail=message[-1200:]),
    )

    microphone = None
    monitor = None
    captures_started = False
    utterance_inputs: asyncio.Queue[str] = asyncio.Queue()
    shutdown_event = asyncio.Event()
    listening = asyncio.Event()

    loop = asyncio.get_running_loop()

    def request_stop(reason: str) -> None:
        if stop.is_set():
            return
        killswitch.trigger(reason)
        # 控制线程立即释放仍按住的键；规划回合并行返回时闸门会拒绝对外分发。
        executor.release_all()
        loop.call_soon_threadsafe(stop.set)
        loop.call_soon_threadsafe(shutdown_event.set)

    def on_input(kind: str, keycode: int | None, at: float) -> None:
        loop.call_soon_threadsafe(brain.interrupt, "user " + kind, keycode, at)

    def on_kill() -> None:
        request_stop("Esc 连按两次")

    def control_reader() -> None:
        while True:
            line = sys.stdin.readline()
            if not line:
                loop.call_soon_threadsafe(request_stop, "宿主已关闭")
                return
            if line.strip() == "stop":
                loop.call_soon_threadsafe(request_stop, "停止按钮")
                return
            if line.strip():
                loop.call_soon_threadsafe(request_stop, "未知控制命令")
                return

    threading.Thread(target=control_reader, daemon=True, name="freefall-control").start()

    async def hear() -> None:
        nonlocal microphone
        chosen = microphone_device()
        microphone = microphone_chunks(_RATE, _CHUNK_MS, chosen)
        vad = EnergyVAD(rate=_RATE)
        next_chunk = asyncio.create_task(anext(microphone))
        waiting = asyncio.create_task(stop.wait())
        first_audio = True
        try:
            while not stop.is_set():
                done, _ = await asyncio.wait({next_chunk, waiting}, return_when=asyncio.FIRST_COMPLETED)
                if waiting in done:
                    break
                try:
                    pcm, rate = next_chunk.result()
                except StopAsyncIteration:
                    raise RuntimeError("麦克风输入意外结束")
                next_chunk = asyncio.create_task(anext(microphone))
                if first_audio:
                    first_audio = False
                    listening.set()
                for event in vad.feed(pcm, emit_speech=False):
                    if event.kind != "end":
                        continue
                    text = (await stt.transcribe(event.pcm, rate)).strip()
                    if not text:
                        continue
                    for marker in ("<|",):
                        if marker in text:
                            raise RuntimeError("语音识别返回了未处理的标记")
                    emit("transcript", text=text, final=True)
                    utterance_inputs.put_nowait(text)
        finally:
            waiting.cancel()
            next_chunk.cancel()
            for task in (waiting, next_chunk):
                with contextlib.suppress(asyncio.CancelledError, StopAsyncIteration):
                    await task
            if microphone is not None:
                await microphone.aclose()

    async def work() -> None:
        while not stop.is_set():
            text = await utterance_inputs.get()
            if stop.is_set():
                return
            emit("activity", state="busy", detail="正在理解屏幕并执行指令")
            request = tasks.add(text, activate=True)
            brain.note_task_id = request.id
            try:
                result = await brain.run(text)
            finally:
                brain.note_task_id = None
            emit(
                "result",
                status=result.status,
                turns=result.turns,
                commands=result.commands,
                summary=result.summary[-1200:] if result.summary else "",
                error=result.error or "",
            )
            if killswitch.stopped or stop.is_set():
                stop.set()
                return
            emit("activity", state="listening", detail="正在监听语音")

    try:
        emit("stage", detail="麦克风采集")
        # 输入流打开并收到第一块真实音频后才报告监听；启动任务本身不写入模拟数据。
        hear_task = asyncio.create_task(hear())
        listening_task = asyncio.create_task(listening.wait())
        initial_stop = asyncio.create_task(shutdown_event.wait())
        done, _ = await asyncio.wait({hear_task, listening_task, initial_stop}, return_when=asyncio.FIRST_COMPLETED)
        if not initial_stop.done():
            initial_stop.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await initial_stop
        if hear_task in done and not stop.is_set():
            hear_task.result()
        if not listening_task.done():
            listening_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await listening_task
        if stop.is_set():
            await hear_task
            return

        emit("stage", detail="原生桌面输入与快捷键")
        monitor = UserInputMonitor(killswitch, on_user_input=on_input, on_kill=on_kill).start()
        if monitor.error:
            raise RuntimeError(monitor.error)
        brain.user_idle = monitor.idle_for

        capturer.start()
        captures_started = True
        first = await ring.wait_first(timeout=5.0)
        if first is None:
            raise RuntimeError(f"未能采集屏幕画面：{capturer.last_error or '采集器没有返回画面'}")
        emit("activity", state="listening", detail="正在监听语音")
        worker_task = asyncio.create_task(work())
        stop_wait = asyncio.create_task(shutdown_event.wait())
        done, pending = await asyncio.wait({hear_task, worker_task, stop_wait}, return_when=asyncio.FIRST_COMPLETED)
        for task in pending:
            if task not in done:
                task.cancel()
        pending_results = await asyncio.gather(*pending, return_exceptions=True)
        for value in pending_results:
            if isinstance(value, BaseException) and not isinstance(value, asyncio.CancelledError):
                raise value
        results = await asyncio.gather(*done, return_exceptions=True)
        for value in results:
            if isinstance(value, BaseException):
                raise value
    finally:
        stop.set()
        shutdown_event.set()
        killswitch.trigger("正在停止")
        executor.release_all()
        if monitor is not None:
            monitor.stop()
        if captures_started:
            capturer.stop()
        tasks.close()
        telemetry.close()
        await aclose_all()
        emit("stopped")


def main() -> int:
    # 库诊断必须走标准错误，标准输出只保留宿主协议。
    sys.stdout = sys.stderr
    try:
        asyncio.run(desktop_worker())
    except KeyboardInterrupt:
        raise
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
