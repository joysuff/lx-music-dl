'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { request } = require('../util/http')
const { formatOf } = require('../audio/image')
const { fetchKwSongInfo } = require('../lyric/kw')

/** 把酷我 240 尺寸封面换成 500 */
function upgradeKwPic (url) {
  if (!url) return url
  return url.replace(/\/star\/albumcover\/\d+\//, '/star/albumcover/500/')
}

let ffmpegChecked = false
let ffmpegPath = null

function findFfmpeg () {
  if (ffmpegChecked) return ffmpegPath
  ffmpegChecked = true
  const candidates = ['ffmpeg', '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg']
  for (const c of candidates) {
    try {
      execFileSync(c, ['-version'], { stdio: 'ignore' })
      ffmpegPath = c
      break
    } catch {}
  }
  return ffmpegPath
}

/** webp/gif 等格式在部分播放器上不兼容，用 ffmpeg 转成 jpg */
function convertToJpeg (buf) {
  const ff = findFfmpeg()
  if (!ff) return null
  const id = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`
  const input = path.join(os.tmpdir(), `lxdl-pic-${id}.webp`)
  const output = path.join(os.tmpdir(), `lxdl-pic-${id}.jpg`)
  try {
    fs.writeFileSync(input, buf)
    execFileSync(ff, ['-y', '-loglevel', 'error', '-i', input, '-vf', 'scale=600:-1:force_original_aspect_ratio=decrease', '-q:v', '3', output], { stdio: 'ignore' })
    return fs.readFileSync(output)
  } catch {
    return null
  } finally {
    try { fs.unlinkSync(input) } catch {}
    try { fs.unlinkSync(output) } catch {}
  }
}

async function downloadPic (url) {
  if (!url) throw new Error('没有封面地址')
  const res = await request(url, { timeout: 20000, binary: true, retries: 2 })
  if (res.statusCode !== 200 || !res.buf.length) throw new Error(`封面下载失败 HTTP ${res.statusCode}`)
  let fmt = formatOf(res.buf)
  let buf = res.buf
  if (fmt.mime !== 'image/jpeg' && fmt.mime !== 'image/png') {
    const converted = convertToJpeg(buf)
    if (converted && converted.length) {
      buf = converted
      fmt = { mime: 'image/jpeg', ext: '.jpg' }
    }
  }
  return { buf, mime: fmt.mime, ext: fmt.ext, url }
}

/** 当前平台没有封面时，去其它平台搜同一首歌取封面 */
async function getPicFromOtherPlatform (musicInfo) {
  const { cleanTitle } = require('../lyric/lrclib')
  const target = cleanTitle(musicInfo.name).toLowerCase()
  if (!target) return null
  const keyword = `${musicInfo.singer || ''} ${cleanTitle(musicInfo.name)}`.trim()

  for (const source of ['kg', 'tx', 'wy', 'mg']) {
    if (source === musicInfo.source) continue
    try {
      const mod = require(`../search/${source}`)
      const res = await mod.search(keyword, 1, 8)
      const match = res.list.find(it => {
        const name = cleanTitle(it.name).toLowerCase()
        if (!(name === target || name.includes(target) || target.includes(name))) return false
        if (musicInfo.duration && it.duration && Math.abs(it.duration - musicInfo.duration) > 8) return false
        return !!it.img
      })
      if (match && match.img) return await downloadPic(match.img)
    } catch {}
  }
  return null
}

/**
 * 获取封面：优先 musicInfo.img，酷我则回查歌曲信息，最后跨平台兜底。
 * @returns {Promise<{buf:Buffer, mime:string, ext:string, url:string}|null>}
 */
async function getPic (musicInfo) {
  if (musicInfo.img) {
    try { return await downloadPic(musicInfo.img) } catch {}
  }
  if (musicInfo.source === 'kw') {
    try {
      const data = await fetchKwSongInfo(musicInfo.songmid)
      const pic = data.songinfo && data.songinfo.pic
      if (pic) return await downloadPic(upgradeKwPic(pic.startsWith('http') ? pic : `http:${pic}`))
    } catch {}
  }
  if (musicInfo.source === 'tx' && musicInfo.albumMid) {
    try { return await downloadPic(`https://y.gtimg.cn/music/photo_new/T002R500x500M000${musicInfo.albumMid}.jpg`) } catch {}
  }
  return getPicFromOtherPlatform(musicInfo)
}

module.exports = { getPic, downloadPic, upgradeKwPic, getPicFromOtherPlatform }
