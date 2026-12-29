'use strict'

const { json } = require('../util/http')
const { buildLrc, cleanLyricText, lrcTime } = require('./kw')

/** 公共歌词库 lrclib.net，作为其它平台失败时的兜底 */

function cleanTitle (name) {
  return String(name || '')
    .replace(/[（(【\[].*?[）)】\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

async function getFromLrclib (musicInfo) {
  const artist = cleanTitle(musicInfo.singer)
  const track = cleanTitle(musicInfo.name)
  if (!track) throw new Error('缺少歌曲名')

  const duration = Math.round(Number(musicInfo.duration) || 0)
  const params = new URLSearchParams({ artist_name: artist, track_name: track })
  if (duration > 0) params.set('duration', String(duration))

  const body = await json(`https://lrclib.net/api/get?${params.toString()}`, {
    headers: { 'User-Agent': 'lx-music-dl/1.0 (https://github.com/)' },
    timeout: 15000,
  })
  if (!body) throw new Error('lrclib 无结果')
  if (body.instrumental) throw new Error('纯音乐，无歌词')

  let lyric = ''
  if (body.syncedLyrics) {
    lyric = cleanLyricText(body.syncedLyrics)
  } else if (body.plainLyrics) {
    // 没有时间轴时按行均分，保证播放器能滚动显示
    const lines = String(body.plainLyrics).split('\n').map(l => l.trim()).filter(Boolean)
    const dur = Number(body.duration) || 0
    const step = lines.length && dur ? Math.min(6, dur / lines.length) : 0
    lyric = buildLrc(lines.map((l, i) => `${lrcTime(i * step)}${l}`))
  }
  if (!lyric.trim()) throw new Error('lrclib 歌词为空')

  return {
    lyric,
    tlyric: '',
    pic: musicInfo.img || null,
    provider: 'lrclib',
  }
}

module.exports = { getFromLrclib, cleanTitle }
