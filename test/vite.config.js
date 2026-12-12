import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * 单文件构建时，JS 里可能带有 "</script>"、"</body>" 这类字符串字面量。
 * 它们会干扰 HTML 解析，也会让 Live Server 之类的工具把注入脚本插到错误位置，
 * 导致内联脚本提前闭合、页面显示成源码。这里统一转成等价的 \x3c 转义。
 */
function escapeHtmlSequences() {
  const pairs = [
    [/<\/script/gi, '\\x3c/script'],
    [/<script/gi, '\\x3cscript'],
    [/<\/body/gi, '\\x3c/body'],
    [/<\/html/gi, '\\x3c/html'],
    [/<!--/g, '\\x3c!--'],
  ];
  return {
    name: 'escape-html-sequences',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk' || typeof item.code !== 'string') continue;
        let code = item.code;
        for (const [pattern, replacement] of pairs) {
          code = code.replace(pattern, replacement);
        }
        item.code = code;
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), escapeHtmlSequences(), viteSingleFile()],
  base: './',
  server: {
    port: 5173,
    host: true,
  },
  build: {
    outDir: 'dist',
    // 输出为普通 IIFE 脚本，双击以 file:// 打开时也不受 ES module 的跨域限制
    target: 'es2019',
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
      },
    },
    // 把 wasm 与初始数据库全部内联，产出一个可直接双击打开的单文件 HTML
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 8000,
  },
});
