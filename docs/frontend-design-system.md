# 前端公共组件与样式

当前采用「蓝调创作工作室」视觉。蓝色水豚标识与 `#3D9AFF` 主操作色搭配冷调墨灰背景、分层面板和细边框。早期公共组件参考 [Beautiful UI](https://www.beautifului.dev/)，当前视觉以公共 token 和本文件为准。

## 全系统视觉

登录和初始化采用放映机插画与独立凭证面板的双栏构图，窄屏用短横幅和单列凭证面板。项目、资产、Skill 和设置页共用分组导航。项目页用胶片横幅承载标题和新建入口，点击新建聚焦既有表单。项目卡片与新建区的画幅示意使用实际保存或选定的比例。

画布使用同一套冷调表面。空白画布用四个独立按钮展示文字、图片、视频、音频入口，缩略图与缩放栏沿同侧对齐。现有窄屏预览保留提示和导演入口，隐藏创建与缩放等编辑控件。媒体参数、智能编辑、裁剪、标注与导演反馈消费公共语义色。图片工作台用取景框空态和胶片条组织结果，视频工作台突出预览、模式与历史。资产、参考图库和模板将筛选、缩略图及元数据分区，Skill 目录用书本和文件图标区分内置与个人条目。

### 品牌素材

`frontend/src/assets/brand` 内的 `agenvas-mark.webp`、`agenvas-favicon-v2.png`、`auth-studio.webp` 和 `project-studio.webp` 随前端构建分发。水豚透明图标与两幅插画均由内置 GPT Image 生成。横版标识由应用排版，插画内无文字，页头标题和按钮沿用四语言资源。功能图标继续通过公共 Phosphor 入口引入。

<details>
<summary>GPT Image 生成提示词</summary>

**水豚图标**（参考原 `agenvas-favicon.png`，透明背景）

Design a production-ready refreshed app icon for Agenvas, a self-hosted AI creative filmmaking canvas. The attached image is the existing brand mark and the visual edit target. Keep it recognizably the same friendly right-facing capybara silhouette, including the broad blunt nose, two small rounded ears, small single dark eye, and warm understated cheek. Refine the curves for a balanced strong silhouette and superb 16-pixel favicon recognition. Graphic treatment: very flat ink and ice-blue screenprint, a limited palette of pale glacier cornflower blue #9db9ff and sapphire-blue #6293ee, deep ink #101622 for the face details, a small clean off-white chin only if needed, optional restrained tonal transition within the face with no photographic detail. The animal mark itself is the only object. Fill 88–92% of a centered square with equal optical margins on a truly transparent canvas. Hard clean antialiased edges. No bounding tile, no border, no halo, no lighting outside the silhouette, no shadow, no type, no logo sheet, no extra symbols. One single isolated square logo.

**项目横幅**

Create a wide landscape website hero image for Agenvas, an AI filmmaking and storyboarding studio. Editorial science-fiction image, practical photographed sculptural object. On the right half, a small cluster of three large translucent photographic contact sheets and milled aluminum optical frames are staggered in space, arranged so their planes all angle slightly back to the right. Inside the largest frame is an atmospheric still photograph of a solitary ridge winding through dark blue mountains beneath a single pale moon low in the sky. Distinct frame silhouettes with precise visible glass and subtle pale blue edge light, realistic light transport, restrained photographic grain. Ink charcoal (#101216) across the far left 38% for live website copy, dark blue gray through the middle, ice-blue (#9db9ff) highlights restricted to the structures at right. Put the point of interest between x=62% and x=84% and well within the center 65% of the image vertically so it survives a very wide 4:1 UI crop. Carefully composed, one coherent visually striking object, cinema equipment inspired, spatial depth with framing and shadow. No interface widget drawings, no rendered text or lettering, no logos, no screenshots, no checkers, no people, no bright teal or purple. Full bleed landscape around 3:2, photographed optical installation, refined understated studio art direction.

**登录与初始化插画**

Create a vertical 4:5 editorial artwork for the left panel of the sign-in screen of Agenvas, an AI filmmaking and storyboarding studio. Show a hand-built modernist 35mm film projector lens assembly, a couple of suspended thin photographic plates, and a beam of pale icy blue light revealing a cinematic mountain ridge with a single pale moon on an enormous angled translucent film plane. Large central sculptural object, believable milled metal and optical glass with slight soft film grain, sharp enough to feel tactile. Precise high-end editorial still-life photography, camera slightly low, dark matte ink charcoal #101216 background fading darker to the bottom and left with lots of negative space in the bottom quarter for live website copy. Concentrate scenery, highlights, and optical apparatus through the middle and top half. Colors limited to silvery ice blue #9db9ff, muted blue gray and near black. Moody, clean and intentional. No rendered type, logos, fake UI, controls, tiny illegible text, people, buzzword visuals, or neon glows. Full bleed portrait with the visual reading as one photographed scene.

</details>

主色上的文字使用深色 `--ui-accent-foreground`；危险操作的实色填充与危险提示文字分开管理，Button 与 Badge 共用 `--ui-danger-fill` / `--ui-danger-foreground`。键盘焦点使用中性边框、背景或亮度变化，滑块通过拖柄变化提示定位；控件与容器不叠加外部轮廓或发光。颜色统一覆盖 body Portal，不按页面另建配色。主色按钮与危险按钮的默认文字配色均超过 4.5:1；这项颜色计算不代替完整可访问性审计。全系统保持深色主题，本次不增加主题切换、API、迁移或依赖。

公共 `LoadingState` 在画布节点、页面、面板、弹窗与行内状态中统一使用透明背景，不绘制独立底框或边框，让像素动画、状态文字与可选耗时直接融入所属组件。文字及动画消费公共文字色；普通与紧凑模式只区分留白，均保留减少动态效果偏好与实际状态播报。导演对话中的运行、加载和工具状态文字保持常亮，不播放文字渐变扫光；旁边的像素图标继续表示活动，避免流式回答期间状态提示反复明暗。

### 组件插画

组件使用 `shared/ui/UiArtwork.tsx` 渲染 `frontend/src/assets/ui` 的透明 WebP。导演取景器用于首轮对话和 3D 导演工作台的未选对象提示，分镜胶片用于无镜头时的引导，素材托盘和模板框用于对应目录的空态。插画由相邻的本地化标题和说明表达状态，图片在辅助技术中作为装饰处理。插画随前端构建分发，在对应组件显示时由浏览器加载。筛选、加载与错误沿用各自的状态反馈。

<details>
<summary>组件插画的 GPT Image 提示词</summary>

四张插画均由内置 GPT Image 使用透明背景选项生成。每个主题把以下通用提示与相应段落拼接使用。

Make a single isolated 4:3 interface illustration for the Agenvas creative filmmaking app. Visual language: compact high-end editorial product photography of a tangible object, cool slate metal with a pale silvery periwinkle-blue rim light, crisp tactile edges visible against a dark app UI, restrained tonal shifts, recognizable at 120 px wide. Keep the whole silhouette in a central 82% wide and 78% tall safe area. Truly transparent canvas with genuine alpha surrounding the object and between separated pieces. Minimal soft shadow right next to the object only. No backdrop, no environment, no dark tile, no text or fake text, no numerals, no labels, no branding, no people, no UI screenshot, no neon. Show a single coherent assembly, well separated from edges.

**导演取景器（`director.webp`）**

Subject: a vintage director's optical viewfinder accessory, represented by one cinematic lens inside a matte graphite square housing turned slightly to the left, with two thin pale-blue cinematic framing brackets physically attached left and right around it. One blue glass reflection conveys the lens. Compact, friendly silhouette, enlarged lens in the center with dimensional layered rings and one tactile dial. The director's object should look like a useful piece of filmmaking equipment. There is no projector or tripod, no movie clapper text and no giant floating star.

**分镜胶片（`storyboard.webp`）**

Subject: a small physical storyboard contact sheet holder with three silver-edged blue-glass storyboard frames in a row, front and slightly above camera. Each pane depicts one simple grayscale-blue composition from a sequence about a mountain ridge: a wide ridge silhouette, a closer slope, and a pale horizon. Use unmistakable rectangular shot borders and make the overall horizontal silhouette feel like an editor's filmstrip. No type or whitespace for type. The whole object is joined as one narrow plate.

**素材托盘（`assets.webp`）**

Subject: a small graphite open archival tray containing a silver-blue film canister and two neatly upright matte photo transparencies, slightly staggered. One photo contains a pale angular mountain ridge in dark slate, while the other image is turned to a clean blue-gray back. A single tangible grouping with a strong tray silhouette, low angle, quiet blue edge catches, sufficient mids so the tray shape reads on near-black UI. No frame hovering high above the tray, no folder icon, no additional separately floating objects.

**模板框（`templates.webp`）**

Subject: a neatly offset stack of three small matte silver-blue layout stencils with punched rectangular windows of different proportions, arranged as physical reusable framing guides. The top stencil is a nearly square sheet with two clearly cut-out openings, and the lower sheets form a compact stepped silhouette. UI template as an analog tool; no photographic content inside the openings. Angled just enough to see thickness and a subtly rounded corner. Pale ice-blue edge detail on graphite materials. Keep empty windows genuinely transparent where facing through the stack.

</details>

### 节点与工作台占位素材

画布的文字、图片、视频、音频及角色节点分别使用剧本本、幻灯片、场记板、磁带和角色模型。图片工作台的首次取景框、尚无可读媒体的胶片槽和缩略图复用幻灯片。视频工作台的首次结果区和无归档结果的历史缩略位使用场记板，空参考槽按媒体类型选用对应插画。装饰插画随前端分发，生成、归档及预览反馈由原有状态文案与控件表达，有真实预览时优先展示媒体。

<details>
<summary>节点与工作台素材的 GPT Image 提示词</summary>

五张素材由内置 GPT Image 使用透明背景选项生成。每个主题把以下通用提示与相应段落拼接使用。

Create one isolated 4:3 product UI illustration for Agenvas, a dark, cold-blue creative filmmaking canvas. It will be shown as a decorative placeholder on a charcoal application surface. Photorealistic product still life made from milled graphite, brushed cool slate silver and a small restrained ice-blue highlight. Museum-grade material rendering, precisely lit surfaces, simple and distinct silhouette readable when shown 80 pixels wide, softly lit hard edges, one coherent object. Entire silhouette is fully visible, fills roughly 80% of the 4:3 canvas and is optically centered. Use a genuinely transparent canvas with alpha around it, very slight contact shadow only. No background plate, no stage, no colored halos, no branding, no text, no numbers, no human photos, no software interface. Render one object only.

**幻灯片（`image.webp`）**

Subject: one large photographic slide transparency held in a chunky open silver-blue 4:3 mount, angled very slightly backward, and its small hinged black stand as part of the object. Inside the single rectangle is a simple evocative still image of mountain ridges under a pale silver moon, cool tonal depth, like an exposed frame of 35mm film. Distinct rectangle silhouette with a clearly brighter slide image. This represents still imagery. No lens, tray or extra frames.

**场记板（`video.webp`）**

Subject: a single compact retro movie clapper in matte slate metal with a short hinged top arm open at an angle, simple silver and charcoal diagonal stripes only on its arms, mechanically believable proportions. The smooth graphite lower slate contains one debossed play triangle as a non-interactive engraving; no other markings. Soft ice-blue reflection on edges, readable block-and-clapper silhouette. This represents cinematography. No photographic content, lettering or fake controls.

**磁带（`audio.webp`）**

Subject: a single small vintage open-reel audio cartridge specimen made from brushed dark gunmetal and translucent icy-blue plastic, with a pair of visible small reel hubs and broad rectangular outline, at a low slight three-quarter angle. The audio tape has the distinctive double-circle symmetry of a compact audio cassette. No lettering, labels, waveform UI, cables or separate objects. Clearly recognizable at thumbnail size.

**剧本本（`text.webp`）**

Subject: a single slightly open compact script notebook, charcoal-blue cloth cover and two cool silver-gray paper leaves, short soft engraved horizontal rule lines that clearly contain no glyphs or fake writing, a dark blue fold between pages, at a moderate elevated three-quarter angle. Film production script object, not a laptop. Clear book spread outline, subtly interesting texture, no extra objects, type or fake text.

**角色模型（`character.webp`）**

Subject: an anonymous small silver-blue articulated artist's mannequin bust used as a cinematic character blocking reference, head and shoulders with smooth oval faceless head and rounded graphite shoulders on a small graphite plinth. Clearly a physical neutral mannequin sculpture, minimal geometric head and torso, no hair, no ethnicity, no eyes, no facial anatomy. Gentle cold rim lighting makes its silhouette distinct; modest realistic proportions. No separate objects, UI or letters.

</details>

### 编辑器参考区与媒体预览

节点编辑器在未添加参考时用胶片夹表现添加入口，通过装片器表示从设备上传。已有参考缩略图由 `MediaThumbnail` 优先读取对应的真实缩略图，缺失时按图片、视频或音频类型展示装饰图，读取失败补充警告。图片和视频预览按状态使用不同造型，加载显示圆形走片胶卷，失败显示断裂胶片框与重试按钮。有真实视频封面时，加载文字与动效显示在封面下方。预览与重试读实际媒体。

<details>
<summary>参考区素材的 GPT Image 提示词</summary>

两张素材由内置 GPT Image 使用透明背景选项生成。每个主题把以下通用提示与相应段落拼接使用。

Create one isolated 4:3 decorative product illustration for the reference-material tools of Agenvas, a dark AI filmmaking canvas. Authentic, collectible miniature filmmaking equipment seen in a photographed studio macro, machined charcoal graphite and brushed silver, just a thin icy blue rim and soft silver light. The shape must be easy to recognize at 36 px wide on near-black UI, with clear geometry and generous interior negative spaces. One centered compact coherent object filling about 82 percent of the 4:3 frame horizontally and 75 percent vertically, entire object with modest breathing room. True transparent alpha, no floor or backdrop, only a faint immediate contact shadow. No brands, type, numerals, labels, people, fake dialogue, glow effects or screenshot UI.

**参考胶片夹（`references.webp`）**

Subject: three two-inch photographic reference slides joined by one small, sculptural spring indexing clip, slightly fanned out on a diagonal. One slide has only a simple dark silvery mountain profile, one is translucent smoky blue with abstract light gray tone, and one has a pale sky. The three matte slide edges and the tiny clip read clearly as a single tactile group of interchangeable reference samples. It is a thin diagonal fan with a distinct outside shape, with no tray, no lens, and no floating pieces.

**上传装片器（`upload.webp`）**

Subject: a minimal physical film-loading gate in graphite with a single rectangular cool silver plate partly inserted in the shallow slot and still protruding above it. Low front-three-quarter camera position. One broad simple upward arrow is embossed as part of the metal plate, with no type or graphic overlays. Make the arrow and silhouette clearly readable at UI icon scale. It is a very compact object with a clearly separate plate and lower slot; no cloud symbolism, plus sign, frame image, button outline, or glowing halo.

**媒体预览状态**

两张状态插画使用以下通用提示和对应主题，均启用透明背景。

Create one isolated 4:3 decorative placeholder for the dark Agenvas filmmaking app. Match cold editorial filmmaking equipment in brushed graphite, slate silver and controlled blue edge light. It will appear at 110 by 83 px against near-black. One strong distinguishable silhouette, high-value edges, clear form and simple detail, centered and fully in frame at 80 percent width or height. Actual alpha transparency around the item and through openings, faint close contact shadow only. No bounding tile, typography, overlay icons, screenshots, logos, people, or visible background.

**走片胶卷（`preview-loading.webp`）**

Subject: one very round upright 35mm film feed reel, circular front-face as the dominant silhouette, made from silvery cool metal with three broad blue-gray spoke openings. One short curved unbroken strip of pale translucent blue film feeds clockwise out of the reel like a smooth curling tail. Suggest ready continuous motion through the curved composition, with all edges crisp and clean. No square frame, no damage, no warning details, no arrows, no warm colors. Visually bright steel and cold blue read as an active loading state.

**断裂胶片框（`preview-error.webp`）**

Subject: one sharply angular empty square photographic slide frame with a split corner and a single clear diagonal fracture through the smoky blue glass. The small triangular separated corner fragment is immediately beside the frame and makes a distinct broken angular silhouette. Slate graphite metal and cooler silver surface with a restrained restrained muted coral reflection precisely along the fracture only. Visibly interrupted and asymmetric even at 110 px. No round objects, no mountains or other picture inside the frame, no words, no realistic debris beyond the one shard, no warning triangle overlay.

</details>

### 媒体任务状态插画

画布媒体节点、生图和视频工作台通过 `TaskStatusArtwork` 复用相同的视觉语义。各阶段用不同轮廓表现，静态画面或灰度下仍可区分。状态名称、错误详情和操作继续由同一处的本地化文本及控件表达。

| 状态 | 任务状态值 | 插画 |
| --- | --- | --- |
| 排队 | `READY` | 三层片盒 |
| 生成中 | `SUBMITTING`、`RUNNING`、`WAITING_PROVIDER` | 双卷走片 |
| 失败 | `FAILED` | 断裂胶片框 |
| 取消 | `CANCELED` | 闭合八角停机片 |

工作台可以在空预览、无结果的历史项及生图的未产出胶片槽内展示状态插画。已归档的预览继续展示实际媒体。初次提交、需要确认的回执、归档恢复、资源读取失败、阻断与未知状态使用各自的反馈。

<details>
<summary>媒体任务状态的 GPT Image 提示词</summary>

内置 GPT Image 以透明背景生成三张新插画。失败复用上面的断裂胶片框。每个新主题把以下通用提示与相应段落拼接使用。

Create one isolated 4:3 status illustration for Agenvas, a dark, cold-blue filmmaking creation app. It will be displayed on a near-black charcoal surface as small as 38 pixels wide, so use a deliberately bold recognizable silhouette, high contrast inside the object, clean geometry, and no small distracting parts. Tactile photorealistic product photography, machined graphite metal, cool brushed silver, controlled edge highlights. One complete object optically centered, fully visible, occupying around 82% of the 4:3 frame. Genuine transparent alpha around and through openings. No stage, floor, tile, text, letters, numbers, logo, user-interface drawing, neon halo, people, or background.

**三层片盒（`task-queued.webp`）**

Subject: a very recognizable wide three-tier stack of flat rectangular silver-edged film magazines being held in one compact staging rack, front with a slight view from above. Three quiet, even horizontal strips with clear shadow gaps and three intact rounded corners visible at the edges, broad low horizontal silhouette, all at rest. A tiny muted ice-blue detail may sit at the left edge. Keep the fronts clean and spare. No reel circles, exposed film, play triangle, status arrows, or external decorative bits. The visual reads as stacked items waiting in sequence.

**双卷走片（`task-generating.webp`）**

Subject: a compact working optical film transport in a vertical diagonal pose, recognizable as two silver circular reels of different sizes, one high-left and one low-right. A single taut continuous periwinkle-blue strip of film threads between the reels in an open diagonal path, exposed at center and lit as a crisp icy blue surface. A compact graphite frame joins them as a coherent small machine. Readable two distinct circular elements and active continuous blue film threading even in a thumbnail. No tray, stacked cartridges, separate loose pieces, camera lens, triangle symbol, fake motion blur or neon light. Not one single reel.

**闭合停机片（`task-canceled.webp`）**

Subject: a compact intentionally halted mechanical film shutter. A solid matte silver-gray octagonal housing with an unmistakable slightly lighter solid square stop plate embossed in the middle, fully closed, shown almost face-on. The outline is clearly eight-sided with chamfered edges, monolithic and intact. Cool neutral graphite and satin silver, no blue illumination except an extremely subtle rim. Very simple silhouette and broad square center. No cracks, fractures, broken corners, offset glass fragments, illegible markings, X symbol, ribbons or external pieces. Communicate a controlled stop, a different visual from damage or active transport.

</details>

## 文案与信息密度

控件和内容已表达的信息不再用常驻说明重复：页面不显示只读面包屑、眉题或自托管标语，弹窗不添加口号或字段列表的复述。参考素材区只保留添加入口与缩略图；图标按钮保留可访问名称。删除说明时同时收回对应空行、边距和废弃样式，不用隐藏文字保留占位。

所有页面、列表和保存栏底部不放通用说明，包括功能兼容范围、日志采集/耗时口径、凭据存储方式和配置生效流程。字段约束和确认流程按操作需要展示；保存结果、未保存状态、失败恢复与分页保留实际反馈。

保留有实际决策价值的信息：必要标签、空态下一步、输入限制、权限、费用、版本影响、草稿保留范围、失败恢复及危险操作后果。在确认弹窗已有完整说明时，前序页面不重复展示同一段。

## 唯一入口

| 内容 | 维护位置 |
| --- | --- |
| 配色、间距、字号、圆角、控件高度、阴影与动效时长 | `frontend/src/shared/ui/design-tokens.css` |
| shadcn 基础组件 | `frontend/components.json`、`frontend/src/shared/ui/primitives/` |
| 输入框、搜索组合、按钮、复选框、开关、Tab、选项组与字段的公共外观 | `frontend/src/shared/ui/Controls.css`，由 `styles.css` 全局加载，覆盖页面、画布与 Portal |
| Phosphor 图标与图标类型 | `frontend/src/shared/ui/icons.ts`，按实际使用的 CSR 图标逐个导出 |
| 组件插画 | `frontend/src/assets/ui` 及 `shared/ui/UiArtwork.tsx`，通用空态通过 `EmptyState` 的 `artwork` 参数引用 |
| 参考缩略图与缺失反馈 | `shared/ui/MediaThumbnail.tsx` 与 `MediaThumbnail.css`，编辑器控制缩略图的外部尺寸 |
| 媒体任务插画 | `shared/ui/TaskStatusArtwork.tsx`，调用处提供已确认的任务状态并保留文字 |
| 多行编辑的字体、行高与滚动条 | `styles.css` 的 `ui-multiline`，消费 `design-tokens.css` 的编辑器与滚动条变量 |
| 日期与时间选择 | `frontend/src/shared/ui/DateTimePicker.tsx`，组合 `primitives/calendar.tsx`、`popover.tsx`、`input.tsx` |
| 单选表单兼容层 | `frontend/src/shared/ui/Select.tsx`、`Dropdown.css` |
| 单值参数滑块、媒体播放进度与色温轨道 | `frontend/src/shared/ui/Range.tsx`、`Range.css`，基于 shadcn Input 扩展 |
| 动作、模型、版本、输入模式与引用菜单 | `frontend/src/shared/ui/primitives/dropdown-menu.tsx`、`command.tsx` |
| 页面表单、面板、提示、状态、摘要与图标容器 | `PagePrimitives.tsx`、`PageTheme.css` |
| 导航与页面框架 | `PageShell.tsx`、`PageShell.css` |
| 项目、设置、资产与 Skill 页的导航、面板、摘要、表单及入场动效 | `SettingsWorkspace.css`，限定在 `.app-shell--studio` 内；系统设置局部规则继续限定 `.app-shell--settings` |
| 登录、初始化与项目卡片/新建表单 | `features/auth/AuthPages.css`、`features/projects/ProjectsPage.css`，消费公共 token |
| 资产页分类工具栏、缩略图卡片与详情布局 | `features/library/Library.css`，限定在 `.app-shell--studio .library-page`；共享选择器保留默认呈现 |
| Skill 目录、编辑器与发布版本预览布局 | `features/skills/Skills.css`，页面规则限定在 `.app-shell--studio` 内 |
| 语言入口与四语言选择窗口 | `shared/i18n/LanguageSelect.tsx`，复用 `Dialog.tsx` 与 `PageTheme.css` |

公共视觉只在以上入口修改。业务 CSS 在已登记的页面作用域管理锚点、宽度、排列、缩略图、信息层级与紧凑密度，消费 `--ui-*` 变量；下拉框变体、语义配色、菜单与交互仍由公共组件维护，不复制一份组件再修改。画布图片、画笔及引用色等业务内容颜色不属于控件主题。

## 基础控件与密度

### 按钮视觉层级

生成、保存、提交等当前主操作使用 `default`；最终危险确认使用 `destructive`。刷新、更多、管理入口及卡片内的常规动作使用 `ghost`，常态透明底、清晰次级文字，悬停与键盘定位提供中性浅底。需要独立边界的次级操作仍使用 `outline`，但不再叠加实心底色和内阴影；卡片已有容器时避免另套按钮面板。选中、展开、禁用和处理中反馈继续保留，不批量隐藏动作或改变授权与提交行为。

图片/视频放大、角色边缘操作与资产收藏复用 `Button variant="media-overlay"`。透明 44×44px 命中区内显示 18px 明暗轮廓图标，只有悬停、按下、键盘定位、菜单展开或收藏选中时绘制局部圆形反馈。媒体图标不依赖图片明暗或新底板保持可读，键盘定位和展开态使用较强的局部底色及内描边。Radix `asChild` 会替换 `data-slot`，公共 Button 以稳定的 `data-ui-button` 标记承载共享皮肤，保证菜单/弹层触发器也有完整命中区，outline 与 ghost 不退回另一套底色。

普通模型和工作流参考缩略图的移除操作使用同一媒体变体和危险悬停反馈，桌面 32px 命中区；粗指针/无悬停环境常驻显示，并将缩略图扩为 64px、移除按钮扩为 44px。角色节点继续在悬停、键盘进入、选中和菜单展开时显示边缘动作，在触屏常驻。图片/视频放大和资产收藏保持可见。画布的只读断点、节点选择与编辑区生命周期不变。

基础控件以 `Controls.css` 和 `Dropdown.css` 为唯一外观入口。沿用冷调深色和蓝色主色，常规输入框、Select 与 Button 高36px；紧凑输入、Select、Button 高32px，明确通过组件属性选用，不按页面选择器改高度。边框、圆角、悬停、禁用、错误、选中和键盘焦点共同消费主题 token。旧页面的按钮链接统一使用 `Button asChild`，不再维护 `primary-button` / `secondary-button` 等平行外观。

| 场景 | 公共接口 |
| --- | --- |
| 常规或紧凑输入 | `Input` / `Input density="compact"`，保留原生 `size`、ref、表单与验证属性 |
| 已有外壳的输入或编辑器 | `Input variant="ghost"` / `Textarea variant="ghost"`；领域容器负责整体焦点 |
| 带图标搜索 | `.ui-search-field` + 图标 + `Input variant="ghost"`；紧凑组合同时设置容器 `data-density="compact"` 与 Input density，仅外壳用中性边框提示焦点 |
| 普通、多行文字编辑 | `Textarea`，共用14px字号和1.75行距；业务只管理可用高度、滚动及专用排版 |
| 勾选与即时设置 | `Checkbox` / `Switch`；Checkbox 的 checked、unchecked、indeterminate 均有明确图形，保持 label、空格键和表单语义 |
| 分段、线形、带说明的导航 | `TabsList variant="default\|line\|navigation"`，紧凑用 `size="sm"`；横向默认可局部滚动，嵌套页签按自身方向处理 |
| 单选或多选按钮组 | `ToggleGroup type="single\|multiple"`，尺寸用 `size`，选中态由公共组件维护 |
| 主操作、次要操作、图标按钮 | `Button` 的 `variant` / `size`；主操作使用 default，图标按钮显式选择 icon 尺寸，不用 ghost 加主色 CSS |
| 带头像、说明或多行标题的选择行 | `Button size="content"`，随内容增长；用于音色和提示词目录等富信息条目 |

项目、Skill 与媒体目录搜索复用同一组合外观；系统分类与能力编辑导航使用 navigation Tab，保留各自的响应式排列与已挂载草稿。画布多选改用同一 Checkbox，领域只保留24px点按尺寸、定位及手势隔离。媒体时间线、画笔颜色、缩略图卡片和特殊编辑器继续管理自身布局。

ESLint 在业务组件中拒绝原生可见 input、textarea 和用 Input 冒充复选框/单选框；隐藏表单字段与文件入口可保留。原生 Select、Range 与手写菜单限制继续生效。`pnpm test:controls` 构建真实公共组件的合成页，在桌面/窄屏检查尺寸、搜索焦点、半选与禁用、开关圆点边界、嵌套 Tab、菜单视口、焦点恢复和滑块键盘操作；不访问业务 API 或真实 Provider。

图标从 `@/shared/ui/icons` 引入；新增图标时在该文件使用 `@phosphor-icons/react/dist/csr/<Name>` 逐个导出，类型使用包的 `/lib` 入口。ESLint 禁止从 `@phosphor-icons/react` 总入口导入，避免 TypeScript 与 Vite 加载整个 CSR/SSR 图标目录；shadcn CLI 生成的图标导入也需调整到公共入口。

## 系统主色（2026-09-30）

按用户提供的按钮参考图取样，主色为 `#3D9AFF`（RGB 61、154、255），替代原粉色。唯一配置是 `design-tokens.css` 的 `--ui-accent`；主色悬停、强调文字、浅背景及语义选中反馈由它派生，不在业务 CSS 写独立色值。键盘焦点采用独立的中性边框与表面变量，具体规则见下文“焦点效果”。按钮前景使用 `--ui-accent-foreground`。

登录、项目、设置与画布共同使用主色，包括直接生成、文字保存、Agent 发送/运行、裁剪确认、智能编辑、打光、标注工具、开启的开关、卡片选中和合法连接反馈。关系线颜色也集中配置：输入使用主蓝色，派生使用浅蓝色，引用灰色，Agent 输出绿色。失败/警告/成功提示、实际画笔颜料、遮罩与图片引用身份色继续表达各自语义。

`pnpm lint` 先运行 `scripts/check-theme-colors.mjs`，拒绝公共配置之外业务 CSS 的蓝/紫/洋红品牌色字面值（hex、rgb/rgba、hsl/hsla）以及主色/焦点变量的独立字面值定义，再执行 ESLint。灰度、红色错误与绿/橙状态色不属于该检查的品牌范围；它不扫描 TypeScript 中的画笔/遮罩/引用数据。后续品牌调整只改公共变量。实际检查与浏览器证据见 蓝色主题验证（开发记录不随源码公开）。

## 多行编辑（2026-10-03）

公共 Textarea 与媒体提示词的 contenteditable 共用 `ui-multiline`：默认 14px 常规字重、1.75 行高，细滚动条使用透明轨道，悬停或聚焦时提高滑块对比度，并预留稳定滚动槽以避免换行跳动。专用编辑器可继续使用自身字号与布局。文字与媒体生成提示词均采用上下 8px、左右 12px 留白，聚焦通过原有边框的中性变化提示；长文本在编辑区内滚动，底部操作栏保留独立空间。文字卡片正文不增加内层焦点边框，卡片语义选中提示保持。

## 单选控件

使用基于 shadcn/Radix 的 `Select` 兼容层，继续传入标准 `option`、`optgroup`、`value/defaultValue`、`onChange`、`name`、`required` 和 `disabled`。常规字段高36px、字号13px；紧凑筛选与画布工具栏使用 `density="compact"`，高32px、字号12px。`variant="ghost"` 只用于已经有容器的工具栏，保持相同尺寸与焦点规则。视觉由 `Dropdown.css` 统一维护，结构与交互由 `primitives/select.tsx` 管理，语义颜色映射到现有 `--ui-*` 主题。

隐藏原生 select 只作为表单提交、必填校验和 change 事件桥接；label 指向可见的 shadcn 触发器。选项由 Radix Portal 与定位机制管理，避开画布缩放和祖先容器裁切；靠近视口底部向上展开，宽度与高度限制在视口内。提供方向键、Home/End、Enter/Space、前缀键入、Escape、Tab 和外部点击；禁用选项与禁用 optgroup 不可选择，禁用 fieldset 不可打开。选项更新会同步到已打开的面板，保存与业务版本检查仍由原应用服务处理。

### 下拉框与滑块的统一视觉规范

表单选择、富信息模型选择、动作/版本菜单、Command 选项共用冷调表面、文字层级、圆角与交互色。字段使用 `--ui-field`，菜单使用 `--ui-surface-raised`、细描边和 `--ui-menu-shadow`；菜单内留白6px、普通选项最小高34px，富信息行最小高56px。菜单左侧对齐触发器，Radix 负责碰撞翻转；触发器与菜单相距6px，不再叠加额外位移。长标题在触发器中省略，在菜单中按可用宽度换行；列表有界滚动，预留至少8px视口边距。

选中项使用浅强调底色和勾选标记，悬停/键盘活动项使用 `--ui-hover`；不能把整行填成高饱和主色。展开时箭头翻转，错误边框使用 `--ui-danger` 并关联 `FieldError`，禁用项降低对比且不能操作。键盘聚焦采用共享的中性边框或表面反馈，不绘制外圈；减少动态效果偏好同时关闭箭头和选项过渡。业务 CSS 只负责宽度、排列、滚动和信息布局，不覆盖公共触发器的字体、颜色、圆角、边框或高度；密度通过组件属性选择。

所有单值滑块使用 `Range`，由 shadcn Input 扩展原生 `input[type=range]`，保留原生事件、label、键盘、表单及媒体时钟的 ref 接口。不要在业务中直接创建原生 range，也不要用普通 Input 冒充滑块。

| 使用场景 | `variant` | 轨道 / 拖柄 | 视觉与反馈 |
| --- | --- | --- | --- |
| 画笔大小、亮度等数值参数 | `parameter`（默认） | 4px / 12px | 主色已选范围、白色小圆柄，32px操作热区 |
| 视频、审片、成片与运镜播放进度 | `media` | 3px / 8px | 中性浅色已播放范围；24px操作热区，粗指针设备至少32px |
| 补光色温 | `temperature` | 4px / 12px | 公共 token 的暖色→中性→冷色连续轨道；取值仍显示为K |
| 已解码音频波形 | `waveform` | 真实波形作为轨道 | 隐形 range 覆盖波形热区，键盘定位采用播放器的中性状态反馈；不绘制第二根轨道 |

轨道和拖柄的尺寸、色温端点、控件高度都从 `design-tokens.css` 获取。拖动时立即更新填充与业务预览，不对轨道位置做缓动；悬停、拖动和键盘焦点轻微放大拖柄，禁用时降低对比。非零/负数区间按 `(value-min)/(max-min)` 计算填充，无效或零长度区间不出现NaN样式。受控值通过 `value/onChange` 更新；运镜动画等不重绘React的时钟通过 `setRangeValue(input, value)` 同步原生值与填充，不在业务中操作公共CSS变量。

应用内放大预览、区间裁切与对比复用 `VideoReviewControls`，音频卡片和分镜试听复用 `AudioPlayer`；不再并列显示浏览器系统播放器的另一套进度条。字幕、混音、逐帧、步长、取消/受理锁定、错误重试和关闭停止播放等语义由原业务组件维护。带真实帧胶片的剪辑时间线、波形和区间双端裁切手柄是媒体专用视图，继续保留其信息结构与可访问操作；不把它们替换成单值参数滑块。没有可测总量的后台状态使用加载/状态文案，不伪造完成百分比。

`frontend/e2e/controls.html` 提供真实公共组件的合成验证页，覆盖常规/紧凑/富信息/长列表/错误/禁用选择器、参数/媒体/色温滑块与动作菜单。验收应同时检查桌面和窄屏、鼠标拖动、键盘Home/End/方向键、分组禁用、表单语义和菜单视口边界。ESLint 拒绝公共入口之外的原生 select/range，防止再次出现零散的系统默认控件；执行范围与结果记录在开发清单。

## 日期与时间

调用日志使用公共 `DateTimePicker`：shadcn Calendar 置于 Radix Popover 内，选择后关闭并返回触发器焦点，支持 Escape 与单独清空日期。旁边的 Input 编辑 `HH:mm:ss`，未选日期时禁用。日期、星期与日历按钮支持四语言；表单保留本地日期/时间草稿，业务提交时转换为 UTC。布局由页面 FieldGroup 管理，控件颜色继续消费公共主题。

## 动作菜单

使用 `primitives/dropdown-menu.tsx` 的 Root、Trigger、Content、Group、Item 和 Sub 组合。模型、版本和工具菜单由 Radix 管理键盘、禁用、Portal、外部关闭及焦点恢复；异步保存继续由调用方控制关闭时机。引用补全和画布添加卡片使用 `Command`、`CommandList`、`CommandGroup`、`CommandItem`，由编辑器保留文字光标与活动引用。

画布四类内容的工具栏版本菜单复用 `features/canvas/CanvasVersionMenu.tsx` 与配套样式，统一数量摘要、富信息版本行、当前选用标记、创建时间、状态区和视口内滚动。`MediaVersionPicker` 提供图片/视频缩略图或音频图标，`TextVersionPicker` 提供正文摘要和来源；视频审片入口独立置底。查询、编号、脏草稿保护和 CAS 仍由各业务选择器负责，不将文字的资源默认版本和媒体的节点选用版本混为同一状态。

引用来源菜单保留悬停入口，指针进入 Portal 后取消延迟关闭。参数/资源选择器包含专用编辑逻辑，仍使用 `ui-popover-surface`；画布通过 `isolation` 将 React Flow 工具栏限制在自身层级中，使 body Portal 的组件可正常显示。选中节点编辑区的层叠上下文位于节点动作工具栏之上、公共 Dialog 层之下，向上展开的生成参数不会被随节点叠放顺序升高的动作工具栏遮挡。

ESLint 禁止公共 Select 之外的原生 `<select>`，禁止以普通 `<div role="menu/listbox">` 新建菜单；必须复用上述组件。检查命令：在 `frontend` 执行 `./node_modules/.bin/eslint . --max-warnings=0`。

## 设置页

设置以“浏览目录 → 定位配置 → 编辑 → 明确提交”组织。媒体设置先展示图片、视频、音频的画布默认能力卡片；目录默认展示已发布能力，服务连接保留独立页签。媒体目录的搜索、类型与状态筛选保留行挂载；普通能力的编号侧栏与 RunningHub 四分区工作台位于 `MediaSettingsPage.css` / `RunningHubDefinitionEditor.css`，固定模态标题与提交区，只让内容滚动。RunningHub 输入与输出采用按节点/字段分组的响应式卡片；目录在手机转为纵向行卡片。技术约束置于字段高级区域，发布范围持续可见。

ComfyUI 保留导入、节点映射、检查发布的三步结构；`ComfyWorkflowEditor.css` 通过编辑器容器断点重排输入与扩展参数卡片，移除固定横向最小宽度，技术稳定键折叠展示。系统分类的内部横向页签显式限定方向，避免外层 vertical Tabs 样式向内层泄漏。

存储目录、归档和中继用途使用 `StorageSettingsPage.css` 的独立布局；桌面连接行将身份、地址、用途/凭证状态与操作横向对齐，正常行约 56px 高，窄屏重排为卡片，连接和凭证表单继续复用公共 Dialog。LLM 页面使用 `LlmSettingsPage.css` 的紧凑命名连接表，显示当前选择并提供显式切换、编辑与诊断；手机重排为纵向连接卡片。新增/编辑复用公共 Dialog，四个基础字段按可用宽度分列，API Key 清楚标明留空保留；模型发现与高级容量默认收起且保持挂载。本机 Ollama 查找收在端点的连接帮助中，只有用户点击查找才请求。诊断的费用说明与逐次确认只在独立确认窗口出现，不常驻占用目录空间。导演设置在 `DirectorSettingsPage.css` 中采用约 52px 高的名称、数值、说明三列，帮助与校验错误按内容展开，手机重排。页面及分类不为动画重挂载，搜索隐藏编辑器而不丢弃草稿；减少动态效果偏好继续生效。


设置路由、`/projects`、`/library` 与 `/skills` 共用 `PageShell` 的 `.app-shell--studio` 紧凑工作区；设置路由同时保留 `.app-shell--settings`，供系统分类等局部样式限定范围。侧栏按工作区、模型服务、观测与偏好分组，页面顶部保留图标与主标题，当前位置由侧栏选中态表达；折叠侧栏保留当前路由与可访问名称。小屏导航改为横向滚动，并将活动入口滚动到可见范围。画布继续使用独立的工作区框架，配色与页面共用公共 token。

`SettingsWorkspace.css` 集中维护工作区内的面板、摘要、表单、表格及动效，继续消费公共颜色与控件变量。设置页在 `.app-shell--settings` 下统一采用页头上下 18px 内边距、24px 主标题，常规面板内边距桌面 14px、手机 12px，表单和内容栈间距 12px；普通输入与 Select 高 32px，默认按钮最小高 32px，长文案允许换行。保留侧栏外的全部可用宽度；目录与只读摘要优先横向分列，正常记录约 48–56px 高，长说明、错误和编辑正文保持可读。项目、资产与 Skill 保留原有密度，画布控件与公共 token 不随设置页收紧。摘要始终来自真实已读取配置，未保存输入不改变已保存摘要；媒体默认能力卡片与目录数量沿用既有语义。

系统设置采用带图标的紧凑侧边分类入口，最小高 36px，说明保留在 title 中，内容区不重复当前分类标题；窄屏转为分类网格，URL 深链接和各分类草稿保持。语言偏好采用说明与按内容宽度按钮并排的设置行，小屏换行；提示词目录和编辑器按自身容器宽度重排。语言、诊断、风格与模板区域保留说明、风险提示、表单标签和操作反馈，局部布局维护在 `SystemSettingsPage.css`。

调用日志把筛选、结果与分页分区，类型与操作分别占列，桌面正常行约 52px 高；模型和项目名称保留完整可访问名称，时间分行显示日期与时刻。详情按计时与关联标识组织，窄屏转为可读记录卡片。系统日志在同一终端面板内组合服务端筛选、自动刷新状态、跟随输出、手动刷新与进程信息，正文维持 12px 等宽字、1.7 行高和按内容换行的有界滚动区；错误仍保留上次快照，原轮询、权限和暂停跟随规则不变。页面布局分别由 `CallLogsPage.css` 和 `SystemLogsPage.css` 维护。

账户安全中的 MCP 令牌目录采用八列安全元数据表格：名称、令牌提示、权限、状态、创建时间、到期时间、最近使用及操作，手机转为卡片。创建表单、权限选择和接入示例保持紧凑分区；完整令牌仍仅在创建成功后一次展示，目录和查询缓存只保留安全元数据，撤销与生成授权沿用原有规则。

资产页以“我的资产 / 全部资源 / 回收站”组织内容，用途分类与搜索、媒体类型、排序、收藏及刷新分层排列。页面卡片采用紧凑自适应网格，展示媒体类型、名称、分类、保存时间及存在时的真实时长；详情把媒体预览与元数据、放到画布和回收站操作分栏，小屏恢复单列。`LibraryBrowser presentation="page"` 仅用于资产页面，共享画布/参考选择器继续使用默认呈现；全部资源保留精确版本、来源项目、下载与预览语义。

Skill 页使用目录与编辑器两栏，目录区分内置与个人内容，集中搜索、回收站切换及新建入口；已打开的编辑器保持挂载。主文件、附件、引用资产与发布版本采用有界编辑/预览区，版本、保存反馈与发布操作保持清晰。小屏改为上下排列，目录和正文分别控制滚动；草稿自动保存、CAS、发布归档、固定版本试用及内置只读规则不变。

页面与内容区使用短暂的淡入、位移动效，时长为 240–480ms；系统要求减少动态效果时关闭这些动效。现有设置草稿面板继续 `forceMount`，Skill 已打开编辑器继续保持挂载，动效不以重挂载实现；切换与后台刷新沿用未保存输入、版本基线和反馈规则。配置版本、冲突处理、密钥清空及计费诊断确认继续遵循原行为；加载与状态仍来自实际请求，不显示虚构进度。重构仅调整前端呈现，没有 API、数据库迁移、依赖或公共画布 token 变化。

验证记录见 统一下拉框与设置页（开发记录不随源码公开）。

### 后台全宽布局

后台页面使用侧栏之外的全部宽度，不设置主内容最大宽度或居中留白。普通后台桌面采用 20–40px 自适应边距，紧凑工作区采用 24–40px 边距并在手机收为 16px；导航收起后主内容随之扩展，短窗口仅导航列表滚动，手机改为顶部导航。工作区导航会将活动入口带入可见范围。宽度与边距在公共样式入口维护，减少动态效果遵循系统偏好。

Provider 的配置编辑与工具诊断并排显示，辅助栏按可用宽度调整，窄屏恢复单列。配置表单显示未保存修改，可显式撤销并清空临时密钥和费用确认，不发起保存或诊断。系统诊断宽屏横排四张状态卡，异常记录与改密并排；诊断数据到达不重建密码表单。调用日志宽屏横排六个筛选字段，详情四列，显示已应用筛选数量。项目卡片按可用空间自动增列。媒体编辑窗口继续使用原有短模态框，表格在小屏局部滚动。

定向测试及桌面、手机 Mock 浏览器证据见 后台全宽布局（开发记录不随源码公开）。


## 媒体设置表格与模态框

媒体连接和能力以两张表格展示；名称、模型、输入范围、估算价格、状态和行操作可直接比较。列表不包含常驻编辑表单。添加/编辑连接与发布/编辑能力复用 `shared/ui/Dialog.tsx` 和 `Dialog.css`，颜色、控件与文字继续消费公共主题和设计变量，页签视觉也只定义在公共样式中。

媒体默认能力卡片分别显示图片、视频、音频的当前名称与来源，缺失或不可用时明确提示，不自动选择替代项。选择默认能力通过独立模态明确保存，失败保留选择和错误反馈。目录默认打开能力页签，支持关键词、类型及状态过滤，显示匹配数量并提供清除筛选；服务连接页签负责地址、凭证及发布入口。桌面能力表按能力名称、所属服务、模型、类型、输入范围、价格、状态及操作分为八列，服务连接表按连接名、平台、能力数、服务地址、凭证、状态及操作分为七列，两张表均使用约 48–56px 高的紧凑单行；长内容截断并通过 title 保留完整信息，手机保留卡片布局。能力行保留编辑按钮，启停与删除等次要动作放入独立操作列的 shadcn 更多菜单，删除继续使用独立确认窗口。局部布局由 `MediaSettingsPage.css` 限定，不改变公共画布 token；目录切换与筛选不卸载草稿或重置 CAS 基线。配置路径、默认选择及目录文案集中维护在四语言资源的 `settings.mediaWorkspace` 下。

功能设置沿用相同的紧凑目录，桌面按功能名称、所属服务、处理方式、兼容能力、状态和操作分为六列，正常行约 48–56px 高；服务独立显示，处理方式 Select 按服务分组，选项及当前值仅显示能力名称。失败和冲突反馈放在对应功能的单独行，保留草稿、CAS 基线与显式重新读取；手机转为卡片布局。视频功能说明保留在名称的 title 中，底部不再展示兼容范围说明；局部排列由 `MediaFunctionSettingsPage.css` 维护。

能力编辑分为模型配置、默认参数、输入限制、估算价格四个页签；切换分区保留所有字段。窗口最大高度为 680px，且受动态视口高度约束；标题与保存栏固定，仅表单内容滚动。小屏表格只在各自区域内横向滚动。关闭窗口保留页面内草稿，成功保存后关闭；未保存内容不会写入浏览器持久存储。

shadcn/Radix Dialog 隔离背景，打开时锁定背景滚动，Tab/Shift+Tab 在窗口控件间循环，关闭后恢复触发按钮焦点。Escape 先关闭展开的下拉菜单，再关闭窗口；请求执行中禁止关闭。Select 使用 Radix Portal 与嵌套焦点机制；Tab 在其关闭焦点回调中转移到下一个表单字段。隐藏页签中的必填项校验失败时自动显示对应页签并聚焦字段。配置版本变化、CAS、错误保留和显式载入规则延续原有行为。

语言选择复用 `Dialog` 的紧凑尺寸，不显示无操作的页脚；四个原名按钮直接选择，当前语言以选中边框与勾号标识。入口在桌面折叠导航中只显示地球图标，在展开导航和手机顶部显示当前语言名。语言控件的外观集中在 `PageTheme.css`，侧栏只管理间距；验证见 语言交互调整（开发记录不随源码公开）。

验证及 Mock 截图见 媒体设置表格与模态框（开发记录不随源码公开）。

## shadcn 公共组件迁移（2026-10-02）

公共按钮、输入、文本域、复选框、开关、提示、空态、状态标记、表格、页签、表单字段和选项组采用仓库中的 shadcn 源码。媒体设置、系统日志与调用日志表格使用 `Table` 组合；媒体和系统设置使用 `Tabs`；图片/视频参数使用 `ToggleGroup`；媒体表单使用 `FieldSet`、`FieldGroup`、`Field`、`FieldLabel`。共享 `Dialog` 只承担业务表单组合，旧的手写 DropdownMenu 已删除。

配置为 Radix、Vite、Tailwind 4、Phosphor 图标，`@/` 同时由 TypeScript 和 Vite 解析。新增组件前在 `frontend` 执行 `pnpm dlx shadcn@latest info` 和 `docs <component>`，沿用当前组件目录与公共语义变量。新增第三方依赖须同步依赖基线。专用媒体播放器、画笔、卡片手势和资源编辑器继续由领域组件维护。

实际命令、回归覆盖与 Mock 截图见 shadcn 迁移验证（开发记录不随源码公开）。

## 焦点效果（2026-11-05）

全系统采用轻量、中性的键盘焦点反馈。`styles.css` 以低优先级的 `:where(:focus)` 取消浏览器默认 outline，避免可滚动表格、列表与容器出现参差的亮边；公共控件、页面与祖先容器的焦点样式不绘制外部轮廓、ring 或发光。范围覆盖设置、项目、资产、Skill、画布及弹窗、Portal 中的基础组件。

`design-tokens.css` 将 `--ui-focus-width` 与 `--ui-focus-offset` 设为 0，`--ui-focus-shadow` 设为 `none`；`--ui-focus-border` 使用 `--ui-border-strong`，`--ui-focus-surface` 使用 `--ui-hover`。输入、Select、按钮与链接通过中性边框、背景或亮度变化保留可见键盘定位，滑块通过拖柄变化提示。`ui-focusable` 继续作为公共焦点入口；Tab、方向键、焦点限制与关闭后的恢复、可滚动区域的键盘滚动保持原行为。

画布节点与分组的语义选中边框、拖放目标、画笔色板、裁剪边界及错误状态保持各自含义；它们与键盘焦点反馈分别维护。2026-10-02 的 14 项相关测试、lint、生产构建与侧栏 Mock 浏览器记录属于旧焦点样式验证，本轮验证范围见开发清单。

## 图片扩展菜单间距（2026-10-02）

图片扩展及三视图子菜单采用内容宽度（`w-max`），面板四周与菜单项上下内边距均为 8px（`p-2` / `py-2`）。中文 Mock 浏览器实测主菜单宽约 186px、单项高 36px，替代原有 224px 固定宽度和 32px 行高；沿用 Radix 的视口高度限制与纵向滚动。

`MediaCanvasCard.test.tsx` 与 `DropdownMenu.test.tsx` 共 58 项测试通过；lint、生产构建及 `git diff --check` 通过，构建仍提示现有分块超过 500kB。布局截图使用真实媒体卡片组件和 Mock 查询数据，未提供媒体字节，仅用于菜单验证：扩展菜单截图（开发记录不随源码公开）。

## 画布功能选择器（2026-10-02）

画布内的选择入口使用公共 `Select variant="ghost"`：透明背景、无边框与投影，宽度按当前内容收缩，悬停、展开与键盘定位时显示中性轻背景，不增加外圈。智能编辑将图标、模型名称和箭头放进同一个入口；裁剪、打光、图片扩展参数、文字格式、音色筛选、音频提示工具及 RunningHub 参数选择沿用同一变体。生成面板的模型与参数入口继续使用无边框 `Button variant="ghost"`。设置页表单仍使用默认 Select 变体。

功能 Select 展开面板与选项的内边距采用 8px，选项高度 36px，并保留类型搜索、禁用选项、表单值同步与关闭后的焦点恢复。裁剪移除包裹标签的额外焦点轮廓，文字格式移除固定宽度。

验证使用真实智能编辑组件和 Mock 能力及图像，实测触发器边框为 0px、底色透明，切换模型后关闭菜单并恢复焦点；智能编辑截图（开发记录不随源码公开）。本次仅验证界面与现有交互，未运行真实生成。

Select 的两种变体、MediaCanvasCard、MediaDraftEditor、CropPanel、RunningHubForm、AudioPromptTools 与 ContentCanvasCard 共 7 个测试文件、119 项测试通过；最后的裁剪与文字样式调整后重跑对应 10 项测试通过。lint、生产构建及 `git diff --check` 通过，构建仍保留现有分块超过 500kB 的提示。

## 模型菜单条目（2026-10-02）

生成面板与智能编辑复用 `OptionContent` 的图标、名称、下方描述布局。图标按图片、视频或音频能力类型显示，描述来自已配置的连接与精确模型身份；Mock 演示作为名称旁的标签保留。没有新增 API、能力说明字段或模型评分。模型菜单宽度使用 `--ui-model-menu-width`（340px），面板内边距 12px、条目圆角 12px，悬停及已选背景仅覆盖条目；浏览器实测背景距左右边框均为 13px（含边框）。生成面板菜单向上展开并与入口左边对齐。

智能编辑通过 `portalContainer` 将 Select 菜单挂在全屏编辑层内，避免 body Portal 被该层遮住。Select 的标题与描述分开渲染，收起后只显示模型名称；原有表单值、类型搜索、选择、保存与焦点恢复继续保留。

布局使用真实组件与 Mock 查询数据验证：生成模型菜单（开发记录不随源码公开）、智能编辑菜单（开发记录不随源码公开）。未进行真实生成。

MediaDraftEditor、MediaCanvasCard、Select 与 DropdownMenu 共 108 项定向测试通过，包含描述不进入收起标签、表单值同步和编辑层内 Portal 的选择及焦点恢复。lint、生产构建及 `git diff --check` 通过；构建仍提示现有分块超过 500kB。

## 轻量画布工作区（2026-10-21）

### 视口移动与操作反馈（2026-10-23）

画布相机使用 React Flow 原生过渡统一管理，点击/整理定位为按距离调整的 240–420ms，缩放按钮为 220ms，适应画布/反馈定位为 360ms；缓出曲线提供快速响应与柔和落点，线性路径插值避免长距离移动中额外缩放。首次加载保持即时适配，已对齐的目标不做多余移动。文字仍按实际节点、四行编辑器和操作栏测量目标，动效不改变最终可用空间。

相机可以在任意阶段由新目标或用户接管。工作区捕获指针按下和滚轮，在 React Flow 记录拖动的世界坐标前冻结当前视口；同时取消待执行的文字测量聚焦。用户手势、窗口失焦或隐藏、减少动态效果偏好改变时停止旧动画；不以可能被中断的原生 Promise 阻塞输入或编辑器。新目标从当前画面继续移动，不排队、不回到旧起点。

卡片/分组的边框、阴影与文字颜色使用 150ms 反馈，工具按钮有 100ms 的轻微按压；节点工具栏、编辑栏内容与多选工具栏使用 180ms、4px 淡入。动画仅施加于内层表面，不对 React Flow 节点/视口 transform、业务坐标、节点尺寸或折叠几何加 CSS transition，不重挂载编辑器，也不为所有节点持续开启 will-change 或滤镜。`prefers-reduced-motion` 下停用相机过渡、位移进场和按压缩放；颜色与选择状态仍即时反馈。

画布使用公共画布 token 的深灰点阵、细边框和轻阴影，沿用蓝色主色。左上悬浮区域承载项目返回、名称与保存状态，资源和导出位于右上；左侧中部直接展示创建、选择、手形与设置。选择/手形复用 shadcn ToggleGroup，Tooltip 提示 V、Space，键盘与输入隔离规则沿用现有实现。“+”菜单贴近按钮展开，节点创建在当前可见画布中心；双击创建保留原落点。空态直接展示四种内容类型。

左下缩放和概览紧凑排列，右下导演入口使用次级表面。节点动作条、编辑器与导演窗口消费公共语义变量，保留各自层级、焦点和草稿生命周期；自适应编辑栏的宽度、内容高度测量和可视边缘避让不变。桌面从 1024px 提供编辑，更窄视口保留现有简化提示。此修订替代下述右上角折叠工具栏布局，产品决定见 [ADR 0005](adr/0005-canvas-interaction-redesign.md#轻量画布布局修订2026-10-21)。

节点动作条的直接动作、媒体版本和文字版本按钮统一高 32px，使用 `--ui-radius-sm` 小圆角（当前 6px）；容器使用 `--ui-canvas-toolbar-radius`（当前 10px）。这延续轻量画布改版的紧凑样式，替代早期 999px 胶囊按钮。嵌套参数面板的公共选择字段保留自身 8px 圆角及边框，不继承外层动作按钮样式。浏览器样式专项同时验证三类入口和嵌套字段，避免过时预期或空集合检查掩盖差异。

## 右上角工具栏图标（2026-10-02，历史布局）

以下为当时的实现与验证记录，布局已由上文轻量画布工作区替代。

添加、工具切换和设置按钮使用 `Button size="icon-sm"`，避免普通文字按钮的内边距挤偏图标。工具切换的两个图标纵向排列，间距为零，高度按内容计算。Mock 浏览器测量所有图标水平居中且完整落在按钮内：对齐截图（开发记录不随源码公开）。CanvasSelectionClearing 与 CanvasDisplaySettings 共 28 项测试、lint、生产构建及 `git diff --check` 通过；构建仍提示现有分块超过 500kB。

## 日志消息列表对齐（2026-10-02）

Prompt / Completion 明细列表的按钮行使用内容高度和正常换行，取消普通按钮的固定高度及不换行限制。序号、角色与摘要垂直居中；长摘要保留最多两行，并随内容撑开行高。浏览器使用真实组件与 Mock 日志验证单行和双行摘要，三列中心偏差小于 0.01px，均未越过行边界：对齐截图（开发记录不随源码公开）。

FormattedCallExchange 与 CallLogsPage 共 19 项测试、主题颜色检查及 `git diff --check` 通过。本次仅调整 CSS，未运行全量测试、生产构建或真实 Provider 调用。

## 系统走查交互修复（2026-10-02）

全屏智能编辑复用公共 Radix Dialog 的焦点隔离、初始焦点与关闭恢复；公共弹窗层级由 `--ui-z-dialog` 集中维护，高于画布浮动工具栏；公共 Select、DropdownMenu、Popover 与 Tooltip 统一使用更高的 `--ui-z-popup`，确保根部 Portal 不被弹窗及遮罩遮挡。全屏样式同时重置 `transform` 与 `translate`。模型菜单先处理 Esc，画布的全局 Esc 在存在模态或弹出层时不取消选中；未提交提示词、参考图或蒙版退出提供继续编辑/放弃修改。

文字节点的显式退出提供继续编辑/放弃修改/保存并退出，保存失败和冲突保持草稿与 CAS 基准，并显示未保存状态。文字编辑工具条允许换行，生成面板在选中聚焦时预留自己的高度；1280×800 浏览器复测面板底部为 709.5px。项目导演由右下角唯一入口恢复或初始化，不创建画布节点；会话和配置草稿在聊天、历史与设置之间保留。

资产网格的主按钮按内容自适应高度，缩略图和信息完整展示。资产动作名称按查看详情、放到画布、用作参考区分；项目资源按精确实际结果使用缩略图、类型、资源版本号与时间展示，音频保留类型图标、文字提供摘要；过滤空节点，不展示资源默认状态，可预览并选择具体结果放置。

问题步骤、页面覆盖、修复矩阵、专项测试与真实运行限制见 系统走查记录（开发记录不随源码公开）。

## 文字卡片工具栏与焦点（2026-10-02）

文字版本选择移到上方浮动工具栏，正文底部移除文字类型标签与重复版本入口。进入编辑时聚焦正文；再次点击“编辑内容”恢复正文焦点，保留已输入内容。工具栏版本绑定编辑草稿的 CAS 基准，未保存或请求中仍禁止切换；远端更新不替换草稿，保存或显式载入后同步版本号。

正文文本域不显示额外边框、投影与焦点轮廓，卡片外层保留语义选中提示，键盘定位采用共享的中性反馈。1280×800 实际应用复测确认文本域 border=0、outline=none、box-shadow=none，选中卡片只有外层 2px 轮廓；重复编辑点击聚焦且保留输入，未保存版本切换保护有效。修复截图（开发记录不随源码公开）。专项检查见 走查后续记录（开发记录不随源码公开）。

## 添加卡片菜单高度（2026-10-02）

双击画布与右上角添加入口复用的 Command 显式使用 `h-auto`，覆盖公共组件的 `h-full`，按标题与五个选项收缩高度。浏览器实测菜单从画布全高 1112px 恢复为 196px，宽度仍为 208px；靠近底部时边界约束、方向键选择与 Esc 关闭正常。修复截图（开发记录不随源码公开）。


## 参考图库搜索与来源入口

参考图库使用 shadcn Field/FieldLabel 为搜索、来源、分类、标签、风格、集合、视角与扩展分类显示常驻名称，不能只依靠无障碍标签或重复的「全部」说明筛选含义。搜索保留放大镜及名称／编号／关键词提示。来源管理紧邻来源选择框，使用带齿轮图标的实心按钮；私人图片缓存和重新读取使用带图标、有边界的按钮，集中在顶部操作区。宽屏按字段组横向排布，小屏自然换行，标签始终与对应控件相邻。
