'use strict'

/**
 * 单个音源脚本的运行时：启动 worker、等待初始化、转发请求、超时保护。
 */

const { Worker } = require('worker_threads')
const path = require('path')

let seq = 0

class SourceRuntime {
  constructor (scriptPath, options = {}) {
    this.scriptPath = scriptPath
    this.name = options.name || path.basename(scriptPath, path.extname(scriptPath))
    this.worker = null
    this.sources = null
    this.ready = null
    this.pending = new Map()
    this.logs = []
    this.alert = null
  }

  _spawn () {
    const worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: { scriptPath: this.scriptPath, sourceName: this.name },
    })
    this.worker = worker

    worker.on('message', (msg) => {
      if (!msg) return
      if (msg.type === 'inited') {
        this.sources = msg.data
        if (this._resolveInit) { this._resolveInit(msg.data); this._resolveInit = null }
        return
      }
      if (msg.type === 'alert') { this.alert = msg.data; return }
      if (msg.type === 'log') { this.logs.push(msg.data); return }
      if (msg.type === 'error') {
        this.lastError = msg.data
        if (this._resolveInit) { this._resolveInit(null); this._resolveInit = null }
        return
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        clearTimeout(timer)
        if (msg.ok) resolve(msg.data)
        else reject(new Error(msg.error || '音源请求失败'))
      }
    })

    worker.on('error', (err) => {
      this.lastError = { message: err.message, stack: err.stack }
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(err) }
      this.pending.clear()
    })

    worker.on('exit', () => {
      this.worker = null
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('音源进程已退出')) }
      this.pending.clear()
    })
  }

  /** 启动并等待 inited 事件，返回 sources 定义 */
  start (timeout = 15000) {
    if (this.ready) return this.ready
    this.ready = new Promise((resolve, reject) => {
      this._spawn()
      const timer = setTimeout(() => {
        this._resolveInit = null
        reject(new Error(`音源初始化超时（${timeout}ms）`))
      }, timeout)
      this._resolveInit = (data) => {
        clearTimeout(timer)
        if (!data) reject(new Error(this.lastError ? this.lastError.message : '音源初始化失败'))
        else resolve(data)
      }
    })
    return this.ready
  }

  async ensureStarted () {
    if (this.worker) return
    if (!this._starting) {
      this.ready = null
      this._starting = this.start().finally(() => { this._starting = null })
    }
    await this._starting
  }

  /** 发起一次请求（action: musicUrl / lyric / pic 等），worker 意外退出时自动重建 */
  async call (payload, timeout = 30000) {
    await this.ensureStarted()
    const id = ++seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('音源请求超时'))
      }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      this.worker.postMessage({ type: 'request', id, action: payload.action, payload })
    })
  }

  async getMusicUrl (musicInfo, quality) {
    return this.call({ source: musicInfo.source, action: 'musicUrl', info: { type: quality, musicInfo } }, 30000)
  }

  supportedSources () {
    return this.sources ? Object.keys(this.sources.sources || {}) : []
  }

  qualitiesOf (source) {
    const s = this.sources && this.sources.sources && this.sources.sources[source]
    return (s && s.qualitys) || []
  }

  stop () {
    if (this.worker) {
      this.worker.terminate().catch(() => {})
      this.worker = null
    }
    this.ready = null
  }
}

module.exports = { SourceRuntime }
