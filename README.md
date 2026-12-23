# 主线舱

三个人的私人研发驾驶舱：主线最多三条，支线随便加，做不下去就换，把正在做的事情真正做完。

![主线：三张主线卡片和支线卡片](docs/images/home.png)

- **网页 / 手机 PWA**：同一个地址，电脑上是完整仪表盘，手机上可添加到主屏幕
- **Windows 桌面组件**：只看自己的下一步，折叠或锁定后桌面上只剩一个中性圆形图标
- **服务器**：一个 Node 进程加一个 SQLite 文件，没有第三方运行时依赖

## 截图

> 截图中的项目、灵感、收藏和成员都是虚构示例。重新生成：`npm run build && node tests/readme-shots.ts`

### 思路图：把一个项目的不同实现方法分叉整理

![思路图](docs/images/map.png)

### 主线遇到困难，换成支线

写一句卡在哪里，选一条支线顶上，或者先空着。原因会显示在换下来的卡片上。

![换成支线](docs/images/swap.png)

### 进度、项目详情

| 进度 | 项目详情 |
| --- | --- |
| ![进度](docs/images/progress.png) | ![项目详情](docs/images/detail.png) |

### 灵感墙、知识库

| 灵感墙 | 知识库 |
| --- | --- |
| ![灵感墙](docs/images/ideas.png) | ![知识库](docs/images/notes.png) |

### 手机

![手机：主线、思路图、灵感](docs/images/mobile.png)

### 锁定与桌面组件

锁定后只剩中性的应用标识和数字键盘，不显示任何项目内容。桌面组件只显示与自己相关的下一步。

| 锁定 | Windows 桌面组件 |
| --- | --- |
| ![锁定](docs/images/lock.png) | <img src="docs/images/widget.png" alt="桌面组件" width="320"> |

## 核心规则

| 规则 | 说明 |
| --- | --- |
| 主线 | 同时最多 3 条，首页三张大卡片。满了以后服务器拒绝第四条 |
| 支线 | 不限数量，想到就加 |
| 思路图 | 每个项目一张。点卡片或项目详情的「思路图」，分支记录不同方案，写备注并标记采用、备选或放弃。三人实时同步 |
| 替换 | 主线遇到困难可以换成支线，写一句原因（会显示在卡片上），可以指定一条支线顶上，也可以先空着；支线升为主线时如果已满，要选一条换下并写原因 |
| 进度 | 已勾选里程碑权重 ÷ 全部里程碑权重，向下取整。全部勾选显示「可以收尾」，点「完成」（可以顺手写一句成果）就会让出主线位置 |
| 灵感库 | 便签墙：一句话速记，其他人可以点「想做」，合适的直接变成支线 |
| 知识库 | 看到好帖子就贴链接，附一句为什么值得看，加标签，重复收藏会提醒 |

旧版本的数据会在启动时自动升级。v2 将超过 3 条的主线转为支线，取消周期和规则投票，保留里程碑、留言和灵感。v3 新增 `project_maps`，已有项目首次保存时才创建导图记录。备份校验会统计已保存的导图，旧备份恢复后仍能升级。

### 思路图接口

页面路径为 `/projects/:id/map`。登录并解锁后，`GET /api/projects/:id/map` 返回 `{project_id, version, doc, updated_by, updated_at}`。空图版本为 0，只有一个跟随项目名的根节点。写入时向同一路径发送 `PUT`，携带现有的 CSRF 令牌和 `{version, doc}`。成功后版本加一，记入项目动态并通过 SSE 通知其他页面。版本过期返回 HTTP 409，`error.code` 为 `conflict`，`error.current` 是最新快照。

`doc` 只有 `nodes` 数组，最多 300 个节点，序列化后最多 192 KiB。每个节点须包含且仅包含以下字段。

| 字段 | 约束 |
| --- | --- |
| `id`、`parent` | 唯一编号由 1 到 64 个英文字母、数字、下划线或连字符组成。根的上级是 `null`，其他节点指向已有编号，全部连通且无环 |
| `text`、`note` | 纯文本，标题非空且最多 120 字，备注最多 1000 字 |
| `state`、`collapsed` | `idea` 备选、`chosen` 采用、`dropped` 放弃。折叠状态为布尔值 |

## 目录

```
server/src/     接口与业务规则（app 路由与安全、core 业务、auth 认证、db 数据库、backup 备份、cli 管理命令）
web/src/        网页、手机与桌面组件界面（home 主线、progress 进度、ideas 灵感墙、notes 知识库、project 项目详情与替换流程、map 思路图）
web/public/     PWA 清单、离线页、Service Worker、图标
desktop/        Windows 桌面组件外壳（Electron）
deploy/         安装与更新、恢复、nginx / Caddy 样例、Docker 备选
scripts/        开发、发布包、图标、拉取备份
tests/          服务端、浏览器、桌面组件与部署测试
docs/           部署、使用、测试与排查
```

## 本地运行

需要 Node 24.4 以上。

```bash
npm ci
npm run build
npm run cli -- init          # 创建三个账号，初始密码只显示一次
npm run cli -- seed-demo     # 可选：写入虚构示例
npm start                    # http://127.0.0.1:8787
```

开发时用 `npm run dev`，打开 http://localhost:5173。

## 接下来看

- [部署到 VPS](docs/部署.md)
- [使用说明：手机、桌面组件、PIN](docs/使用.md)
- [测试结果、未验证事项与排查](docs/测试与排查.md)
