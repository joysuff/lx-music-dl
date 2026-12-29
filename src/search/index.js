'use strict'

const kw = require('./kw')
const kg = require('./kg')
const tx = require('./tx')
const wy = require('./wy')
const mg = require('./mg')

const PLATFORMS = {
  kw: { name: '酷我音乐', module: kw },
  kg: { name: '酷狗音乐', module: kg },
  tx: { name: 'QQ音乐', module: tx },
  wy: { name: '网易云音乐', module: wy },
  mg: { name: '咪咕音乐', module: mg },
}

const ALL_SOURCES = Object.keys(PLATFORMS)

function platformName (source) {
  return (PLATFORMS[source] && PLATFORMS[source].name) || source
}

/** 单平台搜索 */
async function searchOne (source, keyword, page = 1, limit = 20) {
  const p = PLATFORMS[source]
  if (!p) throw new Error(`不支持的平台: ${source}`)
  const res = await p.module.search(keyword, page, limit)
  return { ...res, platformName: p.name }
}

/**
 * 多平台并行搜索。
 * 返回 { items: [...], errors: [{source, message}] }
 */
async function searchAll (keyword, options = {}) {
  const { sources = ALL_SOURCES, page = 1, limit = 20, concurrency = 5 } = options
  const results = []
  const errors = []

  const queue = [...sources]
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length) {
      const source = queue.shift()
      try {
        const res = await searchOne(source, keyword, page, limit)
        results.push(res)
      } catch (err) {
        errors.push({ source, message: err.message })
      }
    }
  })
  await Promise.all(workers)

  // 按「请求时的平台顺序」排列（-s wy,tx,kg 就优先网易云），默认仍是 ALL_SOURCES 顺序
  const order = sources.slice()
  const rank = s => {
    const i = order.indexOf(s)
    return i === -1 ? order.length + ALL_SOURCES.indexOf(s) : i
  }
  results.sort((a, b) => rank(a.source) - rank(b.source))
  const items = []
  for (const res of results) {
    for (const item of res.list) items.push(item)
  }
  return { items, platforms: results, errors }
}

module.exports = { searchOne, searchAll, platformName, PLATFORMS, ALL_SOURCES }
