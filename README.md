# 所见相机 · 人眼校准与定帧原型

手机浏览器可直接打开的纯前端原型。预览、定帧和导出成片都调用同一个 `renderFrame()`（pipeline.js，JS 逐像素计算，不用 CSS 滤镜）。拍完把成片文件重新解码，与预览定帧逐像素比对（MAE / PSNR / ΔL / ΔRGB / ΔE CIE76）。

- 来源：相机（getUserMedia，前后镜头）、示例场景（程序色卡 + 3 张 CC0 样图）、上传本地照片
- 参数：色温、色调、曝光、对比度、饱和度
- 定帧：一键 / 定时 3 秒 / 5 秒；导出 PNG（无损）或 JPEG 95%
- 预设：3 个内置 + 自定义新建 / 覆盖 / 删除 / 还原默认，localStorage 持久化，JSON 导入导出
- 人眼校准向导：白纸对照，逐项调色温、色调、亮度、对比度、饱和度，保存为个人校准档

测试：`node tests/pipeline.test.js`；`python3 tests/e2e.py <url> screenshots <tag>`（Playwright，390×844 与 1280×800）。

示例照片来自 Wikimedia Commons（CC0）。
