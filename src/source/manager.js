'use strict'

const fs = require('fs')
const path = require('path')
const { request } = require('../util/http')
const { SourceRuntime } = require('./runtime')

/**
 * 多音源管理：
 * - 首次运行下载音源脚本并缓存，支持 --update-sources 强制更新
 * - 按 priority 依次尝试，自动跳过不支持当前音质的音源
 * - 某个音源请求失败时可重建 worker
 */
class SourceManager {
  constructor (config, logger = console) {
    this.config = config
    this.logger = logger
    this.runtimes = new Map()
    this.inited = false
  }

  scriptPath (engine) {
    return path.join(this.config.sourceDir, `${engine.name}.js`)
  }

  async ensureScript (engine, forceUpdate = false) {
    const file = this.scriptPath(engine)
    if (!forceUpdate && fs.existsSync(file) && fs.statSync(file).size > 1024) return file
    if (/^https?:\/\//i.test(engine.url)) {
      this.logger.info?.(`下载音源 ${engine.name} ...`)
      const res = await request(engine.url, { timeout: 60000, retries: 2 })
      if (res.statusCode !== 200 || res.buf.length < 1024) {
        throw new Error(`音源下载失败 ${engine.name}: HTTP ${res.statusCode}`)
      }
      fs.mkdirSync(this.config.sourceDir, { recursive: true })
      fs.writeFileSync(file, res.buf)
      return file
    }
    // 本地文件
    if (!fs.existsSync(engine.url)) throw new Error(`音源文件不存在: ${engine.url}`)
    return engine.url
  }

  async init (options = {}) {
    const engines = (this.config.engines || []).filter(e => e.enabled !== false)
    const results = []

    await Promise.all(engines.map(async (engine) => {
      try {
        const file = await this.ensureScript(engine, options.updateSources)
        const rt = new SourceRuntime(file, { name: engine.name })
        rt.priority = engine.priority != null ? engine.priority : 100
        const info = await rt.start(options.initTimeout || 40000)
        this.runtimes.set(engine.name, rt)
        results.push({ engine: engine.name, sources: Object.keys(info.sources || {}), ok: true })
      } catch (err) {
        results.push({ engine: engine.name, ok: false, error: err.message })
        this.logger.warn?.(`音源 ${engine.name} 初始化失败: ${err.message}`)
      }
    }))

    results.sort((a, b) => (a.engine > b.engine ? 1 : -1))
    this.inited = true
    this.initResults = results
    if (!this.runtimes.size) throw new Error('所有音源均初始化失败')
    return results
  }

  /** 当前可用的平台列表（多个音源取并集） */
  availableSources () {
    const set = new Set()
    for (const rt of this.runtimes.values()) {
      for (const s of rt.supportedSources()) set.add(s)
    }
    return [...set]
  }

  /** 某平台在某音源上支持哪些音质 */
  qualitiesOf (source) {
    const set = new Set()
    for (const rt of this.runtimes.values()) {
      for (const q of rt.qualitiesOf(source)) set.add(q)
    }
    return [...set]
  }

  /** 当前可用的最高音质列表（按配置优先级排序） */
  bestQualities (source) {
    const available = new Set(this.qualitiesOf(source))
    return this.config.qualityPriority.filter(q => available.has(q))
  }

  /** 找到支持该平台+音质的音源，按优先级排序 */
  enginesFor (source, quality) {
    return [...this.runtimes.values()]
      .filter(rt => rt.supportedSources().includes(source) && rt.qualitiesOf(source).includes(quality))
      .sort((a, b) => a.priority - b.priority)
  }

  /**
   * 获取播放地址。返回 { url, quality, engine, degraded }
   */
  async getMusicUrl (musicInfo, quality, options = {}) {
    const source = musicInfo.source
    const tried = []

    const attempt = async (q) => {
      const engines = this.enginesFor(source, q)
      for (const rt of engines) {
        try {
          const raw = await rt.getMusicUrl(musicInfo, q)
          const url = typeof raw === 'string' ? raw : (raw && (raw.url || (Array.isArray(raw) ? raw[0] && raw[0].url : null)))
          if (!url) throw new Error('音源未返回地址')
          return { url, quality: q, engine: rt.name, degraded: q !== quality }
        } catch (err) {
          tried.push(`${rt.name}/${q}: ${err.message}`)
        }
      }
      return null
    }

    const direct = await attempt(quality)
    if (direct) return direct

    if (options.allowDegrade !== false) {
      const order = this.config.qualityPriority
      const startIdx = order.indexOf(quality)
      for (let i = startIdx + 1; i < order.length; i++) {
        const res = await attempt(order[i])
        if (res) return res
      }
    }
    throw new Error(`获取下载地址失败（${source}/${quality}）：${tried.join(' | ')}`)
  }

  /** 某平台支持的最高品质 */
  bestQualityFor (source) {
    const list = this.bestQualities(source)
    return list[0] || null
  }

  stop () {
    for (const rt of this.runtimes.values()) rt.stop()
    this.runtimes.clear()
  }
}

module.exports = { SourceManager }
