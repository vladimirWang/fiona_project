import { readFileSync, writeFileSync } from 'node:fs';

/*
 * 单文件构建的收尾处理，解决两个实际问题：
 *
 * 1. 内联脚本里带有 "</script>"、"</body>" 这类字符串（来自 React / xlsx 内部代码）。
 *    VS Code Live Server 会把 HTML 中所有 "</body>" 替换成 "livereload 脚本 + </body>"，
 *    如果这些字符串出现在 JS 里，注入就会落到脚本内部，导致内联脚本提前闭合、
 *    页面渲染成一屏源代码。这里在脚本内容里统一转成等价的 \x3c 转义。
 *
 * 2. Vite 默认输出 <script type="module"> 并放在 <head>：
 *    module 在 file:// 下会被跨域策略拦截；改成普通 script 又会同步执行，
 *    此时 #root 还没解析出来（defer 对内联脚本无效）。
 *    因此把脚本整体移到 </body> 之前。
 *
 * 注意：脚本体积 5MB 以上，String.replace 处理超长字符串不可靠，
 * 这里用 indexOf + slice 精确定位后重新拼接。
 */
const file = new URL('../dist/index.html', import.meta.url);
let html = readFileSync(file, 'utf8');

const startTag = html.indexOf('<script');
const contentEnd = html.lastIndexOf('</script>');
if (startTag < 0 || contentEnd < 0) {
  console.log('未找到内联脚本，跳过收尾处理');
  process.exit(0);
}

const contentStart = html.indexOf('>', startTag) + 1;
const code = html.slice(contentStart, contentEnd);

const escaped = code
  .replace(/<\/script/gi, '\\x3c/script')
  .replace(/<script/gi, '\\x3cscript')
  .replace(/<\/body/gi, '\\x3c/body')
  .replace(/<\/html/gi, '\\x3c/html')
  .replace(/<!--/g, '\\x3c!--');

console.log('脚本内 </body> 处理前:', (code.match(/<\/body/gi) || []).length);
console.log('脚本内 </body> 处理后:', (escaped.match(/<\/body/gi) || []).length);

// 先移除原脚本，再整体插入到 </body> 之前
const withoutScript = html.slice(0, startTag) + html.slice(contentEnd + '</script>'.length);
const bodyEnd = withoutScript.lastIndexOf('</body>');
html = `${withoutScript.slice(0, bodyEnd)}  <script>${escaped}</script>\n  ${withoutScript.slice(bodyEnd)}`;

writeFileSync(file, html);

const check = readFileSync(file, 'utf8');
console.log('写入后 </body> 数量:', (check.match(/<\/body>/gi) || []).length);
console.log('写入后 </script 数量:', (check.match(/<\/script/gi) || []).length);
console.log('收尾完成：脚本已转义并移到 body 末尾，file:// 双击与 Live Server 均可运行');
