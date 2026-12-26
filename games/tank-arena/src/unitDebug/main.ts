import '../styles.css';
import '../unit/playground/playground.css';
import { UnitPlaygroundApp } from '../unit/playground/UnitPlaygroundApp';

/**
 * unit-debug.html 测试网页入口：挂载「自由组装与操控调试」。
 */

const mainEl = document.querySelector<HTMLElement>('main.up-main');
const root = document.getElementById('unit-playground-root');
if (!mainEl || !root) throw new Error('缺少调试台挂载容器');

new UnitPlaygroundApp(root);
