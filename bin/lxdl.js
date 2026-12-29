#!/usr/bin/env node
'use strict'

const { main } = require('../src/cli')

main(process.argv.slice(2))
  .then(code => { process.exitCode = code || 0 })
  .catch(err => {
    console.error(err)
    process.exitCode = 1
  })
