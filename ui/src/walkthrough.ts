// The file `prwalk --json` writes. It holds text from a pull request nobody has reviewed yet,
// so it is checked in full here, once, and the rest of the app can trust its shape.
import { z } from 'zod'
import { isPrUrl, parsePrUrl } from '@prwalk/link.js'

// The shared map code puts ids into SVG as they are, so nothing but plain characters may pass.
const id = z.string().regex(/^[A-Za-z0-9._-]+$/)
const sha = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)
const line = z.number().int().nonnegative()
const range = z.object({ start: line, end: line }).nullable()
const status = z.enum(['new', 'changed', 'same', 'removed', 'old-route', 'untraced', 'unconfirmed'])

const cite = z.object({ side: z.enum(['before', 'after']), file: z.string(), start: line, end: line, quote: z.string() })
const statement = cite.extend({ id, text: z.string() })
const region = z.object({
  id, file: z.string(), oldPath: z.string().nullable(), status: z.string(), label: z.string().nullable(),
  neutral: z.boolean(), nonCode: z.boolean(), before: range, after: range, symbol: z.string().nullable(), diff: z.string(),
})
const flow = z.object({
  id, title: z.string(), entry: cite, regionIds: z.array(id), isNew: z.boolean(),
  before: z.array(statement), after: z.array(statement), cases: z.array(statement), callers: z.array(statement),
  couldNotTrace: z.array(z.object({ what: z.string(), whereToLook: z.string() })),
  notDescribed: z.array(id), notOnMap: z.array(id),
  steps: z.array(z.object({ id, name: z.string().nullable(), status, before: cite.nullable(), after: cite.nullable(), citedFile: z.string().nullable() })),
  links: z.array(z.object({ from: id, to: id, route: z.enum(['before', 'after', 'both']), when: z.string().nullable(), cite: cite.nullable(), unconfirmed: z.boolean() })),
  possibleRefs: z.array(z.object({ name: z.string(), total: line, notSearched: z.boolean().optional(), hits: z.array(z.object({ file: z.string(), line, text: z.string() })) })),
})
const app = z.object({
  parts: z.array(z.object({
    id, name: z.string(), kind: z.enum(['start', 'work', 'data', 'outside']), status, files: line, paths: z.array(z.string()),
    before: cite.nullable(), after: cite.nullable(), regionIds: z.array(id), flowIds: z.array(id),
  })),
  connections: z.array(z.object({ from: id, to: id, status, before: cite.nullable(), after: cite.nullable() })),
  routes: z.array(z.object({ flowId: id, hops: z.array(z.object({ from: id, to: id, oldOnly: z.boolean() })) })),
  elsewhere: z.array(id), covered: line, total: line, leftOut: line, dropped: line,
})

const schema = z.object({
  prwalk: z.literal(1),
  meta: z.object({ title: z.string().optional(), url: z.string().refine(isPrUrl, 'its address is not a pull request').optional(), owner: z.string().optional(), repo: z.string().optional(), number: z.number().optional() }),
  base: sha, head: sha, builtAt: z.string(),
  regions: z.array(region), app: app.nullable(), flows: z.array(flow),
  outside: z.array(z.object({ title: z.string(), why: z.string(), regionIds: z.array(id) })),
  startNotFound: z.array(z.object({ whereToLook: z.string(), regionIds: z.array(id) })),
  notPlaced: z.array(id), neutral: z.array(id), nonCode: z.array(id),
  removedStatements: line, notes: z.array(z.string()),
  docs: z.object({ names: z.array(z.string()), notMentioned: z.array(z.object({ id, text: z.string(), flowId: id, flowTitle: z.string() })) }).nullable(),
}).superRefine((w, ctx) => {
  // Every id must lead somewhere, so no page has to handle a dangling one.
  const need = (known: Set<string>, ids: string[]) => {
    const lost = ids.find((x) => !known.has(x))
    if (lost !== undefined) ctx.addIssue(`"${lost}" is named but not in the file`)
  }
  need(new Set(w.regions.map((r) => r.id)), [
    ...[...w.flows, ...w.outside, ...w.startNotFound, ...(w.app?.parts ?? [])].flatMap((x) => x.regionIds),
    ...w.flows.flatMap((f) => [...f.notDescribed, ...f.notOnMap]), ...w.notPlaced, ...w.neutral, ...w.nonCode, ...(w.app?.elsewhere ?? []),
  ])
  need(new Set(w.flows.map((f) => f.id)), [...(w.app?.parts ?? []).flatMap((p) => p.flowIds), ...(w.app?.routes ?? []).map((r) => r.flowId), ...(w.docs?.notMentioned ?? []).map((s) => s.flowId)])
  need(new Set(w.app?.parts.map((p) => p.id)), [...(w.app?.connections ?? []), ...(w.app?.routes ?? []).flatMap((r) => r.hops)].flatMap((l) => [l.from, l.to]))
  for (const f of w.flows) need(new Set(f.steps.map((s) => s.id)), f.links.flatMap((l) => [l.from, l.to]))
})

export type Walkthrough = z.infer<typeof schema>
/** The site the pull request is on, as people call it. Empty for a local walkthrough. */
export const siteName = (w: Walkthrough) => (w.meta.url ? parsePrUrl(w.meta.url).name : '')

export type Region = z.infer<typeof region>
export type Flow = z.infer<typeof flow>
export type Cite = z.infer<typeof cite>
export type Statement = z.infer<typeof statement>

export function parseWalkthrough(text: string): Walkthrough {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Error('This is not a walkthrough file. Choose the .json file that prwalk --json wrote, not the .html page.') }
  const version = (data as { prwalk?: unknown } | null)?.prwalk
  if (version === undefined) throw new Error('This JSON file was not written by prwalk --json.')
  if (version !== 1) throw new Error('This file was written by a different version of prwalk. Run prwalk again with --json.')
  const result = schema.safeParse(data)
  if (result.success) return result.data
  const [issue] = result.error.issues
  throw new Error(`This walkthrough file is damaged: ${issue.message}${issue.path.length ? ` (at ${issue.path.join('.')})` : ''}. Run prwalk again with --json.`)
}

export const GROUPS = {
  attention: 'Needs reading', flows: 'In flows', outside: 'Outside flows', docs: 'Docs and images', neutral: 'No effect',
} as const
export type Group = keyof typeof GROUPS
export type Placed = { region: Region; group: Group; flows: Flow[]; reason: string }

/** Every change once, with where it landed and why. */
export function place(w: Walkthrough): Placed[] {
  return w.regions.map((region) => {
    const has = (x: { regionIds: string[] }) => x.regionIds.includes(region.id)
    const flows = w.flows.filter(has), outside = w.outside.find(has), lost = w.startNotFound.find(has)
    if (flows.length) return { region, flows, group: 'flows', reason: '' }
    if (outside) return { region, flows, group: 'outside', reason: `${outside.title}: ${outside.why}` }
    if (lost) return { region, flows, group: 'attention', reason: `No starting point was found for this change. Where to look: ${lost.whereToLook}` }
    if (region.neutral) return { region, flows, group: 'neutral', reason: 'Identical apart from comments and layout.' }
    if (region.nonCode) return { region, flows, group: 'docs', reason: 'Placed here by file type and not analysed.' }
    return { region, flows, group: 'attention', reason: region.label ? `Not analysed: ${region.label}.` : 'In no flow, and not shown to be harmless.' }
  })
}

/** Changes that fall on the lines a step quotes. */
export const changesAt = (regions: Region[], cites: (Cite | null)[]) => regions.filter((r) => cites.some((c) => {
  const at = c && r[c.side]
  return at && c.file === (c.side === 'before' ? r.oldPath ?? r.file : r.file) && c.start <= at.end && c.end >= at.start
}))
