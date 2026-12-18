# 海克斯大乱斗数据镜像（AramHex 数据）

一个**只做同步与展示**的静态站：定时从 [czgreat/aramhex-data](https://github.com/czgreat/aramhex-data) 拉取已发布的聚合统计（英雄胜率、英雄×海克斯、召唤师技能、三件套、装备推荐/持有），用 GitHub Pages 展示。**不采集原始对局，也不修改上游数据。**

- 数据来源：AramHex（[czgreat/aramhex](https://github.com/czgreat/aramhex)、[czgreat/aramhex-data](https://github.com/czgreat/aramhex-data)）
- 数据许可：[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) —— 可自由使用、转载、改编，**需注明来源，不可商用**
- 本项目代码许可：MIT（见 `LICENSE`），仅适用于本站自己的脚本与页面
- 非官方项目，与 Riot Games、腾讯无关

## 它长什么样

- **英雄榜**：全体 / 娱乐 / 中分 / 前5% 分段切换，胜率、选取率、场次，支持搜索与点列排序
- **英雄详情**：海克斯（含相对英雄胜率差值）、召唤师技能、三件套、装备推荐、装备持有
- **海克斯榜**：按当前分段汇总全部英雄的强化符文出场与胜率，点击查看各英雄明细
- **数据说明**：版本、数据截至、样本量、计入规则、上游列出的局限与许可署名

## 目录结构

```
.
├─ .github/workflows/pages.yml   # 定时同步 + 部署 GitHub Pages
├─ scripts/sync_data.py          # 拉取 upstream latest.json → 校验 → 写入 site/data
├─ client/fetch_data.py          # 你的程序用它拉取 Pages 上的快照（标准库，无依赖）
├─ site/
│  ├─ index.html
│  ├─ styles.css
│  ├─ app.js                     # 纯原生 JS，无构建步骤
│  └─ data/                      # 生成物（.gitignore 忽略），由同步脚本 / Actions 填充
├─ LICENSE
└─ NOTICE.md
```

## 部署到 GitHub Pages

1. 新建一个 GitHub 仓库（public 即可，免费额度够用），把本目录推到 `main`。
2. 仓库 **Settings → Pages → Build and deployment → Source** 选 **GitHub Actions**。
3. 到 **Actions** 页手动运行一次 `Sync AramHex data and deploy GitHub Pages`（或等定时任务）。
4. 之后每 15 分钟自动检查上游 `latest.json`：
   - `seq` 和文件清单没变 → 跳过下载，直接部署缓存快照；
   - 变了 → 逐个下载文件并校验 `size` 与 `sha256`，全部通过才替换 `site/data`，失败保留旧快照。
5. 页面地址：`https://<你的用户名>.github.io/<仓库名>/`。

> 同步节奏：上游一天只更新几次，`cron: '7,22,37,52 * * * *'`（每 15 分钟）足够；想更省可以把 cron 改回每 30 分钟或几小时一次。GitHub Actions 的 `schedule` 在整点前后容易排队延迟，所以错开了整点。公开仓库的 Actions 分钟数不限，Pages 限额为站点 ≤1GB、月流量约 100GB，25MB 左右的数据包完全够用。注意：公开仓库连续 60 天无提交活动时，GitHub 会自动停用定时任务，届时到 Actions 页重新启用即可。

## 本地预览

```bash
python scripts/sync_data.py          # 生成 site/data（约 23MB，从 GitHub raw / jsDelivr 拉取）
python -m http.server -d site 8000   # 打开 http://localhost:8000
```

说明：

- 必须用 HTTP 服务打开，直接双击 `site/index.html` 时浏览器会拦截 `fetch('data/...')`。
- `site/data/` 被 `.gitignore` 忽略，不进仓库；Actions 用 `actions/cache` 保存最近一次校验通过的快照。
- 上游 `latest.json` 里的 `mode` 只接受 `normal`（常规规则）；其他模式（如活动规则）会被跳过并报错，避免把不同口径混在一起。
- 如果本地访问 GitHub raw 不稳，可用 `ARAMHEX_SOURCES` 指定镜像（分号分隔）；jsDelivr 的分支缓存可能滞后，本地测试建议固定到具体提交，例如：
  `ARAMHEX_SOURCES="https://cdn.jsdelivr.net/gh/czgreat/aramhex-data@<commit-sha>" python scripts/sync_data.py`

## 自己的程序如何消费数据

Pages 部署后，你的程序直接请求 `https://<你的用户名>.github.io/<仓库名>/data` 即可，无需 Cookie 或 Token。数据协议：

1. `GET <base>/update-status.json`：只有 `sourceSeq` / `latest` / `checkedAt`，几 KB，适合高频探活。
2. `GET <base>/latest.json`：`seq`、`patch`、`snapshot_at`、`matches`、`window`，以及 `files` 清单；清单里每项含 `size` 和 `sha256`。
3. 本地记住上次的 `seq`；相同就跳过。不同则逐项 `GET <base>/files/<清单里的相对路径>`，校验 `size` 与 `sha256`，全部通过后再整体替换本地缓存。
4. 不要依赖文件时间戳判断更新，GitHub Pages 有几分钟的 CDN 缓存；以 `seq` 和 `sha256` 为准。

仓库里提供了参考实现，只用标准库，可直接命令行调用或 `import` 后使用 `fetch_snapshot()`：

```bash
python client/fetch_data.py \
  --base-url https://<你的用户名>.github.io/<仓库名>/data \
  --out ./snapshot
# 第二次运行：seq 未变，输出 {"changed": false, ...}，不重复下载

# 多源回退：按顺序尝试，第一个完整校验通过的源生效；也支持环境变量 MIRROR_BASE_URLS
python client/fetch_data.py \
  --base-url https://<你的用户名>.github.io/<仓库名>/data \
  --base-url https://<备用源>/data \
  --out ./snapshot
```

`--out` 目录里：`state.json` 记录上次成功的 `seq`；`data/latest.json` 和 `data/files/...` 是本次快照；全部校验通过才原子替换，失败时旧数据保持可用。缓存目录建议加入你自己项目的 `.gitignore`。

注意：`site/data/` 不进源码分支，只存在于 Pages 产物里，所以不要用 `raw.githubusercontent.com/<你>/<仓库>/main/site/data/...` 读取。若需要 raw/jsDelivr 源，需另加一步把快照提交到专门的 `data` 分支（会增加仓库体积）。国内访问 Pages 偶尔不稳，长期运行时建议准备备用源并控制轮询频率（每小时一次或程序启动时一次即可，上游数据一天只更新几次）。

## 数据口径（来自上游，页面“数据说明”也有展示）

- 只含统计结果，不含玩家 ID、昵称、对局编号或原始对局
- 有效对局过滤：240 秒 ≤ 时长 ≤ 4 小时、截止前正常结束、非私人对局、10 名不同真人、无电脑、5 胜 5 负
- 分段：按冻结显示分回溯划分（娱乐 / 中分 / 前5%），不是官方段位
- 少于 3000 场标记 `low_sample`，页面显示“样本少”
- 详细规则以每次同步下来的 `site/data/files/meta.json` 为准

## 许可与署名

- 页面页脚、数据说明页、本 README 均标注了 AramHex 来源与 CC BY-NC 4.0 许可。
- 不要把本站用于广告、付费墙、会员等商业用途；转载数据请保留署名。
- 英雄头像来自 CommunityDragon，装备图标链接来自上游 `item_metadata.json`，版权归 Riot Games / 腾讯相应权利人所有。
