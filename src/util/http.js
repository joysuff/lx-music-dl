'use strict'

/**
 * 极简 HTTP 封装：Promise 化 + 超时 + 重试 + 断点续传。
 * 仅依赖 Node 内置的 fetch（Node >= 18）。
 */

const fs = require('fs')
const { Readable, Transform } = require('stream')
const { pipeline } = require('stream/promises')

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const sleep = ms => new Promise(r => setTimeout(r, ms))

function buildBody (body, headers) {
  if (body == null) return undefined
  if (typeof body === 'string' || Buffer.isBuffer(body) || body instanceof URLSearchParams) return body
  if (body instanceof FormData) return body
  headers['Content-Type'] = headers['Content-Type'] || 'application/json'
  return JSON.stringify(body)
}

async function request (url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeout = 20000,
    retries = 1,
    binary = false,
  } = options

  const h = { 'User-Agent': DEFAULT_UA, ...headers }
  const payload = buildBody(body, h)

  let lastErr
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeout)
    try {
      const res = await fetch(url, { method, headers: h, body: payload, signal: ac.signal, redirect: 'follow' })
      const buf = Buffer.from(await res.arrayBuffer())
      return {
        statusCode: res.status,
        statusMessage: res.statusText,
        headers: Object.fromEntries(res.headers.entries()),
        buf,
        body: binary ? buf : buf.toString('utf8'),
        url: res.url,
      }
    } catch (err) {
      lastErr = err
      if (attempt < retries) await sleep(400 * (attempt + 1))
    } finally {
      clearTimeout(timer)
    }
  }
  throw new Error(`请求失败: ${url} (${lastErr && lastErr.message})`)
}

async function json (url, options = {}) {
  const res = await request(url, options)
  const text = res.body.replace(/^\uFEFF/, '').trim()
  try {
    return JSON.parse(text)
  } catch {
    // 兼容 JSONP / 前后带杂字符的响应
    const m = text.match(/^[^({]*\(([\s\S]*)\)[^)]*$/) || text.match(/\{[\s\S]*\}/)
    if (m) {
      try { return JSON.parse(m[1] || m[0]) } catch {}
    }
    throw new Error(`响应不是合法 JSON: ${url}\n${text.slice(0, 200)}`)
  }
}

async function downloadOnce (url, filePath, options = {}) {
  const { headers = {}, timeout = 180000, onProgress, startByte = 0 } = options

  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeout)
  try {
    const h = { 'User-Agent': DEFAULT_UA, ...headers }
    if (startByte > 0) h.Range = `bytes=${startByte}-`

    const res = await fetch(url, { headers: h, signal: ac.signal, redirect: 'follow' })
    if (!res.ok) throw new Error(`下载失败 HTTP ${res.status} ${res.statusText}`)
    if (!res.body) throw new Error('响应没有数据流')

    // 服务端不支持 Range 时会返回 200，此时必须从头写
    const resumed = startByte > 0 && res.status === 206
    const already = resumed ? startByte : 0

    const contentLength = Number(res.headers.get('content-length')) || 0
    const total = contentLength + already
    let received = already

    const counter = new Transform({
      transform (chunk, enc, cb) {
        received += chunk.length
        if (onProgress) onProgress(received, total)
        cb(null, chunk)
      },
    })

    await pipeline(
      Readable.fromWeb(res.body),
      counter,
      fs.createWriteStream(filePath, { flags: resumed ? 'a' : 'w' })
    )

    // 服务端给了长度就校验，避免半截文件被当成成功
    if (contentLength > 0 && received !== total) {
      throw new Error(`连接中断（${received}/${total} 字节）`)
    }
    return { size: received, contentType: res.headers.get('content-type') }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 流式下载到文件，支持断点续传与自动重试。
 * @param {{minSize?:number}} options minSize 用于识别被 CDN 截断的不完整文件
 * @returns {Promise<{size:number, contentType:string}>}
 */
async function download (url, filePath, options = {}) {
  const { retries = 2, minSize = 0 } = options
  let lastErr
  for (let attempt = 0; attempt <= retries; attempt++) {
    let startByte = 0
    try {
      if (attempt > 0 && fs.existsSync(filePath)) {
        startByte = fs.statSync(filePath).size
        // 已下载部分过小说明是无效数据，直接重来
        if (startByte < minSize) {
          fs.unlinkSync(filePath)
          startByte = 0
        }
      }
      const res = await downloadOnce(url, filePath, { ...options, startByte })
      if (minSize && res.size < minSize) throw new Error(`文件不完整（${res.size} 字节）`)
      return res
    } catch (err) {
      lastErr = err
      if (attempt < retries) await sleep(800 * (attempt + 1))
    }
  }
  try { fs.unlinkSync(filePath) } catch {}
  throw lastErr
}

module.exports = { request, json, download, DEFAULT_UA }
