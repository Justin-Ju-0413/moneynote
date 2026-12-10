// Publish recognition assets locally. Vite serves these files on demand in both web and desktop builds.
import { mkdir, copyFile, readdir, access } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'public', 'recognition')
await mkdir(output, { recursive: true })
async function copy(source, name) {
  await copyFile(join(root, 'node_modules', source), join(output, name))
}
await copy('pdfjs-dist/build/pdf.worker.min.mjs', 'pdf.worker.min.mjs')
await copy('tesseract.js/dist/worker.min.js', 'worker.min.js')
for (const name of await readdir(join(root, 'node_modules/tesseract.js-core'))) {
  if (/\.wasm(?:\.js)?$/.test(name)) await copy('tesseract.js-core/' + name, name)
}
for (const lang of ['eng', 'chi_sim']) {
  const pkg = '@tesseract.js-data/' + lang
  const name = lang + '.traineddata.gz'
  const source = join(pkg, '4.0.0_best_int', name)
  await access(join(root, 'node_modules', source))
  await copy(source, name)
}

