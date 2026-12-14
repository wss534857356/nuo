import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const notice = /^(?:licen[cs]e|copying|notice|third[-_ ]?party[-_ ]?notices?)(?:\..+)?$/i
const optional = async path => readFile(path, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return ''
})

async function collectFiles(dir, files, add) {
  let count = 0
  for (const name of files.filter(f => notice.test(basename(f))).sort()) {
    const body = await optional(join(dir, name))
    if (body.trim()) {
      add(body)
      count++
    }
  }
  return count
}

// Only use the published dependencies, including self-contained .NET runtime
// packs (which are absent from project.assets.json's libraries section).
async function windowsNotices(out, add, project) {
  const windowsDir = project.windowsDir ?? join(project.source, 'windows')
  const assets = JSON.parse(await optional(join(root, windowsDir, 'obj/project.assets.json')) || '{}')
  const deps = JSON.parse(await optional(join(out, project.name + '.deps.json')) || '{}')
  const libraries = deps.libraries ?? assets.libraries
  if (!libraries) throw new Error('Publish or restore the Windows project first')
  for (const key of Object.keys(libraries).sort()) {
    if (!['package', 'runtimepack'].includes(libraries[key].type)) continue
    const id = key.replace(/^runtimepack\./, '')
    const lib = assets.libraries?.[id]
    const label = 'NuGet  ' + id
    let metadata = ''
    let found = false
    for (const folder of Object.keys(assets.packageFolders ?? {})) {
      const dir = join(folder, lib?.path ?? id.toLowerCase())
      const files = lib?.files ?? await readdir(dir).catch(error => {
        if (error.code !== 'ENOENT') throw error
        return []
      })
      if (await collectFiles(dir, files, body => add(label, body))) {
        found = true
        break
      }
      const spec = files.find(f => f.endsWith('.nuspec'))
      if (spec) metadata = await optional(join(dir, spec)) || metadata
    }
    if (found) continue
    // Some packages ship only license metadata or an upstream URL.
    const fields = [...metadata.matchAll(/<(license|licenseUrl|copyright)\b[^>]*>([^<]+)<\/\1>/gi)]
      .map(m => m[2].replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'))
      .filter(s => !s.includes('aka.ms/deprecateLicenseUrl'))
    add(label, [...fields, 'https://www.nuget.org/packages/' + id].join('\n'))
  }
}

export async function writeNotices(target, project = {source:'',prefix:'',name:'Paper'}) {
  if (target !== 'web' && target !== 'windows') throw new Error('Expected web or windows')
  const out = join(root, 'dist', project.prefix + target)
  const groups = new Map()
  function add(label, text) {
    // Normalize line endings and discard the decorative rule after CanvasKit's license.
    const body = text.replace(/\r\n?/g, '\n').trim().replace(/\n-{20,}$/, '').trimEnd()
    if (!groups.has(body)) groups.set(body, new Set())
    groups.get(body).add(label)
  }
  const packages = ['react', 'react-reconciler', 'scheduler']
  if(project.name==='PaperHost') packages.push('@chenglou/pretext')
  if (target === 'web') {
    if (!project.windowsDir) packages.push('react-dom')
    packages.push('canvaskit-wasm')
  }
  for (const name of packages) {
    const dir = join(root, 'node_modules', name)
    const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    const label = 'npm  ' + pkg.name + '@' + pkg.version + '  (' + pkg.license + ')'
    if (!await collectFiles(dir, await readdir(dir), body => add(label, body))) {
      add(label, 'https://www.npmjs.com/package/' + pkg.name)
    }
  }
  if (target === 'windows') await windowsNotices(out, add, project)
  const sections = [project.name + ' · Third-party notices · ' + target]
  for (const [body, labels] of groups) {
    sections.push([...labels].join('\n') + '\n\n' + body)
  }
  const text = sections.join('\n\n' + '='.repeat(72) + '\n\n') + '\n'
  await mkdir(out, { recursive: true })
  await writeFile(join(out, 'THIRD-PARTY-NOTICES.txt'), text)
  return text
}
