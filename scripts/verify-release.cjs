'use strict'

const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const repo = 'asunoaim/clip2short'
const releases = 'https://github.com/' + repo + '/releases'

function checkFiles(root) {
  const read = file => readFileSync(join(root, file), 'utf8')
  const { version } = JSON.parse(read('package.json'))
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a stable version in package.json')
  const tag = 'v' + version
  const name = 'Clip2Short-Setup-' + version + '-x64.exe'
  const notes = releases + '/tag/' + tag
  const url = releases + '/download/' + tag + '/' + name
  const lock = JSON.parse(read('package-lock.json'))
  const template = require(join(root, 'electron-builder.config.cjs')).win.artifactName
  const errors = []
  if (lock.version !== version || lock.packages?.['']?.version !== version) {
    errors.push('Update the root versions in package-lock.json to ' + version)
  }
  if (template.replace('${version}', version).replace('${ext}', 'exe') !== name) {
    errors.push('Check the Windows installer name in electron-builder.config.cjs. Expected ' + name)
  }
  const readme = read('README.md')
  const guide = read('docs/install.md')
  if (!readme.includes('[Download Clip2Short](' + url + ')')) {
    errors.push('Update the README.md download link to ' + url)
  }
  if (!readme.includes('[Release notes and checksum](' + notes + ')')) {
    errors.push('Update the README.md release notes link to ' + notes)
  }
  if (!guide.includes('[' + version + ' release](' + notes + ')')) {
    errors.push('Update the docs/install.md release link and version to ' + tag)
  }
  const installers = guide.match(/Clip2Short-Setup-[^\s`]+?\.exe/g) ?? []
  if (installers.length < 2 || installers.some(file => file !== name)) {
    errors.push('Use ' + name + ' for both the download and checksum example in docs/install.md')
  }
  if (errors.length) throw new Error(errors.join('\n'))
  return { tag, name, url, notes }
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(300000) })
  if (!response.ok) throw new Error('GitHub returned ' + response.status + ' for ' + url)
  return response
}

async function checkPublished({ tag, name, url, notes }) {
  const latest = await (await download('https://api.github.com/repos/' + repo + '/releases/latest')).json()
  if (latest.tag_name !== tag || latest.draft || latest.prerelease) {
    throw new Error('Expected ' + tag + ' as the latest stable release. Found ' + latest.tag_name)
  }
  if (!latest.body?.trim() || latest.html_url !== notes) throw new Error('Check the published release notes for ' + tag)
  const asset = latest.assets.find(item => item.name === name)
  if (asset?.browser_download_url !== url) throw new Error('Missing published installer ' + name)
  const sums = await (await download(releases + '/download/' + tag + '/SHA256SUMS.txt')).text()
  const line = sums.split(/\r?\n/).map(entry => /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(entry.trim()))
    .find(match => match?.[2] === name)
  if (!line) throw new Error('Missing SHA256SUMS.txt entry for ' + name)
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of (await download(url)).body) {
    size += chunk.length
    hash.update(chunk)
  }
  const digest = hash.digest('hex')
  if (!size || size !== asset.size || digest !== line[1].toLowerCase() || asset.digest !== 'sha256:' + digest) {
    throw new Error('The downloaded installer does not match the published size and checksums')
  }
  console.log('Verified the published notes and ' + size + ' installer bytes for ' + tag)
}

async function main() {
  const files = checkFiles(process.cwd())
  console.log('Release files match ' + files.name)
  if (process.argv.includes('--published')) await checkPublished(files)
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}

module.exports = { checkFiles, checkPublished }
