'use strict'

const { json } = require('../util/http')
const { buildLrc, cleanLyricText } = require('./kw')

/** 网易云歌词（公开接口，无需登录） */

async function getLyric (musicInfo) {
  const id = musicInfo.songmid
  if (!id) throw new Error('网易云歌词缺少 songmid')
  const url = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(id)}&lv=-1&tv=-1&rv=-1&kv=-1`
  const body = await json(url, {
    headers: {
      Referer: 'https://music.163.com/',
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/60.0.3112.90 Safari/537.36',
    },
    timeout: 15000,
  })
  if (!body || body.code !== 200 || !body.lrc || !body.lrc.lyric) throw new Error('网易云歌词获取失败')

  const lyric = cleanLyricText(body.lrc.lyric)
  const tlyric = body.tlyric && body.tlyric.lyric ? cleanLyricText(body.tlyric.lyric) : ''
  return {
    lyric: lyric.includes('[ti:') ? lyric : buildLrc(lyric.split('\n').filter(Boolean), {
      title: musicInfo.name, artist: musicInfo.singer, album: musicInfo.albumName,
    }),
    tlyric,
    pic: musicInfo.img || null,
  }
}

module.exports = { getLyric }
