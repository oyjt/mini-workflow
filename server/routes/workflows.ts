import { Hono } from 'hono'
import { z } from 'zod'
import { idSchema } from '../../src/schema.ts'
import { documentSchema, validateDocument } from '../../studio/document.ts'
import { StudioError, type StudioStore } from '../storage.ts'
export function workflowRoutes(store: StudioStore) {
  const app = new Hono()
  app.get('/', (c) => c.json(store.listDocuments()))
  app.post('/', async (c) =>
    c.json(store.createDocument(documentSchema.parse(await c.req.json())), 201),
  )
  app.get('/:id', (c) => c.json(store.getDocument(idSchema.parse(c.req.param('id')))))
  app.put('/:id', async (c) => {
    const id = idSchema.parse(c.req.param('id'))
    const doc = documentSchema.parse(await c.req.json())
    if (doc.definition.id !== id) throw new StudioError('ID 不匹配')
    return c.json(store.updateDocument(doc))
  })
  app.delete('/:id', async (c) => {
    const id = idSchema.parse(c.req.param('id'))
    const { version } = z.strictObject({ version: z.int().positive() }).parse(await c.req.json())
    store.deleteDocument(id, version)
    return c.json({ deleted: true })
  })
  app.post('/:id/validate', async (c) => {
    const doc = validateDocument(await c.req.json())
    if (doc.definition.id !== idSchema.parse(c.req.param('id'))) throw new StudioError('ID 不匹配')
    return c.json({ valid: true })
  })
  return app
}
