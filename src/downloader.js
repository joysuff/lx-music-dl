'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const { download } = require('./util/http')
const { probe } = require('./audio/probe')
const { embedTags } = require('./audio/embed')
const { getLyric } = require('./lyric')
const { getPic } = require('./pic')
const { safeFileName } = require('./util/tools')

function uniquePath (dir, base, ext) {
  const stems = new Set(fs.readdirSync(dir).map(f => f.replace(/\.[^.]+$/, '')))
  let name = base
  let i = 1
  while (stems.has(name)) {
    i++
    name = `${base} (${i})`
  }
  return path.join(dir, `${name}${ext}`)
}

function readHead (file, bytes = 4096) {
  const fd = fs.openSync(file, 'r')
  const buf = Buffer.alloc(bytes)
  const n = fs.readSync(fd, buf, 0, bytes, 0)
  fs.closeSync(fd)
  return buf.subarray(0, n)
}

/** 不同平台 CDN 对 Referer 的要求不同，统一按域名设置 */
function refererFor (url) {
  if (/126\.net|163\.com/.test(url)) return { Referer: 'https://music.163.com/' }
  if (/kuwo\.cn/.test(url)) return { Referer: 'https://www.kuwo.cn/' }
  if (/qqmusic|gtimg|y\.qq\.com/.test(url)) return { Referer: 'https://y.qq.com/' }
  if (/kugou/.test(url)) return { Referer: 'https://www.kugou.com/' }
  if (/migu/.test(url)) return { Referer: 'https://music.migu.cn/' }
  return {}
}

const QUALITY_LABEL = {
  '128k': '128K',
  '320k': '320K',
  flac: '无损FLAC',
  flac24bit: 'Hi-Res',
}

/** 在其它平台寻找同一首歌，作为音源取地址失败时的兜底 */
async function findAlternative (musicInfo, exclude = new Set(), order = null) {
  const { cleanTitle } = require('./lyric/lrclib')
  const target = cleanTitle(musicInfo.name).toLowerCase()
  if (!target) return null
  const keyword = `${musicInfo.singer || ''} ${cleanTitle(musicInfo.name)}`.trim()

  // order：尝试顺序（偏好平台在前，其余兜底）；传了就只按它走，不额外追加别的平台
  const pool = order && order.length ? order : ['kw', 'tx', 'mg', 'wy', 'kg']
  for (const source of pool) {
    if (exclude.has(source) || source === musicInfo.source) continue
    try {
      const mod = require(`./search/${source}`)
      const res = await mod.search(keyword, 1, 10)
      const match = res.list.find(it => {
        const name = cleanTitle(it.name).toLowerCase()
        if (!(name === target || name.includes(target) || target.includes(name))) return false
        if (!it.types.length) return false
        // 时长相差 8 秒以上视为不同版本
        if (musicInfo.duration && it.duration && Math.abs(it.duration - musicInfo.duration) > 8) return false
        return true
      })
      if (match) return match
    } catch {}
  }
  return null
}

/**
 * 下载单曲：音频 + 歌词 + 封面，并写入标签。
 * @param {object} musicInfo 搜索结果条目
 * @param {object} options { manager, quality, outputDir, embed, embedAssets, saveAssets, onProgress, logger }
 */
async function downloadSong (musicInfo, options) {
  const {
    manager,
    quality = '320k',
    outputDir = './downloads',
    embed = true,
    embedAssets = false,
    saveAssets = true,
    onProgress,
    logger = console,
    maxPicSize = 8 * 1024 * 1024,
    qualityInFileName = false,
  } = options

  fs.mkdirSync(outputDir, { recursive: true })

  // 1+2. 取地址并下载：同平台先换一次地址，仍失败则换平台
  let song = musicInfo
  let urlInfo = null
  let downloadResult = null
  let lastErr = null
  let sameSourceRetry = 0
  const triedSources = new Set()
  // 临时文件放在下载目录内：与最终文件必须同盘，rename 才是原子操作（跨盘会 EXDEV）
  const tmpFile = path.join(outputDir, `.lxdl-${crypto.randomBytes(6).toString('hex')}.part`)

  while (!downloadResult) {
    triedSources.add(song.source)
    try {
      urlInfo = await manager.getMusicUrl(song, quality, { allowDegrade: options.allowDegrade })
      if (process.env.LXDL_DEBUG_DL) logger.warn?.(`  [debug] ${song.source} url=${urlInfo.url}`)
      downloadResult = await download(urlInfo.url, tmpFile, {
        timeout: 300000,
        minSize: 100 * 1024,
        retries: 2,
        headers: refererFor(urlInfo.url),
        onProgress: onProgress ? (r, t) => onProgress(r, t) : undefined,
      })
    } catch (err) {
      lastErr = err
      safeUnlink(tmpFile)
      if (sameSourceRetry === 0) {
        sameSourceRetry++
        logger.warn?.('  ! 下载中断，重新获取地址')
        continue
      }
      if (options.crossPlatform === false) throw new Error(`音频下载失败: ${err.message}`)
      const alt = await findAlternative(song, triedSources, options.sources)
      if (!alt) throw new Error(`音频下载失败: ${lastErr.message}`)
      logger.warn?.(`  ! ${song.singer} - ${song.name} 在 ${song.source} 无法下载，改用 ${alt.source}`)
      song = alt
      sameSourceRetry = 0
    }
  }

  if (urlInfo.degraded) {
    logger.warn?.(`  ! ${song.name}: ${quality} 不可用，已降级为 ${urlInfo.quality}`)
  }

  if (process.env.LXDL_DEBUG_DL) logger.warn?.(`  [debug] downloaded=${downloadResult.size}`)

  if (!downloadResult.size || downloadResult.size < 100 * 1024) {
    safeUnlink(tmpFile)
    throw new Error(`下载文件过小（${downloadResult.size} 字节），可能不是有效音频`)
  }

  const container = probe(readHead(tmpFile))
  if (container.container === 'unknown') {
    logger.warn?.('  ! 无法识别音频容器，将按原始数据保存')
  }
  // 音源有时标称无损却返回有损文件，按真实容器提示，避免误以为拿到了无损
  if (/^flac/.test(urlInfo.quality) && container.container !== 'flac') {
    logger.warn?.(`  ! ${song.name}: 音源标称${QUALITY_LABEL[urlInfo.quality] || urlInfo.quality}，实际返回 ${String(container.container).toUpperCase()}，已按真实格式保存`)
  }

  // 3. 歌词与封面（先取歌词；酷我的歌词结果里自带封面，可复用）
  let lyric = null
  try {
    lyric = await getLyric(song, {})
  } catch (err) {
    logger.warn?.(`  ! 歌词获取失败: ${err.message}`)
  }

  let pic = null
  if (lyric && lyric.pic) {
    try {
      const { downloadPic, upgradeKwPic } = require('./pic')
      pic = await downloadPic(song.source === 'kw' ? upgradeKwPic(lyric.pic) : lyric.pic)
    } catch {}
  }
  if (!pic) {
    try {
      pic = await getPic(song)
    } catch (err) {
      logger.warn?.(`  ! 封面获取失败: ${err.message}`)
    }
  }

  // 4. 组装最终文件名
  const baseName = safeFileName(`${song.singer || '未知歌手'} - ${song.name || '未知歌曲'}`)
  const suffix = qualityInFileName ? ` [${QUALITY_LABEL[urlInfo.quality] || urlInfo.quality}]` : ''
  const finalNameBase = `${baseName}${suffix}`
  const audioPath = uniquePath(outputDir, finalNameBase, container.ext)
  moveFile(tmpFile, audioPath)

  const files = { audio: audioPath, lyric: null, picture: null }

  // 5. 备份歌词 / 封面
  if (saveAssets && lyric && lyric.lyric) {
    files.lyric = path.join(outputDir, `${path.basename(audioPath, container.ext)}.lrc`)
    fs.writeFileSync(files.lyric, lyric.lyric, 'utf8')
  }
  if (saveAssets && pic && pic.buf && pic.buf.length <= maxPicSize) {
    files.picture = path.join(outputDir, `${path.basename(audioPath, container.ext)}${pic.ext}`)
    fs.writeFileSync(files.picture, pic.buf)
  }

  // 6. 写入标签：标题/歌手/专辑默认写入；歌词/封面内嵌需 --embed 显式开启
  let embedError = null
  if (embed && container.container !== 'unknown' && container.container !== 'ogg') {
    try {
      embedTags(audioPath, {
        title: song.name,
        artist: song.singer,
        album: song.albumName,
        lyric: embedAssets && lyric ? lyric.lyric : undefined,
        picture: embedAssets && pic && pic.buf.length <= maxPicSize ? { buf: pic.buf, mime: pic.mime } : undefined,
      })
    } catch (err) {
      embedError = err.message
      logger.warn?.(`  ! 标签写入失败: ${err.message}（音频与歌词/封面文件仍可用）`)
    }
  }

  return {
    musicInfo: song,
    audioPath,
    files,
    container: container.container,
    ext: container.ext,
    size: fs.statSync(audioPath).size,
    requestedQuality: quality,
    quality: urlInfo.quality,
    degraded: urlInfo.degraded,
    engine: urlInfo.engine,
    lyricProvider: lyric ? lyric.provider : null,
    embedded: embed && !embedError,
    embeddedAssets: embedAssets && !embedError,
    embedError,
    picSize: pic ? pic.buf.length : 0,
  }
}

function safeUnlink (file) {
  try { fs.unlinkSync(file) } catch {}
}

/**
 * 移动文件。跨盘符（如 C: 临时目录 → D:/E: 下载目录）时 rename 会抛 EXDEV，
 * 退化为复制后删除源文件。
 */
function moveFile (from, to) {
  try {
    fs.renameSync(from, to)
  } catch (err) {
    if (err.code !== 'EXDEV') throw err
    fs.copyFileSync(from, to)
    safeUnlink(from)
  }
}

module.exports = { downloadSong, QUALITY_LABEL, moveFile, refererFor, findAlternative }
