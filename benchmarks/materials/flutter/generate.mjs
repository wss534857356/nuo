// One source of geometry for the two renderer families.
import {readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {landscape,panel,sun} from '../../../example/react/materials/landscape.ts'
import {compileStyles} from '../../../runtime/scripts/styles.mjs'
import {resolveBackdrop} from '../../../runtime/packages/renderer/backdrop.ts'
const sheet=compileStyles(await readFile(new URL('../../../example/react/materials/panel.nuo.css',import.meta.url),'utf8'))
const {sigma,saturation,tint}=resolveBackdrop(sheet.filter)
const argb=color=>parseInt((color.slice(7)||'ff')+color.slice(1,7),16)
const serialize=runs=>JSON.stringify(runs.map(p=>[p.x,p.y,p.width,p.height,argb(p.fill)]))
const {sky,front,mark}=landscape(false)
const target=resolve(process.argv[2],'scene.dart')
await writeFile(target,[
  'const background = <List<num>>'+serialize([...sky,...sun(388,false),...front])+';',
  'const foreground = <List<num>>'+serialize(mark)+';',
  'const plate = <double>'+JSON.stringify([panel.x,panel.y,panel.width,panel.height,panel.radius])+';',
  'const color = '+argb(tint)+';',
  'const double sigma = '+sigma+';',
  'const double saturation = '+saturation+';',
].join('\n')+'\n')
