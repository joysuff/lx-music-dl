'use strict'

/**
 * 编程接口（供其它脚本调用）
 *
 * const client = await createClient({ quality: 'flac' })
 * const items = await client.search('周杰伦 发如雪')
 * await client.download(items[0], { outputDir: './music' })
 * client.close()
 */

const { loadConfig } = require('./config')
const { SourceManager } = require('./source/manager')
const { searchAll, searchOne, ALL_SOURCES, platformName } = require('./search')
const { listArtistSongs } = require('./artist')
const { downloadSong } = require('./downloader')
const { getLyric } = require('./lyric')
const { getPic } = require('./pic')

async function createClient (options = {}) {
  const config = loadConfig(options.config || {})
  if (options.downloadDir) config.downloadDir = options.downloadDir
  if (options.engines) config.engines = options.engines
  const manager = new SourceManager(config, options.logger || { info () {}, warn () {} })
  await manager.init({ updateSources: options.updateSources })

  return {
    config,
    manager,

    /** 多平台搜索 */
    search (keyword, opts = {}) {
      return searchAll(keyword, {
        sources: opts.sources || ALL_SOURCES,
        page: opts.page || 1,
        limit: opts.limit || 20,
      })
    },

    /** 单平台搜索 */
    searchOne (source, keyword, page = 1, limit = 20) {
      return searchOne(source, keyword, page, limit)
    },

    /** 下载一首（musicInfo 来自 search 结果） */
    download (musicInfo, opts = {}) {
      return downloadSong(musicInfo, {
        manager,
        quality: opts.quality || config.qualityPriority[0],
        outputDir: opts.outputDir || config.downloadDir,
        embed: opts.embed !== false,
        embedAssets: opts.embedAssets === true,
        saveAssets: opts.saveAssets !== false,
        allowDegrade: opts.allowDegrade,
        qualityInFileName: !!opts.qualityInFileName,
        maxPicSize: config.maxPicSize,
        onProgress: opts.onProgress,
        logger: options.logger || { warn () {} },
      })
    },

    /** 歌手歌曲列表 */
    listArtist (name, opts = {}) {
      return listArtistSongs(name, opts)
    },

    /** 只取歌词 */
    getLyric (musicInfo) { return getLyric(musicInfo) },

    /** 只取封面 */
    getPic (musicInfo) { return getPic(musicInfo) },

    /** 某平台支持的音质（从高到低） */
    qualities (source) { return manager.bestQualities(source) },

    close () { manager.stop() },
  }
}

module.exports = {
  createClient,
  searchAll,
  searchOne,
  listArtistSongs,
  downloadSong,
  getLyric,
  getPic,
  platformName,
  ALL_SOURCES,
}
