'use strict'

/**
 * 音源脚本运行 worker。
 * 每个音源脚本独立一个 worker，避免多个脚本争抢 globalThis.lx 的事件处理器。
 */

const { parentPort, workerData } = require('worker_threads')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const { createHost } = require('./lx-host')

const { scriptPath, sourceName } = workerData

function readScriptInfo (file) {
  const raw = fs.readFileSync(file, 'utf8')
  const head = raw.slice(0, 3000)
  const pick = (re) => { const m = head.match(re); return m ? m[1].trim() : '' }
  return {
    name: pick(/@name\s+([^\r\n*]+)/) || sourceName,
    version: pick(/@version\s+([^\s*\r\n]+)/) || '1.0.0',
    description: pick(/@description\s+([^\r\n*]+)/),
    author: pick(/@author\s+([^\r\n*]+)/),
    homepage: pick(/@homepage\s+([^\s*\r\n]+)/),
    hash: crypto.createHash('md5').update(raw).digest('hex').slice(0, 12),
  }
}

const scriptInfo = readScriptInfo(path.resolve(scriptPath))

const host = createHost({
  scriptInfo,
  onSend (eventName, data) {
    if (eventName === 'inited') {
      parentPort.postMessage({ type: 'inited', data })
    } else if (eventName === 'updateAlert') {
      parentPort.postMessage({ type: 'alert', data })
    }
  },
  onLog (msg) {
    parentPort.postMessage({ type: 'log', data: msg })
  },
})

globalThis.lx = host.lx
globalThis.window = globalThis
globalThis.self = globalThis

// 音源脚本的 console 输出重定向到主进程日志，避免污染 CLI 的 stdout（尤其是 --json）
const forward = (level) => (...args) => {
  parentPort.postMessage({
    type: 'log',
    data: `[${scriptInfo.name}] ` + args.map(a => (typeof a === 'string' ? a : safeStringify(a))).join(' '),
    level,
  })
}
console.log = forward('log')
console.info = forward('info')
console.warn = forward('warn')
console.error = forward('error')
console.debug = forward('debug')

function safeStringify (obj) {
  try { return JSON.stringify(obj) } catch { return String(obj) }
}

try {
  require(path.resolve(scriptPath))
} catch (err) {
  parentPort.postMessage({
    type: 'error',
    data: { message: err.message, stack: String(err.stack).split('\n').slice(0, 6).join('\n') },
  })
  process.exit(1)
}

parentPort.on('message', async (msg) => {
  if (!msg || msg.type !== 'request') return
  const { id, action, payload } = msg
  const handler = host.handlers.get(host.lx.EVENT_NAMES.request)
  if (!handler) {
    parentPort.postMessage({ id, ok: false, error: '音源未注册 request 处理器' })
    return
  }
  try {
    const data = await handler({ action, ...payload })
    parentPort.postMessage({ id, ok: true, data })
  } catch (err) {
    parentPort.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) })
  }
})

parentPort.postMessage({ type: 'ready', sourceName, scriptInfo })
