'use strict'

const path = require('path')
const os = require('os')

/**
 * 默认配置。
 * engines 为音源脚本列表，按 priority 从小到大尝试。
 */
const DEFAULT_CONFIG = {
  engines: [
    {
      name: 'fish',
      url: 'https://gh-proxy.org/raw.githubusercontent.com/pdone/lx-music-source/main/fish/latest.js',
      priority: 10,
      enabled: true,
    },
    {
      name: 'flower',
      url: 'https://gh-proxy.org/raw.githubusercontent.com/pdone/lx-music-source/main/flower/latest.js',
      priority: 20,
      enabled: true,
    },
  ],
  // 音源脚本缓存目录
  sourceDir: path.join(__dirname, '..', 'sources'),
  // 默认下载目录
  downloadDir: path.join(process.cwd(), 'downloads'),
  // 默认音质优先级（从高到低）
  qualityPriority: ['flac24bit', 'flac', '320k', '128k'],
  // 音源请求超时
  requestTimeout: 30000,
  // 下载失败重试次数
  downloadRetries: 2,
  // 封面超过该大小（字节）时跳过内嵌
  maxPicSize: 8 * 1024 * 1024,
  // 是否在文件名中带上音质
  qualityInFileName: false,
  // 临时目录
  tempDir: os.tmpdir(),
}

function mergeConfig (base, patch) {
  const out = { ...base, ...patch }
  if (patch && patch.engines) out.engines = patch.engines
  return out
}

/** 读取用户目录下的 lx-dl.config.json（可选） */
function loadConfig (extra = {}) {
  const fs = require('fs')
  const candidates = [
    path.join(process.cwd(), 'lx-dl.config.json'),
    path.join(__dirname, '..', 'lx-dl.config.json'),
  ]
  let userConfig = {}
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      try {
        userConfig = JSON.parse(fs.readFileSync(file, 'utf8'))
        break
      } catch (err) {
        throw new Error(`配置文件解析失败 ${file}: ${err.message}`)
      }
    }
  }
  return mergeConfig(DEFAULT_CONFIG, { ...userConfig, ...extra })
}

module.exports = { loadConfig, DEFAULT_CONFIG }
