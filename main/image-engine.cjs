'use strict'

const sharp = require('sharp')
// A source path can be replaced or removed immediately after indexing.
// Retain in-memory work, never retain a file handle across operations.
sharp.cache({ files: 0 })
module.exports = sharp
