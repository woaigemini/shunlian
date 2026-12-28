/**
 * 车库选择美术预览页（garage-select-preview.html）
 *
 * 直接挂载真实车库选择界面：
 * - 展示完整车库卡片（6 台坦克编成）、背景雷达 / 网格 / 扫描带；
 * - 点击「驾驶…车库出击」播放 GARAGE LOCKED 锁定过场，随后自动重新打开，方便反复预览；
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
    countdownSeconds: 10,
    mapName: '装甲调度台',
    onStart: (lock, startIndex) => {
      console.info(
        '[garage-art-preview] 首台出战',
        lock.garageName,
        startIndex + 1,
        `${lock.lineup.length} 台`,
      );
      window.setTimeout(openPreview, 1200);
    },
  });
}

reopenBtn?.addEventListener('click', openPreview);
openPreview();