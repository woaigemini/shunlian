import '../styles.css';
import './controlDebug.css';
import { ControlDebugApp } from './ControlDebugApp';

const root = document.getElementById('control-debug-root');
if (!root) throw new Error('缺少按键操控调试挂载容器 #control-debug-root');

new ControlDebugApp(root);
