# 本项目必须遵守的经验规则（lesson-gate 生成）
<!-- stack: typescript | domains: auth, backup, config, i18n, im-channel, payment, plugin-system, release, storage, testing | 2026-12-25 | 相关经验 10552 条，列出 25 条 -->

写代码前逐条对照。每条经验一行；完整根因、错误与正确写法按规则 id 查 `.lesson-gate/manifest.json`（或 `lesson-gate rule <id>`）。等级来自证据：P0 拦下过真实错误，P1 在多个来源复现过，P2 目前只在一个来源里见过。

## P1 · 已在多个来源复现（违反须在 commit 正文写 `lesson-gate-waive: <规则id> <理由>`）

- 写依赖声明时必须区分『构建工具用』和『打包后产物运行时仍会 import』：后者禁止放 devDependencies，即使本地 workspace 能解析成功。发布类包必须用 pack+install 到干净环境的冒烟测试验证，禁止只依赖 monorepo 内测试结果。 `R-typescript-gd58c07,R-typescript-gad5908`（[来源](https://github.com/spgsroot/agent-chrome-mcp/commit/663f1082fa3f)）
- 修 lint 错误时必须修代码本身，禁止通过把规则设为 off 或批量 `as T` 断言来消除报错；确需豁免某处必须用行级 disable 注释并写明原因。 `R-typescript-gf3b574,R-typescript-g0ec2ae`（[来源](https://github.com/dot-cafe/beam.cafe/commit/ad7906ef6e0c)）
- 写 shell 数据流水线时必须检查每个产出数据的中间命令的退出码，失败即中止并拒绝输出部分结果；禁止在输入可能损坏的场景下忽略失败并继续用残缺数据生成下游产物。 `R-univ-ge23d20,R-univ-g3e4549`（[来源](https://github.com/affaan-m/ECC/commit/63bcb324af6a)）
- 写版本号相关代码时必须从单一事实源（VERSION 文件/构建元数据）读取，禁止在脚本、测试、文档中复制粘贴版本字面量；发布流程必须包含一个能检测版本副本漂移的守卫测试，禁止靠人工 grep 逐处手改。 `R-univ-g0ca4bf,R-univ-geaee52`（[来源](https://github.com/nxtg-ai/forge-orchestrator/issues/118)）
- 写从 import.meta.url / file: URL 推导文件系统路径的代码时，必须用 fileURLToPath()（或 python 的 urllib.parse.unquote + 相应 API），禁止直接取 URL.pathname/uri.path 拼给 fs、bundler、config 工具。 `R-typescript-g3bdf55,R-typescript-g8b867c`（[来源](https://github.com/meta/lexical/issues/9415)）
- 写 fork/复刻或引用外部 URL 的代码时，必须全局搜索原仓库 owner/路径确保没有残留硬编码指向；禁止把 raw.githubusercontent.com 等第三方资源地址当作不会失效的常量散落在字符串里。 `R-univ-g7f8899,R-univ-gb8ea53`（[来源](https://github.com/blankwz/Linux-NetSpeed/commit/c801d91d5044)）
- 写示例、demo 等非测试入口代码时，必须确保其 import 路径指向真实存在的文件，并纳入 CI 实际执行；禁止只维护主代码的路径引用而遗漏低频入口。 `R-typescript-g55b42b,R-typescript-gb5ea75`（[来源](https://github.com/mikaelbr/marked-terminal/commit/81950d1e0673)）
- 写 catch/reject 的错误处理时，必须用独立的 boolean 标志（或 Error 类型检查）表示『发生了错误』，禁止直接对捕获到的错误值做真值判断；类型为 unknown/any 的失败信号一律不可用 `if (err)` 分支控制流程。 `R-typescript-g953bc5,R-typescript-gbc597d`（[来源](https://github.com/vercel/swr/issues/4118)）

## P1 · 应拦，但机器规则还在观察中（现在只提示）

- 写 git hook、bin 脚本、任何被 exec/直接调用的文件时，必须 chmod +x（必要时 git update-index --chmod=+x）后再提交；禁止提交 644 的钩子/脚本文件。升级 CLI 工具（如 husky）大版本时必须核对其新的目录/文件约定。 `R-univ-g76e059`（[来源](https://github.com/peaceiris/actions-hugo/commit/c3d587365f38)）
- 写依赖修复时必须检查 npm ls / lock 文件确认漏洞包的真实来源与所有引用路径，传递依赖有漏洞且上游未跟进时禁止只升级直接依赖，必须用 overrides/强制版本并重跑上游兼容性测试。 `R-typescript-g449839`（[来源](https://github.com/PhongGuy/apinata/issues/1435)）
- 在文档、docstring、注释中引用标识符或配置项名称时，必须从代码定义处复制真实名字，禁止凭记忆或语义直觉拼写。 `R-univ-g4d02ba`（[来源](https://github.com/samuelcolvin/arq/issues/507)）
- 写 LICENSE 或版权头时必须用范围年份（如 2022-2025）或在 CI 中校验年份是否为当前年，禁止裸写死单个历史年份且无任何更新机制。 `R-univ-g2f637c`（[来源](https://github.com/tauri-apps/awesome-tauri/issues/423)）
- 写公共接口/类型定义时必须先核对真实调用点和实现返回值，禁止凭直觉猜测返回形状（如 string vs string[]）；改类型后必须让至少一个真实实现用 satisfies 或赋值语句通过编译，证明签名可满足。 `R-typescript-g90bc8a`（[来源](https://github.com/howdyai/botkit/commit/95793ece429d)）
- 移动或重命名任何文件时，必须在同一变更中全局搜索并更新所有引用该文件名/路径的字符串，禁止只改被移动文件本身；删除文档前先列出全部引用方。 `R-univ-g9304c6`（[来源](https://github.com/Capnjbrown/c0ntextKeeper/commit/75c742b1c19d)）
- 写版本号等发版元数据时必须收敛到单一来源（package.json 或独立常量）并导入引用，禁止在多个文件硬编码同一字面量副本。 `R-typescript-g06e7ef`（[来源](https://github.com/Capnjbrown/c0ntextKeeper/commit/c6f8dd52da91)）
- 重命名或移动任何被文档/配置引用的路径时，必须先全仓搜索旧路径的所有引用点（包括翻译镜像、示例命令），逐一更新后再提交；禁止只改源目录就认为 rename 完成。 `R-univ-g30bdb7`（[来源](https://github.com/luongnv89/claude-howto/issues/128)）
- 写硬编码外部 URL（尤其是仓库 blob/raw 链接）时，必须以仓库真实文件名/路径为准并用请求验证可达性，禁止凭记忆猜测大小写或文件名。 `R-univ-g2046fb`（[来源](https://github.com/mienaiyami/collection-extension-2.0/commit/ad20b546d62d)）
- 写前端构建配置时必须显式声明 base 并问清所有部署形态（根路径/子路径/file://）；禁止在代码里硬编码以 / 开头的资源引用或假设 pathname 以固定根路径开头，除非确认只部署在 origin 根。 `R-react-g696044`（[来源](https://github.com/darknecrocities/DomoNote/commit/bf802bc936a8)）
- 写 Dockerfile 时必须把 healthcheck/entrypoint/调试脚本实际调用的每个二进制（curl、wget 等）显式装入镜像，禁止假设基础镜像自带。写 YAML 配置时必须删除不再使用的键，禁止留下空键（如 environment: 后无条目）。 `R-univ-gaad993`（[来源](https://github.com/instantbox/instantbox/commit/28dce7640fbd)）
- 写异步操作并回写组件/hook state 时，必须给每次发起分配代际 ID 并在回调中校验，且在 reset、重新发起和卸载清理中递增该 ID 使 pending 结果失效；禁止无条件地在 promise 回调里 setState。 `R-react-g1d7905`（[来源](https://github.com/mantinedev/mantine/issues/9503)）
- 写 .gitignore 或引入新依赖/子项目时，必须同步确认所有可再生目录（node_modules、target、dist、vendor 等）已被 ignore；禁止把 node_modules、build 产物目录 git add 进仓库。 `R-univ-g20d935`（[来源](https://github.com/posaune0423/mdv/commit/6addeddf57cb)）
- 写文档引用外部规范时必须使用官方 canonical URL，禁止硬编码镜像域名、临时路径或易过期的锚点格式；README 中的外链必须纳入 CI 链接检查。 `R-univ-g12f925`（[来源](https://github.com/alfiedotwtf/mintlayer_takehome/commit/6629b5530781)）
- 写协议握手/元数据里对外暴露的版本号时，必须从 package.json 等单一来源读取，禁止在代码里手写字符串字面量；写版本相关测试时必须断言与来源对齐，禁止断言固定字面量。 `R-typescript-g1e54eb`（[来源](https://github.com/builderz-labs/mission-control/issues/891)）
- 写 CI/校验脚本引用具体文件路径时，必须先 `git grep` 全仓确认所有引用点并在同一 PR 内同步；删除文件时禁止只查代码 import 而忽略 workflow、脚本和注释中的字符串引用。守卫脚本禁止一条 fail 即短路跳过剩余检查。 `R-univ-g54f7cb`（[来源](https://github.com/aram-devdocs/plumb/issues/292)）
- 写依赖配置时必须把锁文件里的传递依赖当作自己的攻击面；CI 中禁止缺少 `--audit-level=high` 的 audit 门禁，发现已知 GHSA 时禁止只升级直接依赖而不加 override 钳制传递依赖。 `R-typescript-g346eb5`（[来源](https://github.com/supabase/supabase-js/issues/2652)）

另有 10527 条相关性较低的经验未列出，完整清单见 `.lesson-gate/manifest.json`。