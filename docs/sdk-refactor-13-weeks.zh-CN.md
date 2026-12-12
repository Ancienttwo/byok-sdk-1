# BYOK SDK 三个月重构方案

**2026-12-13 修订**　[父任务 #3161](https://github.com/aimpact-inc/byok-sdk/issues/3161) · [ADR-0088](adr/ADR-0088-sdk-capability-extensions.md) · [产品方向 S7](product-direction.zh-CN.md#s7-社区扩展) · [当前接入方式](spec.md#host-extension-seams-without-a-plugin-api-1846)

**优先让 AiphaBee 只接入一次。** 先冻结 0.53.0 下游需要的 API、数据格式和桌面装配入口，交付可在隔离副本安装的同一批候选包。季度其余工作用这份契约验证扩展的接入、替换和移除。发布不等待 13 周结束。AiphaBee 可以先准备测试样本和适配清单，无需跟随每个中间 PR 改生产代码。

## 0.53 范围建议

**建议 0.53.0 交付桌面接入所需的三条线。** 由 [#3163](https://github.com/aimpact-inc/byok-sdk/issues/3163) 统一集成，[#3164](https://github.com/aimpact-inc/byok-sdk/issues/3164) 交付可省略的行情工具，[#3165](https://github.com/aimpact-inc/byok-sdk/issues/3165) 交付 Host 装配、打包及 AiphaBee 接入演练。[#3166](https://github.com/aimpact-inc/byok-sdk/issues/3166) 的开发套件和 [#3167](https://github.com/aimpact-inc/byok-sdk/issues/3167) 的双 Host 验证放在发版后。两条后续线现在可以准备样本，发现会迫使下游再改接口或存储的需求时，在冻结前交给 #3163 决定。

尚未指定发布提交。最初的 [main 基线](https://github.com/aimpact-inc/byok-sdk/commit/611355ae3dd46bf2210d2bebf31106da9eae0b17) 有 32 项升级条目。当前集成候选从 0.52.0 检查得到 26 项破坏性变更和 8 项新增。每次更换候选都要重新组装[升级片段](releases/README.md#next-release-files)并核对变更。

| 优先级 | 建议范围 | 交付判断 |
| --- | --- | --- |
| 必须一起定稿 | 桌面 Host、原生 shell、Bridge 和权限文件，K8 与线程协议，任务时间线与审批 API，报告和行情数据结构，AiphaBee 实际使用的扩展入口 | 从 0.52.0 到同一个候选提交只有一份差异清单。首次接入后无需再为本轮重构改必填字段、换包或重建库 |
| 建议保留已合入的功能 | Bot 创建确认卡、群组话题和决策、继续追问和结果提醒、用户 MCP 连接、9 个本机行情工具、报告与网页成果、人工保存和按 Bot 授权的连接器 | 按实际可用平台和账号分别回归。验证行情开关、撤销和换账号。未知写入结果无法核对的路径需保留人工确认，微信推送继续标注试用 |
| 已纳入集成候选 | [#3154](https://github.com/aimpact-inc/byok-sdk/pull/3154) 移除跨 Bot 委派、保留线程续做，[#3156](https://github.com/aimpact-inc/byok-sdk/pull/3156) 持久化话题决策和涉及文件，[#3124](https://github.com/aimpact-inc/byok-sdk/pull/3124) 统一 gen-ui、fin-ui 和报告存储 | 三项都会影响下游协议或存储。先集成再冻结。若有功能延期，须确认后补时仍兼容。需要下游再次破坏性切换的事项在冻结前解决 |
| 桌面装配 | 用现有 `extensions/host.ts` 支持产品省略行情，验证金融、Excel 和账号适配。若确需改变 Host 扩展上下文或资源声明格式，在冻结前一并确定 | 原生打包和开发模式都通过。同一份产品配置无需修改 Host 启动、打包及许可脚本。完整拆包可在固定入口后继续 |
| 延后 | 完整扩展开发套件、通用回执表、动态插件加载、手机完整客户端、托管生产部署、跨 Host 迁移 | 后续优先兼容新增。公开插件 API 需独立作者试用后再定，不为未来功能预留空字段或通用表 |

### AiphaBee 一次接入清单

[下游基线](https://github.com/Ancienttwo/aiphabee/blob/3161c9b5d815b62c1d7934deee134e58b1876559/desktop/package.json)固定在 SDK 0.52.0。验收时以**同一候选 SHA 的包、桌面源码和生成契约**为准，不能混用几个 PR 的产物。

| 接入面 | 0.52.0 下游现状 → 0.53 目标 | 一次验收 |
| --- | --- | --- |
| 包与公开 API | 移除 `@byok-sdk/ui-runtime` 依赖。嵌入端改用 `@byok-sdk/server` 的 `tasks.timeline`、`tasks.approvals` 和快照类型，删除对两种旧响应的本地回放。核对 [#3071](https://github.com/aimpact-inc/byok-sdk/issues/3071) 及运行时最低版本 | 在隔离副本按锁文件安装同批发布包，编译真实的 activity、conversation 和 threads 调用方，核对进度、审批及重连回读 |
| Bot 工作与协作 | `bot-turn-outcome.v4`、K8 账本 11、托管库 10、switch export 6。建 Bot 走确认卡。按 #3154 移除旧委派 API 和提示，执行线程用 `continue_thread`，跨 Bot 走受控转交 | 测试创建、取消、线程续做、关闭与重开、回报只消费一次。区分普通追问的 resume 与重开后的 fresh。旧账本和导出按各自格式规则处理 |
| 桌面 Bridge 与权限 | [Bridge 30](https://github.com/Ancienttwo/aiphabee/blob/3161c9b5d815b62c1d7934deee134e58b1876559/desktop/src/bridge/protocol.ts) → 31，Host 与 Rust shell 同包。权限文件 v2 → v3，保留 [#3134](https://github.com/aimpact-inc/byok-sdk/issues/3134) 的迁移。按 [#3135](https://github.com/aimpact-inc/byok-sdk/issues/3135) 的后续发版条件退役 | 从最终接口再生成契约，核对事件、报告返回值和删除字段。验证旧 allow/ask/deny、账号、计量、远程方法范围。Bridge 与 AiphaBee 的远程协议分别验收 |
| 报告与行情 | #3124 将 fin-ui-spec 0.2.1 升至 0.3.0，更新 gen-ui Host、报告布局导出和快照 `subject`。复用 [ADR-0075](adr/ADR-0075-market-data-toolset.md) 的 9 个共同工具 | 逐项核对参数、时间、来源、缺失数据、同任务引用与图表。下游保留专有工具、入站范围与 Excel。行为等价后才删下游副本 |
| 产品装配与写入 | [旧入口](https://github.com/Ancienttwo/aiphabee/blob/3161c9b5d815b62c1d7934deee134e58b1876559/desktop/src/host/supervise.ts)先处理产品命令。新入口内置命令优先，核对 `runArgvRole`、`createExtensions` 与 `connect`、`usage`、`productToolsets`、`reportExtensions`、`mcpToolRules` 的组合。核对 CLI 保存的账号、目标、格式、修订及回执 | 测试命令重名、打包后重入、Excel Wasm、默认选择、用户关闭、手动与自动保存。若可靠恢复确需新增持久状态，在本次冻结前解决或收窄自动写入范围 |
| 桌面数据 | [AiphaBee 存储 15](https://github.com/Ancienttwo/aiphabee/blob/3161c9b5d815b62c1d7934deee134e58b1876559/desktop/src/host/store/store.ts) → 最终候选 18，包含 #3156 的 `topic_decisions` 与 `topic_files` | 下游只安装一次最终候选。使用空库、真实结构的 15 副本、含或不含两张话题表的 17 样本，核对拒绝、转换、权限、回执和回退。不得让下游先装 17 再升级 |

**下游回归入口。** 在 `3161c9b5` 的 `desktop` 下按字符串搜索 TypeScript 和 TSX 文件（含测试），`@byok-sdk/ui-runtime` 命中 3 个文件，`@byok-sdk/protocol/report-layout` 命中 18 个，`@byok-sdk/bot-collaboration` 命中 29 个。文件可能重叠，命中数量不等于必须修改的文件数。先检查 [activity/domain.ts](https://github.com/Ancienttwo/aiphabee/blob/3161c9b5d815b62c1d7934deee134e58b1876559/desktop/src/host/activity/domain.ts) 的旧读取、[k8/conversation.ts](https://github.com/Ancienttwo/aiphabee/blob/3161c9b5d815b62c1d7934deee134e58b1876559/desktop/src/host/k8/conversation.ts) 的委派和 [reports/service.ts](https://github.com/Ancienttwo/aiphabee/blob/3161c9b5d815b62c1d7934deee134e58b1876559/desktop/src/host/reports/service.ts) 的报告处理。

### 发布前的集成与验收

1. **合并接口差异。** 集成已同步含 #3154 和 #3156 的 main（`402a76707`），并纳入 #3124（`0aca79a5c`）与 #3146（`cd1831064`）。复查会话、话题表、报告转换和 widget 测试这四处合并结果。行情展示复用工具集 ID 和本地化文案，Bridge 维持 31。上游变更后复跑 API 与 Bridge 契约检查。
2. **核对旧数据的去向。** [Host 存储规则](../examples/desktop-bot-app/src/host/store/fixtures/README.md)与 [ADR-0057 D11](adr/ADR-0057-bot-threads.md) 规定，15 在打开前拒读。可重新初始化的环境先停止工作，用原版备份，再由用户确认 Start fresh，直接创建 18，重新配对并授权。需要带入原数据的安装保留原版和原库，等待直达导入方案。只有预发布格式 17 有一次性转换。
3. **核对不可逆影响。** 对 17 样本逐项记录原件、成功转换、占位、未导入的报告和缺失回执。没有回执的远端成果先对账，不能因重启重复创建。验证备份可恢复，并用原版本及匹配的原库、权限文件和账本演练回退。已写入远端的内容需另行核对。
4. **在冻结候选上验证。** 复跑 [#3144](https://github.com/aimpact-inc/byok-sdk/issues/3144) 的真实追问检查，按 [#3146](https://github.com/aimpact-inc/byok-sdk/pull/3146) 的方法分别测 Claude Code 与 Codex，各 4 次英文、4 次简中。普通追问零拒绝、每个合格回合一份回报，首次成稿与第二轮原位编辑每引擎各至少 7/8。记录 [#3147](https://github.com/aimpact-inc/byok-sdk/issues/3147) 和 [#3148](https://github.com/aimpact-inc/byok-sdk/issues/3148) 对最终样本的影响。
5. **一次交付。** 单一集成负责人汇总候选 SHA、包清单、API 差异、版本矩阵、数据处置与回滚证据。检查升级片段中 17 仅作预发布输入，18 为最终目标。执行仓库要求的构建、类型、测试、API、版本、升级清单、打包及下游验证。用已组装升级清单的候选包运行 [`byok-agent upgrade check --from 0.52.0 --json`](upgrade-manifest.md)，逐条核对破坏性变更和生成的 `host-upgrade-0.53.0.md`。后续涉及必填项、表结构或行为不兼容的改动使原验收失效。按[发布流程](releases/README.md)审批 SDK，随后 AiphaBee 锁定正式版并核对与已验候选一致。

**冻结后允许的变更。** 可以增加有安全默认值的可选能力、修复内部实现、补充文档和工具。验证方式是让已接入的 AiphaBee 在不改调用代码、不重写配置、不换库的情况下通过同一批测试。新增必填参数、删除导出、改变授权默认值、使已写数据无法读取，均须重新评估发版范围。一个版本号本身无法保证行为兼容。

## 并行开发分工

子任务在 [#3161](https://github.com/aimpact-inc/byok-sdk/issues/3161) 下跟踪。以下按交付物分工，已有 Issue 和 PR 直接复用。影响 0.53 的接口决策提前处理，季度排期决定验证深度。每条线先交付最小用例和契约差异，再交付实现与回退证据。

| 负责人和阶段 | 可独立开始 | 汇合条件与负责范围 |
| --- | --- | --- |
| [#3163](https://github.com/aimpact-inc/byok-sdk/issues/3163) · 0.53 集成 | 锁定发版基线，列出下游 imports、旧库样本、Bridge 快照和包依赖 | 负责最终版本、API 与升级清单。统一处理 #3154、#3156、#3124 在存储、视图和生成契约上的交集。汇总 #3144 追问、话题、报告和回执证据 |
| [#3164](https://github.com/aimpact-inc/byok-sdk/issues/3164) · 0.53 桌面装配 | 对照默认和无行情产品，盘点注册、设置、翻译和已保存的工具选择 | 负责行情声明、命令和面板。若本地化展示需要调整 `LockedToolsetView`，在 Bridge 31 冻结前交 #3163 合并 |
| [#3165](https://github.com/aimpact-inc/byok-sdk/issues/3165) · 0.53 打包和下游 | 盘点 SEA 重入、Wasm、许可证和下游手改点。只读核对回执表 | 与 #3164 共用一份 `extensions/host.ts` 样例和角色顺序。打包脚本由本线处理。用 #3163 的同一候选验证 AiphaBee、升级和回退 |
| [#3166](https://github.com/aimpact-inc/byok-sdk/issues/3166) · 发版后扩展开发套件 | 模拟飞书、钉钉和保存后失联，准备手动与自动用例 | 消费 #3164 和 #3165 的入口。验证声明、授权、环境检查及写入恢复。优先复用现有回执和队列 |
| [#3167](https://github.com/aimpact-inc/byok-sdk/issues/3167) · 发版后双 Host 验证 | 准备两组租户、设备能力不足样本和模拟 CRM | 使用 #3166 提供的同一只读业务声明，分别交付托管调度与个人产品连接的结果。独立作者复现后再决定公开 API |

**并行约束。** 0.53 的桌面装配和打包线不迁移 SQLite。W3 记录回执的现状与缺口。若实际用户场景需要新增持久状态，统一交由 #3163 在本次冻结前评估。对 #3166 的环境要求，执行位置、传输协议和渲染依赖分开验证。

## 三方基线

对 [SDK v0.52.0](https://github.com/aimpact-inc/byok-sdk/tree/v0.52.0/examples/desktop-bot-app)、SDK `611355ae3` 的 `examples/desktop-bot-app` 和 [AiphaBee `3161c9b5`](https://github.com/Ancienttwo/aiphabee/blob/3161c9b5d815b62c1d7934deee134e58b1876559/desktop/UPSTREAM.json) 的 `desktop` 分别执行 `git ls-tree -r <commit>:<directory>`。按相对路径比较 blob ID，忽略 node_modules、target、dist、build 目录。

| 观测 | 解释 |
| --- | --- |
| SDK 当前 790 个文件，下游 664 个。共同路径 585 个，其中相同 346 个、不同 239 个 | 相对固定上游版，239 个差异中仅上游改动 190 个，仅下游改动 16 个，双方都改动 33 个。双方都改过不等于存在合并冲突 |
| 下游改过 8 个已有的 `src/host/` 文件 | 另计新增和删除路径。按升级时必须手动解决的改动点衡量维护成本 |
| 下游的 `productToolsetPolicy` 与 v0.52.0 一致 | 下游的 `selectableIds` 是可选全集，上游 `defaults` 是初始选中集合。先验证升级，再判断提取价值 |

以上是静态基线。复杂度变化、性能、可靠性和实际接入用时需在候选上测量。

## 季度交付

**周期**　2026-12-14 至 2027-03-12。13 周内验证一套下游可独立试用的扩展 SDK。沿用 TypeScript Host、Hono HTTP 入口与 Rust 原生组件。每项工作只有一个 Host 负责调度和恢复，任务终态以 SDK 执行记录为准。共享声明不共享凭据、租户数据或批准记录。

## 3 月 12 日的验收演示

1. **基础执行**　在无金融和报告保存扩展的桌面构建上运行基础任务，另跑 basic 作对照。验证审批、取消、重启后核对结果，缺少特定扩展只影响依赖它的工作。
2. **个人使用**　用户配置收盘研究，选择行情和飞书，预览要读取和写入的内容。试跑无外部写入。确认后保存报告，再修改同一份报告。关闭该 Bot 的自动保存后，手动保存仍可用。
3. **厂商接入**　另一名开发者从空项目接入模拟 CRM 的「续约摘要」。同一份只读声明在个人和托管示例中运行。租户甲允许、乙拒绝，两者分别使用自己的连接。替换数据源不修改核心、运行时适配器或原生外壳。
4. **失败恢复**　模拟远端已保存但回执丢失、解绑和重启。能核对时只保留一份成果，不能核对时显示待确认。另一端不得重派任务。断开 SaaS 连接后独立的本地工作继续。

## 13 周排期

| 周次 | 日期 | 工作与可审查的交付物 |
| --- | --- | --- |
| W1 | 12/14–12/18 | 重新锁定三方基线和 0.53 候选差异。记录 basic、桌面 Host、AiphaBee 产品连接与托管调度四条路径的任务、权限、耗时、内存与改动点。先解决会影响下游的接口分歧 |
| W2 | 12/21–12/25 | 工具策略对照限 1–2 个工作日。用现有入口装配或省略行情声明和 stdio 角色，核对权限、翻译和用户选择。通用接口若增加维护量就停止提取 |
| W3 | 12/28–01/01 | 对照源码运行和 Node 单可执行文件（SEA）打包，验证 argv 重入、Wasm 资源、许可证、命令冲突和缺依赖提示。核对现有回执范围。不给接入增加第二次存储切换 |
| W4 | 01/04–01/08 | 用 AiphaBee 隔离副本复核候选接入，验证金融、Excel、登录、计量、远程连接。重跑无行业扩展的桌面任务，记录升级成本与回退 |
| W5 | 01/11–01/15 | 用只读行情验证无凭据声明、独立服务绑定、调用、取消及同任务证据。区分用户 MCP、产品工具和连接引用 |
| W6 | 01/18–01/22 | 飞书保存复用手动入口与 Bot 队列。按 [ADR-0088 D6](adr/ADR-0088-sdk-capability-extensions.md#d6-声明授权和执行分开)分别验证执行位置、协议、资源、凭据、效果和恢复。缺本机 CLI 或 PDF 渲染器时报告具体原因 |
| W7 | 01/25–01/29 | 用钉钉检验可复用范围。模拟远端创建后丢回执、重启、换账号、重复触发和撤销，比较远端对象数与本地状态 |
| W8 | 02/01–02/05 | 整合最小 TypeScript 示例、声明校验、脱敏检查、零写入试跑和契约测试。第二名开发者从干净目录复现，冻结试用范围 |
| W9 | 02/08–02/12 | 春节缓冲，重放失败用例，核实消费者已经切换后清理旧路径。关键交付不依赖本周新增功能 |
| W10 | 02/15–02/19 | 路径 B。个人示例和[托管示例](../examples/hosted-bot-collaboration/README.md)使用同一只读业务声明，分别绑定服务。模拟双租户、设备不支持和缺连接。仅由托管 Host 调度其受理的工作 |
| W11 | 02/22–02/26 | 路径 A。网页通过 AiphaBee 连接访问 Personal Host。验证断网、解绑、撤销、取消和对账，桌面与网页只处理一次审批。本地工作由原 Host 恢复 |
| W12 | 03/01–03/05 | 独立作者接入 CRM 续约摘要，记录接入用时、内部实现访问和额外改动。用户通过既有设置或模板预览、启停及移除 |
| W13 | 03/08–03/12 | 重跑基线和下游回归，演练回退。交付试用包、兼容矩阵、示例、限制、接入指南及四维对照。公开发布单独决定 |

## 三次决策

| 时间 | 通过条件 | 不通过时如何处理 |
| --- | --- | --- |
| 1/8 | 默认和无行情构建各自通过，两个桌面消费者保持约定行为，记录升级手改点与打包差异 | 回退到已验证的产品组合。保留对照测试，列出仍须手动修改的地方，不宣称已可独立装配 |
| 2/5 | 一个读操作、一个写操作、两个 CLI 供应商能复用已有执行与授权。用户能解释当前谁可调用、调用后发生什么 | 分开只读与写入能力。未能可靠核对结果的写操作保留人工确认，不对外承诺自动重试 |
| 3/12 | 个人与托管两条路径分别通过，第三方样例只依赖公开入口，验收场景无越权、重复写入或成果丢失 | 只交付已验证范围，标注缺口。若托管验证不足，明确标为桌面预览；若没有独立作者复现，标为内部试验 |

### #3166 扩展开发套件的补充验收

- **W5 验证手动启用的扩展退场。** 0.53 的行情工具默认选中，AiphaBee 的金融和 Excel 工具面向所有 Bot。引入默认关闭的可选扩展前，测试用户手动选中、产品移除、重启和重新安装。移除后应能保存 Bot 和接收普通任务，保留同名用户工具与已冻结任务的要求。重装后仍由用户选择。
- **W8 验证独立仓库的测试依赖。** 用已打包 SDK 和干净的桌面副本跑类型检查。先替换 Notion 测试对三处客户端私有源码的引用，再分别验证会话、widget 和行情测试的三处相对导入。优先复用公开测试入口和产品自己的夹具。只有多个下游都需要同一替身时才评估新增导出。详见 [AiphaBee 演练](researches/2026-12-13-3165-aiphabee-cutover.md)。

## 第一项实验与测量

**先验证装配。** 用同一提交分别构建默认产品和无行情产品，比较启动命令、工具注册、设置页、任务输入、产物依赖和实际结果。无行情产品不应加载行情模块或响应其专用命令，工具面板不再判断行情专用 ID。分别使用空库和已在 `bots.toolsets` 中写入行情 ID 的库，验证普通任务及保存设置仍能完成。只有实际依赖行情的工作才提示缺失。恢复扩展后核对已关闭选项和旧成果。

**再验证保存。** 保留 [HostStore](../examples/desktop-bot-app/src/host/store/store.ts) 中 Drive 与 OneDrive 的 `artifact_saves`、飞书与钉钉的 `cli_artifact_saves`、Notion 的 `notion_saves`。对照 [CLI 保存](../examples/desktop-bot-app/src/host/cli-connectors/service.ts)在远端返回后才写回执的顺序，按 [ADR-0087](adr/ADR-0087-connector-switches-act-by-themselves.md#recovery-check-for-downstream-extensions) 在模拟服务重放丢回执场景。只有现有结构无法表达经验证的业务要求时才评估存储变更。

**样本**　桌面行情工具默认选中但可关闭，AiphaBee 金融工具必选且特定读取允许，Excel 必选但读取仍询问。再覆盖空集合、重名、保留名冲突、16 个名额已满、用户覆盖、重启及取消。下游 `selectableIds` 与上游 `defaults` 的含义不同。

**比较方法**　先以同一提交分别建立原版和候选副本。固定依赖、机器和测试数据，隔离临时目录与凭据。每个消费者只与自己原版比较。对确定性场景逐字段检查最终可用工具、默认项、调用决定、错误和脱敏展示。对本地耗时先预热，再交替重复测量，记录次数和波动。模型和网络耗时另报。没有实测的指标标为未测。

| 维度 | 基线与候选都要记录 | 决策原则 |
| --- | --- | --- |
| 复杂度 | 维护的声明数、接入一个工具改动的核心文件、公共接口、兼容分支和生成器 | 把下游与工具链一起计算。不设删行比例 |
| 性能 | 冷启动到首个任务、组合耗时、调用 P50/P95、峰值内存 | 先记录基线波动再约定可接受范围，显著退化需定位和复测 |
| 可靠性 | 成功与失败样本数、权限差异、重复写入、取消和重启后状态 | 对照中不允许权限扩大、结果误报或新增重复动作。未覆盖场景单列 |
| 维护成本 | 新作者接入耗时、跨仓库同步点、手改文件、测试与回退步骤 | 同时报告移植的一次性成本和下一次新增工具的成本 |

**回退**　每个变更独立提交。试验失败丢弃候选副本。接入后先恢复消费者固定版本和旧配置，再撤回共享实现。写入试验默认使用模拟服务。已发生的外部写入先按回执核对，代码回退不能消除远端结果。

## 范围控制

本季度不把插件市场、任意热加载、通用事件总线、新工作流语言、跨 Host 工作迁移、多 SaaS 同时接入、手机完整交付、VPS 自动部署或重写 Rust 后端列为验收条件。若进度不足，优先缩减供应商数量、可视化编辑和打包自动化，保留授权、恢复、租户隔离和回退验证。
