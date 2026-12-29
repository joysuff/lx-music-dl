'use strict'

const { json } = require('../util/http')
const { buildLrc, cleanLyricText } = require('./kw')

/** QQ 音乐歌词（公开 lyric 接口，返回 LRC 文本） */

async function getLyric (musicInfo) {
  const mid = musicInfo.songmid
  if (!mid) throw new Error('QQ 音乐歌词缺少 songmid')
  const url = 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg'
    + `?songmid=${encodeURIComponent(mid)}&format=json&nobase64=1&g_tk=5381`

  const body = await json(url, {
    headers: {
      Referer: 'https://y.qq.com/',
      Origin: 'https://y.qq.com',
    },
    timeout: 15000,
  })
  if (!body || body.retcode !== 0 || !body.lyric) throw new Error('QQ 音乐歌词获取失败')

  const lyric = cleanLyricText(body.lyric)
  const tlyric = body.trans ? cleanLyricText(body.trans) : ''
  return {
    lyric: lyric.includes('[ti:') ? lyric : buildLrc(lyric.split('\n').filter(Boolean), {
      title: musicInfo.name, artist: musicInfo.singer, album: musicInfo.albumName,
    }),
    tlyric,
    pic: musicInfo.img || null,
  }
}

module.exports = { getLyric }
