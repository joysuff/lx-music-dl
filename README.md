# lx-music-dl

基于洛雪音乐（lx-music）自定义音源的歌曲搜索与下载工具。

- **多平台搜索**：酷我、酷狗、QQ音乐、网易云、咪咕，一次搜全部
- **按歌手批量下载**：搜一个歌手，列出其全部歌曲，勾选编号后批量下载
- **整张歌单下载**：贴网易云 / 酷狗 / QQ音乐歌单链接，选歌或全量下载
- **可选音质**：Hi-Res / 无损 FLAC / 320K / 128K，取不到时自动降级
- **标签写入**：标题/歌手/专辑默认写进音频文件；歌词和封面内嵌需 `--embed` 显式开启
- **同时备份**：额外的 `.lrc` 歌词文件与封面图片
- **多音源容错**：一个音源或平台失败，自动换另一个音源 / 平台
- **只负责下载**：`fetch` 可批量下载三件套并输出 `manifest.json`，上传交给独立的上传脚本/项目
- **零依赖**：只用 Node 内置模块，不需要 `npm install`

---

## 1. 环境要求

- **Node.js ≥ 18**（需要内置 `fetch`）

  ```bash
  node -v
  ```

  没有的话去 https://nodejs.org 下载 LTS 版本。

- 可选：`ffmpeg`（在 PATH 中）。只有遇到 webp 格式封面时才需要它转成 jpg，没有也能用。

---

## 2. 快速开始

Windows（PowerShell / CMD）：

```powershell
cd lx-music-dl
node bin\lxdl.js artist 周杰伦          # 列歌 → 选编号 → 批量下载
node bin\lxdl.js playlist https://music.163.com/playlist?id=6792103822
node bin\lxdl.js search 周杰伦 发如雪
node bin\lxdl.js dl 周杰伦 发如雪
```

macOS / Linux：

```bash
cd lx-music-dl
node bin/lxdl.js artist 周杰伦
node bin/lxdl.js playlist "https://music.163.com/playlist?id=6792103822"
node bin/lxdl.js search 周杰伦 发如雪
node bin/lxdl.js dl 周杰伦 发如雪
```

可以把命令注册成全局的 `lxdl`（可选）：

```bash
npm link          # 之后直接 lxdl search ...
```

---

## 3. 命令说明

### `search` — 只搜索，不下载

```bash
lxdl search 周杰伦 发如雪 -n 5
lxdl search 周杰伦 -s kw,tx      # 只搜酷我和 QQ 音乐
lxdl search 周杰伦 --json        # 输出 JSON，便于脚本处理
```

### `dl` — 搜索 + 交互选择下载

```bash
lxdl dl 周杰伦 发如雪
```

会列出结果，然后：

1. 输入编号（支持 `1,3` 或 `2-4` 多选，直接回车取消）
2. 选择音质（直接回车选最高）

非交互环境（如脚本里）用 `--pick` 指定编号：

```bash
lxdl dl 周杰伦 发如雪 --pick 1 -q flac
```

### `artist` — 按歌手批量下载

```bash
lxdl artist 周杰伦                        # 列出热门 100 首，输入编号多选
lxdl artist 周杰伦 -n 300                 # 列出 300 首
lxdl artist 周杰伦 --match 情歌           # 只看歌名/专辑含“情歌”的
lxdl artist 陈奕迅 -p 1,3,5-10 -q flac    # 非交互，按编号直接下
lxdl artist 林俊杰 --all -q 320k          # 该歌手全部（交互终端会二次确认）
```

流程：

1. 按歌手名查曲库（默认酷狗，`-s wy` 换网易云）
2. 列出歌名、专辑、时长、可用音质
3. 输入编号：`1,3`、`5-20`、`all`，回车取消
4. 选一次音质（`0` = 每首各取最高可用）
5. 并发批量下载，每首仍是「音频 + 标签写入 + `.lrc`/`.jpg` 备份（歌词/封面内嵌需 `--embed`）」

说明：

- 歌单来源：`kg` 曲库最全（周杰伦 1905 首），`wy` 次之；`kw`/`tx`/`mg` 没有艺人接口，用「按歌手名搜索 + 歌手过滤」近似实现
- 默认过滤伴奏、纯音乐版本，`--keep-all` 可保留
- 当前平台没版权的歌，下载时会自动换平台找同一首

### `playlist` — 下载整张歌单

```bash
lxdl playlist "https://music.163.com/playlist?id=6792103822"
lxdl playlist "https://www.kugou.com/yy/special/single/6409645.html" -q flac
lxdl playlist "https://y.qq.com/n/ryqq/playlist/7360843317"
lxdl playlist kg:6409645 --all -q 320k     # 纯数字 ID 用 kg:/wy:/tx: 指定平台
```

支持的链接：

| 平台 | 链接形式 |
|---|---|
| 网易云 | `music.163.com/playlist?id=数字`、`y.music.163.com/m/playlist?id=数字` |
| 酷狗 | `kugou.com/yy/special/single/数字.html`、`specialid=数字` |
| QQ 音乐 | `y.qq.com/n/ryqq/playlist/数字` |

流程和 `artist` 一样：列出歌单 → 输入编号（`1,3`、`5-20`、`all`）→ 选一次音质 → 并发下载。

说明：

- **网易云公开歌单不需要登录**：先取 `trackIds` 拿到全部歌曲 ID，再每 100 首一批补详情，所以 143 首的歌单也能完整读取
- 「我喜欢的音乐」这类私密歌单需要登录态，读不到时会明确提示
- QQ 音乐歌单接口不返回音质信息，列表里音质显示为空，下载时会自动取该歌最高可用音质
- 歌单里的歌同样享受「取不到就自动换平台」的兜底

### `fetch` — 批量下载并写 manifest（供外部上传器消费）

只负责下载，不包含任何上传逻辑；需要上传时由独立的上传工具读取清单处理。

```bash
lxdl fetch --file songs.txt --output ./downloads --quality 128k --manifest ./manifest.json
```

- `songs.txt` 每行一首，格式 `歌手 歌名`，可带榜单来源前缀 `wy:` / `tx:` / `kg:`（优先使用该平台音源，取不到再换其它平台兜底）。
- 每首下载为带标签的 MP3，并尽力取同平台歌词（`.lrc`）与封面图，放进 `<output>/<YYYY-MM-DD>/`。
- 写出 `manifest.json`：`{date, outputDir, quality, count, songs:[{ok, localPath, fileName, lyricPath, coverPath, source, singer, name, quality}]}`；缺失的歌词/封面记为 `null`，不阻断音频下载。
- `--manifest` 默认写到 `<output>/../manifest-<日期>.json`。

### `get` — 一步到位，下载最匹配的一首

```bash
lxdl get "周杰伦 发如雪" -q flac
lxdl get "陈奕迅 十年" -s kw -q 320k -o D:/Music
lxdl get -f songs.txt -q 320k -o D:/Music -j 3    # 批量
```

`songs.txt` 每行一首，`#` 开头为注释：

```
周杰伦 晴天
陈奕迅 十年
邓紫棋 光年之外
```

### `sources` — 查看音源状态

```bash
lxdl sources
```

输出每个音源支持哪些平台、哪些音质。

### `update` — 更新音源脚本

```bash
lxdl update
```

音源脚本会缓存在 `sources/` 目录，首次运行直接用内置副本，不联网也能启动。

---

## 4. 参数

| 参数 | 说明 |
|---|---|
| `-s, --source <平台>` | 搜索时限定平台：`kw` 酷我 / `kg` 酷狗 / `tx` QQ音乐 / `wy` 网易云 / `mg` 咪咕；`artist` 时为歌手数据来源（默认 `kg`）；`playlist` 时为纯数字 ID 的平台归属 |
| `-q, --quality <音质>` | `flac24bit` / `flac` / `320k` / `128k` / `best`（默认 `best`） |
| `-o, --output <目录>` | 下载目录，默认 `./downloads` |
| `-n, --limit <数量>` | 搜索时每平台条数（默认 10）；`artist` 时列出多少首（默认 100，最大 2000）；`playlist` 时读取上限（默认全部） |
| `-p, --pick <编号>` | `dl`、`artist` 时跳过交互，按编号选择（如 `1,3,5-10`） |
| `--all` | `artist`、`playlist` 时下载列出的全部歌曲 |
| `--match <关键词>` | `artist` 时只保留歌名或专辑包含该词的歌 |
| `--keep-all` | `artist` 时保留伴奏、纯音乐等版本 |
| `--yes` | `--all` 时跳过二次确认 |
| `-f, --file <文件>` | `get` 时从文件读取歌曲列表 |
| `-j, --concurrency <n>` | 批量下载并发数，默认 2 |
| `--no-embed` | 不把歌词/封面写进音频 |
| `--no-assets` | 不额外保存 `.lrc` 和封面图片 |
| `--no-degrade` | 指定音质不可用时直接失败，不降级 |
| `--quality-in-name` | 文件名带上音质，如 `歌手 - 歌名 [无损FLAC].flac` |
| `--json` | 以 JSON 输出结果 |
| `--debug` | 显示音源加载详情与错误堆栈 |
| `--manifest <路径>` | `fetch` 时清单 `manifest.json` 的输出路径（默认 `<下载目录>/../manifest-日期.json`） |

---

## 5. 下载结果说明

每首歌会得到三个文件：

```
downloads/
├── 周杰伦 - 发如雪.flac      # 音频（已内嵌歌词 + 封面）
├── 周杰伦 - 发如雪.lrc       # 歌词备份
└── 周杰伦 - 发如雪.jpg       # 封面备份
```

**标签内嵌支持的格式**

| 容器 | 标题/歌手/专辑 | 歌词 | 封面 |
|---|---|---|---|
| MP3 | ID3v2.3 | `USLT` 帧 | `APIC` 帧 |
| AAC (ADTS) | ID3v2.3 | `USLT` | `APIC` |
| FLAC | Vorbis Comment | `LYRICS` 字段 | `PICTURE` 块 |
| M4A / MP4 | `ilst` | `©lyr` | `covr` |

兼容性：网易云音乐、Foobar2000、AIMP、Poweramp、Apple Music、Windows 资源管理器（查看封面）等均可识别。
少数老播放器不读 M4A 的 `©lyr`，此时旁边的 `.lrc` 文件就是后备。

> 酷我 320K 有时实际返回 AAC、QQ 音乐 320K 返回 M4A，程序按**真实文件头**判断格式，扩展名不会写错。

---

## 6. 配置文件（可选）

在项目根目录或运行目录放一个 `lx-dl.config.json`：

```json
{
  "downloadDir": "D:/Music/lx",
  "qualityPriority": ["flac24bit", "flac", "320k", "128k"],
  "engines": [
    {
      "name": "fish",
      "url": "https://gh-proxy.org/raw.githubusercontent.com/pdone/lx-music-source/main/fish/latest.js",
      "priority": 10,
      "enabled": true
    },
    {
      "name": "flower",
      "url": "https://gh-proxy.org/raw.githubusercontent.com/pdone/lx-music-source/main/flower/latest.js",
      "priority": 20,
      "enabled": true
    }
  ]
}
```

- `engines[].priority` 越小越优先
- `url` 也可以填本地路径，例如 `"E:/code/lx-source/fish.js"`
- 想加自己的音源：再往数组里加一条即可

---

## 7. 在代码里调用

```js
const { createClient } = require('./src')

;(async () => {
  const client = await createClient()

  const { items } = await client.search('周杰伦 发如雪', { limit: 5 })
  const song = items.find(i => i.source === 'kw')

  const res = await client.download(song, {
    quality: 'flac',
    outputDir: './music',
    onProgress: (received, total) => {
      process.stdout.write(`\r${(received / 1048576).toFixed(1)}MB`)
    },
  })
  console.log(res.audioPath, res.lyricProvider, res.size)

  client.close()
})()
```

`res` 里常用字段：`audioPath`、`files.lyric`、`files.picture`、`quality`、`degraded`、`engine`、`lyricProvider`、`embedded`。

---

## 8. 常见问题

**Q：提示「所有音源均初始化失败」？**
音源脚本需要网络（`gh-proxy.org`）。文件已内置于 `sources/`，正常不会触发下载。
若被删除了，可手动把 `fish/latest.js`、`flower/latest.js` 放到 `sources/` 目录，或运行 `lxdl update`。

**Q：某首歌提示「取地址失败 / 改用 xx 平台」？**
音源某些平台依赖第三方中转接口，会不稳定。程序会自动换平台找同一首歌，一般仍能下到。
酷狗的 `kg` 渠道最容易失败，酷我 `kw` 最稳。

**Q：下载下来是 320K，我要的是无损？**
说明该平台这首歌没有无损，或音源取不到。加 `--no-degrade` 可以改成直接报错，而不是降级。
`lxdl sources` 能看每个平台支持的音质。

另外个别歌曲会「标称无损、音源实际返回 320K MP3」。程序按**真实文件头**命名并标注，
输出类似 `MP3（标称无损FLAC）`，文件没有被转码，只是音源给的本身就有损。

**Q：封面没有内嵌？**
少数酷我歌曲本身没有封面数据（专辑信息为空），程序会去酷狗等平台找同款封面；都找不到时就只有音频和歌词。
`--no-embed` 可用于排查是不是写入环节的问题。

**Q：能下 QQ 音乐/网易云会员歌吗？**
只能下音源实际能返回的地址，能否成功取决于音源本身，与是否会员无关。

**Q：`artist` 列出的歌不全？**
默认只列前 100 首，用 `-n 500` 列更多（酷狗最多可列该歌手全部，如周杰伦 1905 首）。
列表来自平台曲库，含 Live、remix 等不同版本；「伴奏」「纯音乐」默认被过滤，`--keep-all` 可保留。
`kw`/`tx`/`mg` 没有艺人曲库接口，只能按歌手名搜索聚合，结果会少一些。

**Q：网易云「我喜欢的音乐」读不到？**
私密歌单需要登录态，本工具不保存账号。把它设为公开、或用公开歌单的分享链接即可；
公开歌单（包括别人分享的）无需登录就能完整读取。

**Q：文件名乱码 / 路径报错？**
文件名已过滤 Windows 非法字符 `\ / : * ? " < > |`。若输出目录不存在会自动创建。

---

## 9. 目录结构

```
lx-music-dl/
├── bin/lxdl.js            CLI 入口
├── src/
│   ├── cli.js             命令实现
│   ├── artist.js          歌手歌曲列表（酷狗/网易 + 搜索聚合）
│   ├── playlist.js        歌单读取（网易云/酷狗/QQ音乐）
│   ├── downloader.js      下载流程（取地址 → 下载 → 歌词/封面 → 内嵌）
│   ├── config.js          配置
│   ├── index.js           编程接口
│   ├── source/            音源运行时（worker 隔离 + 宿主 API 模拟）
│   ├── search/            五个平台的搜索实现
│   ├── lyric/             歌词（含 lrclib 兜底）
│   ├── pic/               封面
│   ├── audio/             容器识别与 ID3 / FLAC / M4A 标签写入
│   └── util/              HTTP、工具、终端渲染
├── sources/               音源脚本缓存（内置 fish / flower）
├── test/smoke.js          离线单元测试
└── downloads/             默认下载目录
```

---

## 10. 免责声明

本工具仅用于技术学习，以及下载**你自己已合法拥有**的内容做格式转换与备份。
音频版权归各唱片公司及平台所有，请勿用于传播或商业用途。
音源脚本来自第三方（`pdone/lx-music-source`），其可用性不由本项目保证。

---

## 11. 许可证

[MIT](./LICENSE) © 2026 joysuff
