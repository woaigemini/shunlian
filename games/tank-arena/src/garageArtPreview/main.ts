/**
 * 车库选择美术预览页（garage-select-preview.html）
 *
 * 直接挂载真实车库选择界面：
 * - 展示 6 台坦克卡片、背景雷达 / 网格 / 扫描带；
 * - 点击「驾驶…出击」播放 GARAGE LOCKED 锁定过场，随后自动重新打开，方便反复预览；
 * - 本页只用于美术验收，不参与生产构建，也不播放任何音效。
 */

import '../styles.css';
import '../game/garageSelect.css';
import { makeDefaultPreset } from '../garage/garageModel';
import { showGarageSelect } from '../game/garageSelect';

const overlayEl = document.getElementById('garage-select-overlay');
if (!overlayEl) throw new Error('缺少车库选择挂载容器 #garage-select-overlay');
const overlay: HTMLElement = overlayEl;

const garage = makeDefaultPreset();
const reopenBtn = document.getElementById('garage-preview-reopen');
let previewIndex = 0;

function openPreview(): void {
  previewIndex += 1;
  showGarageSelect(overlay, {
    garage,
    battleId: `garage-art-preview-${previewIndex}`,
    mapName: '装甲调度台',
    onConfirm: (lock) => {
      console.info('[garage-art-preview] 本场锁定', lock.slotLabel, lock.blueprint.name);
      window.setTimeout(openPreview, 1200);
    },
  });
}

reopenBtn?.addEventListener('click', openPreview);
openPreview();