import type { StaffEnv } from '../middleware/auth.js'
import { Hono } from 'hono'
import type { InventoryService } from '../services/inventory.service.js'
import { body, collection, id, pagination } from '../validators/common.js'
import { inventoryInput, locationEditInput, locationMoveInput, transactionInput } from '../validators/inventory.js'

export function inventoryRoutes(service: InventoryService) {
  const router = new Hono<StaffEnv>()
  router.get('/', async (c) => {
    const p = pagination(c)
    return c.json(collection(await service.list(p), p))
  })
  router.get('/locations', async (c) => {
    const p = pagination(c)
    return c.json(collection(await service.locations(p), p))
  })
  router.patch('/locations', async (c) => {
    const { from, to } = locationEditInput(await body(c))
    return c.json({ data: await service.editLocation(from, to) })
  })
  router.post('/:id/locations/move', async (c) => {
    const recordId = id(c.req.param('id'))
    return c.json({ data: await service.moveLocation(recordId, locationMoveInput(await body(c))) })
  })
  router.get('/:id', async (c) => c.json({ data: await service.get(id(c.req.param('id'))) }))
  router.patch('/:id', async (c) => {
    const recordId = id(c.req.param('id'))
    return c.json({ data: await service.update(recordId, inventoryInput(await body(c)), c.get('staff').id) })
  })
  router.get('/:id/history', async (c) => {
    const recordId = id(c.req.param('id'))
    const p = pagination(c)
    return c.json(collection(await service.transactions(recordId, p), p))
  })
  router.get('/:id/transactions', async (c) => {
    const recordId = id(c.req.param('id'))
    const p = pagination(c)
    return c.json(collection(await service.transactions(recordId, p), p))
  })
  router.post('/:id/transactions', async (c) => {
    const recordId = id(c.req.param('id'))
    return c.json({ data: await service.transact(recordId, transactionInput(await body(c)), c.get('staff').id) }, 201)
  })
  return router
}
