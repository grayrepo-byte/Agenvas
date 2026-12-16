# Agenvas 依赖基线

**基线日期：2026-09-26｜适用版本：0.1.0-SNAPSHOT**

本文件记录已经在当前项目解析、编译或构建验证的直接依赖。它是 `MVP-SPEC.md` 第 4.4 节所要求的 M0 基线，不表示后续业务模块或真实 Provider 已经实现。

## 工具链

| 项目 | 冻结版本 | 验证说明 |
|---|---:|---|
| Java | 21 | 本机 Corretto 21.0.9；容器 Temurin 21.0.9+10 |
| Maven Wrapper | 3.9.12 | `backend/mvnw` |
| Node.js | 24.21.0 | 前端构建镜像；`package.json` 接受同一 Node 24 LTS 系列的 24.12+ |
| pnpm | 12.5.1 | `packageManager`、engine、CI 和容器一致 |
| Trivy | 0.74.0 | CI action 固定到 v0.36.0 对应 commit；仅用于密钥扫描及 SBOM/许可证清单，不运行漏洞扫描 |
| PostgreSQL | 17.11 | 清理后的单个 Flyway V1 已在隔离 PostgreSQL 验证；67 表、567 列及全部数据库对象注释已落地，149 项后端定向回归及目标本地 Compose 空卷启动通过，详见开发清单 |

## 后端直接依赖

| 依赖 | 版本来源/版本 |
|---|---:|
| Spring Boot Parent / Maven Plugin | 4.0.8 |
| Tomcat Embed | 11.0.25（Boot 4.0 管理系列内的安全修复覆盖） |
| Spring AI BOM / `spring-ai-client-chat` / `spring-ai-starter-model-openai` | 2.0.1 |
| Spring AI MCP WebMVC starter / transport | 2.0.1，由现有 Spring AI BOM 管理；官方 MCP Java SDK core / Jackson 3 mapper 2.0.0，显式无状态工具注册，最高协商 `2025-11-25` |
| OkHttp（LLM 出站固定目标与 DNS/重定向控制） | 4.12.0；与 Spring AI 2.0.1 当前解析版本一致 |
| TwelveMonkeys ImageIO WebP reader | 3.15.2；用于实际 WebP 解码，见 [项目仓库](https://github.com/haraldk/TwelveMonkeys) |
| ONNX Runtime Java CPU | 1.30.0；仅用于服务端本地 Depth Anything V2 Small 推理，Maven 包包含 Linux/macOS x64/aarch64 与 Windows x64 原生库；Compose server 镜像内置固定提交、SHA-256 校验的 27.3 MB INT8 ONNX |
| jOOQ（Boot 4 starter + codegen 插件） | 3.19.37（Boot 4.0.8 依赖管理）；生成源码提交在 `backend/src/jooq/java`，见 [ADR 0012](adr/0012-jooq-persistence.md) |
| springdoc OpenAPI WebMVC UI | 3.0.3（按规格保持 3.0.x） |
| Spring MVC / Security / Session JDBC starter / Actuator / jOOQ starter / Validation | Boot 4.0.8 依赖管理 |
| Flyway / PostgreSQL JDBC | Boot 4.0.8 依赖管理 |
| Testcontainers PostgreSQL / JUnit Jupiter | 2.0.5（仅集成测试） |

本地 Testcontainers PostgreSQL 仅用于测试且不启用 TLS；Maven Surefire/Failsafe 的测试进程固定 JDBC `sslmode=disable`，避免驱动在 Docker Desktop 端口代理上进行不必要的 SSL 协商。此设置不进入 Spring Boot 生产运行配置，也不改变部署数据库的 TLS 策略。

jOOQ 生成源码（包 `dev.agenvas.db`）提交在 `backend/src/jooq/java`，由 `build-helper-maven-plugin` 加为源码根，因此普通构建、CI 与部署镜像都不需要数据库。重新生成走 `jooq-codegen` profile：先对一次性 PostgreSQL 17 执行 Flyway，再反向生成；该 profile 不是默认构建的一部分（原因为何不采用构建期 codegen，见 [ADR 0012](adr/0012-jooq-persistence.md)）。CI 的独立 jooq-codegen job 对同一一次性数据库重跑该 profile 并断言生成结果与提交内容一致。

Spring AI 2.0 不再提供旧教程常见的 `spring-ai-core` 直接模块名；本项目使用 BOM 管理的 `spring-ai-client-chat` 与 OpenAI 兼容模型 starter，避免混入 1.x API。默认禁用 Spring AI 的所有外部模型自动配置；独立 JVM 的默认 Mock 与开发 Compose 的显式 Mock 加载应用自有确定性 `ChatGateway` 和 `GenerationGateway`。默认部署 Compose 使用 `configured`，管理员配置数据库模型或部署者配置候选聊天适配器的端点、模型与 Key 后才会创建真实聊天客户端。两种模式仍经过同一持久化 Runtime/Task 路径。

## 前端直接依赖

2026-12-15 独立漫剧增加 [`@noble/hashes` 2.5.0](https://github.com/paulmillr/noble-hashes)（MIT），精确固定正式版。画面依据需要在编辑时同步计算 SHA-256，避免每个镜头重复保存全剧设定。前后端用同一组含中文、表情、换行及引号的输入校验摘要。验证范围含 TypeScript、定向单元测试、本地浏览器和 Vite 构建。

2026-12-13 漫剧整季交付增加 [`client-zip` 2.6.0](https://github.com/Touffy/client-zip)（MIT），固定正式版本，无传递运行依赖。使用浏览器原生 Streams 与 ZIP64 按集打包，支持文件选择器的浏览器可直接写盘，其他浏览器以 Blob 下载，受浏览器可用存储与内存限制。验证范围为定向 Mock HTTP 交付测试、TypeScript、lint 与构建，实际结果见开发清单。未引入外部打包服务。

2026-10-02 shadcn 迁移新增精确版本：`radix-ui` 1.6.7、`class-variance-authority` 0.7.1、`cmdk` 1.1.1、`cn` 0.4.0。组件源码位于 `frontend/src/shared/ui/primitives`；CLI 为开发时工具，不加入生产 Node 服务。`components.json` 保持 Radix 与 Phosphor，未升级已有依赖的大版本。验证范围为相关前端组件/页面测试、TypeScript、lint、Vite 构建与隔离 Mock 浏览器；详见 迁移验证（开发记录不随源码公开）。

运行依赖：React/React DOM 19.3.0、React Router 7.18.4、TanStack Query 5.103.2、Zustand 5.0.15、React Flow 12.11.6、Phosphor React 2.1.10（画布线性图标，MIT）。

构建与测试：Vite 8.3.0、`@vitejs/plugin-react` 6.1.1、TypeScript 5.9.3、Tailwind CSS + `@tailwindcss/vite` 4.3.3、Vitest 5.0.1、Testing Library React 16.3.3、MSW 2.15.0、openapi-typescript 7.13.0、ESLint 10.11.0、typescript-eslint 8.70.1。Vitest 通过 `vite.config.ts` 复用同一插件，并按 `tsconfig.json` 的 `jsx: "react-jsx"` 转换测试文件；`@vitejs/plugin-react` 同时为 Vite dev server 提供 React Fast Refresh。Tailwind 走 `@tailwindcss/vite` 插件，不再需要 `postcss.config.mjs`。

没有采用当时最新的 TypeScript 7.0.2，因为 `typescript-eslint` 8.70.1 的正式兼容范围小于 6.1；选择 5.9.3 是经过 peer dependency 核对的稳定组合。React Router 保持 7.x，以支持构建时未知的项目 UUID 路径。

精确解析结果与完整传递依赖见 `frontend/pnpm-lock.yaml` 和 Maven effective dependency tree；生成的 API 类型来自 `contracts/openapi.yaml`。

2026-10-03 Agent 回答展示新增精确版本：[`react-markdown` 10.1.0](https://github.com/remarkjs/react-markdown)、[`remark-gfm` 4.0.1](https://github.com/remarkjs/remark-gfm)、[`remark-breaks` 4.0.0](https://github.com/remarkjs/remark-breaks)。使用同步 React 渲染、GFM 语法与普通换行插件；React peer 范围为 >=18，与当前 React 19 基线兼容。禁用原始 HTML，并使用应用自己的安全链接转换与不自动加载图片的组件。验证范围为 Markdown 与 Agent 对话/流式相关前端测试、TypeScript、lint 和 Vite 构建，不涉及后端或真实 Provider。

2026-10-04 图片与视频查看器新增精确正式版本：[`yet-another-react-lightbox` 3.32.2](https://yet-another-react-lightbox.com/)（MIT）。使用包内 Zoom、Fullscreen、Video 插件，React/React DOM peer 范围为 `^16.8.0 || ^17 || ^18 || ^19`，与当前 React 19 基线兼容。图片支持缩放、平移和全屏；视频默认不自动播放，当前使用公共 `VideoReviewControls`（统一控件修订后关闭系统原生控制条）。验证范围为查看器与画布媒体入口的定向前端测试、TypeScript、相关 lint、四语言目录检查和 Vite 构建；实际检查结果记录在开发清单，不涉及后端或真实 Provider。

2026-10-05 调用日志日期组件新增精确正式版本：[`react-day-picker` 10.0.2](https://daypicker.dev/) 与 [`date-fns` 4.4.0](https://date-fns.org/)，通过 shadcn CLI 加入 Calendar 与 Popover 源码。使用 React DayPicker 单日选择、四语言 locale 与 date-fns 本地时间格式化；沿用现有 Radix、Phosphor、主题及其他依赖版本。验证范围为调用日志 Mock HTTP 组件测试、TypeScript、lint、四语言/主题检查与 Vite 构建；实际结果见开发清单。

2026-10-20 导演聊天窗口使用 shadcn CLI 新增 MessageScroller、Message 与 Bubble 源码，新增正式依赖 `@shadcn/react` 精确版本 0.3.1；沿用现有 Radix、Phosphor 与 React 19，不覆盖既有基础组件。MessageScroller 管理流式跟随、历史锚定和回到最新消息。源码与用法见 [shadcn 聊天组件](https://ui.shadcn.com/docs/components/radix/message-scroller)。验证覆盖聊天、窗口生命周期、画布集成、四语言、类型、lint、生产构建及使用合成数据的浏览器尺寸与交互；实际结果见开发清单，不等于真实模型验收。

2026-10-22 本地 3D 导演台新增精确正式依赖 `three` 0.186.1 与开发期类型 `@types/three` 0.186.0，版本已写入 `frontend/package.json` 和锁文件。采用 Three.js 原生接口按需加载视口，沿用 React 19，不引入 React Three Fiber；人偶与道具为本地程序化几何体，不新增外部模型资产或远程运行服务。Three.js 使用 [MIT 许可证](https://github.com/mrdoob/three.js/blob/dev/LICENSE)。依赖解析、类型、243 项定向前端测试、完整 lint（含主题与四语言目录）、生产构建及真实 Chrome WebGL 验证通过。浏览器覆盖 1440×900、390×844、844×390，四种精确 PNG 尺寸、非空场景像素、控件可达、机位同步、上下文丢失后恢复与合成换视角受理；使用合成 API，未验证真实 Provider。Three.js 渲染代码保持独立动态分块，构建保留大分块与 Vite 未来配置加载提示。行为边界见 [ADR 0051](adr/0051-local-3d-director-workbench.md)。

## 容器镜像

| 用途 | 精确镜像 | 多架构 digest |
|---|---|---|
| 前端构建 | `node:24.21.0-alpine` | `sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1` |
| 后端构建 | `maven:3.9.12-eclipse-temurin-21-noble` | `sha256:c3c9d3ac4ce8431a3995c0318b8d390f448e693dd4fabc16e9b68d2e1f3d7b46` |
| 后端运行 | `eclipse-temurin:21.0.9_10-jre-noble` | `sha256:d3eb69add1874bc785382d6282db53a67841f602a1139dee6c4a1221d8c56567` |
| Web/Nginx | `nginx:1.28.0-alpine` | `sha256:30f1c0d78e0ad60901648be663a710bdadf19e4c10ac6782c235200619158284` |
| 数据库运行镜像 | 官方 `postgres:17.11-alpine` | 按用户决定直接使用固定版本标签，不构建派生镜像 |

server 和 web 使用非 root 用户、只读根文件系统及受限 tmpfs；PostgreSQL 在各 Compose 内联入口中首次生成持久密钥后，交由官方入口初始化数据库并以 postgres 用户运行。server 从只读 credentials-data 文件读取数据库密码与凭证主密钥，目录为 0700、文件为 0600，UID 100/GID 101。默认镜像部署仅发布 Web 8088 到 `0.0.0.0`；源码与 Mock Compose 保留三个端口的 `127.0.0.1` 绑定。部署定向测试使用 Python 3 标准库和隔离官方 PostgreSQL，运行服务不需要 Python；8 项通过，详见 T02。

Web 运行镜像在固定 Alpine 基础镜像上执行 `apk upgrade --no-cache`；server 使用固定 Ubuntu Noble/Temurin glibc 镜像并执行 `apt-get upgrade`，因为 Maven 发布的 ONNX Runtime Linux 原生库依赖 glibc，不能在 Alpine/musl 上可靠加载。实际 OS 包版本由每次镜像 SBOM 记录，不能仅凭基础镜像 digest 推断。2026-10-04 按用户决定，PostgreSQL 直接使用[官方固定版本镜像](https://hub.docker.com/_/postgres)，移除自建 Dockerfile、su-exec 替换和 gosu 路径扫描排除；CI 直接拉取并扫描官方镜像。旧派生镜像扫描和初始化结果是历史记录，不代表当前官方镜像的安全验收。

## MCP 验证范围

附加 MCP 入口保持 Java 21、Boot 4.0.8、Spring AI 2.0.1 与 Jackson 3 基线；没有引入预览版本。依赖解析、实际 TCP SDK 客户端、12 工具 Schema、真实 PostgreSQL 鉴权/并发/恢复、Mock 媒体归档与图片返回已定向验证；客户端兼容和非回归结果见[开发清单](DEVELOPMENT-CHECKLIST.md)。Maven 从 `contracts/mcp/tools.json` 打包唯一目录，源码 Docker 构建同步复制该目录。首版手工 Bearer 不提供 OAuth 授权发现，不声明支持 `2026-07-28` 传输或所有客户端。

MCP 上传扩展复用现有 Spring MVC multipart、JDK SHA-256、Asset 解码/存储和命令账本，没有新增或升级依赖。新增工具目录共 14 项；本次定向验证覆盖三类合成媒体的实际 HTTP 上传、分块传输、真实 PostgreSQL 并发/隔离/恢复、官方 SDK 发现、OpenAPI 输出与 TypeScript 生成；Nginx 仅做配置语法检查，未部署现有服务。详见开发清单“2026-10-25 MCP 本地媒体上传”。

## 源码构建缓存与本地更新

不改变 Maven、Java、Node、基础镜像或应用依赖版本。源码 Compose 显式传入 `MAVEN_CACHE_MOUNT=true`，用 BuildKit 的 `agenvas-maven` 缓存保存 Maven wrapper 与依赖包，串行锁保护共享目录；POM 层失效时仍可复用已下载文件，不再预解析部署不使用的 install/site 插件。没有自动复制宿主机 `~/.m2`。首次使用、换 builder 或清理 Docker 缓存后需要重新填充。

普通 Dockerfile 构建默认保留 `dependency:go-offline` 层，供 CI 的 GHA layer cache 继续跨 runner 复用；cache mount 的数据不随该缓存自动导出。所有构建的生产打包改用 `-Dmaven.test.skip=true`，测试源码在其后复制，只有显式 `VERIFY_DEPTH_MODEL=true` 执行原深度模型 smoke test。本地更新脚本默认不强制拉取基础镜像，`--pull` 显式拉取，`server` / `web` 可缩小构建范围。验证范围为脚本故障/命令回归、四种 Compose 配置、实际镜像构建、跨 POM 层失效的离线 Maven 包复用和定向模型 smoke test；实际运行结果与未验证范围见开发清单。

## 代码格式化工具

格式化只增加开发工具，不升级现有 Java、Node、pnpm、ESLint、编译器或运行依赖：

| 工具 | 固定版本 | 职责 |
|---|---:|---|
| [Prettier](https://prettier.io/blog/2026/06/27/3.9.0) | 3.9.0 | 前端源码、测试、脚本及配置格式化；不处理生成 API 类型与锁文件 |
| [eslint-config-prettier](https://github.com/prettier/eslint-config-prettier/releases/tag/v10.1.8) | 10.1.8 | 关闭与 Prettier 输出冲突的格式规则，保留项目 lint 规则 |
| [Spotless Maven Plugin](https://github.com/diffplug/spotless/blob/main/plugin-maven/CHANGES.md) | 3.0.0 | 仅处理手写 Java；要求 Java 17+，兼容项目 Java 21 |
| [Eclipse JDT formatter](https://github.com/eclipse-jdt/eclipse.jdt.core/tree/R4_35) | 4.35 | 由 Spotless 调用，使用 `backend/eclipse-formatter.xml` 的四空格配置 |

采用稳定正式版并显式固定，不跟随格式化引擎的默认版本漂移。前端保留原 ESLint；不引入另一套 lint 或通过 ESLint 执行格式化。后端不绑定 Maven 默认构建生命周期，不增加数据库、jOOQ 生成或生产打包的前置条件。具体写入、只检查命令及排除范围见 [CONTRIBUTING.md](../CONTRIBUTING.md#code-formatting)。

## 初始基线验证（历史记录）

以下命令结果记录的是建立 M0 基线时的执行快照，不代表当前版本的全量测试计数或最新部署验收；后续行为与回归结果以 开发记录（不随源码公开） 和开发清单为准。

```text
frontend: ./node_modules/.bin/openapi-typescript ../contracts/openapi.yaml -o src/shared/api/schema.ts
frontend: ./node_modules/.bin/tsc --noEmit
frontend: ./node_modules/.bin/eslint . --max-warnings=0
frontend: ./node_modules/.bin/vitest run   # 25 tests passed
frontend: ./node_modules/.bin/vite build   # Vite production build succeeded
backend:  ./mvnw verify             # 本轮 Surefire 共 70 tests，0 failures/errors
root:     docker compose config --quiet
root:     docker compose up -d --build
```

本轮直接使用已安装的前端工具，因为本机 pnpm 12.5.1 shim 无法启动；这不替代 CI 对锁文件安装的验证。

Compose 在真实 PostgreSQL 17.11 执行 Flyway V1–V15 且服务健康，反代的 setup-status 接口成功返回。身份与项目闭环、Artifact 不可变版本、CanvasItem 持久布局、Agent 配置与精确绑定，以及 Run 创建/精确重放/异参冲突/活动槽位冲突/取消释放槽位均通过 Nginx 实际请求验证。Task 的竞争认领、租约过期接管、fencing epoch、无长事务网络执行、提交 checkpoint 崩溃分类、取消晚到结果、UNKNOWN 快照可见性、Mock 结果的 Artifact CAS，以及全新输出槽位的完成/取消隔离由真实 PostgreSQL Testcontainers 集成测试验证。模型回合完整响应、工具账本与文本产物原子创建由假模型及真实 PostgreSQL Testcontainers 集成测试验证。项目事件写入失败回滚、并发序号无缺口、一致性快照，以及 SSE 历史补发、Last-Event-ID 优先级、未授权和过期游标均通过 PostgreSQL 集成测试。受保护接口未登录返回 HTTP 401，缺少 CSRF 的写请求返回 HTTP 403。

V20 本地 Asset 上传、原子文件归档、项目事件与私有 GET/HEAD/Range，以及 V21 私有 PNG 缩略图生成、鉴权读取和画布新输出放置，已由 PostgreSQL Testcontainers 和 MockMvc 测试；媒体产物版本的真实同项目 Asset 引用也由 PostgreSQL 测试验证。这些不是 Compose 端到端或真实 Provider 测试。画布图片卡片改为加载归档原图，缩略图仍归档但不由卡片加载，由 Vitest 组件测试验证。
Mock 图片后台调度、实际 PNG 归档、同步成功/拒绝/UNKNOWN fixture，以及错误配置在提交前失败，由 `MockImageSchedulerPostgresIT` 在 PostgreSQL Testcontainers 中验证；尚未执行浏览器端到端或真实模型黄金路径。
Run 前模型与输入预览、Agent 版本钉住由 `AgentRunPostgresIT` 和前端组件测试验证；开发 Mock 模式报告明确标记的演示模型；默认部署 Compose 使用 configured，未配置真实模型时不产生演示生成。无外部账户的演示剧本（三镜头、分阶段审批、关键帧选择）已随 [ADR 0013](adr/0013-contract-to-direct-generation.md) 移除；Mock 模式仍可脱离外部模型启动并跑通直连文本、图片与视频。这不表示真实 ChatModel 或媒体 Provider 已接通。`AssetPostgresIT` 还验证 MP4 的私有 Range/HEAD、封面和错误媒体拒绝。容器镜像已成功构建，并实测其中 `libx264` 可编码。

## 尚未验证或不在本基线范围

- 上述初始 Compose 验证发生于旧 V15；旧 V35 曾在隔离空卷 Compose 中构建、初始化、登录及停机重启，见 开发记录（不随源码公开）。从旧 V15 原位升级到旧 V35 当时未演练；这些记录属于基线重建前的开发历史。
- T04 已加入 fork PR 可运行且不注入 Provider/部署密钥的 Trivy 源码密钥与依赖扫描、三个运行镜像的 HIGH/CRITICAL 漏洞门禁，以及每镜像的 CycloneDX SBOM/许可证清单工件。2026-09-24 本机用 Trivy 0.74.0 验证：源码密钥与依赖扫描均为 0；后端运行镜像的许可证 JSON 和 CycloneDX 输出成功；Web 原镜像有 37 项 HIGH/CRITICAL，Alpine 安全更新后为 0；后端原镜像的 Tomcat 11.0.24 命中 CVE-2026-68525，固定到 11.0.25 后的运行镜像 OS 和 JAR 均为 0；PostgreSQL 派生镜像精确排除已被 `su-exec` 替换的底层旧 `gosu` 文件后为 0。后端 `./mvnw verify` 实际通过（Surefire 50、Failsafe 41），Docker 内构建通过（Surefire 50）；三张运行镜像均成功构建，PostgreSQL 派生镜像初始化并通过 `pg_isready`，Nginx 配置测试通过。工作流 YAML 已解析且无 `secrets.*` 引用，Compose 配置检查通过；GitHub Actions 托管运行尚未在本工作区验证。源码离线扫描无法完整解析 Maven 父 BOM 的传递依赖，后端镜像扫描补足了运行 JAR 覆盖。
- Spring AI 2.0.1 的受控 ChatClient 工具往返经假模型测试；OpenAI 兼容 starter 的实际 `ChatModel` 又经假 HTTP Chat Completions 端点与真实 PostgreSQL 上下文验证工具 ID、下一回合 tool reply 和 Token 元数据。完整响应 checkpoint、持久工具结果的下一回合消息重建与剩余工具（读取上下文、创建与修改文字、摆放卡片）的业务执行经真实 PostgreSQL + 假 ChatGateway 或保存的假模型响应测试。绑定图片预览经 Spring AI 2.0.1 的真实 OpenAI 适配器 + 合成 HTTP 验证 data URI 图片字节与读取工具定义；真实 PostgreSQL + 假模型验证首次及拒绝批次修复请求不带图片，成功读取后才发送指定版本预览，重复读取不重复追加附件，检查点只保存已读引用。尚未验证特定真实 Provider 对恢复后元数据的要求；没有真实 LLM 或视觉调用。
- ComfyUI `image-v1` 候选模板已接入图片提交、原 prompt_id 状态跟踪与 Asset 归档；V56 移除 V23 的全局单槽，假 HTTP 服务与 PostgreSQL 集成测试验证活动请求可重叠提交。尚未以真实 ComfyUI/模型验证图片。默认部署 Compose 为 configured，开发 Compose 显式启用 Mock。PNG/JPEG/WebP 上传已由 PostgreSQL＋HTTP 验证；真实 Provider 的归档失败恢复、并发资源表现和固定视频模板现场兼容性尚未完成。

## FFmpeg 分发说明

server 运行镜像安装 Ubuntu Noble 的系统 `ffmpeg` 6.1.1-3ubuntu5；当前 ARM64 镜像显示 `--enable-gpl`、`--enable-libx264`，且编码器列表包含 `libx264`/`libx264rgb`。该系统二进制并非 Agenvas 的 MIT 主项目代码；依据 [FFmpeg 官方许可证说明](https://ffmpeg.org/doxygen/trunk/md_LICENSE.html)，分发前必须单独核对许可证文本、对应源码与构建信息。此前 Alpine 6.1.2-r2 的验证只属于历史镜像，不能代替当前 Noble 镜像审核。

媒体集成测试不再固定 macOS Homebrew 路径，使用服务端固定路径发现（`/usr/bin`、`/opt/homebrew/bin`、`/usr/local/bin`）；Ubuntu CI 后端 job 显式安装 `ffmpeg`/`ffprobe` 所在系统包。当前主机定向测试已运行，GitHub Ubuntu job 尚未在此工作区验证。
- SSE 通过 Testcontainers 中真实 Tomcat HTTP 和 Nginx 配置验证；浏览器全链路弱网压测仍属于发布前门禁。

## 2026-10-01 对象存储验证范围

对象存储复用现有 OkHttp 4.12.0 和 JDK SHA-256/HMAC，不引入云 SDK 或新运行依赖。固定 PUT/HEAD/GET Range/DELETE 协议及签名根据 [AWS SigV4](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html)、[COS 的 S3 兼容说明](https://intl.cloud.tencent.com/document/product/436/34688?lang=en)和 [OSS V4](https://www.alibabacloud.com/help/en/oss/developer-reference/recommend-to-use-signature-version-4)实现；限制目标与操作的传输保持应用的 DNS、重定向和重试控制。AWS 官方示例签名有定向单元测试，OSS 规范化示例以独立 HMAC 计算交叉核验。真实云账户兼容性与吞吐尚未实测，假 HTTP 服务不代表真实云验收。jOOQ 由隔离 PostgreSQL 17.11 执行 V64 后重新生成。

## 2026-10-01 RunningHub 验证范围

RunningHub 固定 V2 协议复用现有 OkHttp、Jackson、Spring MVC、任务内核与媒体归档，没有引入 Go SDK、脚本运行时或新依赖。第三方 Go SDK 仅作只读参考，不代表 Provider 协议保证。jOOQ 初始由隔离 PostgreSQL 17.11 执行 V65 后重新生成；合并 main 后保留 AutoDL V65，RunningHub 改为 V66 并重新生成，普通构建继续不连接生成数据库；OpenAPI 生成 TypeScript。动态表单复用现有 React 控件与类型，没有增加前端服务端。

固定 HTTP 协议、输入契约、归档恢复与动态表单经定向测试；准确命令、计数与未验证事项见 RunningHub 证据（开发记录不随源码公开）。没有真实 RunningHub Key 或付费调用，也没有运行全量测试或浏览器端到端。

## 2026-10-03 Seedance 视频参考与签名验证范围

不新增依赖；使用现有 OkHttp 4.12.0、JDK HMAC-SHA256 和固定 FFmpeg/ffprobe。S3/COS 查询签名采用 AWS SigV4，OSS 使用 OSS V4；AWS 官方公开签名向量及独立 Python 计算的 OSS 合成向量通过定向单元测试。真实 PostgreSQL、FFmpeg 和假 HTTP 覆盖独立中继设置、本地上传、云对象免上传、签名脱敏、失败与清理；真实云桶及 Seedance 调用未验证。

## 2026-10-04 Docker Hub 发布工具与验证范围

不调整 Java、Node、pnpm、PostgreSQL、Trivy 或构建基础镜像版本。GitHub 镜像发布新增官方 Docker Actions，均固定到当次核对的稳定主版本 commit：`docker/login-action` v4（`dbcb813823bdd20940b903addbd779551569679f`）、`docker/setup-buildx-action` v4（`f87e5991a6d7451dcb8d9637bfbc97413f497069`）、`docker/metadata-action` v6（`dc802804100637a589fabce1cb79ff13a1411302`）。原生构建与扫描使用 `ubuntu-24.04` 和 `ubuntu-24.04-arm`；只构建和发布 server/web，PostgreSQL 直接拉取官方固定版本镜像并扫描。发布复用已扫描应用镜像，不二次构建；main 发布 latest，版本标签不覆盖 latest。

本机使用 Docker Compose 2.21.0 执行四种入口的定向配置检查，并验证默认镜像 Compose 单文件复制后可独立解析，使用 actionlint 1.7.12 检查工作流、Bash 语法检查修改的部署脚本与工作流 run 步骤。未在本机执行全量测试、应用镜像构建或官方 PostgreSQL 启动/安全扫描，未运行 GitHub 托管流水线、Docker Hub 登录/推送或远程镜像启动；双架构实际构建、官方镜像漏洞扫描与发布仍须由 CI 验证。此前配置的 Docker Hub Actions Secrets 已核对存在；该元数据核对不代表真实供应商登录或镜像发布验收。

2026-10-04 初始化简化：新增 V9 永久完成标记，取消 bootstrap 配置；jOOQ 从独立空 PostgreSQL 重新生成，145 个生成文件中只改变 InstallationLock 表与记录两个文件。服务仍为 Java 21，未增加依赖。

## 2026-10-05 CI 漏洞检查取消

按用户决定移除源码依赖和三个服务双架构镜像的漏洞扫描及 HIGH/CRITICAL 发布门禁。保留固定版本 Trivy 的源码密钥扫描、CycloneDX SBOM 与许可证 JSON；SBOM 显式只启用 license scanner，首个镜像清单步骤负责安装 Trivy。应用双架构原生构建、官方 PostgreSQL 拉取和版本标签发布规则继续生效；依赖和运行镜像版本未变。本轮改动不表示此前 Jackson/gosu 漏洞报告已修复，CI 成功不能证明没有漏洞。

CI 的 jOOQ 漂移检查不再占用固定 55432 端口；Docker 自动预留仅绑定本机的端口，通过现有 jdbcUrl 属性传给 profile，就绪检查仅接受正式服务的 TCP 连接，并在成功或失败后清理一次性容器/匿名卷。本机在刻意占用 55432 时验证旧绑定失败、新工作流脚本完成真实 PostgreSQL 迁移和 codegen，生成源码与提交一致；无依赖、迁移或生成源码变更。

## 2026-10-05 CI 分层与缓存验证范围

不升级应用依赖、构建基础镜像、Maven/Surefire/Failsafe、Trivy 或现有 Docker Actions；新增稳定版 `docker/build-push-action` v7 固定到 `c3c9e263c25d99ce0380d002d59b67737d91b0dc`。使用[Docker GHA v2 缓存](https://docs.docker.com/build/cache/backends/gha/)，按服务/架构隔离；PR 只读，main、标签及手动任务更新。运行时系统包更新层不复用缓存。清单使用 Trivy 0.74.0 单次 JSON 收集与[convert](https://trivy.dev/docs/latest/configuration/reporting/#converting)，不重新扫描、不恢复漏洞门禁。后端 CI 的 `ci-integration` profile 只跳过 Surefire，仍执行 Failsafe；普通 verify 与 package -DskipTests 的语义保持原样。前端 build:ci 仅省去已由独立步骤完成的 tsc，本地 build 保留类型检查。

本机验证范围与未验证事项见开发清单 T04；GHA 远程缓存命中、完整四分片的托管运行和 CI 耗时收益须由 GitHub Actions 实测，不依据估算宣称提速。

## 2026-10-06 GitHub Release Notes

不升级应用依赖、构建镜像或 Docker Actions；新增 Release job 复用 GitHub Ubuntu runner 的 Python 标准库与 GitHub CLI。仅版本标签推送在 CI Gate 和 server/web 双架构 Docker Hub 发布成功后获得 job 级 `contents: write`；其他 job 继续只读。通过 [Release Notes API](https://docs.github.com/en/rest/releases/releases#generate-release-notes-content-for-a-release) 生成 PR/贡献者/变更链接，结合 Git 标签区间实际提交与版本镜像地址构造说明，再用 [gh release create/edit](https://cli.github.com/manual/gh_release_create) 创建或补齐空白说明，不新建/移动标签、不覆盖已有说明或发布草稿。PR、main、普通手动运行不创建 Release，也不重建镜像。脚本核对远端标签与验证提交；预发布和旧稳定版本补发不抢占 Latest。实际检查与尚未验证范围见开发清单。

## SMB / WebDAV 验证范围

SMB 新增固定正式版 [`com.hierynomus:smbj:0.15.0`](https://github.com/hierynomus/smbj/releases/tag/v0.15.0)，使用 SMB2/3、强制签名、关闭 DFS 和带超时的会话。Maven 在 Spring Boot BOM 管理下解析传递依赖；WebDAV 复用 OkHttp 4.12.0，不引入 WebDAV SDK。协议根据 [RFC 4918](https://www.rfc-editor.org/rfc/rfc4918.html) 实现 MKCOL/PUT/MOVE/HEAD/GET/DELETE，发布禁止覆盖并核对 SHA-256。验证涵盖协议单元测试、真实 PostgreSQL 加模拟 WebDAV HTTP、现有对象存储与媒体中继回归，以及前端设置、四语言、类型、lint 和构建。真实 NAS/WebDAV 产品与大文件吞吐未验证；具体执行结果见开发清单。

导演上下文预算复用 Spring AI 2.0.1 已解析的 `JTokkitTokenCountEstimator`（`spring-ai-commons` 及其既有传递依赖），不新增依赖或 Provider 专属压缩 API。估算包含文本、工具定义、参数、回复与媒体预留；25% 余量用于不同模型 tokenizer 的差异，不能当作真实计费用量。语义交接使用原 ChatGateway 与持久回合。编译、定向单元与真实 PostgreSQL 的长任务/恢复验证见开发清单；真实模型摘要质量和墙钟十几小时运行另行验收。


## 可选托管 ASR 构建清单与验证范围

服务器 Dockerfile 现声明 whisper.cpp v1.9.5、Git提交 `d1be6fde11ac6e0407606b4e42fe72d34add8037` 的 Linux CPU 源码构建，沿用现有固定 Maven/Temurin Ubuntu 镜像。构建关闭本机指令、GPU、OpenMP、隐式下载及server；不新增Maven/前端运行依赖。Tiny Q5_1多语言模型单独按管理员明确请求下载，固定修订、字节数、SHA-256和MIT许可见[ADR 0086](adr/0086-managed-local-asr-model-download.md)。初稿1.8.3并无真实验收依据，最终核验官方1.9.5仍支持现有CLI参数后保持已讨论的1.9.5。

初次实现只运行Java/TypeScript定向检查、真实PostgreSQL、受控下载流及C启动器的本机语法检查；当时没有执行Git源码获取、apt工具链安装、Linux引擎构建或真实模型下载/加载。编译工具链使用固定基础镜像中的Ubuntu包源，尚未做到二进制逐字节可复现。

2026-11-15 源码构建补验：`whisper-build` 显式安装 `make`，避免 `--no-install-recommends` 排除 CMake 默认 Unix Makefiles 生成器所需的构建工具。实际 Linux ARM64 固定源码获取、CMake 配置、whisper-cli 编译及 C 启动器编译通过；源码 Compose 的 server/web 镜像成功构建，最终 server 镜像内受限启动器的 `--help` 检查通过。amd64 构建、真实模型加载/识别及1536MB应用并行峰值不在本次验证范围；脚本回归与后续分辨率决策验证见开发清单。

导演压缩主流程按固定提交的 Codex 本地历史替换策略移植到现有 Java/Spring AI Runtime；未引入 Codex/OpenCode 运行依赖或专属远程 API。V64 移除摘要长度和近期回合配置，并用原 jOOQ codegen profile 对隔离 PostgreSQL 17.11 重生字段；OpenAPI TypeScript 使用既有生成命令同步。核验来源见[研究记录](research/agent-compaction-summary-budgets.md)，实际测试与真实模型验证范围见开发清单。
