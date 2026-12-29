'use strict'

/**
 * 构造洛雪音乐（lx-music）自定义音源所需的 globalThis.lx 宿主环境。
 * 参考 lx-music 自定义源 API：EVENT_NAMES / on / send / request / utils / env / version
 */

const zlib = require('zlib')
const crypto = require('crypto')

const EVENT_NAMES = {
  request: 'request',
  inited: 'inited',
  updateAlert: 'updateAlert',
}

function createHost ({ onSend, onLog, version = '2.11.0', scriptInfo = {} }) {
  const handlers = new Map()

  async function rawRequest (url, options = {}) {
    const {
      method = 'GET',
      headers = {},
      body,
      form,
      formData,
      timeout = 15000,
      binary = false,
    } = options

    const h = { ...headers }
    let payload
    if (body != null) {
      if (typeof body === 'string' || Buffer.isBuffer(body)) {
        payload = body
      } else if (body instanceof URLSearchParams) {
        payload = body.toString()
        h['Content-Type'] = h['Content-Type'] || 'application/x-www-form-urlencoded'
      } else {
        payload = JSON.stringify(body)
        h['Content-Type'] = h['Content-Type'] || 'application/json'
      }
    } else if (form) {
      payload = new URLSearchParams(form).toString()
      h['Content-Type'] = h['Content-Type'] || 'application/x-www-form-urlencoded'
    } else if (formData) {
      const fd = new FormData()
      for (const [k, v] of Object.entries(formData)) fd.append(k, v)
      payload = fd
    }

    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeout)
    try {
      const res = await fetch(url, { method, headers: h, body: payload, signal: ac.signal, redirect: 'follow' })
      const buf = Buffer.from(await res.arrayBuffer())
      const headersObj = Object.fromEntries(res.headers.entries())
      const resp = {
        statusCode: res.status,
        statusMessage: res.statusText,
        headers: headersObj,
        bytes: buf.length,
        raw: buf,
      }
      return { resp, text: buf.toString('utf8'), buf }
    } finally {
      clearTimeout(timer)
    }
  }

  const lx = {
    EVENT_NAMES,
    env: 'desktop',
    version,
    // 新版洛雪（>= 2.9）为音源提供脚本自身的信息，部分音源（如 flower）强依赖
    currentScriptInfo: {
      name: scriptInfo.name || 'custom-source',
      description: scriptInfo.description || '',
      version: scriptInfo.version || '1.0.0',
      author: scriptInfo.author || '',
      homepage: scriptInfo.homepage || '',
      rawScript: '',
      hash: scriptInfo.hash || '',
    },
    on (eventName, handler) {
      if (typeof handler !== 'function') return
      handlers.set(eventName, handler)
    },
    send (eventName, data) {
      try { onSend?.(eventName, data) } catch (e) { onLog?.('send error: ' + e.message) }
    },
    request (url, options, callback) {
      const p = rawRequest(url, options || {})
      if (typeof callback === 'function') {
        p.then(({ resp, text, buf }) => callback(null, resp, (options && options.binary) ? buf : text))
          .catch(err => callback(err, null, null))
      }
      return p.then(({ resp, text }) => ({
        statusCode: resp.statusCode,
        headers: resp.headers,
        body: text,
      }))
    },
    utils: {
      crypto: {
        aesEncrypt (buffer, mode, key, iv) {
          const cipher = crypto.createCipheriv(mode, key, iv)
          return Buffer.concat([cipher.update(buffer), cipher.final()])
        },
        aesDecrypt (buffer, mode, key, iv) {
          const decipher = crypto.createDecipheriv(mode, key, iv)
          return Buffer.concat([decipher.update(buffer), decipher.final()])
        },
        rsaEncrypt (buffer, key) {
          return crypto.publicEncrypt({ key, padding: crypto.constants.RSA_NO_PADDING }, buffer)
        },
        randomBytes (size) {
          return crypto.randomBytes(size)
        },
        md5 (str) {
          return crypto.createHash('md5').update(str).digest('hex')
        },
      },
      buffer: {
        from (...args) { return Buffer.from(...args) },
        bufToString (buf, format) { return Buffer.from(buf, 'binary').toString(format) },
      },
      zlib: {
        inflate: zlib.inflate,
        inflateSync: zlib.inflateSync,
        deflate: zlib.deflate,
        deflateSync: zlib.deflateSync,
        gunzip: zlib.gunzip,
        gzip: zlib.gzip,
      },
    },
  }

  return { lx, handlers }
}

module.exports = { createHost, EVENT_NAMES }
