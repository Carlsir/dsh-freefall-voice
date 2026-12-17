/**
 * input:  DSH 浏览器模块表 react、ctx.slots/locale 与宿主 /api/dsh-freefall/control 鉴权接口
 * output: 在 sidebar.panellist 内「插件」与「自动化任务」之间提供启停按钮和真实状态
 * pos:    dsh-freefall-voice 的侧栏 Client 入口；语音和桌面操作由同包 Host 进程管理
 * 一旦我被更新，务必更新我的开头注释，以及所属文件夹的 md。
 */
window.__ModuleLoader__.load({
  id: 'dsh-freefall-voice',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState } = React;
    const NS = 'dshFreefall';
    const ROUTE = '/api/dsh-freefall/control';
    const DICTS = {
      zh: {
        labelIdle: '启动桌面语音控制',
        labelBusy: '停止桌面语音控制',
        idle: '桌面语音控制已停止',
        starting: '正在启动语音与屏幕',
        running: '正在监听语音',
        busy: '正在执行语音指令',
        stopping: '正在停止语音与桌面输入',
        error: '运行端出错',
      },
      en: {
        labelIdle: 'Start desktop voice control',
        labelBusy: 'Stop desktop voice control',
        idle: 'Desktop voice control is stopped',
        starting: 'Starting voice and screen',
        running: 'Listening for speech',
        busy: 'Executing a spoken instruction',
        stopping: 'Stopping voice and desktop input',
        error: 'Runtime error',
      },
    };
    let translate = (key) => key;
    const styles = [
      '.fr-control{margin:2px 3px;min-height:36px;display:flex;align-items:center;gap:8px;box-sizing:border-box;padding:4px 6px;border:1px solid var(--dsw-alias-line-border);border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:18px;cursor:pointer;text-align:start;width:calc(100% - 6px);}',
      '.fr-control:hover{background:var(--dsw-alias-interactive-bg-hover);}',
      '.fr-control:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;}',
      '.fr-control:disabled{cursor:default;opacity:.7;}',
      '.fr-control svg{flex:none;display:block;}',
      '.fr-copy{min-width:0;display:flex;flex-direction:column;gap:2px;}',
      '.fr-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:500;}',
      '.fr-detail{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary);white-space:normal;overflow-wrap:anywhere;}',
      'button:has(.fr-control){font-size:0 !important;color:transparent !important;}',
    ].join('\n');

    async function request(action, signal) {
      const response = await fetch(ROUTE, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
        signal,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `请求失败（${response.status}）`);
      return result;
    }

    function VoiceToggle() {
      const [view, setView] = useState({ state: 'idle', detail: '' });
      const [pending, setPending] = useState(null);
      const alive = useRef(true);

      const refresh = useCallback(async () => {
        try {
          const result = await request('status');
          if (alive.current) setView(result);
        } catch {
          if (alive.current) setView({ state: 'error', detail: translate('error') });
        }
      }, []);

      useEffect(() => {
        alive.current = true;
        void refresh();
        const timer = setInterval(() => {
          if (!pending) void refresh();
        }, 1000);
        return () => {
          alive.current = false;
          clearInterval(timer);
        };
      }, [pending, refresh]);

      const toggle = useCallback(async () => {
        const action = view.state === 'idle' || view.state === 'error' ? 'start' : 'stop';
        setPending(action);
        try {
          const result = await request(action);
          if (alive.current) setView(result);
        } catch (error) {
          if (alive.current) setView({ state: 'error', detail: error.message });
        } finally {
          if (alive.current) setPending(null);
        }
      }, [view.state]);

      const state = pending === 'stop' ? 'stopping' : pending === 'start' ? 'starting' : view.state;
      const busy = state === 'starting' || state === 'running' || state === 'busy' || state === 'stopping';
      const label = translate(busy ? 'labelBusy' : 'labelIdle');
      const status = state === 'busy' ? 'running' : state;
      const detail = view.detail || translate(status);
      const dot = state === 'running' || state === 'busy' ? 'var(--dsw-alias-state-success-primary,#22a06b)' : state === 'error' ? 'var(--dsw-alias-state-error-primary,#d94b4b)' : state === 'idle' ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-state-warning-primary,#d99822)';
      return h('button', {
        type: 'button',
        className: 'fr-control',
        onClick: toggle,
        disabled: state === 'stopping',
        'aria-pressed': busy,
        'aria-busy': pending !== null,
        title: `${label} · ${detail}`,
        'data-freefall-state': state,
      }, [
        h('svg', { key: 'icon', width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' }, [
          h(busy ? 'rect' : 'path', busy ? { key: 'stop', x: 7, y: 7, width: 10, height: 10, rx: 1.5, fill: 'currentColor', stroke: 'none' } : { key: 'mic', d: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7' }),
        ]),
        h('span', { key: 'copy', className: 'fr-copy' }, [
          h('span', { key: 'name', className: 'fr-name' }, label),
          h('span', { key: 'status', className: 'fr-detail', role: 'status', 'aria-live': 'polite' }, [
            h('span', { key: 'dot', 'aria-hidden': 'true', style: { display: 'inline-block', width: 6, height: 6, marginInlineEnd: 5, borderRadius: '50%', background: dot } }),
            detail,
          ]),
        ]),
      ]);
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTS), 'freefall: control labels');
        translate = ctx.locale.bind(NS);
        ctx.effect(() => {
          const style = document.createElement('style');
          style.dataset.dshPlugin = '@local/dsh-freefall';
          style.textContent = styles;
          document.head.append(style);
          return () => style.remove();
        }, 'freefall: control styles');
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'freefall-voice',
          order: 5,
          label: () => translate('labelIdle'),
          locale: NS,
        }, VoiceToggle));
      },
    };
  },
});
