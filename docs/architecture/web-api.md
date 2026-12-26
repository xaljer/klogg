# Klogg Web API（协议契约）

> 状态：P0 草案，2026-09-27。服务端实现 `src/server/`（零 Qt），前端 `src/web/`。
> 本文是 HTTP/SSE 的唯一契约；方法名与 `klogg::api::Session` 一一对应，JSON 字段
> 用 camelCase，枚举用 camelCase 字符串。新增方法先改本文，再写实现与测试。

## 一、传输与端点

| 端点 | 用途 |
|---|---|
| `POST /api/<method>` | 一元 RPC，请求/响应都是 `application/json; charset=utf-8` |
| `GET /api/events` | SSE 事件流（`text/event-stream`），服务端→客户端推送 |
| `GET /`、`GET /assets/*` | Web UI 静态资源（dev 由 Vite 提供，release 由 server 内嵌） |
| `GET /health` | 存活探测，返回 `{"ok":true}` |
| `POST /api/system.info` | 版本/能力探测（不需要先 connect） |

- HTTP/1.1；服务端默认 `127.0.0.1:8080`。
- 请求体上限 1 MiB；单次返回行数上限 10000（见 §七）。
- 所有时间戳为 Unix 毫秒；所有颜色为 `#aarrggbb`（alpha 在前，空串 = 未设置）。
- ID（`fileId`/`searchId`/`extractionId`）是 uint64 JSON number。当前取值远小于
  JS `Number.MAX_SAFE_INTEGER`，前端按 number 处理即可。

### 1.1 一元 RPC

```
POST /api/file.open
Content-Type: application/json
X-Klogg-Client-Id: c1

{ "path": "C:/logs/app.log", "encoding": "UTF-8", "allowMissing": false }
```

成功（HTTP 200）：

```json
{ "ok": true, "value": { "fileId": 1, "path": "C:/logs/app.log", "totalLines": 12000 } }
```

失败（HTTP 4xx/5xx，body 仍是 JSON）：

```json
{ "ok": false, "error": { "code": "FileNotFound", "message": "cannot open ..." } }
```

错误码与 HTTP 状态：

| ErrorCode | HTTP | 说明 |
|---|---|---|
| `FileNotFound` | 404 | 路径不存在，或 `allowMissing=false` |
| `FileNotOpen` / `InvalidFileId` / `InvalidSearchId` / `InvalidExtractionId` | 404 | 句柄无效或已关闭 |
| `InvalidPattern` | 400 | 正则/布尔表达式不合法 |
| `EncodingError` | 400 | 未知编码 |
| `InvalidArgument` | 400 | 请求参数不合法（如重复/超量分段、对复合快照调用单文件操作） |
| `SearchCancelled` / `ExtractionCancelled` | 409 | 操作已被取消 |
| `InternalError` | 500 | 引擎内部错误 |
| `Unauthorized`（server 层） | 401 | token 缺失/错误 |
| `Forbidden`（server 层） | 403 | 能力不足（如只读客户端改配置） |
| `PayloadTooLarge`（server 层） | 413 | 超出请求/行数上限 |
| `TooManyRequests`（server 层） | 429 | 背压/限流 |

### 1.2 SSE 事件流

```
GET /api/events?clientId=c1
Accept: text/event-stream
Authorization: Bearer <token>        # 或 ?token=...（EventSource 不能设头）
```

服务端格式（`event:` 与 `data.event` 冗余，方便 `EventSource` 按事件名分发）：

```
id: 42
event: search.progress
data: {"event":"search.progress","seq":42,"originClientId":"c1","payload":{"searchId":7,"matched":10,"ratio":0.2}}

```

- 建立连接后第一条固定是 `client.hello`（见 §四），其中 `clientId` 是服务端认可的身份；
  客户端必须采纳它（也采纳每个响应头里的 `X-Klogg-Client-Id`），否则服务端替换未知 id 后
  客户端会每请求新建一个匿名客户端。`serverBootId` 标识服务端进程：它变化意味着此前所有
  fileId / searchId 都已失效（即使编号碰巧相同），客户端应重载并从保存的会话恢复窗口
  （标签页、搜索与滚动位置；重载时地址栏里的 `file` 若在会话中，按会话恢复而不是裸开该文件）。
- 每 15 秒发一次心跳注释 `: ping`。
- 断线重连：浏览器 `EventSource` 自动带 `Last-Event-ID`。MVP **不重放历史**，
  服务端回一条 `stream.reset`，客户端重新拉取全量状态（文件列表、搜索列表、marks）——
  `reason: "overflow"` 表示队列溢出、事件被丢弃，同样按重连处理：重新拉取状态、搜索进度，
  跳过的进度不会补发。
- 单客户端事件队列上限 1024 条；溢出时丢弃并追加 `stream.reset`。
- **SSE 断开只解除订阅**：客户端名下的文件引用与搜索保留，重连（查询串带同一 `clientId`）
  继续使用同一个客户端；资源由显式 `session.disconnect`、空闲回收（见 §七）或服务端关闭释放。
  旧版本的“断开即关闭文件”会让一次网络抖动把整个标签页废掉。

### 1.3 认证、CORS 与传输策略

- 默认只监听 `127.0.0.1`；非回环地址必须提供 `--token`。
- `Authorization: Bearer <token>`；SSE 例外允许 `?token=`。
- CORS：默认只允许 `http://localhost:*` / `http://127.0.0.1:*`；`--cors` 放开为 `*`。
  允许头 `Content-Type, Authorization, X-Klogg-Client-Id`，暴露 `X-Klogg-Client-Id`。
- 静态资源禁止路径穿越（`..`、绝对路径、符号链接越界）。
- **API 只接受网页之外或本机同源的调用**（防御用户访问过的页面驱动本机接口）：
  - `Content-Type` 必须是 `application/json`（否则 415）。跨站“简单请求”只能发
    `text/plain` / `x-www-form-urlencoded` / `multipart/form-data`，它们会触发预检
    或在这里被拒绝；`curl -d` 必须显式加 `-H 'Content-Type: application/json'`。
  - 带 `Origin` 且不是本机回环来源的请求直接 403（不只是省略 CORS 头）。
  - 回环部署校验 `Host` 必须是 `127.0.0.1` / `localhost` / `[::1]` 且端口匹配，
    否则 403：DNS rebinding 会用攻击者的域名解析到 127.0.0.1。
  - 所有响应带 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、
    `Referrer-Policy: no-referrer`，以及 `Content-Security-Policy`：
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'`。
  - Electron 壳通过 preload 把 token 交给页面（`window.kloggDesktop.readToken()`），
    本地窗口 URL 不带 token；浏览器/远端客户端仍用 `?token=`（EventSource 不能设请求头）。

## 二、客户端与会话

### `POST /api/session.connect`

```json
{ "name": "web", "role": "human" }
```

```json
{ "ok": true, "value": {
  "clientId": "c1",
  "apiVersion": "1.0",
  "serverVersion": "23.1.0",
  "capabilities": ["read","search","mark","view"],
  "role": "human"
} }
```

- `role`: `"human"` | `"ai"`，仅影响默认能力，不做强认证。
- 能力：`read`（文件/行/渲染）、`search`、`mark`、`view`（上报视口）、
  `config`（高亮/过滤器/logtype/options）。AI 默认 **不含** `config`。
- 之后的请求带 `X-Klogg-Client-Id`；SSE 用 `?clientId=c1` 关联。
- 未 connect 的请求由服务端分配匿名 `clientId` 并在响应头
  `X-Klogg-Client-Id` 返回（便于 curl/AI 直接上手）。

### `POST /api/client.list`

```json
{ "ok": true, "value": { "clients": [
  { "clientId": "c1", "name": "web", "role": "human",
    "capabilities": ["read","search","mark","view"], "connected": true,
    "lastActiveMs": 1758900000000 }
] } }
```

### `POST /api/view.update`（协同，P3/P4）

```json
{ "fileId": 1, "firstLine": 120, "lastLine": 160,
  "selection": { "startLine": 130, "endLine": 132 }, "activeSearchId": 7 }
```

服务端广播 `view.changed`（带上 `originClientId`）。UI 内嵌模式下 UI 通过进程内桥
直接调用 hub，不走 HTTP。

### `POST /api/search.list`（协同，P3）

```json
{ "ok": true, "value": { "searches": [
  { "searchId": 7, "ownerClientId": "c1", "fileId": 1, "status": "running",
    "progress": 0.42, "matched": 1200,
    "params": { "pattern": "ERROR", "caseSensitive": false, "isRegex": true,
                "invertMatch": false, "isBoolean": false } }
] } }
```

`search.list` 让 AI 能看到并订阅人正在跑的搜索；拿到 `searchId` 后直接用
`search.progress` / `search.matches` / `search.filteredLines` 读取。取消仍以
**创建者**为准（`ownerClientId`）。

### 2.1 资源归属（cowork 安全边界）

- `file.open` 每成功一次，服务端为该客户端记一次**文件引用**；同一路径的重复 open
  由 Core 的引用计数合并。只有打开过该文件的客户端可以调用
  `file.close` / `file.reload` / `file.interruptLoading` / `file.watch` /
  `file.checkChanges` / `file.setEncoding`，其他客户端返回 **403 Forbidden**。
- `file.openComposite` 按请求数组的顺序打开一个只读复合文档，最多 64 个本地普通文件。
  每个路径都受 `--root` 约束，重复路径在索引前拒绝；任一段打开失败时不留下半个文档。
  它不写临时文件，各段分别索引并保留自己的编码。返回的 `fileId` 共用现有的读取、搜索、
  上下文、标记和渲染入口；全局行号连续，分段起点见 `FileInfo.segments[].firstLine`。
  该句柄的 `file.close` / `file.reloadComposite` / `file.compositeStale` 同样受创建者
  所有权约束。复合文档是打开时的快照：`file.watch`、`file.checkChanges`、
  `file.setEncoding`、`file.reload` 对它不适用（显式返回错误或空操作），也不能用
  `search.extend` 期待源文件追加自动进入快照。
- `file.reloadComposite` 的构建、原子切换和旧快照释放都在 Core/Session 内完成，返回**新的
  `fileId`**；失败时旧文档和旧搜索结果仍可继续查看。客户端必须切换到新 id，旧 id 及其
  `searchId` 立即失效，不需要也不能再对旧 id 调用 `file.close`。尚未变化的段（精确元数据与
  内容指纹相同）复用原索引快照，只重建变化段，避免整份文档重载时的瞬时内存翻倍。
- `FileInfo.segments[].fingerprint` 是打开快照时生成的稳定不透明指纹，包含大小、原始
  modification time（高于毫秒精度）以及首尾各 64 KiB 的内容摘要。`file.compositeStale`
  用同一算法重新读取并比较各段，因此触碰首尾采样区、同大小且恢复 mtime 的覆盖也能识别；
  它是快速一致性指纹而非全文件散列，不触碰采样区的同大小中段修改仍可能漏检。该检查不会重新索引。
  一旦判定过期，`FileInfo.compositeStale` 保持为 `true` 直到显式重载；直接调用
  `search.run` 的客户端无需先轮询，`search.progress` 返回的 `SearchResult.compositeStale`
  会标明结果基于旧快照。UI 轮询发现过期后显示显式“重新载入”，不静默替换快照。
- 搜索直接消费各段在索引时切好的原生 raw block，保留原始 CRLF 字节和段自己的解码器；
  `\r$` 等表达式在单文件与复合文档中结果一致，不走“显示文本 → UTF-8 → 再切行”。
- 搜索的 `search.cancel` / `search.interrupt` / `search.extend` / `search.setVisibility` / `search.setContext` 仅**创建者**
  可调用；读方法（`search.progress` / `matches` / `filtered*`）对所有客户端开放，
  这是 AI 观察人的搜索的基础。
- `search.extend` 只追加扫描 `[原结束行, toLine)`，结果累计到同一 `searchId`；
  pattern/flags 必须与原搜索一致。引擎无法扩展（未完成、模式不同、`toLine` 未前进）
  时返回错误，调用方应回退到 `search.run`。
- SSE 断开时**不释放**该客户端的资源：文件引用与搜索保留，重连带同一 `clientId` 即可继续。
  资源在显式 `session.disconnect`、空闲回收（§七）或服务端关闭时释放。
- 服务端在响应头 `X-Klogg-Client-Id` 返回实际使用的 id；客户端后续请求回传它。
  未知 id 会被替换为服务端新分配的 id，避免伪造他人身份——因此客户端必须采纳响应头
  与 `client.hello` 里的 id，否则每个请求都会新建一个匿名客户端。
- `file.stat` 只读文件系统大小，不触发索引。Web 端在原生 watch 不可用时轮询它，
  发现大小变化后调用 `file.checkChanges`：引擎只做 stat + 增量检查（追加只触发
  `PartialReindex`），完成后以 `file.reindexed` 回报新几何；不要用 `file.reload`
  充当跟随兜底。复合文档的 `file.stat` 返回缓存快照的总大小/总行数，不跟随某个源文件；
  它的变化探测和重载分别走 `file.compositeStale` 与 `file.reloadComposite`。
- `fs.list` 只列目录、不读文件内容；配置 `--root` 时越界返回 403。浏览器原生文件选择框
  只把**客户端文件字节**交给网页，拿不到服务器路径，所以"浏览服务器文件"用 `fs.list`；
  上传本地文件是另一个独立能力（未实现）。

## 三、方法清单

`MVP` = P1 必须；`later` = P2+。

| 方法 | 对应 API | 级别 |
|---|---|---|
| `system.info` | `version()` + server 信息 | MVP |
| `session.disconnect` | 释放客户端资源（传输层实现） | MVP |
| `options.get` / `options.set` | `updateOptions` | later |
| `file.open` | `openFileSync` | MVP |
| `file.openComposite` | `openCompositeSync`（有序只读快照，不写临时文件） | MVP |
| `file.openUrl` | server HTTP 下载后 `openFileSync`（当前仅 http） | MVP |
| `file.close` | `closeFile` | MVP |
| `file.info` | `fileInfo` | MVP |
| `file.stat` | server filesystem stat（watch 兜底） | MVP |
| `fs.list` | server 目录浏览（打开文件对话框） | MVP |
| `file.list` | `openFiles` | MVP |
| `file.reload` | `reloadFile` | MVP |
| `file.reloadComposite` | Core 重建变化段、复用未变段并原子替换快照，返回新 `fileId` | MVP |
| `file.compositeStale` | `compositeIsStale`（校验精确元数据与首尾摘要，不触发索引） | MVP |
| `file.interruptLoading` | `interruptLoading` | MVP |
| `file.watch` | `watchFile` | MVP |
| `file.checkChanges` | `checkFileChanges`（廉价变更探测，不等待重索引） | MVP |
| `file.setEncoding` | `setEncoding` | MVP |
| `file.supportedEncodings` | `supportedEncodings` | MVP |
| `lines.get` | `getLines` | MVP |
| `lines.getBatch` | `getLinesBatch` | MVP |
| `render.viewport` | `renderViewport` | MVP |
| `render.lines` | `renderLines`（任意源行集合，供过滤视图与批量渲染） | MVP |
| `render.filteredLines` | `renderFilteredLines`（投影窗口，服务端做行号映射） | MVP |
| `search.validatePattern` | `validatePattern` | MVP |
| `search.run` | `runSearch` | MVP |
| `search.extend` | `extendSearch`（只扫新增行，见下） | MVP |
| `search.runBoolean` | `runBooleanSearch` | MVP |
| `search.progress` | `searchProgress` | MVP |
| `search.matches` | `searchMatches` | MVP |
| `search.matchIndex` | `searchMatchIndex` | MVP |
| `search.filteredLines` | `getFilteredLines` | MVP |
| `search.filteredLineNumbers` | `filteredLineNumbers` | MVP |
| `search.filteredSamples` | `filteredSamples`（密度条采样，一条请求） | MVP |
| `search.setVisibility` | `setSearchVisibility` | MVP |
| `search.filteredLineCount` | `getFilteredLineCount` | MVP |
| `search.filteredLineIndex` | `filteredLineIndex` | MVP |
| `search.filteredLineIndexAtOrBefore` | `filteredLineIndexAtOrBefore` | MVP |
| `search.filteredMaxLineLength` | `filteredMaxLineLength` | MVP |
| `search.cancel` | `cancelSearch` | MVP |
| `search.interrupt` | `interruptSearch` | MVP |
| `marks.list` | `listMarks` | MVP |
| `marks.add` / `marks.remove` | `addMarks` / `removeMarks` | MVP |
| `marks.after` / `marks.before` | `markAfter` / `markBefore` | MVP |
| `flags.get` | `lineFlags` | MVP |
| `flags.getBatch` | `lineFlagsBatch` | MVP |
| `highlighters.set` | `setHighlighters` | MVP |
| `quickHighlighters.set` | `setQuickHighlighters` | MVP |
| `logtypes.list` / `logtypes.replace` | `listLogTypeConfigs` / `replaceLogTypeConfigs` | later |
| `events.extract` | `extractEvents` | later |
| `events.progress` | `extractionProgress` | later |
| `events.list` | `extractedEvents` | later |
| `events.cancel` | `cancelExtraction` | later |
| `events.sliceRanges` | `sliceRanges` | later |
| `events.setCategoryFilter` | `setEventCategoryFilter` | later |
| `events.export` | `exportEvents` | later |
| `events.generatePattern` | `generateEventPattern` | later |
| `session.save` / `session.restore` | `saveSession` / `restoreSession` | later |
| `client.list` | server `ClientRegistry` | MVP |
| `recorder.config` / `recorder.commands.set` / `recorder.binding.set` | server recorder config | MVP |
| `recorder.start` / `recorder.stop` / `recorder.status` | server recorder manager | MVP |
| `search.list` | server `SearchRegistry` | later |
| `view.update` | server `ViewHub` | later |

## 四、事件

统一信封（`data:` 的内容）：

```json
{ "event": "search.progress", "seq": 42, "originClientId": "c1", "payload": { } }
```

`seq` 每个连接内单调递增（从 0 开始）；P1 的核心事件 `originClientId` 统一为
`"server"`，P4 再加入请求来源标注。

| 事件 | payload |
|---|---|
| `client.hello` | `{clientId, apiVersion, serverVersion, serverBootId, capabilities, role}` |
| `client.joined` / `client.left` | `{clientId, name, role}` |
| `stream.reset` | `{reason: "overflow"|"reconnect"}` |
| `file.indexed` | `{fileId, totalLines, encoding}` |
| `file.changed` | `{fileId, reason: "modified"|"truncated"}` |
| `file.reindexed` | `{fileId, totalLines, sizeBytes, lastModifiedMs}` |
| `file.indexing_failed` | `{fileId, reason: "interrupted"|"no memory"}` |
| `indexing.progress` | `{fileId, progress}`，**0–100** |
| `download.progress` | `{fileId, bytesReceived, totalBytes, progress}` |
| `search.progress` | `{searchId, matched, ratio}`，ratio 0–1 |
| `search.completed` | `{searchId, totalMatches, durationMs}` |
| `event.extraction.progress` | `{fileId, extractionId, progress, eventsFound}`，progress 0–1 |
| `event.extraction.completed` | `{fileId, extractionId, eventCount, durationMs}` |
| `marks.changed` | `{fileId}` |
| `engine.error` | `{fileId, kind: "tooLongLines"|"exception", message}` |
| `view.changed` | `{clientId, fileId, firstLine, lastLine, selection?, activeSearchId?}` |

注意两个单位：`indexing.progress` 是 0–100，其余 progress/ratio 是 0–1。

P1 实际发出：核心事件 + `client.hello` + `stream.reset`。`client.joined/left` 属于 P3，
`view.changed` 属于 P4；客户端应容忍未实现的事件类型。

## 五、数据结构（JSON）

### FileInfo

```json
{ "fileId": 1, "path": "C:/logs/app.log", "sizeBytes": 123456,
  "totalLines": 12000, "maxLineLength": 2048,
  "encoding": { "name": "UTF-8", "confidence": 0.98 },
  "lastModifiedMs": 1758900000000, "indexed": true,
  "composite": false, "compositeStale": false, "segments": [] }
```

普通文件始终有 `"composite": false` 与空 `segments`。复合文档的 `path` 兼容地保留第一段
的路径、`encoding.name` 为 `"Mixed"`，真实来源在有序的 `segments` 中：

```json
{ "fileId": 7, "path": "C:/logs/app.log.2", "sizeBytes": 260,
  "totalLines": 5, "maxLineLength": 42,
  "encoding": { "name": "Mixed", "confidence": 0.0 },
  "lastModifiedMs": 1758900000000, "indexed": true, "composite": true, "compositeStale": false,
  "segments": [
    { "path": "C:/logs/app.log.2", "sizeBytes": 120, "firstLine": 0, "totalLines": 2,
      "maxLineLength": 40, "encoding": { "name": "UTF-8", "confidence": 1.0 },
      "lastModifiedMs": 1758890000000, "fingerprint": "v1-78-18d3c2a0f3-9f03b2c1d4e5f607" },
    { "path": "C:/logs/app.log.1", "sizeBytes": 100, "firstLine": 2, "totalLines": 2,
      "maxLineLength": 42, "encoding": { "name": "UTF-16LE", "confidence": 1.0 },
      "lastModifiedMs": 1758895000000, "fingerprint": "v1-64-18d3c2a0f3-a18c5e7712345678" },
    { "path": "C:/logs/app.log", "sizeBytes": 40, "firstLine": 4, "totalLines": 1,
      "maxLineLength": 18, "encoding": { "name": "UTF-8", "confidence": 1.0 },
      "lastModifiedMs": 1758900000000, "fingerprint": "v1-40-18d3c2a0f3-77ee19b3c2d4e5f6" }
  ] }
```

`segments[].firstLine` 与 `totalLines` 都是 0-based 行计数。来源解析：
`globalLine = segment.firstLine + localLine`；不插入任何分隔行，所以总行数恰为各段之和。
上下文行可以跨段；版本 1 每段只使用自动检测的编码，不支持文档级强制编码或自动跟随。
复制/保存只输出日志文本，分段边界和标签由 Web 壳叠加为纯视图装饰。

### LineData / AnsiSegment

`ansi` 参数：`"raw"`（默认，保留转义序列）|`"strip"`|`"segments"`。

```json
{ "num": 42, "text": "raw bytes",
  "segments": [ { "start": 0, "end": 5, "fg": "#ffff0000", "bg": "",
                  "bold": false, "italic": false, "underline": false } ] }
```

`start`/`end` 是行内**字节偏移**，不是 UTF-16 列；渲染请优先用 `render.viewport`。
`fg`/`bg` 为 `"#aarrggbb"`（alpha 在前，空串表示无颜色）；CSS 直接使用时要先去掉 alpha
（`#aarrggbb` → `#rrggbb`）。
`text` 是原始字节；不是合法 UTF-8 时，服务端在 JSON 字符串中用 U+FFFD 替换
（JSON 不能承载任意字节；需要原样的场景后续可加 base64 表示）。

### SearchParams / SearchResult

```json
{ "pattern": "ERROR", "caseSensitive": false, "isRegex": true,
  "invertMatch": false, "isBoolean": false,
  "fromLine": 0, "toLine": 10000, "maxResults": 5000,
  "contextBefore": 1, "contextAfter": 2 }
```

`fromLine`/`toLine`/`maxResults` 可省略（= 不限制）。
`contextBefore`/`contextAfter` 是围绕真实匹配的上下文行数，范围 0–1000，默认 0。
上下文只进入过滤投影，不计入 `totalMatches`/`search.matches`，不带 `LineFlagMatch`，
不改变匹配行号导航；它只围绕实际匹配生成，且仅在 Matches 可见时显示。上下文不计入
搜索结果缓存 key，可用 `search.setContext` 原地调整，不需要重新扫描或换 `searchId`。

```json
{ "searchId": 7, "totalMatches": 1200, "processedLines": 50000, "progress": 0.42,
  "compositeStale": false }
```

`compositeStale` 只在搜索基于已标记过期的复合快照时为 `true`；单文件搜索恒为 `false`。

### render.viewport

请求：

```json
{
  "fileId": 1,
  "searchId": 7,
  "firstLine": 120,
  "visibleLines": 40,
  "options": {
    "wrapColumns": 0,
    "firstColumn": 0,
    "visibleColumns": 200,
    "searchStartIndex": 0,
    "searchEndIndex": 12000,
    "firstDisplayLineNumber": 121,
    "ansiProcessing": "none",
    "palette": {
      "text": "#ffcdd6f4", "base": "#ff1e1e2e",
      "dimmedText": "#ff6c7086",
      "selectionText": "#ff1e1e2e", "selectionBack": "#ff89b4fa"
    },
    "selectionPortions": [ { "lineIndex": 3, "startColumn": 2, "length": 10, "wholeLine": false } ],
    "patternHighlight": { "pattern": "ERROR", "caseSensitive": false, "useRegex": true,
                          "variateColors": false,
                          "foreColor": "#ffffffff", "backColor": "#ffff0000" },
    "quickFind": { "pattern": "timeout", "caseSensitive": true, "regex": false,
                   "backColor": "#ffffff00" },
    "quickHighlighterWords": [ ["alpha"], [] ]
  }
}
```

响应：

```json
{ "ok": true, "value": { "lines": [
  {
    "text": "display text (tabs expanded, ANSI stripped)",
    "parts": [ { "line": 0, "start": 0, "length": 80 } ],
    "chunks": [ { "start": 0, "length": 5, "foreColor": "#ffff0000", "backColor": "",
                  "startsRow": false } ],
    "lineNumber": 120, "displayLineNumber": 121, "flags": 2,
    "foreColor": "#ffcdd6f4", "backColor": "#ff1e1e2e"
  }
] } }
```

- `parts[].line` 是**折行段序号**（0 基），不是文件行号。
- `chunks[].startsRow=true` 表示该 chunk 画在新的一行（先换行再画）。
- `flags` 位：`1` = mark，`2` = match，`4` = event（`LineFlag`）。
- `text` 的列空间是 **UTF-16 code unit**（与 Qt/JS 字符串一致），不是显示宽度；
  CJK 在 API 里算 1 列，在终端/网格渲染器里占 2 cell。**Web 端必须做
  cell ↔ UTF-16 换算**（折行、横向窗口、选中映射都受影响）。
- 推荐 Web 端请求 `wrapColumns=0`，用 `visibleColumns` 取回整行或列窗口，然后在
  前端按显示 cell 折行（xterm 没有水平滚动）。`visibleColumns=0` **不是无限**，
  core 会按 1 列处理；传 `FileInfo.maxLineLength` 或明确的窗口宽度。
- 空文件/越界行返回空 `text`、`parts` 至少一项。

### HighlightRule / QuickHighlighterDef

同 `api_state.h`：

```json
{ "name": "", "pattern": "ERROR", "useRegex": true, "caseSensitive": true,
  "color": "#ffff0000", "backColor": "", "useThemeBack": true,
  "onlyMatch": false, "variateColors": false, "colorVariance": 15, "enabled": true }
```

```json
{ "name": "red", "color": "#ffff0000", "backColor": "#00000000", "useInCycle": true }
```

### LogTypeConfig / Extraction

字段与 `api_events.h` 一一对应（`ParsingRule` / `EventRule` / `LogTypeConfig` /
`ExtractionParams` / `ExtractionProgress` / `ExtractedEvent` / `SliceRange` /
`EventExportResult`），枚举：`eventType: "instance"|"slice"`、
`sliceType: "none"|"begin"|"end"`、`durationUnit: "ns"|"us"|"ms"|"s"`、
`exportFormat: "json"|"binaryProto"`。

### EngineOptions

```json
{ "keepFileClosed": true, "defaultEncodingMib": -1,
  "useCompressedIndex": true, "fastModificationDetection": false,
  "indexReadBufferSizeMb": 16, "useSearchResultsCache": true,
  "searchResultsCacheLines": 1000000, "useParallelSearch": true,
  "searchThreadPoolSize": 0, "searchReadBufferSizeLines": 10000,
  "regexpEngine": "hyperscan", "ansiProcessing": "none" }
```

## 六、方法请求/响应速查

| 方法 | 请求 | 响应 `value` |
|---|---|---|
| `system.info` | `{}` | `{apiVersion, serverVersion, capabilities, protocol}` |
| `session.connect` | `{name?, role?}` | `{clientId, apiVersion, serverVersion, capabilities, role}` |
| `session.disconnect` | `{}`（用请求头里的客户端 id） | `{}`：释放该客户端的文件引用与搜索并注销 |
| `file.open` | `{path, encoding?, allowMissing?}` | `FileInfo` |
| `file.openComposite` | `{paths: string[]}`（有序，1–64 个） | `FileInfo`（`composite: true`, `segments[]`） |
| `file.openUrl` | `{url}` | `FileInfo`（下载到服务器临时目录：`--temp-dir` 或 `files/temp_directory`，默认系统临时目录；当前仅支持 http://） |
| `file.close` | `{fileId}` | `{}` |
| `file.info` | `{fileId}` | `FileInfo` |
| `file.stat` | `{fileId}` | `{fileId, sizeBytes, totalLines, lastModifiedMs}` |
| `file.compositeStale` | `{fileId}` | `{stale: boolean}` |
| `fs.list` | `{path?}` | `{path, parent, roots, entries, truncated}` |
| `file.list` | `{}` | `{files: FileInfo[]}` |
| `file.reload` | `{fileId}` | `FileInfo` |
| `file.reloadComposite` | `{fileId}` | `FileInfo`（新 `fileId`；成功后才释放旧 id；UI 无需再 close 旧 id） |
| `file.interruptLoading` | `{fileId}` | `{}` |
| `file.watch` | `{fileId, enabled}` | `{}` |
| `file.checkChanges` | `{fileId}` | `{}` |
| `file.setEncoding` | `{fileId, encoding}` | `{}` |
| `file.supportedEncodings` | `{}` | `{encodings: string[]}` |
| `lines.get` | `{fileId, from, count, ansi?}` | `{lines: LineData[]}` |
| `lines.getBatch` | `{fileId, lines: number[], ansi?}` | `{lines: LineData[]}` |
| `render.viewport` | `{fileId, searchId?, firstLine, visibleLines, options}` | `{lines: ViewportLine[]}` |
| `render.lines` | `{fileId, searchId?, lines: number[], options}` | `{lines: ViewportLine[], truncated?}`：任意源行集合，同一套组合 |
| `render.filteredLines` | `{searchId, fromIndex, count, options}` | `{lines: ViewportLine[]}`：投影窗口，服务端完成行号映射 |
| `search.validatePattern` | `{pattern, isRegex?}` | `{valid, error, isPlainText}` |
| `search.run` | `{fileId, params}` | `{searchId}` |
| `search.extend` | `{searchId, toLine}`（toLine 为独占结束行） | `{}` |
| `search.runBoolean` | `{fileId, expression}` | `{searchId}` |
| `search.progress` | `{searchId}` | `SearchResult` |
| `search.matches` | `{searchId, from, count}` | `{matches: number[]}`（纯匹配行；marks/events 可见性不影响下标） |
| `search.matchIndex` | `{searchId, line}` | `{index: number\|null}` |
| `search.filteredLines` | `{searchId, fromIndex, count, ansi?}` | `{lines: LineData[]}` |
| `search.filteredLineNumbers` | `{searchId, fromIndex, count}` | `{lines: number[]}` |
| `search.filteredSamples` | `{searchId, indices: number[]}` | `{samples: [{index, line, flags}]}`：越界下标跳过 |
| `search.setVisibility` | `{searchId, matches, marks, events}` | `{lineCount}` |
| `search.setContext` | `{searchId, before, after}`（0–1000） | `{lineCount}`：只重算过滤投影，不重新搜索 |
| `search.filteredLineCount` | `{searchId}` | `{lineCount}` |
| `search.filteredLineIndex` | `{searchId, line}` | `{index: number\|null}` |
| `search.filteredLineIndexAtOrBefore` | `{searchId, line}` | `{index: number\|null}` |
| `search.filteredMaxLineLength` | `{searchId}` | `{maxLineLength}` |
| `search.cancel` / `search.interrupt` | `{searchId}` | `{}` |
| `marks.list` | `{fileId}` | `{marks: number[]}` |
| `marks.add` / `marks.remove` | `{fileId, lines: number[]}` | `{}` |
| `marks.after` / `marks.before` | `{fileId, line}` | `{line: number\|null}` |
| `flags.get` | `{fileId, searchId?, from, count}` | `{flags: number[]}` |
| `flags.getBatch` | `{fileId, searchId?, lines}` | `{flags: number[]}` |
| `highlighters.set` | `{rules: HighlightRule[]}` | `{}` |
| `quickHighlighters.set` | `{defs: QuickHighlighterDef[]}` | `{}` |
| `logtypes.list` | `{}` | `{configs: LogTypeConfig[]}` |
| `logtypes.replace` | `{configs: LogTypeConfig[]}` | `{}` |
| `events.extract` | `{fileId, params}` | `{extractionId}` |
| `events.progress` | `{extractionId}` | `ExtractionProgress` |
| `events.list` | `{extractionId, from, count}` | `{events: ExtractedEvent[]}` |
| `events.cancel` | `{extractionId}` | `{}` |
| `events.sliceRanges` | `{extractionId}` | `{ranges: SliceRange[]}` |
| `events.setCategoryFilter` | `{fileId, categories: string[]}` | `{}` |
| `events.export` | `{extractionId, outputPath, format?, categories?}` | `EventExportResult` |
| `events.generatePattern` | `{selectedText}` | `{pattern}` |
| `session.save` | `{}` | `{json}` |
| `session.restore` | `{json}` | `{}` |
| `options.get` | `{}` | `EngineOptions` |
| `options.set` | `{options}` | `{}` |
| `client.list` | `{}` | `{clients: ClientInfo[]}` |
| `recorder.config` | `{}` | `{commands: RecorderCommand[], bindings: RecorderBinding[]}` |
| `recorder.commands.set` | `{commands: RecorderCommand[]}` | `{}` |
| `recorder.binding.set` | `{filePath, commandName}` | `{}` |
| `recorder.start` | `{commandName, filePath}` | `{processId, pid, state}` |
| `recorder.stop` | `{processId}` | `{}` |
| `recorder.status` | `{processId}` | `{processId, state, exitCode, pid, error}` |
| `search.list` | `{}` | `{searches: SearchInfo[]}` |
| `view.update` | `{fileId, firstLine, lastLine, selection?, activeSearchId?}` | `{}` |

## 七、限制与安全

| 项 | 默认 | 配置 |
|---|---|---|
| 监听地址 | `127.0.0.1:8080` | `--port` / `--listen` |
| token | 回环可空，非回环必填 | `--token` / `KLOGG_SERVER_TOKEN` |
| 请求体 | 1 MiB | `--max-body` |
| 单次行数 | 10000 | 服务端 clamp |
| 单次匹配数 | 10000 | 服务端 clamp |
| 复合文档分段数 | 1–64 | 请求校验（Web 合并入口要求至少 2 段） |
| SSE 队列 | 1024 条/客户端 | 溢出 `stream.reset` |
| SSE 并发 | 每个连接占一个 worker，默认池 32 | P4 评估独立线程/回压 |
| 路径白名单 | 无（本地工具） | `--root`（standalone 推荐） |
| 命令执行 | Recorder 默认允许 | 命令定义在 config.toml、文件绑定在 session.toml；`recorder.start` 在当前客户端下执行，停止/断连/服务器关闭时终止进程树 |
| 客户端回收 | 订阅过且 5 分钟无活动 | `ServerOptions::clientIdleTimeoutMs`；从未订阅的 HTTP-only 客户端不回收 |

- 只读客户端（无 `config`）调用 `highlighters.set` / `quickHighlighters.set` /
  `logtypes.replace` / `options.set` 返回 403。
- `session.restore` / `session.save` 需要 `config`，避免 AI 改 UI 的持久化状态。
- `recorder.*` 只允许具备 `recorder` capability 的 human 客户端；命令在本机执行且
  没有沙箱，因此 API 访问（尤其非回环监听）应同时配置 token。浏览器来源已由 §1.3 的
  Origin / Host / Content-Type 校验挡住，token 仍是唯一的身份凭据。
- 非回环监听且无 token → 拒绝启动。回环部署也建议配置 token：Electron 壳在普通模式下
  同样下发 token。
- 空闲回收只针对“订阅过事件流、随后流断开且长时间无请求”的客户端（关掉的标签页、
  崩溃的浏览器）；HTTP-only 调用方自己负责关闭。页面卸载时应显式调用
  `session.disconnect`（Web UI 在 `pagehide` 时发送 `keepalive` 请求）。

## 八、示例

```bash
# 打开文件
curl -s -X POST http://127.0.0.1:8080/api/file.open \
  -H "Content-Type: application/json" \
  -d '{"path":"C:/logs/app.log"}'

# 按确认的阅读顺序打开复合快照
curl -s -X POST http://127.0.0.1:8080/api/file.openComposite \
  -H "Content-Type: application/json" \
  -d '{"paths":["C:/logs/app.log.2","C:/logs/app.log.1","C:/logs/app.log"]}'

# 跑搜索
curl -s -X POST http://127.0.0.1:8080/api/search.run \
  -H "Content-Type: application/json" -H "X-Klogg-Client-Id: c1" \
  -d '{"fileId":1,"params":{"pattern":"ERROR","isRegex":true}}'

# 订阅事件（AI/终端）
curl -N "http://127.0.0.1:8080/api/events?clientId=c1"

# 拉一帧渲染结果
curl -s -X POST http://127.0.0.1:8080/api/render.viewport \
  -H "Content-Type: application/json" \
  -d '{"fileId":1,"searchId":7,"firstLine":0,"visibleLines":40,
       "options":{"wrapColumns":0,"visibleColumns":200,
         "palette":{"text":"#ffcdd6f4","base":"#ff1e1e2e",
                    "dimmedText":"#ff6c7086","selectionText":"#ff1e1e2e",
                    "selectionBack":"#ff89b4fa"}}}'
```

## 九、未决/后续

- WebSocket：事件信封与 RPC 语义保持不变，只加一个双向端点；届时 `view.update`
  可改走 WS 降低延迟。
- UI userdata（高亮集/过滤器/最近文件/搜索历史）的读写协议：P4 增加
  `userdata.*`（服务端只做透明读写，不解释内容）。
- 协议版本：`apiVersion` 主版本变更才破坏兼容；新增方法/字段为兼容变更。
- TypeScript 类型：`src/web/src/api/types.ts` 手写，CI 用契约测试校验关键字段；
  后续可由本文生成。
- 复合文档的实时跟随、rollover 自动重映射和跨段按时间戳归并属于后续阶段；第一版保持
  打开时快照，过期后只提示并显式重载。
