# FRAME 拍摄体验版

项目保留原站，独立入口在 `studio.html`。本机使用 Node 24，按根目录 README 在服务端配置 `.env`。分别运行 `npm run api` 和 `npm run dev`，打开[本机拍摄页](http://127.0.0.1:5173/studio.html)。默认端口为 8787 和 5173。前端通过 Vite 代理发起分析。未配置后端地址的静态构建无法调用模型。

部署时前后端需同时更新。生产前端使用 `VITE_PORTRAIT_API_ORIGIN` 指向后端 HTTPS 根地址，GitHub Pages 工作流从仓库变量 `PORTRAIT_API_ORIGIN` 读取。后端 `PORTRAIT_ORIGINS` 应包含前端来源。密钥只放在后端。`GET /api/portrait/status` 显示是否设置密钥，并返回默认模型标识。其他自定义值显示为 `custom`。此接口不调用模型。

## 启用可选的 Claude 接口

线上手机站使用 Render 的 `frame-portrait-api`。在服务的 Environment 里添加 `ANTHROPIC_API_KEY`，保存并部署即可。无需改 GitHub Pages、填写前端变量或重新提交代码。本机调试时在项目根目录被 Git 忽略的 `.env` 中填同名变量，再重启 `npm run api`。本机配置与线上配置相互独立。不要把密钥写进 `.env.example`、`VITE_*` 或仓库。

访问 [Claude 状态](https://frame-portrait-api.onrender.com/api/portrait/claude/status) 可核对是否配置。这个 GET 请求不调用 Anthropic。`configured` 为 true 仅表示服务端已读到非空密钥。要确认权限和额度，可在「拍摄伙伴」看到 Claude 后主动发送一句拍摄问题，该步骤会使用 API 额度。清空或删除密钥并重新部署即可关闭。

服务端通过 [Messages API](https://platform.claude.com/docs/en/api/messages/create) 发送文字。前端的 `POST /api/portrait/claude` 支持这些任务。

| task | 默认模型 | 发送给 Claude 的内容 |
| --- | --- | --- |
| `chat` | Claude Opus 5.6 | 当前问题与本次对话最多两轮文字 |
| `profile` | Claude Opus 5.6 | 用户类型、常拍题材、喜欢的风格和最多 15 次近期选择的分类计数 |
| `rank` | Claude Opus 5.6 | GPT 初选的候选编号、分数、拍法标题、提示和风格摘要 |
| `creative`、`review` | Claude Fable 5.2 | 当前拍摄方案、场景描述、光线、是否自拍、题材和偏好风格 |

可用 `ANTHROPIC_OPUS_MODEL` 和 `ANTHROPIC_FABLE_MODEL` 覆盖默认模型。配置后新对话优先使用 Claude，切换服务商会清空对话。旧版客户端的 `/chat` 继续使用 OpenAI。每项操作都需要用户主动点击，按一次模型调用计入现有限额。Claude 失败不会自动重试或向其他服务商转发。排序和创意建议使用当前分析会话，重新分析后需要重新选择。

Claude 不接收原片、缩略图、单条历史记录或本地文件。现场描述可能包含画面中的信息，处理前请注意 [Anthropic 的数据保留说明](https://platform.claude.com/docs/en/models/opus-5-6/overview)。偏好仍保存在本机，未新增云端长期记忆库。

## 最短体验流程

1. 在「创意拍摄」拍一张现场照，或从相册选择照片。取景页只显示原始预览和可选九宫格，按下快门时才读取一帧，拍完即释放相机。
2. 选择「自动」或指定拍摄重点，同意后再分析。可勾选本次重拍后自动分析，在取景页随时关闭。相册图片逐张确认，退出拍摄后不保留授权。
3. 查看场景观察与光线判断，切换三种拍法。每种都包含机位、主体安排、构图时机、对焦或曝光操作。「相似实拍」会比对原片和图库候选，优先展示主体、环境、取景和光线相近的作品，最多五张。人像还会核对主体人数、室内外以及可模仿的摆位或动作，比如靠窗、手捧花束。三套方案共享结果，相似度相同时优先当前拍法。点开大图可看具体借鉴动作。没有足够相似的作品时保留文字方案和生图入口，也可以手动换关键词。
4. 在首页「找参考图」或创意拍摄的「相似实拍」点开一张照片，核对作者与许可，确认动作后点「使用这个姿势拍摄」。取景框会优先显示照片中可识别的人物姿势，可切换「火柴人」「轮廓」「叠图」或「关闭」。也可以导入自己的参考图，或在方案里点击「生成参考图」再带拍。
5. 在成片回看页下载 JPEG。照片不包含辅助线。「快速拍照」在拍完后可调色和调整曝光，默认在本机完成。
6. 「用窗边人像试拍」展示标有教学示例的预置方案。连接后端后也可选择使用 AI 重新分析样片。

## 快速拍照里的智能取景

1. 在「快速拍照」右上角打开「智能取景」。首次默认关闭，本机只在 `frame.studio.quick-framing.v1` 记住这个开关。允许手机方向访问可以让目标框在两次识别之间跟随转动，拒绝后仍可根据画面更新。打开开关不会触发快门。
2. 跟随橙色四角和快门上方的单条提示调整手机。连续两次判断一致才换方向。构图和亮度合适、画面稳定约半秒后，快门环变成薄荷绿。可以随时按快门。点一下预览可指定主体，点「自动」恢复自动选择。
3. 点「调整」检查建议。经确认才会尝试设备支持的变焦、曝光补偿或测光点，并核对实际读数。数码裁切会降低成片分辨率，确认后才会生效。画面变动过大时会放弃原建议。应用后可以撤销。
4. 关闭开关或切到「创意拍摄」会停止预览识别，清除引导和裁切。有硬件调整时会重新打开普通相机。创意拍摄仍在拍下现场照后才进入分析流程。姿势带拍和模特屏也不会开启实时识别。

预览由本机处理，不上传、不写入照片记录。开启时按需加载 Lite 人像模型与 WASM。以最长边 512 像素的预览识别人像，用 80 × 80 缩略图估计亮度、局部对比度和运动，比较原始取景与 36 个候选裁切。通常约每 380 毫秒取一帧，设备较慢时降低频率。无法运行后台识别时会尝试本机单帧识别，模型不可用时仍可点选主体、判断光线或直接拍摄。

## 姿势带拍

- 从首页「姿势带拍」体验示范，也可以在创意拍摄方案、相似实拍、找参考图或相册参考图中选择动作。适用的人像方案可直接驱动 3D 火柴人，即使没有生成图片，也会把模型投影到取景框。拍摄前可以旋转预览、镜像、慢放或分步查看。
- 打开网络大图后，在本机识别选中的静态照片。默认按需加载约 5.8 MB 的 Lite 模型和 WASM 运行库。按「换姿势 · 重新识别」可选「精细识别」加载约 31 MB 的 Heavy 模型。选择 AI 生成图后，可以切换「参考图动作」和「方案动作」。一旦进入相机，模型固定为选中的姿势，后续识别不会改掉这次取景。
- 相机里默认是半透明 3D 火柴人。单指移动，双指缩放，用「镜像」「透明度」「复位」调整。下方模特可以独立旋转。只在按快门时读取摄像头画面，保存的照片不含模型。关闭引导或切换叠图不会改变原始照片。
- 自动提取只展示一个主要人物，关节深度和动作过程为估计。手肘略超出画面时会估算部分手臂，明显缺失的腿脚省略。多人、严重遮挡、静物或加载失败时可以手选姿势或用原图叠图。WebGL 不可用时提供人体对位线。
- 仅当用户点「AI 推测」且选择「同意并推测姿势」后，浏览器才向 `POST /api/portrait/pose` 发送一张最长边 1024 像素的参考图 JPEG。服务用 OpenAI 估计姿势及大致位置，不创建照片票据。结果标记为「AI 推测」，共用已有 AI 额度。关闭页面后姿势、照片均不写入偏好记录。

默认 [Lite 模型](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task) 的 SHA-256 为 `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`。精细识别使用 [MediaPipe Pose Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker) 的 [Heavy 模型](https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Heavy)，文件为[原始 float16 版本 1](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task)，SHA-256 为 `64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b`。3D 演示使用 Three.js，许可见 [pose-license.txt](../public/pose-license.txt)。

## 数据与服务

场景分析、人像方案、实拍匹配和对话默认使用 `gpt-6.3-astra`，推理强度为 `high`。参考图使用 `gpt-image-2.6-sunburst`，画质和复杂度为 `high`。环境变量见根目录 `.env.example`。本地服务变更配置后需重启。所有模型请求共用每日次数和并发上限，切换到高画质可能增加费用和等待时间。

- 相机照片最长边为 2160 像素，相册照片最长边为 1440 像素。AI 分析使用最长边 1280 像素的重新编码 JPEG，不附带原文件或 EXIF。请先获得被摄者同意。
- `POST /api/portrait/scene` 将这张照片、镜头来源、横竖或方形画幅、拍摄重点、用户类型及最多两项风格偏好送给视觉模型。一次分析生成三套方案和原片的检索词。方案结构不完整或重复时最多自动补试一次，补试计入额度。前置人像单独约束手持自拍姿势。服务端在内存中暂存照片和结果约 10 分钟供比对和可选生图使用。
- `POST /api/portrait/matches` 接收分析票据和最多 25 张去重后的候选缩略图。服务端取出该次原片，连同带序号的缩略图交给 OpenAI 做一次多图比对，默认使用 `gpt-6.3-astra`，可用 `OPENAI_MATCH_MODEL` 配置。只返回候选编号、匹配分、适合的方案和提示，链接、作者和许可来自图库。正常比对计一次调用，失败时可手动再试一次。切换拍法不重复计费。
- `POST /api/portrait/reference` 接收分析票据和方案序号。每个方案最多成功生成一次，首次失败可重试一次。视觉和图像请求均会使用模型额度，共用原服务限额。原站人像流程继续使用 `/api/portrait/plan`。
- [Openverse](https://openverse.org/) 和 [Wikimedia Commons](https://commons.wikimedia.org/) 只接收检索词和分类名。形似的知名公共地标仅作搜索线索，不能用于确认拍摄地。手动关键词搜索和教学示例不做原片比对。图库可能限流，视觉匹配也可能出错，使用图片前应核对作者和许可。Openverse 未认证或背书本项目。
- 浏览器的 `frame.studio.v1` 只存偏好、配色和学习记录，不存照片、对话或位置。启用学习时，保存成片会更新最近 15 次风格记录。可以停用或重置。单文件版的拍摄伙伴使用本机提示库。
- `POST /api/portrait/chat` 是 OpenAI 的文字对话入口，仅在用户点击发送后接收本次问题和最多两轮历史文字。每次发送占用一次额度，服务端不保存对话，向 OpenAI 请求时使用 `store: false`。关闭对话页会清空前端的对话内容。
- 天气与光线的太阳位置在本地计算。联网搜索城市及预报时会把城市名或坐标发给 [Open-Meteo](https://open-meteo.com/)。方位图不包含实况雷达、地形遮挡或光污染实测数据。

## 单文件与验证

`node src/studio/package.mjs` 输出 `output/frame-studio/FRAME.html`，包含脚本、样式、教学样片和本机姿势识别模型。单文件版不连接云端分析和生图服务，查找网络实拍需要联网。浏览器相机需要受支持的安全环境。手机里的 127.0.0.1 指向手机自己。

执行 `npm test` 和 `npm run build`。拍摄测试位于 `tests/pose.test.ts`、`tests/scene.test.ts`、`tests/studio.test.ts` 和 `tests/portrait.test.ts`。真机验收时检查前后镜头、旋转、切后台、下载、首张同意、重拍自动分析和换图取消旧请求。
