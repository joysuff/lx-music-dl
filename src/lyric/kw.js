'use strict'

const { json } = require('../util/http')
const { decodeName, timeToSeconds } = require('../util/tools')

/** 把秒格式化为 LRC 时间戳 [mm:ss.xx] */
function lrcTime (seconds) {
  const s = Math.max(0, Number(seconds) || 0)
  const m = Math.floor(s / 60)
  const rest = s - m * 60
  return `[${String(m).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}]`
}

function buildLrc (lines, meta = {}) {
  const head = []
  if (meta.title) head.push(`[ti:${meta.title}]`)
  if (meta.artist) head.push(`[ar:${meta.artist}]`)
  if (meta.album) head.push(`[al:${meta.album}]`)
  if (head.length) head.push('[by:lx-music-dl]')
  return head.join('\n') + (head.length ? '\n' : '') + lines.join('\n') + '\n'
}

/** 清理歌词中的 HTML 实体与换行标签 */
function cleanLyricText (text) {
  if (!text) return ''
  return decodeName(String(text))
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
}

const songInfoCache = new Map()

/** 带重试与缓存的酷我歌曲详情（该接口节点缓存严重，需多次尝试） */
function fetchKwSongInfo (songmid, retries = 6) {
  const key = String(songmid)
  if (songInfoCache.has(key)) return songInfoCache.get(key)

  const task = (async () => {
    let lastErr
    for (let i = 0; i <= retries; i++) {
      try {
        const body = await json(`http://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(songmid)}`, {
          headers: {
            // 该接口对 iPhone UA 会返回「音乐查询失败」，需使用桌面 UA
            Referer: 'https://m.kuwo.cn/',
            Accept: 'application/json, text/plain, */*',
          },
          timeout: 10000,
          retries: 0,
        })
        if (body && body.status === 200 && body.data) return body.data
        lastErr = new Error(body && body.msg ? body.msg : '接口返回异常')
      } catch (err) {
        lastErr = err
      }
      // 该接口有 CDN 节点缓存，多试几次可命中正常节点
      await new Promise(r => setTimeout(r, 150 + i * 80))
    }
    throw new Error(`酷我歌曲信息获取失败${lastErr ? '：' + lastErr.message : ''}`)
  })()

  songInfoCache.set(key, task)
  task.catch(() => songInfoCache.delete(key))
  // 缓存 10 分钟，避免长时间运行内存膨胀
  setTimeout(() => songInfoCache.delete(key), 10 * 60 * 1000).unref?.()
  return task
}

/** 酷我歌词，同时可拿到封面 */
async function getLyric (musicInfo) {
  const data = await fetchKwSongInfo(musicInfo.songmid)
  const list = data.lrclist || []
  if (!list.length) throw new Error('酷我无歌词')
  const lines = list.map(item => `${lrcTime(item.time)}${decodeName(item.lineLyric)}`)
  const info = data.songinfo || {}
  return {
    lyric: buildLrc(lines, {
      title: decodeName(info.songName || musicInfo.name),
      artist: decodeName(info.artist || musicInfo.singer),
      album: decodeName(info.album || musicInfo.albumName),
    }),
    tlyric: '',
    pic: info.pic || null,
  }
}

module.exports = { getLyric, fetchKwSongInfo, lrcTime, buildLrc, cleanLyricText, timeToSeconds }
