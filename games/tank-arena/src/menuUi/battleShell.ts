/**
 * 手机竖屏进入战斗时的「横屏战斗壳」。
 *
 * 浏览器只允许在用户手势中进入全屏，而进入战斗的点击发生在菜单页；如果直接跳转 beta.html，
 * 手势会随页面导航失效，新页面无法自动全屏 / 锁定横屏。这里在点击「进入战场」的同一手势内，
 * 用全屏 iframe 承载战斗页：父文档保持全屏并锁定横屏，iframe 以横屏视口加载游戏。
 *
 * 非触屏 / 已横屏 / 游戏库嵌入模式仍走普通页面跳转，不影响桌面与平台嵌入体验。
 */

import { isEmbedded } from '../platform/embed';

const SHELL_ID = 'ta-battle-shell';
const EXIT_MESSAGE = 'ta-battle-exit';

export interface BattleShellOptions {
  /** 战斗退出、回到菜单后恢复菜单状态（例如背景音乐） */
  onClose?: () => void;
}

/** 是否应该使用横屏战斗壳：触屏设备 + 竖屏 + 非嵌入式运行 */
export function shouldUseBattleShell(): boolean {
  if (isEmbedded()) return false;
  const touch =
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
    navigator.maxTouchPoints > 0;
  if (!touch) return false;
  return typeof window.matchMedia === 'function' && window.matchMedia('(orientation: portrait)').matches;
}

async function lockLandscape(): Promise<void> {
  try {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: 'landscape' | 'portrait') => Promise<void>;
    };
    await orientation?.lock?.('landscape');
  } catch {
    // 浏览器不支持方向锁定：全屏 + 用户旋转设备仍可横屏
  }
}

/** 在用户手势内请求全屏并锁定横屏；失败时静默降级 */
function requestLandscapeFullscreen(): void {
  const root = document.documentElement;
  const request = root.requestFullscreen?.({ navigationUI: 'hide' });
  if (!request) return;
  void request
    .then(() => lockLandscape())
    .catch(() => {
      // 标准浏览器只允许用户手势进入全屏；iframe 内仍可通过战斗页顶部按钮手动全屏
    });
}

/**
 * 打开横屏战斗壳。应在点击回调中同步调用，才能吃到用户手势进入全屏。
 * @returns 是否成功打开（失败时调用方应回退到普通 location 跳转）
 */
export function openBattleShell(url: string, options: BattleShellOptions = {}): boolean {
  if (document.getElementById(SHELL_ID)) return true;

  const shell = document.createElement('div');
  shell.id = SHELL_ID;
  shell.className = 'ta-battle-shell';

  const frame = document.createElement('iframe');
  frame.className = 'ta-battle-shell-frame';
  frame.title = '坦克对战 · 战斗地图';
  frame.setAttribute('allow', 'fullscreen; autoplay; gamepad');
  frame.setAttribute('allowfullscreen', '');
  const target = new URL(url, window.location.href);
  target.searchParams.set('shell', '1');
  frame.src = target.href;
  shell.append(frame);
  document.body.append(shell);
  document.body.classList.add('ta-battle-shell-open');

  requestLandscapeFullscreen();

  const close = (): void => {
    window.removeEventListener('message', onMessage);
    window.removeEventListener('popstate', onPopstate);
    shell.remove();
    document.body.classList.remove('ta-battle-shell-open');
    if (document.fullscreenElement) {
      const exit = document.exitFullscreen?.();
      if (exit) void exit.catch(() => undefined);
    }
    options.onClose?.();
  };

  const onMessage = (event: MessageEvent): void => {
    if (event.source !== frame.contentWindow) return;
    if (event.origin !== window.location.origin) return;
    const data = event.data as { type?: string } | null;
    if (data?.type === EXIT_MESSAGE) close();
  };

  const onPopstate = (): void => {
    close();
  };

  // 标准浏览器首次点击已在菜单按钮手势内完成；若本次请求失败，壳内首次触摸再试一次
  let retried = false;
  const retryFullscreen = (): void => {
    if (retried || document.fullscreenElement) return;
    retried = true;
    requestLandscapeFullscreen();
  };
  frame.addEventListener('load', () => {
    try {
      frame.contentWindow?.addEventListener('pointerdown', retryFullscreen, { capture: true, once: true });
    } catch {
      // 跨域 / 受限环境忽略
    }
  });

  window.addEventListener('message', onMessage);
  window.addEventListener('popstate', onPopstate);
  history.pushState({ taBattleShell: true }, '', window.location.href);
  return true;
}