# 性能记录与基准入口

`tests/perf/run-perf.cmd` 是本地一键入口：按参数跑指定用例集，把每个用例的指标追加到
`tests/perf/perf-records.md`（进版本控制）。它只**记录和对比**，不做门禁：跑慢了照样写入，
只有用例本身失败或超时才不写。

## 用法

```bat
tests\perf\run-perf.cmd --suite core
tests\perf\run-perf.cmd --suite electron --suite qt --label "拖拽修复后"
tests\perf\run-perf.cmd --suite all --build
tests\perf\run-perf.cmd --case qt-scenario --baseline-mb 64 --growth-seconds 30 --no-record
tests\perf\run-perf.cmd --list
tests\perf\run-perf.cmd --init
```

| 参数 | 含义 |
|---|---|
| `--suite <core\|electron\|qt\|all>` | 用例集，可重复 |
| `--case <id>` | 单个用例，可重复；给了就忽略 `--suite` |
| `--baseline-mb <n>` | 夹具大小，覆盖 `scenario.json` |
| `--pattern <text>` | 搜索 pattern |
| `--growth-seconds <n>` | 增长时长 |
| `--label <text>` | 写进运行索引的 note 列 |
| `--run-id <id>` | 输出目录名，默认 `<日期>-<时间>` |
| `--build` | 先构建所选用例集需要的产物 |
| `--no-record` | 只跑，不写记录表 |
| `--dry-run` | 打印计划后退出 |
| `--init` | 生成或补齐记录表的各节表头 |
| `--list` | 列出用例 |

## 用例集

| 套件 | 用例 | 记录什么 |
|---|---|---|
| core | `engine_bench` | 100 MB 生成日志的索引、搜索、getLines 吞吐 |
| core | `ansi_parser_bench` | 7 个 ANSI 场景的每行耗时与整帧耗时 |
| core | `quickfind_bench` | 前向/后向扫描、高亮重算、三种数据源通道 |
| electron | `live-growth` | 滚动后跟随增长：帧节奏、follow 延迟、server CPU |
| electron | `live-search` | 增长中的实时搜索：搜索耗时、match 收敛、空投影 |
| electron | `live-drag` | 拖拽分割线四段（A/B/C/D）的空白帧与行号栏错位 |
| qt | `qt-scenario` | 同一夹具、pattern、窗口、增长字节下的加载、搜索、拖拽、增长 |

`[perf_repro]` 仍是手动的卡顿复现驱动（配 Perfetto trace），不在记录用例里：它的墙钟时间
由搜索阶段主导，不是可对比的指标。

## 同样的测试条件

Qt 与 electron 共用 `tests/perf/scenario.json`：夹具大小与种子、pattern、窗口 1440×900、
增长字节与时长、拖拽步数。

- 夹具：`out/testdata/live-bench-<MB>mb.log`，由 `tests/e2e/live-fixture.cjs` 确定性生成。
  每个用例开始前 runner 把它截回基线大小，所以每个用例面对同样的字节。
- 增长字节：runner 用与 electron 基准**同一个工厂和种子**（`GROWTH_SEED`）生成
  `out/tmp/perf/<run>/growth.bin`，Qt 用例按同样的速率整行追加，两边重索引同样的行。
- Qt 用例关闭概览：概览默认开启，搜索期间它会反复全量拉取整个文件（见“已知偏差”），
  web 壳没有概览。
- Qt 用例用通用形式路径（正斜杠）打开夹具，原因见“已知偏差”。

## 指标口径差异

记录表里两边同名的列不是同一个量，比较前先读这一节：

- **帧**：electron 的 `frames.*` 是浏览器 rAF 间隔；Qt 的 `ticks.*` 是 16 ms 定时器间隔，
  外加主视图 paint 事件计数。两者不能等价比较。
- **打开耗时**：electron `open.indexMs` 从 tab 出现到 `file.stat.totalLines` 稳定；
  Qt `open.wallMs` 含建窗口的 200 ms。
- **搜索耗时**：electron `search ms` 是回车到界面状态里出现 `searchTotal`；Qt `search ms` 是
  点击到 API 进度到 100%，含引擎完成后的进度上报延迟。Qt 的 `search attempts` 为 2 表示
  第一次尝试卡住、被中断后重试（见“已知偏差”）。
- **拖拽**：electron 是真实鼠标拖动的四段（A 交替跳、B 慢拖、C 快抖、D 一次跳到位后按住
  不动）；Qt 是 `moveSplitter` 加 30 ms 等待的 N 步，步数来自 scenario。`live-drag` 的 D 段
  对应拖拽空白回归。
- **CPU 与内存**：Qt 侧由 runner 每 5 s 采样进程树，cpu s 是首末快照的差值，peak ws MB 是
  采样到的峰值；electron 侧由各自脚本采样 server 与 electron 进程。

## 记录表

- `tests/perf/perf-records.md`：`## 运行索引` 一行一次运行（日期、commit、分支、机器、
  夹具、参数、note），每个用例一节 `## <suite>/<case>`，一行一次运行。
- 列由 `tests/perf/cases.mjs` 里每个用例的 `fields` 决定。runner 发现某节列与注册表不一致时
  **拒绝写入**并提示手改，避免悄悄改结构。
- 完整报告（各脚本的 JSON、原始帧数据）在 `out/tmp/perf/<run>/`，每个用例的子进程日志是
  `<case>.log`，`run.json` 汇总了环境指纹与每个用例的取值。

## 前置条件

- `out/qt` 已配置（`build\configure.cmd`），bench 与 `klogg_itests` 已构建
  （`--build` 或 `build\perf.cmd`）。
- electron 用例需要 `src/shell/electron` 的依赖和 `out/web`（`--build` 会跑 `npm run build`）。
  默认用开发态 Electron 测 `out/web`，`KLOGG_ELECTRON_BIN` 可指定别的二进制。
- Qt 用例靠 runner 从 `out/qt/CMakeCache.txt` 的 `CMAKE_PREFIX_PATH` 找到 Qt 的 bin 目录。
- 运行期间不要并行跑别的重负载，否则帧节奏和 CPU 列没有可比性。

## 已知偏差

- **Qt 搜索在 800 MB 上会被概览饿死**：概览默认开启，搜索期间每 100 ms 全量拉取一次整个
  文件。实测引擎读行 1.7 s、每线程匹配约 0.1 s，但搜索图等了 337 s 才返回，期间 CPU 接近 0。
  关闭概览后多数情况正常（实测引擎 5.4 s，连进度上报共 13.8 s），仍偶发卡住，所以用例在
  第一次尝试 60 s 未完成时中断并重试一次，两次都卡住则用例失败、不写记录。产品侧未修。
- Qt 用例必须传正斜杠夹具路径：`LogData::fileChangedOnDisk` 会忽略 watcher 用通用形式路径
  发来的增长通知（索引名是打开时的原生路径）。runner 已处理，产品侧未修。
- 增长阶段 electron 每 100 ms 追加整行，Qt 按 `payload/ticks` 切块后补齐到行尾：速率相同、
  字节相同，但每块的行数分布不完全一样。
- 只在 Windows 上验证过。POSIX 分支（`ps` 采样、`cmake --build`）写了但没跑过。
