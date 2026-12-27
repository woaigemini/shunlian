/**
 * 主菜单界面音乐 · 正式版接线与资源回退
 *
 * 回归保护：
 * - 开发服务器不能被“WAV→MP3 压缩引用”插件误伤（干净检出时没有未跟踪的 MP3）；
 * - MenuAudio 在压缩资源缺失时必须回退到原始 WAV；
 * - menuUi 入口在初始化完成后登记当前界面配乐，并在首次用户手势时解锁播放；
 * - 正式包裁剪逻辑不能删除没有压缩对应物的原始资源。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

describe('主菜单界面音乐 · 正式版接线', () => {
  it('MenuAudio 具备 MP3 缺失时回退 WAV 的加载路径', () => {
    const code = fs.readFileSync(path.join(ROOT, 'src/menuUi/menuAudio.ts'), 'utf8');
    assert.ok(code.includes('wavExtension'), '缺少 WAV 扩展名拼接');
    assert.ok(code.includes('candidates.push(wavUrl)'), '缺少回退候选 URL');
    assert.ok(code.includes('for (const candidate of candidates)'), '未实际尝试回退资源');
  });

  it('menuUi 入口会登记当前界面配乐并在首次手势解锁播放', () => {
    const code = fs.readFileSync(path.join(ROOT, 'src/menuUi/main.ts'), 'utf8');
    assert.ok(code.includes('new MenuAudio()'), '缺少 MenuAudio 实例');
    assert.ok(code.includes('audio.playMusic(SCREEN_MUSIC[state.screen])'), '初始化完成时未登记界面配乐');
    assert.ok(code.includes("document.addEventListener(\n  'pointerdown'"), '缺少首次手势解锁监听');
    assert.ok(code.includes("'#mn-top-sound'"), '缺少声音按钮');
  });

  it('开发服务器只用原始资源，正式构建才启用压缩引用', () => {
    const code = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
    assert.ok(code.includes("command === 'build' ? [compressedAssetRefs()] : []"), '开发态不应改写为 MP3');
  });

  it('正式包裁剪只在压缩对应物存在时才删除原始资源', () => {
    const code = fs.readFileSync(path.join(ROOT, 'scripts/prune-dist-assets.mjs'), 'utf8');
    assert.ok(code.includes('保留无压缩对应物的原始资源'), '缺少保留原始资源的分支');
    assert.ok(code.includes('fs.existsSync(compressed)'), '未校验压缩对应物');
  });
});