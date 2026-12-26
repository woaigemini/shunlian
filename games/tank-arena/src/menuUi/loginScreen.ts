/**
 * 登录界面交互（menu.html · data-screen="login"）
 *
 * 界面层职责：
 * - 登录 / 注册双模式切换（账号 + 密码；注册额外需要确认密码，注册成功分配唯一 UID）；
 * - 调用 AccountStore（src/account/accountStore.ts）完成账号校验 / 创建 / 会话建立；
 * - 维护界面美术状态类（is-loading / is-error / is-success / is-invalid）与登录音效；
 * - 游客登录：不创建账号、不分配 UID，只建立游客会话。
 */

import {
  ACCOUNT_RULES,
  validatePassword,
  type AccountErrorCode,
  type AccountResult,
  type AccountSession,
  type AccountStore,
  type PublicAccount,
} from '../account/accountStore';
import type { MenuSfxId } from './menuSfx';

export interface LoginSuccessPayload {
  /** 登录后的显示名（账号昵称或「游客」） */
  name: string;
  /** 账号 UID（游客为空字符串） */
  uid: string;
  guest: boolean;
  /** 是否刚完成注册 */
  registered: boolean;
}

export interface LoginScreenOptions {
  /** 播放界面音效（复用 MenuAudio.playSfx） */
  sfx: (id: MenuSfxId) => void;
  /** 账号仓库（本地账号设计；接后端时替换实现即可） */
  store: AccountStore;
  /** 登录 / 注册 / 游客登录成功后的回调 */
  onSuccess: (payload: LoginSuccessPayload) => void;
}

export interface LoginScreenController {
  /** 回到登录页时重置到初始状态（退出登录） */
  reset: () => void;
  /** 当前是否处于验证中 / 成功过渡中 */
  isBusy: () => boolean;
}

type Mode = 'login' | 'register';
type Phase = 'idle' | 'verifying' | 'success';
type AuthValue = { account: PublicAccount; session: AccountSession };

const VERIFY_MS = 900;
const SUCCESS_HOLD_MS = 760;

const MSG_LOGIN = '输入账号 / UID 与密码登录；没有账号请先切换到「注册账号」。';
const MSG_REGISTER = `创建新账号：账号 ${ACCOUNT_RULES.usernameMin}–${ACCOUNT_RULES.usernameMax} 位，密码 ${ACCOUNT_RULES.passwordMin}–${ACCOUNT_RULES.passwordMax} 位且同时包含字母与数字；注册成功自动分配唯一 UID。`;

const SUBMIT_TEXT: Readonly<Record<Mode, { main: string; sub: string }>> = {
  login: { main: '进入战场', sub: 'SECURE LOGIN' },
  register: { main: '创建账号', sub: 'CREATE ACCOUNT' },
};

export function initLoginScreen(options: LoginScreenOptions): LoginScreenController {
  const form = document.getElementById('mn-login-form');
  const accountInput = document.getElementById('mn-login-account');
  const passwordInput = document.getElementById('mn-login-password');
  const confirmInput = document.getElementById('mn-login-confirm');
  const confirmField = document.getElementById('mn-login-confirm-field');
  const eyeBtn = document.getElementById('mn-login-eye');
  const rememberCheck = document.getElementById('mn-login-remember');
  const forgotBtn = document.getElementById('mn-login-forgot');
  const msgEl = document.getElementById('mn-login-msg');
  const submitBtn = document.getElementById('mn-login-submit');
  const progressEl = document.getElementById('mn-login-progress');
  const guestBtn = document.getElementById('mn-login-guest');
  const tabLogin = document.getElementById('mn-login-tab-login');
  const tabRegister = document.getElementById('mn-login-tab-register');
  const titleEl = document.getElementById('mn-login-title');
  const subEl = document.getElementById('mn-login-sub');
  const accountLabel = document.getElementById('mn-login-account-label');
  const pwHint = document.getElementById('mn-login-pw-hint');
  const card = document.querySelector<HTMLElement>('.mn-login-card');

  if (
    !(form instanceof HTMLFormElement) ||
    !(accountInput instanceof HTMLInputElement) ||
    !(passwordInput instanceof HTMLInputElement) ||
    !(submitBtn instanceof HTMLButtonElement) ||
    !(msgEl instanceof HTMLElement) ||
    !(card instanceof HTMLElement)
  ) {
    return { reset: () => undefined, isBusy: () => false };
  }

  const submitMain = submitBtn.querySelector<HTMLElement>('.mn-login-submit-main');
  const submitSub = submitBtn.querySelector<HTMLElement>('.mn-login-submit-sub');
  const accountField = accountInput.closest<HTMLElement>('.mn-login-field');
  const passwordField = passwordInput.closest<HTMLElement>('.mn-login-field');
  const confirmFieldEl = confirmField instanceof HTMLElement ? confirmField : null;
  const confirmInputEl = confirmInput instanceof HTMLInputElement ? confirmInput : null;

  let mode: Mode = 'login';
  let phase: Phase = 'idle';
  let raf = 0;
  let holdTimer = 0;
  let errorTimer = 0;

  const setMsg = (text: string, tone: 'info' | 'ok' | 'warn'): void => {
    msgEl.textContent = text;
    msgEl.dataset.tone = tone;
  };

  const setInvalid = (field: HTMLElement | null, invalid: boolean): void => {
    field?.classList.toggle('is-invalid', invalid);
  };

  const clearInvalid = (): void => {
    setInvalid(accountField, false);
    setInvalid(passwordField, false);
    setInvalid(confirmFieldEl, false);
  };

  const setSubmitLabel = (main: string, sub: string): void => {
    if (submitMain) submitMain.textContent = main;
    if (submitSub) submitSub.textContent = sub;
  };

  const setProgress = (ratio: number): void => {
    if (progressEl instanceof HTMLElement) progressEl.style.width = `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`;
  };

  const updatePwHint = (): void => {
    if (!(pwHint instanceof HTMLElement)) return;
    if (mode !== 'register') {
      pwHint.hidden = true;
      return;
    }
    pwHint.hidden = false;
    const value = passwordInput.value;
    if (!value) {
      pwHint.textContent = `密码需 ${ACCOUNT_RULES.passwordMin}–${ACCOUNT_RULES.passwordMax} 位，且同时包含字母与数字`;
      pwHint.dataset.tone = 'info';
      return;
    }
    const problem = validatePassword(value);
    if (problem) {
      pwHint.textContent = problem;
      pwHint.dataset.tone = 'warn';
      return;
    }
    pwHint.textContent = '密码强度：合格（满足长度与字母 + 数字要求）';
    pwHint.dataset.tone = 'ok';
  };

  /** 切换登录 / 注册模式（验证中不允许切换） */
  const applyMode = (next: Mode): void => {
    mode = next;
    const register = next === 'register';

    if (tabLogin instanceof HTMLButtonElement) {
      tabLogin.classList.toggle('active', !register);
      tabLogin.setAttribute('aria-selected', register ? 'false' : 'true');
    }
    if (tabRegister instanceof HTMLButtonElement) {
      tabRegister.classList.toggle('active', register);
      tabRegister.setAttribute('aria-selected', register ? 'true' : 'false');
    }
    if (titleEl) titleEl.textContent = register ? '注册指挥官账号' : '指挥官登录';
    if (subEl) subEl.textContent = register ? '创建账号 · 自动分配专属 UID' : '使用账号或 UID 登录';
    if (accountLabel) accountLabel.textContent = register ? '注册账号' : '账号 / UID';
    accountInput.placeholder = register ? '设置账号（3–20 位中文 / 字母 / 数字 / _ -）' : '输入账号或 UID，例如 commander-07 / TK-100001';
    accountInput.maxLength = register ? ACCOUNT_RULES.usernameMax : 24;
    passwordInput.placeholder = register ? '设置密码（6–32 位，含字母与数字）' : '输入密码';
    passwordInput.autocomplete = register ? 'new-password' : 'current-password';
    if (confirmFieldEl) confirmFieldEl.hidden = !register;
    if (confirmInputEl && !register) confirmInputEl.value = '';
    if (forgotBtn instanceof HTMLButtonElement) forgotBtn.hidden = register;

    clearInvalid();
    setSubmitLabel(SUBMIT_TEXT[next].main, SUBMIT_TEXT[next].sub);
    setMsg(register ? MSG_REGISTER : MSG_LOGIN, 'info');
    updatePwHint();
  };

  /** 校验失败：卡片抖动 + 红色边框 + 失败音效 */
  const failLogin = (text: string, field: HTMLElement | null, input: HTMLInputElement): void => {
    setMsg(text, 'warn');
    setInvalid(field, true);
    card.classList.remove('is-error');
    void card.offsetWidth;
    card.classList.add('is-error');
    window.clearTimeout(errorTimer);
    errorTimer = window.setTimeout(() => card.classList.remove('is-error'), 460);
    options.sfx('login-fail');
    input.focus();
  };

  const finishSuccess = (account: PublicAccount, registered: boolean): void => {
    phase = 'success';
    card.classList.add('is-success');
    submitBtn.classList.remove('is-loading');
    submitBtn.classList.add('is-success');
    setSubmitLabel(registered ? '注册成功' : '验证通过', registered ? 'ACCOUNT CREATED' : 'ACCESS GRANTED');
    setProgress(1);
    setMsg(
      registered
        ? `注册成功 · 你的专属 UID：${account.uid} · 正在进入指挥界面…`
        : `欢迎回来，${account.displayName} · UID ${account.uid} · 正在进入指挥界面…`,
      'ok',
    );
    options.sfx('login-success');
    holdTimer = window.setTimeout(() => {
      options.onSuccess({ name: account.displayName, uid: account.uid, guest: false, registered });
    }, SUCCESS_HOLD_MS);
  };

  /**
   * 统一验证流程：播放最短验证动画（进度条）并等待账号仓库返回；
   * 失败时按错误码定位到对应输入框并提示原因。
   */
  const runVerify = (
    task: () => Promise<AccountResult<AuthValue>>,
    locateError: (code: AccountErrorCode) => { field: HTMLElement | null; input: HTMLInputElement },
    registered: boolean,
  ): void => {
    const activeMode = mode;
    phase = 'verifying';
    clearInvalid();
    card.classList.remove('is-success');
    submitBtn.classList.add('is-loading');
    submitBtn.classList.remove('is-success');
    submitBtn.disabled = true;
    setSubmitLabel(registered ? '正在创建…' : '正在验证…', registered ? 'CREATING ACCOUNT' : 'VERIFYING IDENTITY');
    setProgress(0);
    setMsg(registered ? '正在校验账号格式并创建 UID…' : '正在校验账号 / UID 与密码…', 'info');
    options.sfx('login-verify');

    const started = performance.now();
    let result: AccountResult<AuthValue> | null = null;
    void task()
      .then((r) => {
        result = r;
      })
      .catch(() => {
        result = { ok: false, code: 'storage-unavailable', message: '账号服务暂不可用，请稍后重试' };
      });

    const step = (now: number): void => {
      const t = Math.min(1, (now - started) / VERIFY_MS);
      setProgress(t);
      if (t < 1 || result === null) {
        raf = requestAnimationFrame(step);
        return;
      }
      const final = result;
      if (!final.ok) {
        phase = 'idle';
        submitBtn.classList.remove('is-loading');
        submitBtn.disabled = false;
        setSubmitLabel(SUBMIT_TEXT[activeMode].main, SUBMIT_TEXT[activeMode].sub);
        setProgress(0);
        const target = locateError(final.code);
        failLogin(final.message, target.field, target.input);
        return;
      }
      finishSuccess(final.value.account, registered);
    };
    raf = requestAnimationFrame(step);
  };

  const handleSubmit = (): void => {
    if (phase !== 'idle') return;
    const identifier = accountInput.value.trim();
    const password = passwordInput.value;

    if (mode === 'login') {
      if (!identifier) {
        failLogin('请输入账号或 UID。', accountField, accountInput);
        return;
      }
      if (!password) {
        failLogin('请输入密码。', passwordField, passwordInput);
        return;
      }
      if (rememberCheck instanceof HTMLInputElement && rememberCheck.checked) options.store.rememberIdentifier(identifier);
      else options.store.rememberIdentifier(null);
      runVerify(
        () => options.store.login(identifier, password),
        (code) => {
          if (code === 'account-not-found' || code === 'identifier-required') {
            return { field: accountField, input: accountInput };
          }
          return { field: passwordField, input: passwordInput };
        },
        false,
      );
      return;
    }

    // 注册模式
    if (!identifier) {
      failLogin(`请输入要注册的账号（${ACCOUNT_RULES.usernameMin}–${ACCOUNT_RULES.usernameMax} 位）。`, accountField, accountInput);
      return;
    }
    if (!password) {
      failLogin('请设置密码。', passwordField, passwordInput);
      return;
    }
    const confirm = confirmInputEl ? confirmInputEl.value : '';
    if (password !== confirm) {
      failLogin('两次输入的密码不一致，请重新确认。', confirmFieldEl, confirmInputEl ?? passwordInput);
      return;
    }
    if (rememberCheck instanceof HTMLInputElement && rememberCheck.checked) options.store.rememberIdentifier(identifier);
    else options.store.rememberIdentifier(null);
    runVerify(
      () => options.store.register({ username: identifier, password, confirmPassword: confirm }),
      (code) => {
        if (code === 'password-invalid') return { field: passwordField, input: passwordInput };
        if (code === 'password-mismatch') return { field: confirmFieldEl, input: confirmInputEl ?? passwordInput };
        return { field: accountField, input: accountInput };
      },
      true,
    );
  };

  // 输入框聚焦 / 键入音效 + 实时清除错误态
  const inputs: HTMLInputElement[] = [accountInput, passwordInput];
  if (confirmInputEl) inputs.push(confirmInputEl);
  for (const input of inputs) {
    input.addEventListener('focus', () => {
      options.sfx('login-focus');
    });
    let lastTypeAt = 0;
    input.addEventListener('input', () => {
      const now = performance.now();
      if (now - lastTypeAt > 42) {
        lastTypeAt = now;
        options.sfx('login-type');
      }
      setInvalid(input.closest<HTMLElement>('.mn-login-field'), false);
      if (input === passwordInput) updatePwHint();
      if (phase === 'idle' && msgEl.dataset.tone === 'warn') setMsg(mode === 'register' ? MSG_REGISTER : MSG_LOGIN, 'info');
    });
  }

  // 登录 / 注册页签
  if (tabLogin instanceof HTMLButtonElement) {
    tabLogin.addEventListener('click', () => {
      if (phase !== 'idle' || mode === 'login') return;
      options.sfx('click');
      applyMode('login');
    });
  }
  if (tabRegister instanceof HTMLButtonElement) {
    tabRegister.addEventListener('click', () => {
      if (phase !== 'idle' || mode === 'register') return;
      options.sfx('click');
      applyMode('register');
      accountInput.focus();
    });
  }

  // 显示 / 隐藏密码
  if (eyeBtn instanceof HTMLButtonElement) {
    eyeBtn.addEventListener('click', () => {
      const visible = passwordInput.type === 'text';
      passwordInput.type = visible ? 'password' : 'text';
      eyeBtn.classList.toggle('is-visible', !visible);
      const label = visible ? '显示密码' : '隐藏密码';
      eyeBtn.setAttribute('aria-label', label);
      eyeBtn.title = label;
      options.sfx('click');
    });
  }

  // 忘记密码（本地设计说明）
  if (forgotBtn instanceof HTMLButtonElement) {
    forgotBtn.addEventListener('click', () => {
      options.sfx('click');
      setMsg(
        '忘记密码：正式环境由服务器向绑定的邮箱 / 手机号发送重置链接；本地设计演示中密码以加盐哈希保存、无法找回，可注册新账号或使用游客登录。',
        'info',
      );
    });
  }

  // 提交登录 / 注册
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    handleSubmit();
  });

  // 游客登录：不创建账号、不分配 UID
  if (guestBtn instanceof HTMLButtonElement) {
    guestBtn.addEventListener('click', () => {
      if (phase !== 'idle') return;
      options.sfx('click');
      options.store.loginAsGuest();
      setMsg('以游客身份进入 · 不分配 UID，配置不会保存到账号', 'info');
      options.onSuccess({ name: '游客', uid: '', guest: true, registered: false });
    });
  }

  // 悬停轻触音
  let lastHoverAt = 0;
  const hoverTargets = [submitBtn, guestBtn, eyeBtn, forgotBtn, tabLogin, tabRegister].filter(
    (el): el is HTMLElement => el instanceof HTMLElement,
  );
  for (const el of hoverTargets) {
    el.addEventListener('pointerenter', () => {
      const now = performance.now();
      if (now - lastHoverAt < 70) return;
      lastHoverAt = now;
      options.sfx('hover');
    });
  }

  const reset = (): void => {
    cancelAnimationFrame(raf);
    window.clearTimeout(holdTimer);
    window.clearTimeout(errorTimer);
    phase = 'idle';
    card.classList.remove('is-error', 'is-success');
    submitBtn.classList.remove('is-loading', 'is-success');
    submitBtn.disabled = false;
    setProgress(0);
    clearInvalid();
    passwordInput.value = '';
    passwordInput.type = 'password';
    eyeBtn?.classList.remove('is-visible');
    if (confirmInputEl) confirmInputEl.value = '';
    applyMode('login');
    accountInput.value = options.store.getRememberedIdentifier();
  };

  // 初始：登录模式 + 若曾记住账号则自动填入
  applyMode('login');
  const remembered = options.store.getRememberedIdentifier();
  if (remembered) accountInput.value = remembered;

  return {
    reset,
    isBusy: () => phase !== 'idle',
  };
}
