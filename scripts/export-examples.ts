import { mkdirSync, writeFileSync } from 'node:fs'
import { studioExamples } from '../studio/examples.ts'
mkdirSync('examples/studio', { recursive: true })
for (const doc of studioExamples)
  writeFileSync(
    'examples/studio/' + doc.definition.id + '.json',
    JSON.stringify(doc, null, 2) + '\n',
  )
