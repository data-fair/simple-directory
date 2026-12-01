import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { Router } from 'express'
import { session, createStatusHandler } from '@data-fair/lib-express/index.js'
import { ownChecks } from './health.ts'

const router = Router()
export default router

// All routes in the router are only for the super admins of the service
router.use(async (req, res, next) => {
  await session.reqAdminMode(req)
  next()
})

let info: Record<string, string> = { version: process.env.NODE_ENV ?? 'development' }
if (process.env.NODE_ENV === 'production') {
  try {
    info = JSON.parse(await readFile(resolve(import.meta.dirname, '../../../BUILD.json'), 'utf8'))
  } catch {
    // an image built outside CI must start
    info = { version: 'unknown (built without CI)' }
  }
}
router.get('/info', (req, res) => {
  res.send(info)
})

router.get('/status', createStatusHandler(ownChecks))
