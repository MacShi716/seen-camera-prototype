# 所见相机 · 人眼校准与定帧原型（v3）

线上：https://macshi716.github.io/seen-camera-prototype/

预览、定帧、成片都调用同一个 `renderFrame()`（pipeline.js，JS 逐像素计算，不用 CSS 滤镜）。拍完把成片文件重新解码，与预览定帧逐像素比对。

## 第二轮新增
- 4 张基准测试卡（cards.js，程序生成 1600×1200，分区带标注）：室内暖光、逆光人像、夜景霓虹、白纸校色。场景选择器里和原有色卡 / 3 张 CC0 照片分组显示。
- 实时直方图：R / G / B / Luma 256 级，来自 renderFrame 输出缓冲区；显示高光溢出（任一通道 ≥254）和死黑（三通道 ≤1）占比，可折叠。
- 结果视图三种：分屏对比 / ΔE 热力图（CIE76，色标 0·2·5·15+，99 分位和最大值）/ 差异 ×10。
- PWA：manifest.webmanifest、4 个 PNG 图标、sw.js（缓存优先 + 后台 no-cache 校验，版本化清理），断网可刷新并完成定帧校验；右上角显示离线缓存状态，支持安装入口。
- 交互反馈：快门闪光 + 定帧环（纯 DOM 叠加层）、滑块数值气泡、操作 Toast、校准向导步进动效与进度条、prefers-reduced-motion 兼容。

## v3：3D 色彩与光学实验室
- 顶栏「3D 实验室」全屏抽屉，three.js r187 本地托管（vendor/，MIT），按需加载，SW 预缓存（seen-cam-v3.0）。
- RGB 点云：从当前预览缓冲均匀抽样约 6000 点，X=R、Y=G、Z=B，带坐标轴、色域立方体、灰轴、质心与偏色统计；快捷调参条（色温/曝光/饱和度 + 场景）走主界面同一个 setParam。
- 镜头剖面：半剖镜筒 + 卡口、3 片 LatheGeometry 镜片、光圈叶片、CMOS（微像素网格 + 当前画面倒像）、9 条按斯涅尔定律追迹的光线（optics.js）；实时 / 锁定光路，主界面定帧会同步记录锁定态。
- 暗室 / 白模切换、轨道旋转（拖拽、滚轮、双指、按钮）、重置视角、Toast、prefers-reduced-motion、无 WebGL 降级提示。
- pipeline.js 本轮未改动。

## 测试
- `node tests/pipeline.test.js`
- `python3 tests/e2e.py local`（自带本地服务，离线阶段会真的停掉服务）
- `python3 tests/e2e.py https://macshi716.github.io/seen-camera-prototype/ screenshots online`
- 结果：tests/results-local.json、tests/results-online.json；截图：screenshots/

基准卡是程序按已知光照和反射率画的，不是实拍照片，也不是仪器标定值。示例照片来自 Wikimedia Commons（CC0）。
