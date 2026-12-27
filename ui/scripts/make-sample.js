// Writes src/sample.json, and an indented copy for people to read in example/checkout-payments.json: a made-up pull request run through the real pipeline with canned answers.
// Run `npm run sample` after a change to the model, so the app and its tests see the current shape.
import fs from 'node:fs'
import { acquireLocal } from '../../src/acquire.js'
import { build } from '../../src/pipeline.js'
import { toJson } from '../../src/render.js'
import { makeRepo, tmp } from '../../test/helpers.js'

const before = {
  'src/routes.ts': 'import { charge } from "./pay";\n\nexport function register(app) {\n  app.post("/checkout", (req, res) => res.send(charge(req.body)));\n}\n',
  'src/pay.ts': 'import { gateway } from "./gateway";\nimport { saveOrder } from "./orders";\n\nexport function charge(order) {\n  const receipt = gateway.charge(order.total);\n  saveOrder(order, receipt);\n  return receipt;\n}\n',
  'src/gateway.ts': 'export const gateway = {\n  charge: (total) => fetch("https://pay.example/charge", { method: "POST", body: String(total) }),\n};\n',
  'src/orders.ts': 'import { db } from "./db";\n\nexport function saveOrder(order, receipt) {\n  return db.insert("orders", { ...order, receipt });\n}\n',
  'src/db.ts': 'export const db = { insert: (table, row) => ({ table, row }), find: (table, where) => [] };\n',
  'src/util.ts': 'export function add(a, b) { return a + b; }\n',
  'src/limits.ts': 'export const MAX_ITEMS = 10;\n',
  'test/pay.test.ts': 'test("charges the total", () => {});\n',
  'docs/pay.md': '# Payments\n\nEvery order is charged.\n',
  'package-lock.json': '{ "lockfileVersion": 2 }\n',
}
const after = {
  ...before,
  'src/pay.ts': 'import { gateway } from "./gateway";\nimport { saveOrder, saveFailed } from "./orders";\n\nexport function charge(order) {\n  if (order.total <= 0) {\n    throw new Error("Nothing to charge");\n  }\n  try {\n    const receipt = gateway.charge(order.total);\n    saveOrder(order, receipt);\n    return receipt;\n  } catch (err) {\n    saveFailed(order, err);\n    throw err;\n  }\n}\n',
  'src/orders.ts': 'import { db } from "./db";\n\nexport function saveOrder(order, receipt) {\n  return db.insert("orders", { ...order, receipt });\n}\n\nexport function saveFailed(order, err) {\n  return db.insert("failed_payments", { order, reason: err.message });\n}\n\nexport const failedOrders = () => db.find("failed_payments", {});\n',
  'src/worker.ts': 'import { failedOrders } from "./orders";\nimport { charge } from "./pay";\n\nexport function nightly() {\n  for (const { order } of failedOrders()) {\n    charge(order);\n  }\n}\n',
  'src/util.ts': 'export function add(a, b) {\n  return a + b;\n}\n',
  'src/limits.ts': 'export const MAX_ITEMS = 25;\n',
  'test/pay.test.ts': 'test("charges the total", () => {});\ntest("refuses an empty order", () => {});\n',
  'docs/pay.md': '# Payments\n\nEvery order is charged. Empty orders are refused.\n',
  'package-lock.json': '{ "lockfileVersion": 3 }\n',
}
const cite = (side, file, quote) => {
  const text = (side === 'before' ? before : after)[file], at = text.indexOf(quote)
  if (at < 0) throw new Error(`Not in ${file} (${side}): ${quote}`)
  const start = text.slice(0, at).split('\n').length
  return { side, file, start, end: start + quote.split('\n').length - 1, quote }
}
const b = (file, quote) => cite('before', file, quote), a = (file, quote) => cite('after', file, quote)
const route = 'app.post("/checkout"', total = 'if (order.total <= 0) {', pay = 'gateway.charge(order.total)', failed = 'saveFailed(order, err);'

const checkout = {
  isNew: false,
  before: [{ text: 'Every order was sent to the payment gateway, whatever its total.', ...b('src/pay.ts', pay) }],
  after: [
    { text: 'An order with a total of zero or less is refused before the gateway is called.', ...a('src/pay.ts', total) },
    { text: 'When the gateway fails, the order is saved as a failed payment and the error is raised again.', ...a('src/pay.ts', failed) },
  ],
  cases: [{ text: 'Empty order: raises "Nothing to charge".', ...a('src/pay.ts', 'throw new Error("Nothing to charge");') }],
  callers: [{ text: 'The checkout route calls charge.', ...a('src/routes.ts', route) }],
  couldNotTrace: [{ what: 'What the gateway does with a repeated charge.', whereToLook: 'The payment provider\'s documentation.' }],
  steps: [
    { id: 'route', name: 'Checkout requested', before: b('src/routes.ts', route), after: a('src/routes.ts', route) },
    { id: 'check', name: 'Check the total', after: a('src/pay.ts', total) },
    { id: 'refuse', name: 'Refuse the order', after: a('src/pay.ts', 'throw new Error("Nothing to charge");') },
    { id: 'charge', name: 'Charge the card', before: b('src/pay.ts', pay), after: a('src/pay.ts', pay) },
    { id: 'save', name: 'Save the order', before: b('src/orders.ts', 'db.insert("orders"'), after: a('src/orders.ts', 'db.insert("orders"') },
    { id: 'failed', name: 'Save as failed payment', after: a('src/pay.ts', failed) },
  ],
  links: [
    { from: 'route', to: 'charge', route: 'before' }, { from: 'route', to: 'check', route: 'after' },
    { from: 'check', to: 'charge', route: 'after', when: 'total above zero', cite: a('src/pay.ts', total) },
    { from: 'check', to: 'refuse', route: 'after', when: 'zero or less', cite: a('src/pay.ts', total) },
    { from: 'charge', to: 'save', route: 'both' },
    { from: 'charge', to: 'failed', route: 'after', when: 'gateway fails', cite: a('src/pay.ts', '} catch (err) {') },
  ],
}
const retry = {
  isNew: true, before: [], callers: [], couldNotTrace: [{ what: 'What starts the nightly job.', whereToLook: 'The deployment\'s scheduler settings.' }],
  after: [{ text: 'Each night every failed payment is charged again.', ...a('src/worker.ts', 'for (const { order } of failedOrders()) {') }],
  cases: [{ text: 'One order that fails again stops the rest of the run, because charge raises the error.', ...a('src/worker.ts', 'charge(order);') }],
  steps: [
    { id: 'night', name: 'Nightly job runs', after: a('src/worker.ts', 'export function nightly() {') },
    { id: 'list', name: 'Read failed payments', after: a('src/orders.ts', 'db.find("failed_payments", {})') },
    { id: 'again', name: 'Charge again', after: a('src/worker.ts', 'charge(order);') },
  ],
  links: [{ from: 'night', to: 'list', route: 'after' }, { from: 'list', to: 'again', route: 'after' }],
}
const app = {
  parts: [
    { id: 'web', name: 'Checkout route', kind: 'start', paths: ['src/routes.ts'] },
    { id: 'job', name: 'Nightly job', kind: 'start', paths: ['src/worker.ts'] },
    { id: 'pay', name: 'Payments', kind: 'work', paths: ['src/pay.ts', 'src/gateway.ts'] },
    { id: 'orders', name: 'Order store', kind: 'data', paths: ['src/orders.ts', 'src/db.ts'] },
    { id: 'provider', name: 'Payment provider', kind: 'outside', paths: [], after: a('src/gateway.ts', 'fetch("https://pay.example/charge"') },
  ],
  connections: [
    { from: 'web', to: 'pay', before: b('src/routes.ts', route), after: a('src/routes.ts', route) },
    { from: 'job', to: 'pay', after: a('src/worker.ts', 'charge(order);') },
    { from: 'pay', to: 'orders', before: b('src/pay.ts', 'saveOrder(order, receipt);'), after: a('src/pay.ts', 'saveOrder(order, receipt);') },
    { from: 'pay', to: 'provider', after: a('src/gateway.ts', 'fetch("https://pay.example/charge"') },
  ],
}
const run = async ({ schema, prompt }) => {
  if (schema.required.includes('parts')) return app
  if (schema.required.includes('isNew')) return prompt.includes('Nightly retry') ? retry : checkout
  if (!schema.required.includes('flows')) throw new Error('Unexpected question')
  const regions = JSON.parse(fs.readFileSync(prompt.match(/- (\S+regions\.json)/)[1], 'utf8'))
  const ids = (...files) => regions.filter((r) => files.includes(r.file)).map((r) => r.id)
  return {
    flows: [
      { title: 'Checkout charges the customer', entry: a('src/routes.ts', route), regions: ids('src/pay.ts', 'src/orders.ts') },
      { title: 'Nightly retry of failed payments', entry: a('src/worker.ts', 'export function nightly() {'), regions: ids('src/worker.ts', 'src/orders.ts') },
    ],
    outside: [{ title: 'Tests', why: 'A test for the refused order.', regions: ids('test/pay.test.ts') }],
    startNotFound: [{ regions: ids('src/limits.ts'), whereToLook: 'Nothing in the repository reads MAX_ITEMS. Search the services that import this package.' }],
  }
}

const repo = makeRepo(), from = repo.commit(before), to = repo.commit(after)
process.env.PRWALK_CACHE = tmp('prwalk-sample-')
const src = acquireLocal(repo.dir, from, to)
src.meta.title = 'Sample: refuse empty orders and retry failed payments'
const model = await build(src, { run })
if (model.removedStatements || model.notes.length) throw new Error(`The sample's own quotes failed: ${JSON.stringify([model.removedStatements, model.notes])}`)
const json = toJson(model)
fs.writeFileSync(new URL('../src/sample.json', import.meta.url), json)
fs.writeFileSync(new URL('../../example/checkout-payments.json', import.meta.url), JSON.stringify(JSON.parse(json), null, 2) + '\n')
