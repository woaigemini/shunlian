import '../styles.css';
import './mechanicsDebug.css';
import { buildMapByBiome } from '../maps';
import {
  DEFAULT_REVERSE_SHIFT_FEEL,
  MECHANIC_REGISTRY,
  SECONDARY_WEAPON_RULES,
  STAR_MAX_LEVEL,
  STAR_OVERDRIVE,
  STAR_PER_LEVEL,
  STAR_RULES,
  StarField,
  TURRET_CHARGE_MIN_HOLD,
  TURRET_CHARGE_RULES,
  applySecondaryWeaponRules,
  chargeShotCountByRatio,
  createMechanicsSnapshot,
  secondaryWeaponRuleSummary,
  starHullSpeedMultiplier,
  starMaxHpMultiplier,
  starReloadMultiplier,
  starTurretSpeedMultiplier,
} from '../game/mechanics';
import { WEAPON_CATALOG, WEAPON_ORDER } from '../weapons/catalog';
import { BOT_DIFFICULTIES, BOT_TACTICS } from '../game/bot/tactics';
import { NEURAL_STYLES } from '../game/bot/neural/styles';
import { weaponSustainedDps } from '../weapons/formulas';
import type { WeaponKind } from '../weapons/types';

/**
 * 游戏数值与机制调试台（mechanics-debug.html）
 *
 * 只读 `src/game/mechanics.ts` 的统一出口，不复制任何数值：
 * - 机制总览：注册表 + JSON 快照下载；
 * - 星阶系统：真实 StarField 快进 / 刷星 / 拾取模拟；
 * - 炮台蓄力：蓄力时长 → 弹丸数 / 齐射伤害 / DPS 换算；
 * - 副武器协同：主副武器组合的生效参数与持续 DPS 对比；
 * - 反向换挡：参数与状态机流程展示。
 */

const root = document.getElementById('mechanics-debug-root');
if (!root) throw new Error('缺少数值与机制调试挂载容器 #mechanics-debug-root');

/* ───────────────────────── DOM 小工具 ───────────────────────── */

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function fmt(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '∞';
  return value.toFixed(digits);
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function dataTable(headers: readonly string[], rows: readonly (readonly string[])[]): HTMLTableElement {
  const table = el('table', 'md-table');
  const thead = el('thead');
  const headRow = el('tr');
  for (const header of headers) headRow.appendChild(el('th', undefined, header));
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = el('tbody');
  for (const row of rows) {
    const tr = el('tr');
    for (const cell of row) tr.appendChild(el('td', undefined, cell));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  return table;
}

function paramTable(entries: readonly (readonly [string, string])[]): HTMLTableElement {
  return dataTable(['参数', '取值'], entries.map(([key, value]) => [key, value]));
}

function card(id: string, title: string, subtitle: string, accent: string): HTMLElement {
  const section = el('section', 'md-card');
  section.id = id;
  section.style.setProperty('--md-accent', accent);
  const header = el('header', 'md-card-head');
  const text = el('div');
  text.appendChild(el('h2', undefined, title));
  text.appendChild(el('p', undefined, subtitle));
  header.appendChild(text);
  section.appendChild(header);
  return section;
}

function block(title?: string): HTMLElement {
  const box = el('div', 'md-block');
  if (title) box.appendChild(el('h3', undefined, title));
  return box;
}

/* ───────────────────────── 1. 机制总览 ───────────────────────── */

function renderOverview(): HTMLElement {
  const section = card(
    'mech-overview',
    '机制总览',
    '全部新增机制的中央注册表；参数对象与游戏运行时保持同一引用。',
    '#38bdf8',
  );
  const tableRows = MECHANIC_REGISTRY.map((mechanic) => [
    mechanic.id,
    mechanic.name,
    mechanic.category,
    mechanic.sourceFile,
    mechanic.testFiles.join(' / '),
  ]);
  section.appendChild(
    dataTable(['机制 ID', '名称', '分类', '源码', '测试'], tableRows),
  );

  const actions = el('div', 'md-actions');
  const download = el('button', 'md-button primary', '下载 JSON 快照');
  const copy = el('button', 'md-button', '复制 JSON 快照');
  const status = el('span', 'md-status', '');
  actions.append(download, copy, status);

  const snapshot = createMechanicsSnapshot();
  const json = JSON.stringify(snapshot, null, 2);
  const pre = el('pre', 'md-json', json);

  download.addEventListener('click', () => {
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mechanics-snapshot.json';
    a.click();
    URL.revokeObjectURL(url);
    status.textContent = '已下载 mechanics-snapshot.json';
  });
  copy.addEventListener('click', () => {
    const clipboard = navigator.clipboard;
    if (!clipboard) {
      status.textContent = '当前浏览器不支持剪贴板，请使用下载';
      return;
    }
    void clipboard.writeText(json).then(
      () => {
        status.textContent = '快照已复制到剪贴板';
      },
      () => {
        status.textContent = '复制失败，请使用下载';
      },
    );
  });

  section.appendChild(actions);
  section.appendChild(pre);
  return section;
}

/* ───────────────────────── 2. 星阶系统 ───────────────────────── */

function renderStarSystem(): HTMLElement {
  const section = card(
    'mech-star-system',
    '星阶系统',
    '真实 StarField 纯逻辑模拟：刷新节奏、成对星位、拾取竞争与星阶加成。',
    '#fbbf24',
  );

  const params = block('刷新与经济规则（STAR_RULES / STAR_PER_LEVEL / STAR_OVERDRIVE）');
  params.appendChild(
    paramTable([
      ['首刷延迟', `${STAR_RULES.firstRollDelay} s（首轮必出）`],
      ['重试间隔 / 刷新概率', `${STAR_RULES.retryInterval} s / ${pct(STAR_RULES.spawnChance)}`],
      ['单颗存在时间', `${STAR_RULES.starLifetime} s`],
      ['一对消失后的冷却', `${STAR_RULES.nextPairDelay} s`],
      ['拾取半径 / 同时存在上限', `${STAR_RULES.pickupRadius} 格 / ${STAR_RULES.maxActiveStars} 颗`],
      ['团队溢出转移窗口 / 超载时长', `${STAR_RULES.overflowTransferWindow} s / ${STAR_RULES.overdriveDuration} s`],
      [
        '每星加成',
        `生命 ×${STAR_PER_LEVEL.maxHp} · 装填 ×${STAR_PER_LEVEL.reload} · ` +
          `极速 ×${STAR_PER_LEVEL.hullSpeed} · 炮塔 ×${STAR_PER_LEVEL.turretSpeed}`,
      ],
      [
        '星辉超载',
        `装填 ×${STAR_OVERDRIVE.reload} · 极速 ×${STAR_OVERDRIVE.hullSpeed} · 炮塔 ×${STAR_OVERDRIVE.turretSpeed}`,
      ],
    ]),
  );

  const multiplierRows: string[][] = [];
  for (let level = 0; level <= STAR_MAX_LEVEL; level += 1) {
    multiplierRows.push([
      `${level} 星`,
      pct(starMaxHpMultiplier(level)),
      pct(starReloadMultiplier(level)),
      pct(starHullSpeedMultiplier(level)),
      pct(starTurretSpeedMultiplier(level)),
    ]);
  }
  const multipliers = block('星阶倍率表（相对 0 星）');
  multipliers.appendChild(
    dataTable(['星阶', '最大生命', '装填时间', '极速 / 加速 / 车体转向', '炮塔平台转速'], multiplierRows),
  );

  const simulator = block('星场运行时模拟（plains 地图）');
  const field = new StarField(buildMapByBiome('plains'));
  let simTime = 0;
  let playerStars = 0;
  let overdriveUntil = 0;

  const status = el('pre', 'md-readout', '');
  const controls = el('div', 'md-actions');
  const btn5 = el('button', 'md-button', '快进 +5s');
  const btn10 = el('button', 'md-button', '快进 +10s');
  const btnSpawn = el('button', 'md-button', '立即刷一对');
  const btnPickup = el('button', 'md-button primary', '拾取一颗星');
  const btnReset = el('button', 'md-button', '重置');
  controls.append(btn5, btn10, btnSpawn, btnPickup, btnReset);

  const render = (): void => {
    const overdrive = simTime < overdriveUntil;
    const active = field.activePickups;
    const lines = [
      `对局时间：${simTime.toFixed(1)} s`,
      `下一刷新判定：${field.nextSpawnAt.toFixed(1)} s（下一组：${field.nextPairIndex === 0 ? '西北 + 东南' : field.nextPairIndex === 1 ? '西南 + 东北' : '地图中心'}）`,
      `场上星数：${active.length} / ${STAR_RULES.maxActiveStars}`,
      `玩家星阶：${playerStars} / ${STAR_MAX_LEVEL}`,
      `星辉超载：${overdrive ? `生效中，剩余 ${(overdriveUntil - simTime).toFixed(1)} s` : '未生效'}`,
      `当前倍率：生命 ${pct(starMaxHpMultiplier(playerStars))} · ` +
        `装填 ${pct(starReloadMultiplier(playerStars, overdrive))} · ` +
        `极速 ${pct(starHullSpeedMultiplier(playerStars, overdrive))} · ` +
        `炮塔 ${pct(starTurretSpeedMultiplier(playerStars, overdrive))}`,
    ];
    if (active.length > 0) {
      lines.push(
        '场上星位：' + active.map((star) => `#${star.siteIndex}(${star.x}, ${star.y})`).join('  '),
      );
    }
    status.textContent = lines.join('\n');
  };

  const advance = (seconds: number): void => {
    const steps = Math.max(1, Math.round(seconds / 0.25));
    for (let i = 0; i < steps; i += 1) {
      simTime += 0.25;
      field.step(simTime);
      if (overdriveUntil > 0 && simTime >= overdriveUntil) overdriveUntil = 0;
    }
    render();
  };

  btn5.addEventListener('click', () => advance(5));
  btn10.addEventListener('click', () => advance(10));
  btnSpawn.addEventListener('click', () => {
    field.spawnPair(simTime);
    render();
  });
  btnPickup.addEventListener('click', () => {
    if (field.activePickups.length === 0) field.spawnPair(simTime);
    const target = field.activePickups[0];
    if (!target) {
      render();
      return;
    }
    const collected = field.collectAll(simTime, [
      { id: 'player', x: target.x, y: target.y, alive: true },
    ]);
    if (collected.length > 0) {
      if (playerStars < STAR_MAX_LEVEL) playerStars += 1;
      else overdriveUntil = simTime + STAR_RULES.overdriveDuration;
    }
    render();
  });
  btnReset.addEventListener('click', () => {
    field.reset();
    simTime = 0;
    playerStars = 0;
    overdriveUntil = 0;
    render();
  });

  simulator.append(status, controls);
  section.append(params, multipliers, simulator);
  render();
  return section;
}

/* ───────────────────────── 3. 炮台蓄力 ───────────────────────── */

function renderTurretCharge(): HTMLElement {
  const section = card(
    'mech-turret-charge',
    '炮台蓄力齐射',
    '选择武器与蓄力时长，实时换算弹丸数、齐射伤害与蓄力 DPS。',
    '#818cf8',
  );

  let weapon: WeaponKind = 'light-cannon';
  let elapsed = 0.6;
  let rateScale = 1;

  const weaponBar = el('div', 'md-tabs');
  const buttons = new Map<WeaponKind, HTMLButtonElement>();
  for (const id of WEAPON_ORDER) {
    const button = el('button', 'md-tab', WEAPON_CATALOG[id].name);
    button.addEventListener('click', () => {
      weapon = id;
      elapsed = TURRET_CHARGE_RULES[id].chargeTime * 0.6;
      slider.max = String(Math.max(2.4, TURRET_CHARGE_RULES[id].chargeTime * 2.2));
      slider.value = String(elapsed);
      sync();
    });
    buttons.set(id, button);
    weaponBar.appendChild(button);
  }

  const paramBox = block('当前武器蓄力参数（TURRET_CHARGE_RULES）');
  const paramHost = el('div');
  paramBox.appendChild(paramHost);

  const rateBox = block('蓄力节奏（副武器射速惩罚联动）');
  const rateSelect = el('select', 'md-select');
  for (const [value, label] of [
    ['1', '无惩罚（节奏 ×1）'],
    ['0.8', '带 1 门副武器（节奏 ×0.8 → 蓄力/冷却 ×1.25）'],
    ['0.5', '副武器半速（节奏 ×0.5 → 蓄力/冷却 ×2）'],
  ] as const) {
    const option = el('option');
    option.value = value;
    option.textContent = label;
    rateSelect.appendChild(option);
  }
  rateBox.appendChild(rateSelect);

  const sliderBox = block('蓄力时长');
  const slider = el('input', 'md-slider');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '2.4';
  slider.step = '0.01';
  slider.value = String(elapsed);
  const sliderLabel = el('span', 'md-slider-label', '');
  sliderBox.append(slider, sliderLabel);

  const readout = el('pre', 'md-readout', '');
  const statsBox = block('换算结果');
  statsBox.appendChild(readout);

  const sync = (): void => {
    const spec = TURRET_CHARGE_RULES[weapon];
    const catalog = WEAPON_CATALOG[weapon];
    const effectiveChargeTime = spec.chargeTime / rateScale;
    const ratio = Math.min(1, Math.max(0, elapsed / Math.max(1e-9, effectiveChargeTime)));
    const shots = chargeShotCountByRatio(spec, ratio);
    const perShot = catalog.damage * spec.damageScale;
    const volley = perShot * shots;
    const cycle = effectiveChargeTime + spec.cooldown / rateScale;
    const chargeDps = cycle > 0 ? volley / cycle : Number.POSITIVE_INFINITY;
    const normalDps = weaponSustainedDps(catalog);

    for (const [id, button] of buttons) {
      button.classList.toggle('active', id === weapon);
    }
    sliderLabel.textContent = `${elapsed.toFixed(2)} s / 满蓄 ${effectiveChargeTime.toFixed(2)} s`;
    paramHost.replaceChildren(
      dataTable(
        ['参数', '数值'],
        [
          ['机制', `${spec.label} · ${spec.pattern} · ${spec.visual}`],
          ['蓄力时间（基准 / 实际）', `${spec.chargeTime.toFixed(2)} s / ${effectiveChargeTime.toFixed(2)} s`],
          ['最短蓄力', `${spec.minChargeTime.toFixed(2)} s（平台误触阈值 ${TURRET_CHARGE_MIN_HOLD} s）`],
          ['弹丸数（最小→满）', `${spec.minShots} → ${spec.maxShots}`],
          ['单发伤害倍率 / 穿深倍率', `×${spec.damageScale} / ×${spec.penetrationScale}`],
          ['弹速倍率 / 散布半角', `×${spec.speedScale} / ${spec.spreadDeg}°`],
          ['冷却 / 满蓄保持上限', `${spec.cooldown.toFixed(2)} s / ${spec.fullHoldTime.toFixed(2)} s`],
        ],
      ),
    );
    readout.textContent = [
      `蓄力进度：${pct(ratio)}`,
      `本次齐射弹丸数：${shots}`,
      `单发伤害：${fmt(perShot, 1)}（目录 ${catalog.damage} × ${spec.damageScale}）`,
      `齐射总伤害：${fmt(volley, 1)}`,
      `蓄力周期（蓄力 + 冷却）：${fmt(cycle)} s`,
      `蓄力 DPS：${fmt(chargeDps, 1)}`,
      `普通持续 DPS：${fmt(normalDps, 1)}（目录基准）`,
      `对比：${pct(chargeDps / Math.max(1e-9, normalDps))}`,
    ].join('\n');
  };

  slider.addEventListener('input', () => {
    elapsed = Number(slider.value);
    sync();
  });
  rateSelect.addEventListener('change', () => {
    rateScale = Number(rateSelect.value) as 1 | 0.8 | 0.5;
    sync();
  });

  section.append(weaponBar, paramBox, rateBox, sliderBox, statsBox);
  sync();
  return section;
}

/* ───────────────────────── 4. 副武器协同 ───────────────────────── */

function renderSecondary(): HTMLElement {
  const section = card(
    'mech-secondary-weapon',
    '副武器协同',
    '任意主副武器组合的生效射速、散布与持续 DPS 对比（调用真实 applySecondaryWeaponRules）。',
    '#34d399',
  );

  let primary: WeaponKind = 'standard-cannon';
  let secondary: WeaponKind | null = 'machine-gun';

  const controls = el('div', 'md-form');
  const primarySelect = el('select', 'md-select');
  for (const id of WEAPON_ORDER) {
    const option = el('option');
    option.value = id;
    option.textContent = `主武器 · ${WEAPON_CATALOG[id].name}`;
    primarySelect.appendChild(option);
  }
  primarySelect.value = primary;

  const secondarySelect = el('select', 'md-select');
  const emptyOption = el('option');
  emptyOption.value = '';
  emptyOption.textContent = '副武器 · 空置';
  secondarySelect.appendChild(emptyOption);
  for (const id of WEAPON_ORDER) {
    const option = el('option');
    option.value = id;
    option.textContent = `副武器 · ${WEAPON_CATALOG[id].name}`;
    secondarySelect.appendChild(option);
  }
  secondarySelect.value = secondary ?? '';
  controls.append(primarySelect, secondarySelect);

  const summary = el('p', 'md-note', secondaryWeaponRuleSummary());
  const tableHost = el('div');
  const readout = el('pre', 'md-readout', '');

  const sync = (): void => {
    primary = primarySelect.value as WeaponKind;
    secondary = secondarySelect.value === '' ? null : (secondarySelect.value as WeaponKind);
    const modifiers = applySecondaryWeaponRules([
      WEAPON_CATALOG[primary],
      secondary ? WEAPON_CATALOG[secondary] : null,
    ]);
    const rows: string[][] = [];
    let totalEffective = 0;
    let totalBase = 0;
    for (const modifier of modifiers) {
      if (!modifier.base || !modifier.effective) continue;
      const baseDps = weaponSustainedDps(modifier.base);
      const effectiveDps = weaponSustainedDps(modifier.effective);
      totalBase += baseDps;
      totalEffective += effectiveDps;
      rows.push([
        modifier.role === 'primary' ? '主武器' : '副武器',
        modifier.base.name,
        `${modifier.effective.fireInterval.toFixed(2)} s`,
        `${modifier.effective.reloadTime.toFixed(2)} s`,
        `${modifier.effective.spreadDeg.toFixed(2)}°`,
        `${modifier.effective.damage.toFixed(0)}`,
        `${fmt(effectiveDps, 1)}`,
        `${pct(effectiveDps / Math.max(1e-9, baseDps))}`,
      ]);
    }
    tableHost.replaceChildren(
      dataTable(['炮位', '武器', '射击间隔', '换弹', '散布', '单发伤害', '持续 DPS', '相对基准'], rows),
    );
    readout.textContent = [
      `合计持续 DPS：${fmt(totalEffective, 1)}`,
      `同配置无副武器规则时的基准合计：${fmt(totalBase, 1)}`,
      `每门副武器：主武器射速 ×${1 - SECONDARY_WEAPON_RULES.primaryFireRatePenaltyPerSecondary} · ` +
        `散布 ×${1 + SECONDARY_WEAPON_RULES.primarySpreadPenaltyPerSecondary}`,
      `副武器：射速 ×${SECONDARY_WEAPON_RULES.fireRateScale} · 散布 ×${SECONDARY_WEAPON_RULES.spreadScale}` +
        `（重炮副武器射速 ×${SECONDARY_WEAPON_RULES.fireRateScaleByWeapon?.['heavy-cannon'] ?? '—'}）`,
    ].join('\n');
  };

  primarySelect.addEventListener('change', sync);
  secondarySelect.addEventListener('change', sync);

  const formBox = block('选择主 / 副武器');
  formBox.appendChild(controls);
  const resultBox = block('生效参数');
  resultBox.append(summary, tableHost, readout);

  section.append(formBox, resultBox);
  sync();
  return section;
}

/* ───────────────────────── 5. 反向换挡 ───────────────────────── */

function renderReverseShift(): HTMLElement {
  const section = card(
    'mech-reverse-shift',
    '反向换挡顿挫',
    '行驶中突然反打方向：增强制动 → 停稳等待 → 反向给油（仅 WASD 模式生效）。',
    '#f472b6',
  );
  const paramBox = block('手感参数（DEFAULT_REVERSE_SHIFT_FEEL）');
  paramBox.appendChild(
    paramTable([
      ['触发最小速度', `${DEFAULT_REVERSE_SHIFT_FEEL.minSpeed} 格/秒（低于此值视为微调，不触发）`],
      ['反向判定窗口', `${DEFAULT_REVERSE_SHIFT_FEEL.inputWindow} s（松开油门后此时长内反向仍算突然反向）`],
      ['制动增强倍率', `×${DEFAULT_REVERSE_SHIFT_FEEL.brakeBoost}（更快停住形成点头感）`],
      ['停稳后停顿', `${DEFAULT_REVERSE_SHIFT_FEEL.pause} s（等待传动接合）`],
    ]),
  );

  const flow = block('状态机流程');
  const steps = el('div', 'md-flow');
  for (const label of ['正常行驶', '输入反向', '增强制动 brake', '停稳 pause', '反向给油']) {
    steps.appendChild(el('span', 'md-flow-step', label));
  }
  flow.appendChild(steps);
  flow.appendChild(
    el('p', 'md-note', '履带模式不经过该状态机；反向换挡只改变达到反向速度的时间，不改变极速与加速度上限。'),
  );

  section.append(paramBox, flow);
  return section;
}

/* ───────────────────────── 6. 人机作战程序 ───────────────────────── */

function renderBotPrograms(): HTMLElement {
  const section = card(
    'mech-bot-programs',
    '人机作战程序',
    '12 套 AI 行为脚本 × 4 档操作水平；所有 AI 共用 BotController，仅战术参数不同。',
    '#34d399',
  );
  const tacticBox = block('作战程序（BOT_TACTICS）');
  tacticBox.appendChild(
    dataTable(
      ['ID', '名称', '移动', '目标', '集火', '基地优先', '绕圈', '交战距离系数', '特殊'],
      BOT_TACTICS.map((tactic) => [
        tactic.id,
        tactic.name,
        tactic.movement,
        tactic.targetPriority,
        tactic.focusFire ? '是' : '否',
        tactic.basePriority,
        tactic.orbit ? '是' : '否',
        `${tactic.engageRangeFactor}`,
        [tactic.charge ? '蓄力' : '', tactic.starFocus ? '抢星' : ''].filter(Boolean).join(' / ') || '—',
      ]),
    ),
  );
  const diffBox = block('操作水平（BOT_DIFFICULTIES）');
  diffBox.appendChild(
    dataTable(
      ['ID', '名称', '瞄准容差', '瞄准抖动', '射程使用率', '反应间隔', '一阶提前量'],
      BOT_DIFFICULTIES.map((difficulty) => [
        difficulty.id,
        difficulty.name,
        `${difficulty.aimToleranceRad} rad`,
        `${difficulty.aimErrorRad} rad`,
        `${(difficulty.fireRangeFactor * 100).toFixed(0)}%`,
        `${difficulty.reactionTime}s`,
        difficulty.leadTargets ? '是' : '否',
      ]),
    ),
  );
  const note = el(
    'p',
    'md-note',
    '人机对战编队：敌方数量 1 / 2 / 3 对应 1v1 / 2v2 / 3v3，友方 AI 数量 = 敌方数量 - 1（不含玩家本人）；同一队内 AI 默认轮转不同作战程序。',
  );
  section.append(tacticBox, diffBox, note);
  return section;
}

/* ───────────────────────── 7. 神经网络 AI ───────────────────────── */

function renderNeuralAi(): HTMLElement {
  const section = card(
    'mech-neural-ai',
    '神经网络 AI',
    '5 种独立风格：每场胜负作为 +1 / -1 奖励，战术选择由小型 MLP 学习并持久化。',
    '#a78bfa',
  );
  const table = dataTable(
    ['ID', '风格', '初始战术', '先验偏好', '说明'],
    NEURAL_STYLES.map((style) => [
      style.id,
      `${style.name} / ${style.en}`,
      style.initialTactic,
      Object.entries(style.tacticPrior)
        .map(([id, weight]) => `${id}:${weight}`)
        .join(' '),
      style.description,
    ]),
  );
  const note = el(
    'p',
    'md-note',
    '网络结构：20 维战场特征 → 36 → 24 → 11 个不含「守家防守」的动作 logits；' +
      '每场胜利 +1 / 失败 -1，REINFORCE 更新后写入 localStorage，刷新页面仍保留。',
  );
  section.append(table, note);
  return section;
}

/* ───────────────────────── 组装页面 ───────────────────────── */

root.append(
  renderOverview(),
  renderStarSystem(),
  renderTurretCharge(),
  renderSecondary(),
  renderReverseShift(),
  renderBotPrograms(),
  renderNeuralAi(),
);