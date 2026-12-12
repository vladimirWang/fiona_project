import { readFileSync, writeFileSync } from 'node:fs';

/*
 * 构建产物是 IIFE 单文件，不需要 ES module 语义。
 * Vite 默认输出 <script type="module" crossorigin> 并放在 <head>：
 *   - module 在 file:// 下会被浏览器跨域策略拦截，双击打不开；
 *   - 改成普通 script 后又会同步执行，此时 <div id="root"> 还没解析出来。
 * defer 对内联脚本无效，所以这里直接把内联脚本整体移到 </body> 之前，
 * 保证 file:// 双击和 http（Live Server）访问都能正常运行。
 */
const file = new URL('../dist/index.html', import.meta.url);
let html = readFileSync(file, 'utf8');
const before = html;

const match = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
if (match && !html.includes('</body>\n  <script>')) {
  const inlineScript = `<script>${match[1]}</script>`;
  html = html.replace(match[0], '');
  html = html.replace('</body>', `  ${inlineScript}\n  </body>`);
}

if (html !== before) {
  writeFileSync(file, html);
  console.log('已把内联脚本移到 body 末尾，file:// 双击与 http 访问均可运行');
} else {
  console.log('脚本位置已就绪，无需调整');
}
