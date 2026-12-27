/**
 * 战斗音乐重设计 · 曲目注册表（烘焙脚本、测试与试听页共用）
 *
 * 按试听筛选只保留六首：
 *   - V1 铁幕压境 / V2 沙暴狂飙 / V4 冷钢七拍：完整版；
 *   - V6 终局协议：仅第一段「序章 静默警报」循环；
 *   - V7 惊魂遭遇 / V9 心跳接触：仅前两段（4 小节潜伏 + 4 小节惊吓余波）循环，
 *     保留原潜伏段，删去原第二段末尾突兀的 Riser / 滚奏收尾推进。
 * 所有曲目渲染完成后统一按段落施加轻微音高调制（±10 音分慢速漂移，不改调性）。
 */

import { applySectionPitchModulation } from './effects';
import { getBattleVariantMeta } from './meta';
import { renderIronCurtain } from './v1IronCurtain';
import { renderSandstormOverdrive } from './v2Sandstorm';
import { renderColdSteelInSeven } from './v4ColdSteel';
import { renderEndgameProtocol } from './v6EndgameProtocol';
import { renderContactShock } from './v7ContactShock';
import { renderHeartbeatContact } from './v9HeartbeatContact';

export {
  BIOME_BATTLE_MUSIC,
  BATTLE_VARIANTS,
  getBattleMusicForBiome,
  getBattleVariantMeta,
  type BattleStructureSection,
  type BattleVariantMeta,
} from './meta';

export interface RenderedBattleMusic {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

export type BattleVariantRenderer = (sr: number) => RenderedBattleMusic;

/** 音高调制参数：每段内部 ±10 音分、约 0.42Hz 的慢速漂移（按段落长度取整为整数周期） */
export const BATTLE_PITCH_MOD = { depthCents: 10, rateHz: 0.42 } as const;

/** 给渲染器套上「按段落施加轻微音高调制」的包装 */
function withSectionPitchMod(id: string, renderer: BattleVariantRenderer): BattleVariantRenderer {
  return (sr: number) => {
    const audio = renderer(sr);
    const meta = getBattleVariantMeta(id);
    const barSec = (60 / meta.bpm) * meta.beatsPerBar;
    const sections = meta.structure.map((s) => ({
      startSec: s.startBar * barSec,
      endSec: s.endBar * barSec,
    }));
    return applySectionPitchModulation(audio, sections, BATTLE_PITCH_MOD);
  };
}

export const BATTLE_VARIANT_RENDERERS: Record<string, BattleVariantRenderer> = {
  'iron-curtain': withSectionPitchMod('iron-curtain', renderIronCurtain),
  'sandstorm-overdrive': withSectionPitchMod('sandstorm-overdrive', renderSandstormOverdrive),
  'cold-steel-in-seven': withSectionPitchMod('cold-steel-in-seven', renderColdSteelInSeven),
  'endgame-protocol': withSectionPitchMod('endgame-protocol', renderEndgameProtocol),
  'contact-shock': withSectionPitchMod('contact-shock', renderContactShock),
  'heartbeat-contact': withSectionPitchMod('heartbeat-contact', renderHeartbeatContact),
};

export function renderBattleVariant(id: string, sr: number): RenderedBattleMusic {
  const renderer = BATTLE_VARIANT_RENDERERS[id];
  if (!renderer) throw new Error(`未知战斗音乐重设计曲目：${id}`);
  return renderer(sr);
}

