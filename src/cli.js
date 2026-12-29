'use strict'

const fs = require('fs')
const path = require('path')
const readline = require('readline')

const { loadConfig } = require('./config')
const { SourceManager } = require('./source/manager')
const { searchAll, platformName, ALL_SOURCES } = require('./search')
const { listArtistSongs } = require('./artist')
const { getPlaylist } = require('./playlist')
const { downloadSong, QUALITY_LABEL, refererFor, findAlternative } = require('./downloader')
const { getLyric } = require('./lyric')
const { getPic } = require('./pic')
const { embedTags } = require('./audio/embed')
const { download } = require('./util/http')
const { colors, printTable, printSongTable, progressBar, QUALITY_NAME } = require('./util/term')
const { safeFileName, sleep } = require('./util/tools')

const VERSION = require('../package.json').version

// 歌曲列表可带榜单来源前缀：`wy:歌手 歌名`（wy/kg/tx/kw/mg），无前缀则不偏好任何平台
const SOURCE_HINT_RE = /^(kw|kg|tx|wy|mg)\s*[:：]\s*(.+)$/i
function parseSourceHint (line) {
  const m = String(line).match(SOURCE_HINT_RE)
  if (!m) return { source: null, keyword: String(line).trim() }
  return { source: m[1].toLowerCase(), keyword: m[2].trim() }
}
/** 偏好平台排最前，其余平台依次兜底 —— 不禁用任何音源 */
function sourceOrder (song) {
  const prefer = song.preferSource || song.source
  if (!prefer) return null
  return [prefer, ...ALL_SOURCES.filter(s => s !== prefer)]
}

/* ------------------------------ 参数解析 ------------------------------ */

const FLAGS_WITH_VALUE = new Set(['quality', 'q', 'source', 's', 'output', 'o', 'limit', 'n', 'pick', 'p', 'file', 'f', 'concurrency', 'j', 'match', 'manifest'])

function parseArgs (argv) {
  const args = { _: [] }
  const alias = { q: 'quality', s: 'source', o: 'output', n: 'limit', p: 'pick', f: 'file', j: 'concurrency', h: 'help', v: 'version' }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') { args._.push(...argv.slice(i + 1)); break }
    if (a.startsWith('--')) {
      const [rawKey, inline] = a.slice(2).split('=')
      const key = alias[rawKey] || rawKey
      if (inline !== undefined) args[key] = inline
      else if (FLAGS_WITH_VALUE.has(rawKey) && argv[i + 1] && !argv[i + 1].startsWith('-')) args[key] = argv[++i]
      else args[key] = true
    } else if (a.startsWith('-') && a.length > 1 && !/^-\d/.test(a)) {
      const rawKey = a.slice(1)
      const key = alias[rawKey] || rawKey
      if (FLAGS_WITH_VALUE.has(rawKey) && argv[i + 1] && !argv[i + 1].startsWith('-')) args[key] = argv[++i]
      else args[key] = true
    } else {
      args._.push(a)
    }
  }
  return args
}

/* ------------------------------ 输出与交互 ------------------------------ */

function log (...a) { console.log(...a) }

/** 去掉内部原始响应，避免 JSON 输出过大 */
function stripRaw (item) {
  const { _raw, ...rest } = item
  return rest
}
function warn (...a) { console.error(...a) }

function errMsg (e) { return colors.red(e.message || String(e)) }

function createRl () {
  return readline.createInterface({ input: process.stdin, output: process.stdout })
}

/** 提问；stdin 关闭（EOF/非交互）时返回空串而不是永久挂起 */
function ask (rl, q) {
  return new Promise(resolve => {
    if (!rl || rl.closed) { resolve(''); return }
    let settled = false
    const onClose = () => {
      if (settled) return
      settled = true
      resolve('')
    }
    rl.once('close', onClose)
    try {
      rl.question(q, answer => {
        if (settled) return
        settled = true
        rl.removeListener('close', onClose)
        resolve(answer)
      })
    } catch {
      settled = true
      rl.removeListener('close', onClose)
      resolve('')
    }
  })
}

function parseIndexes (input, max) {
  const out = new Set()
  for (const part of String(input).split(/[,，\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/)
    if (m) {
      for (let i = Number(m[1]); i <= Number(m[2]); i++) if (i >= 1 && i <= max) out.add(i)
    } else if (/^\d+$/.test(part)) {
      const n = Number(part)
      if (n >= 1 && n <= max) out.add(n)
    }
  }
  return [...out].sort((a, b) => a - b)
}

/** 在加载/查询时显示一个不打扰的转圈提示 */
async function withSpinner (message, fn) {
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
  const tty = process.stdout.isTTY
  let i = 0
  const timer = tty
    ? setInterval(() => process.stdout.write(`\r${colors.gray(frames[i++ % frames.length] + ' ' + message)}`), 90)
    : null
  try {
    return await fn()
  } finally {
    if (timer) clearInterval(timer)
    if (tty) process.stdout.write('\r\x1b[K')
  }
}

/* ------------------------------ 主流程 ------------------------------ */

class Cli {
  constructor (config) {
    this.config = config
    this.manager = new SourceManager(config, { info: m => log(colors.gray(m)), warn: m => warn(colors.yellow(m)) })
    this.rl = null
  }

  async ensureManager (args) {
    if (this.manager.inited) return
    const spinner = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
    let i = 0
    const timer = setInterval(() => {
      if (process.stdout.isTTY) process.stdout.write(`\r${colors.gray(spinner[i++ % spinner.length] + ' 正在加载音源...')}`)
    }, 90)
    try {
      const results = await this.manager.init({ updateSources: args['update-sources'] })
      clearInterval(timer)
      if (process.stdout.isTTY) process.stdout.write('\r\x1b[K')
      if (args.debug) {
        for (const r of results) {
          if (r.ok) log(colors.gray(`  音源 ${r.engine}: ${r.sources.join(', ')}`))
          else log(colors.yellow(`  音源 ${r.engine} 失败: ${r.error}`))
        }
      }
    } catch (e) {
      clearInterval(timer)
      if (process.stdout.isTTY) process.stdout.write('\r\x1b[K')
      throw e
    }
  }

  async cmdSearch (args) {
    const keyword = args._.join(' ').trim()
    if (!keyword) throw new Error('请输入搜索关键词，例如：lxdl search 周杰伦 发如雪')
    await this.ensureManager(args)

    const sources = this.resolveSources(args.source)
    const limit = Number(args.limit) || 10
    const { items, errors } = await searchAll(keyword, { sources, limit })

    if (args.json) {
      log(JSON.stringify({ keyword, items: items.map(stripRaw), errors }, null, 2))
      return
    }
    if (!items.length) {
      warn(colors.yellow('没有找到结果'))
      for (const e of errors) warn(colors.gray(`  ${e.source}: ${e.message}`))
      return
    }
    printTable(items.map((it, i) => ({ ...it, index: i + 1, platform: platformName(it.source) })))
    log(colors.gray(`\n共 ${items.length} 条。使用 ${colors.bold('lxdl dl <关键词>')} 进入选择下载，或 ${colors.bold('lxdl get <关键词> -q flac')} 直接下载。`))
    for (const e of errors) warn(colors.gray(`  ${e.source} 搜索失败: ${e.message}`))
  }

  resolveSources (value) {
    if (!value || value === 'all') return ALL_SOURCES
    const list = String(value).split(/[,，\s]+/).filter(Boolean)
    const valid = list.filter(s => ALL_SOURCES.includes(s))
    if (!valid.length) throw new Error(`无效的平台: ${value}（可选 ${ALL_SOURCES.join('/')}）`)
    return valid
  }

  resolveArtistSource (value) {
    if (!value || value === 'all') return 'kg'
    const first = String(value).split(/[,，\s]+/).filter(Boolean)[0]
    if (!ALL_SOURCES.includes(first)) throw new Error(`无效的平台: ${first}（可选 ${ALL_SOURCES.join('/')}）`)
    return first
  }

  /** readline 可能因为 stdin 暂停/关闭失效，需要交互时重建 */
  ensureRl () {
    if (!this.rl || this.rl.closed) this.rl = createRl()
    return this.rl
  }

  async interactivePick (items, options = {}) {
    this.ensureRl()
    const hint = options.allowAll
      ? '（可多选，如 1,3 或 2-4；all 全选；回车取消）'
      : '（可多选，如 1,3 或 2-4，回车取消）'
    while (true) {
      const ans = (await ask(this.rl, colors.cyan(`\n请输入要下载的编号${hint}：`))).trim()
      if (!ans) return []
      if (options.allowAll && /^(all|\*)$/i.test(ans)) return items.slice()
      const idx = parseIndexes(ans, items.length)
      if (idx.length) return idx.map(i => items[i - 1])
      warn(colors.yellow('编号无效，请重新输入'))
    }
  }

  async confirm (question) {
    this.ensureRl()
    const ans = (await ask(this.rl, colors.yellow(question))).trim().toLowerCase()
    return ans === 'y' || ans === 'yes' || ans === '是'
  }

  /** 批量下载统一选一次音质；返回 null 表示每首各自取最高可用 */
  async pickBatchQuality (source) {
    const available = this.manager.bestQualities(source)
    if (!available.length || !this.rl) return null

    log(colors.gray('\n请选择音质：'))
    log(`  0. 自动 ${colors.green('（每首取最高可用，推荐）')}`)
    available.forEach((q, i) => log(`  ${i + 1}. ${QUALITY_LABEL[q] || q}`))
    this.ensureRl()
    const ans = (await ask(this.rl, colors.cyan(`请输入序号 [0-${available.length}]，回车默认 0：`))).trim()
    const n = Number(ans)
    if (!n || n < 1 || n > available.length) return null
    return available[n - 1]
  }

  async pickQuality (song) {
    const available = this.manager.bestQualities(song.source)
    if (!available.length || !this.rl) return available[0] || '128k'

    log(colors.gray(`\n《${song.name}》可选音质：`))
    available.forEach((q, i) => log(`  ${i + 1}. ${QUALITY_LABEL[q] || q}${i === 0 ? colors.green('（最高）') : ''}`))
    const ans = (await ask(this.rl, colors.cyan(`请选择音质 [1-${available.length}]，回车默认 1：`))).trim()
    const n = Number(ans)
    if (!n || n < 1 || n > available.length) return available[0]
    return available[n - 1]
  }

  async runDownload (song, quality, args, indexLabel) {
    const outputDir = path.resolve(args.output || this.config.downloadDir)
    const showProgress = !args.json && process.stdout.isTTY && !args['no-progress']
    let lastLine = ''

    const onProgress = showProgress
      ? (r, t) => {
          const line = `\r  ${colors.gray(progressBar(r, t))}`
          process.stdout.write(line.padEnd(lastLine.length))
          lastLine = line
        }
      : undefined

    try {
      const res = await downloadSong(song, {
        manager: this.manager,
        quality,
        outputDir,
        embed: !args['no-embed'],
        embedAssets: !!args.embed,
        saveAssets: !args['no-assets'],
        allowDegrade: args['no-degrade'] ? false : true,
        qualityInFileName: !!args['quality-in-name'],
        sources: args.source && args.source !== 'all' ? this.resolveSources(args.source) : null,
        maxPicSize: this.config.maxPicSize,
        onProgress,
        logger: { warn: m => { if (showProgress) process.stdout.write('\r\x1b[K'); warn(colors.yellow(m)) } },
      })
      if (showProgress) process.stdout.write('\r\x1b[K')

      if (args.json) return { ...res, musicInfo: stripRaw(res.musicInfo) }
      const qualityName = QUALITY_LABEL[res.quality] || res.quality
      // 音源标称无损但实际给的有损文件：按真实格式显示，避免误导
      const lossyMismatch = /^flac/.test(res.quality) && res.container !== 'flac'
      const badge = lossyMismatch
        ? colors.yellow(` ${String(res.container).toUpperCase()}（标称${qualityName}）`)
        : res.degraded ? colors.yellow(` (${qualityName} 降级)`) : colors.green(` ${qualityName}`)
      log(`${indexLabel || '  '} ${colors.green('✓')} ${path.basename(res.audioPath)}${badge} ${colors.gray((res.size / 1048576).toFixed(1) + 'MB')}`)
      const detail = []
      detail.push(`歌词:${res.lyricProvider || '无'}`)
      detail.push(`封面:${res.picSize ? Math.round(res.picSize / 1024) + 'KB' : '无'}`)
      detail.push(`内嵌歌词/封面:${res.embeddedAssets ? '是' : '否'}`)
      if (res.files.lyric) detail.push(`备份:${path.basename(res.files.lyric)}`)
      log(`    ${colors.gray(detail.join('  '))}`)
      return res
    } catch (err) {
      if (showProgress) process.stdout.write('\r\x1b[K')
      warn(`${indexLabel || '  '} ${colors.red('✗')} ${song.singer} - ${song.name}: ${errMsg(err)}`)
      return { error: err.message, musicInfo: song }
    }
  }

  async cmdDownload (args) {
    const keyword = args._.join(' ').trim()
    if (!keyword) throw new Error('请输入搜索关键词，例如：lxdl dl 周杰伦 发如雪')
    await this.ensureManager(args)

    const sources = this.resolveSources(args.source)
    const limit = Number(args.limit) || 10
    const { items, errors } = await searchAll(keyword, { sources, limit })
    if (!items.length) {
      warn(colors.yellow('没有找到结果'))
      for (const e of errors) warn(colors.gray(`  ${e.source}: ${e.message}`))
      return
    }
    printTable(items.map((it, i) => ({ ...it, index: i + 1, platform: platformName(it.source) })))

    let selected
    if (args.pick) {
      const idx = parseIndexes(args.pick, items.length)
      selected = idx.map(i => items[i - 1])
      if (!selected.length) throw new Error('--pick 指定的编号无效')
    } else {
      if (!process.stdin.isTTY) {
        throw new Error('当前环境不支持交互选择，请用 --pick <编号> 指定，例如：lxdl dl 发如雪 --pick 1 -q flac')
      }
      this.ensureRl()
      selected = await this.interactivePick(items)
    }
    if (!selected.length) { log(colors.gray('已取消')); return }

    const results = []
    for (const song of selected) {
      log(`\n${colors.bold(`${song.singer} - ${song.name}`)} ${colors.gray('[' + platformName(song.source) + ']')}`)
      let quality = args.quality
      if (!quality || quality === 'best') quality = this.manager.bestQualities(song.source)[0]
      if (!quality) quality = '128k'
      if (!args.quality && this.rl && !args.pick) quality = await this.pickQuality(song)
      results.push(await this.runDownload(song, quality, args))
    }
    if (args.json) log(JSON.stringify(results, null, 2))
    this.summary(results)
  }

  /** 非交互：搜索 + 直接下载最匹配的一条 */
  async cmdGet (args) {
    const keyword = args._.join(' ').trim()
    const keywords = []
    if (args.file) {
      const listFile = path.resolve(args.file)
      if (!fs.existsSync(listFile)) throw new Error(`歌曲列表文件不存在: ${listFile}`)
      const lines = fs.readFileSync(listFile, 'utf8').split('\n')
      for (const line of lines) {
        const k = line.trim()
        if (k && !k.startsWith('#')) keywords.push(k)
      }
    }
    if (keyword) keywords.unshift(keyword)
    if (!keywords.length) throw new Error('请输入关键词或使用 --file 指定歌曲列表')

    await this.ensureManager(args)
    const sources = this.resolveSources(args.source)
    const results = []
    const concurrency = Math.max(1, Math.min(Number(args.concurrency) || 2, 5))

    const queue = [...keywords]
    const work = async () => {
      while (queue.length) {
        const { source: prefer, keyword: kw } = parseSourceHint(queue.shift())
        const song = await this.findBestMatch(kw, sources, prefer)
        if (!song) { warn(`${colors.red('✗')} 未找到: ${kw}`); results.push({ error: 'not found', keyword: kw }); continue }
        if (prefer) song.preferSource = prefer
        if (!args.json) log(`\n${colors.bold(`${song.singer} - ${song.name}`)} ${colors.gray('[' + platformName(song.source) + ']')}`)
        let quality = args.quality
        if (!quality || quality === 'best') quality = this.manager.bestQualities(song.source)[0] || '128k'
        results.push(await this.runDownload(song, quality, args))
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, keywords.length) }, work))

    if (args.json) log(JSON.stringify(results, null, 2))
    this.summary(results)
  }

  /**
   * 选歌 → 选音质 → 并发下载，artist / playlist 共用。
   * @param {object[]} list 已带 source 的歌曲列表
   * @param {object} args CLI 参数
   * @param {object} options { platform }
   */
  async batchDownload (list, args, options = {}) {
    const platform = options.platform || (list[0] && list[0].source)

    let selected
    if (args.all) {
      selected = list
      if (process.stdin.isTTY && !args.yes) {
        const ok = await this.confirm(`\n即将下载全部 ${selected.length} 首，确认继续？(y/N) `)
        if (!ok) { log(colors.gray('已取消')); return [] }
      }
    } else if (args.pick) {
      const idx = parseIndexes(args.pick, list.length)
      selected = idx.map(i => list[i - 1])
      if (!selected.length) throw new Error(`--pick 指定的编号无效（范围 1-${list.length}）`)
    } else {
      if (!process.stdin.isTTY) {
        throw new Error('当前环境不支持交互选择，请用 --pick <编号> 或 --all')
      }
      selected = await this.interactivePick(list, { allowAll: true })
      if (!selected.length) { log(colors.gray('已取消')); return [] }
    }

    await this.ensureManager(args)

    let quality = args.quality && args.quality !== 'best' ? args.quality : null
    if (!quality && !args.json && process.stdin.isTTY) {
      quality = await this.pickBatchQuality(platform)
    }

    const outputDir = path.resolve(args.output || this.config.downloadDir)
    const concurrency = Math.max(1, Math.min(Number(args.concurrency) || 2, 6))
    log(colors.gray(`\n开始下载 ${selected.length} 首 → ${outputDir}（并发 ${concurrency}）`))

    const dlArgs = { ...args, 'no-progress': concurrency > 1 }
    const results = new Array(selected.length)
    let cursor = 0

    const work = async () => {
      while (cursor < selected.length) {
        const i = cursor++
        const song = selected[i]
        const q = quality || this.manager.bestQualities(song.source)[0] || '128k'
        if (!args.json && concurrency === 1) {
          log(`\n${colors.bold(`${song.singer} - ${song.name}`)}`)
        }
        const label = concurrency > 1 ? colors.gray(`[${i + 1}/${selected.length}]`) : undefined
        results[i] = await this.runDownload(song, q, dlArgs, label)
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, selected.length) }, work))

    const done = results.filter(Boolean)
    if (args.json) log(JSON.stringify(done, null, 2))
    this.summary(done)
    return done
  }

  /** 读取歌单并批量下载（网易云 / 酷狗 / QQ音乐） */
  async cmdPlaylist (args) {
    const input = args._.join(' ').trim()
    if (!input) throw new Error('请输入歌单链接或 ID，例如：lxdl playlist https://music.163.com/playlist?id=6792103822')

    const limit = Number(args.limit) || 0
    const data = await withSpinner('正在读取歌单...', () =>
      getPlaylist(input, { limit, platform: args.source })
    )

    if (args.json && !args.pick && !args.all) {
      log(JSON.stringify({
        platform: data.platform,
        id: data.id,
        name: data.name,
        cover: data.cover,
        total: data.total,
        items: data.songs.map(stripRaw),
      }, null, 2))
      return
    }

    log(`\n${colors.bold(data.name)} ${colors.gray(`[${data.platformName}] 共 ${data.total} 首，读取 ${data.songs.length} 首`)}`)
    printSongTable(data.songs.map((it, i) => ({ ...it, index: i + 1 })))
    if (data.total > data.songs.length) {
      log(colors.gray(`\n只读取了前 ${data.songs.length} 首，用 -n ${data.total} 可读全部。`))
    }
    if (data.platform === 'tx') {
      log(colors.gray('  QQ 音乐歌单不返回音质信息，下载时会自动取该歌的最高可用音质。'))
    }

    return this.batchDownload(data.songs, args, { platform: data.platform })
  }

  /** 按歌手列出全部歌曲，多选后批量下载 */
  async cmdArtist (args) {
    const name = args._.join(' ').trim()
    if (!name) throw new Error('请输入歌手名，例如：lxdl artist 周杰伦')

    const source = this.resolveArtistSource(args.source)
    const limit = Math.max(1, Math.min(Number(args.limit) || 100, 2000))

    const { artist, list, total } = await withSpinner(
      `正在获取「${name}」的歌曲列表...`,
      () => listArtistSongs(name, {
        source,
        limit,
        keepAll: !!args['keep-all'],
        match: args.match,
      })
    )
    for (const it of list) if (!it.singer) it.singer = artist.name

    if (!list.length) {
      if (args.json) {
        log(JSON.stringify({ artist, total, items: [] }, null, 2))
        return
      }
      if (args.match) {
        warn(colors.yellow(`「${artist.name}」的前 ${limit} 首里没有匹配「${args.match}」的歌`))
        warn(colors.gray(`  试试扩大范围：-n ${Math.min((artist.total || limit * 2), 500)}`))
      } else {
        warn(colors.yellow(`没有找到「${name}」的歌曲`))
      }
      return
    }

    if (args.json && !args.pick && !args.all) {
      log(JSON.stringify({ artist, total, items: list.map(stripRaw) }, null, 2))
      return
    }

    log(`\n${colors.bold(artist.name)} ${colors.gray(`[${platformName(artist.source)}] 共 ${total} 首，列出 ${list.length} 首`)}`)
    printSongTable(list.map((it, i) => ({ ...it, index: i + 1 })))
    if (total > list.length) {
      log(colors.gray(`\n只列出了前 ${list.length} 首，要看更多用 -n ${Math.min(total, 500)}。`))
    }

    return this.batchDownload(list, args, { platform: artist.source })
  }

  /**
   * 纯下载一首到 outDir：优先用榜单来源平台音源（order），取不到换平台；
   * 只接受 MP3，下载后写标题/歌手/专辑标签。下载三件套（音频+歌词+封面）并返回本地路径。
   * 返回 { ok, err, localPath, fileName, source, singer, name, quality }。
   */
  async _downloadOne (song, quality, outDir, order = null) {
    const song0 = song
    let song2 = song
    const triedSources = new Set()
    let urlInfo = null
    let lastErr = null
    while (!urlInfo) {
      triedSources.add(song2.source)
      try {
        urlInfo = await this.manager.getMusicUrl(song2, quality, { allowDegrade: false })
        const urlLower = urlInfo.url.split('?')[0].toLowerCase()
        if (!/\.mp3($|\?)/.test(urlInfo.url) && !/\.mp3/.test(urlLower)) {
          urlInfo = null
          const alt = await findAlternative(song2, triedSources, order).catch(() => null)
          if (!alt) break
          log(colors.yellow(`  ! ${song0.singer} - ${song0.name} 在 ${song2.source} 不是 MP3，改用 ${alt.source}`))
          song2 = alt
          continue
        }
      } catch (err) {
        lastErr = err
        const alt = await findAlternative(song2, triedSources, order).catch(() => null)
        if (!alt) break
        log(colors.yellow(`  ! ${song0.singer} - ${song0.name} 在 ${song2.source} 取不到 ${quality}，改用 ${alt.source}`))
        song2 = alt
      }
    }
    if (!urlInfo) return { ok: false, err: lastErr || new Error('未获取到 MP3 播放地址'), source: song2.source }

    const baseName = `${safeFileName(song0.singer)} - ${safeFileName(song0.name)}`
    const mp3Path = path.join(outDir, `${baseName}.mp3`)
    try {
      fs.mkdirSync(outDir, { recursive: true })
      await download(urlInfo.url, mp3Path, {
        timeout: 300000,
        minSize: 100 * 1024,
        retries: 2,
        headers: refererFor(urlInfo.url),
      })
      try {
        embedTags(mp3Path, { title: song0.name, artist: song0.singer, album: song0.albumName })
      } catch (tagErr) {
        log(colors.yellow(`  ! 标签写入失败: ${tagErr.message}（文件名兜底仍可用）`))
      }
    } catch (err) {
      return { ok: false, err, source: song2.source }
    }

    // 三件套：音频已下，再尽力取歌词 + 封面（缺失则记 null，不阻断音频）
    let lyricPath = null
    let coverPath = null
    try {
      // 只用歌曲本平台的歌词；不跨平台/lrclib 兜底（第三方歌词常不同步，宁可无词也不放错的）
      const lrcObj = await getLyric(song2, { skip: ['lrclib', 'kw-fallback'] }).catch(() => null)
      const lrcText = lrcObj && (lrcObj.lyric || lrcObj.tlyric)
      if (lrcText && String(lrcText).trim()) {
        lyricPath = path.join(outDir, `${baseName}.lrc`)
        fs.writeFileSync(lyricPath, String(lrcText), 'utf8')
      }
    } catch (e) { /* 歌词缺失不阻断 */ }
    try {
      const pic = await getPic(song2).catch(() => null)
      if (pic && pic.buf && pic.buf.length > 1000) {
        const ext = pic.ext || '.jpg'
        coverPath = path.join(outDir, `${baseName}${ext}`)
        fs.writeFileSync(coverPath, pic.buf)
      }
    } catch (e) { /* 封面缺失不阻断 */ }

    return {
      ok: true,
      localPath: mp3Path,
      fileName: `${baseName}.mp3`,
      lyricPath,
      coverPath,
      source: song2.source,
      singer: song0.singer,
      name: song0.name,
      quality,
    }
  }

  /**
   * fetch：只负责把歌曲下载成带标签的 MP3 + 歌词 + 封面，并写出 manifest.json 供外部上传器消费。
   * 本命令不做任何上传（上传由独立的 music-uploader 等项目处理）。
   * 用法：lxdl fetch --file <歌曲列表> [--output 目录] [--quality 128k] [--manifest 清单路径]
   */
  async cmdFetch (args) {
    if (!args.file) throw new Error('fetch 需要 --file <歌曲列表>（每行一首，可带 wy:/tx:/kg: 榜单来源前缀）')
    const lines = fs.readFileSync(args.file, 'utf8').split('\n')
      .map(l => l.trim()).filter(l => l && !l.startsWith('#'))
    if (!lines.length) throw new Error(`文件 ${args.file} 里没有歌曲`)

    await this.ensureManager(args)
    const baseOutDir = path.resolve(args.output || this.config.downloadDir || './downloads')
    const quality = args.quality || '128k'
    const _d = new Date()
    const dateDir = `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, '0')}-${String(_d.getDate()).padStart(2, '0')}`
    // 缓存按日期分子目录（避免所有歌堆在一个平目录）；run-upload.sh 的 --output 是基目录
    const outDir = path.join(baseOutDir, dateDir)
    const manifestPath = path.resolve(args.manifest || path.join(baseOutDir, `..`, `manifest-${dateDir}.json`))

    log(`\n${colors.bold(`下载 ${lines.length} 首`)} ${colors.gray(`→ ${outDir}（音质 ${quality}，MP3）`)}\n`)
    const entries = []
    const byPlatform = {}
    for (const line of lines) {
      const { source: prefer, keyword } = parseSourceHint(line)
      const song = await this.findBestMatch(keyword, ALL_SOURCES, prefer)
      if (!song) {
        warn(colors.red(`  ✗ 未找到：${line}`))
        entries.push({ keyword: line, ok: false, err: 'not found' })
        continue
      }
      if (prefer) song.preferSource = prefer
      const r = await this._downloadOne(song, quality, outDir, sourceOrder(song))
      entries.push(r)
      if (r.ok) {
        byPlatform[platformName(r.source) || r.source] = (byPlatform[platformName(r.source) || r.source] || 0) + 1
        log(colors.green(`  ✓ ${r.singer} - ${r.name}`) + colors.gray(` [${platformName(r.source) || r.source}]`) + ` -> ${path.basename(r.localPath)}` + colors.gray(` ${r.lyricPath ? '+歌词' : '·无歌词'} ${r.coverPath ? '+封面' : '·无封面'}`))
      } else {
        warn(colors.red(`  ✗ ${r.singer} - ${r.name}: ${r.err && r.err.message}`))
      }
      await sleep(200)
    }

    const manifest = {
      date: dateDir,
      outputDir: outDir,
      quality,
      count: entries.filter(e => e.ok).length,
      songs: entries,
    }
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true })
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))

    log(`\n完成：成功 ${manifest.count}/${entries.length}，清单写入 ${colors.cyan(manifestPath)}`)
    if (Object.keys(byPlatform).length) {
      log(colors.bold('音源分布：'))
      log('| 平台 | 数量 |')
      log('|---|---|')
      for (const [p, n] of Object.entries(byPlatform).sort((a, b) => b[1] - a[1])) log(`| ${p} | ${n} |`)
    }
    return manifest
  }

  /** 从搜索结果里挑最匹配的一条：优先歌名完全一致 + 有高品质
   *  prefer（榜单来源平台）时先只在它里面找，找到匹配就用它自己的音源；
   *  找不到或只有翻唱，才回退到全部平台按分数挑。 */
  async findBestMatch (keyword, sources, prefer = null) {
    const clean = s => String(s).toLowerCase().replace(/[\s\-_()（）\[\]【】]/g, '')
    const parts = keyword.split(/\s+/).filter(Boolean)
    const target = clean(parts[parts.length - 1] || keyword)

    // 第一阶段：只搜榜单来源平台
    if (prefer && sources.includes(prefer)) {
      const first = await searchAll(keyword, { sources: [prefer], limit: 8 })
      const best = this._pickBest(first.items, target, parts, clean, prefer)
      if (best && best.exact) return best.item
    }

    const { items } = await searchAll(keyword, { sources, limit: 8 })
    if (!items.length) return null

    const score = (it) => {
      let s = 0
      const name = clean(it.name)
      if (name === target) s += 100
      else if (name.includes(target) || target.includes(name)) s += 40
      // 歌手名命中时显著加分，避免选到翻唱版本
      if (parts.length > 1 && parts.some(p => p.length > 1 && (it.singer.includes(p) || p.includes(it.singer)))) s += 60
      if (it.types.some(t => t.type === 'flac' || t.type === 'flac24bit')) s += 10
      s += (it.types.length * 2)
      return s
    }
    return items.slice().sort((a, b) => score(b) - score(a))[0]
  }

  /**
   * 在一个平台的结果里挑最匹配的一首，并判断它是否「够准」：
   * 歌名命中（完全一致或互相包含）且没有歌手冲突。够准才允许平台优先命中。
   */
  _pickBest (items, target, parts, clean, prefer) {
    if (!items || !items.length) return null
    const score = (it) => {
      let s = 0
      const name = clean(it.name)
      if (name === target) s += 100
      else if (name.includes(target) || target.includes(name)) s += 40
      const singerHit = parts.length > 1 && parts.some(p => p.length > 1 && (it.singer.includes(p) || p.includes(it.singer)))
      if (singerHit) s += 60
      s += it.types.length * 2
      return { s, singerHit, nameHit: s >= 40 }
    }
    const ranked = items.map(it => ({ it, ...score(it) })).sort((a, b) => b.s - a.s)[0]
    const exact = ranked.nameHit && (parts.length < 2 || ranked.singerHit)
    return { item: ranked.it, exact }
  }

  summary (results) {
    if (!results.length) return
    const ok = results.filter(r => !r.error)
    const fail = results.filter(r => r.error)
    log('')
    log(colors.gray('─'.repeat(50)))
    log(`${colors.green('成功')} ${ok.length} 首${fail.length ? `   ${colors.red('失败')} ${fail.length} 首` : ''}`)
    if (fail.length) {
      for (const f of fail) {
        const name = f.musicInfo ? `${f.musicInfo.singer} - ${f.musicInfo.name}` : f.keyword
        log(colors.red(`  ✗ ${name}: ${f.error}`))
      }
    }
  }

  async cmdSources (args) {
    await this.ensureManager(args)
    const res = this.manager.initResults || []
    for (const r of res) {
      const rt = this.manager.runtimes.get(r.engine)
      if (!r.ok) { log(`${colors.red('✗')} ${r.engine}  ${colors.gray(r.error)}`); continue }
      log(`${colors.green('✓')} ${colors.bold(r.engine)}  ${colors.gray('priority=' + rt.priority)}`)
      for (const src of rt.supportedSources()) {
        const qs = rt.qualitiesOf(src).map(q => QUALITY_NAME[q] || q).join(' ')
        log(`    ${platformName(src).padEnd(10)} ${colors.gray(qs)}`)
      }
    }
    log(colors.gray(`\n可用平台: ${this.manager.availableSources().join(', ')}`))
    log(colors.gray(`音源缓存目录: ${this.config.sourceDir}`))
  }

  async cmdUpdate (args) {
    await this.ensureManager({ ...args, 'update-sources': true })
    log(colors.green('音源已更新'))
    await this.cmdSources(args)
  }

  close () {
    if (this.rl) this.rl.close()
    this.manager.stop()
  }
}

function printHelp () {
  const b = colors.bold
  log(`
${b('lx-music-dl')} ${colors.gray('v' + VERSION)}  —  洛雪音乐音源搜索下载工具

${b('用法')}
  lxdl search <关键词> [选项]        搜索歌曲
  lxdl dl <关键词> [选项]            搜索并交互选择下载
  lxdl artist <歌手> [选项]          列出歌手全部歌曲，多选批量下载
  lxdl playlist <链接|ID> [选项]     读取歌单（网易云 / 酷狗 / QQ音乐）并批量下载
  lxdl fetch --file <列表> [选项]    只下载/转成带标签的 MP3 并写 manifest.json（不上传，交给外部上传器消费）
  lxdl get <关键词|--file 列表>      直接下载最匹配的一首
  lxdl sources                       查看音源与支持的平台/音质
  lxdl update                        更新音源脚本缓存

${b('选项')}
  -s, --source <平台>   搜索/下载时限定平台（跨平台兜底也不超出这个列表）；artist 时为歌单来源（kg/wy，默认 kg）
  -q, --quality <音质>  flac24bit | flac | 320k | 128k | best（默认 best）
  -o, --output <目录>   下载目录（默认 ./downloads）
  -n, --limit <数量>    每平台返回条数 / artist 列出的歌曲数 / 歌单读取上限（默认 10 / 100 / 全部）
  -p, --pick <编号>     dl、artist 时跳过交互，按编号选择（如 1,3,5-10）
      --all             artist 时下载列出的全部歌曲
      --match <关键词>  artist 时只保留歌名或专辑包含该词的歌
      --keep-all        artist 时保留伴奏、纯音乐等版本
      --yes             --all 时跳过确认
  -f, --file <文件>     get 时从文件读取歌曲列表（每行一首）
      --manifest <路径>  fetch 时清单(manifest.json)输出路径（默认 <下载目录>/../manifest-日期.json）
  -j, --concurrency <n> 批量下载并发数（默认 2）
      --embed            把歌词/封面内嵌进音频文件（默认不内嵌，仅写标题/歌手/专辑标签）
      --no-embed        连标题/歌手/专辑标签也不写
      --no-assets       不额外保存 .lrc / 封面图片
      --no-degrade      指定音质不可用时直接失败，不降级
      --quality-in-name 文件名带上音质标记
      --json            输出 JSON（便于脚本调用）
      --update-sources  强制重新下载音源脚本
      --debug           显示音源加载详情

${b('示例')}
  lxdl artist 周杰伦                         列出热门 100 首，交互多选
  lxdl artist 周杰伦 -n 300 --match 情歌    只看歌名带“情歌”的歌
  lxdl artist 陈奕迅 -p 1,3,5-10 -q flac    按编号批量下载
  lxdl artist 林俊杰 --all -q 320k          整张歌手下全部（会二次确认）
  lxdl playlist https://music.163.com/playlist?id=6792103822
  lxdl playlist https://www.kugou.com/yy/special/single/6409645.html -q flac
  lxdl playlist kg:6409645 --all -q 320k    纯数字 ID 用 kg:/wy:/tx: 指定平台
  lxdl dl 周杰伦 发如雪
  lxdl get "周杰伦 发如雪" -q flac -s kw,tx
  lxdl get -f songs.txt -q 320k -o D:/Music
`)
}

async function main (argv) {
  const args = parseArgs(argv)
  const cmd = args._.shift()

  if (args.version || cmd === 'version') { log(VERSION); return 0 }
  if (!cmd || args.help || cmd === 'help') { printHelp(); return 0 }

  const config = loadConfig()
  const cli = new Cli(config)

  try {
    switch (cmd) {
      case 'search': await cli.cmdSearch(args); break
      case 'dl':
      case 'download': await cli.cmdDownload(args); break
      case 'artist':
      case 'singer':
      case 'ar': await cli.cmdArtist(args); break
      case 'playlist':
      case 'pl': await cli.cmdPlaylist(args); break
      case 'get': await cli.cmdGet(args); break
      case 'fetch': await cli.cmdFetch(args); break
      case 'sources': await cli.cmdSources(args); break
      case 'update': await cli.cmdUpdate(args); break
      default:
        warn(colors.red(`未知命令: ${cmd}`))
        printHelp()
        return 2
    }
    return 0
  } catch (err) {
    warn(colors.red('错误: ') + err.message)
    if (args.debug) warn(err.stack)
    return 1
  } finally {
    cli.close()
  }
}

module.exports = { main, parseArgs, Cli }
