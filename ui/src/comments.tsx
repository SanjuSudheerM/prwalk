// Comments on the pull request, and approving it. They exist only in a page that prwalk --serve is behind.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import { isSiteUrl } from '@prwalk/link.js'
import { useWalkthroughFile } from './state'

const web = z.string().refine(isSiteUrl)
const thread = z.object({
  id: z.string(), file: z.string(), side: z.enum(['LEFT', 'RIGHT']), line: z.number().int().positive().nullable(), resolved: z.boolean(), more: z.number(),
  comments: z.array(z.object({ author: z.string(), body: z.string(), url: web, at: z.string(), draft: z.boolean() })),
})
const answer = z.object({ head: z.string(), threads: z.array(thread) })
export type Thread = z.infer<typeof thread>
export type Spot = { file: string; side: 'LEFT' | 'RIGHT'; line: number }
export const spotKey = (s: Omit<Spot, 'line'> & { line: number | null }) => `${s.side}:${s.line}:${s.file}`

// Each run of prwalk has its own address, so this tab cannot be picked up again.
const GONE = 'prwalk is not running any more. Copy any text you want to keep, start prwalk --serve again, and open the new address it prints.'
const UNSURE = 'The comment may have been posted: look at the pull request before trying again.'

async function ask(init?: RequestInit, path = 'comments', unsure = UNSURE): Promise<unknown> {
  let res: Response
  try { res = await fetch(path, init) } catch { throw new Error(init ? `${unsure} ${GONE}` : GONE) }
  if (res.status === 404) throw new Error(GONE)
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? 'prwalk did not answer.')
  return data
}

/** Approves the pull request at the commit this walkthrough was built from, or throws the reason it could not. */
export const approve = () => ask({ method: 'POST' }, 'approve', 'The approval may have gone through: look at the pull request before trying again.')

export type Comments = {
  threads: Thread[]
  problem: string
  reload: () => void
  /** The pull request has commits this walkthrough does not. */
  behind: boolean
  /** The open comment boxes, by spotKey. Kept here, with their text in `drafts`, while the reader looks at other pages. */
  forms: Record<string, { busy: boolean; error: string }>
  drafts: Map<string, string>
  /** Is there text in a box that is not on the pull request? */
  hasDraft: () => boolean
  open: (key: string) => void
  close: (key: string) => void
  /** Closes the box when the comment is on the pull request, and puts the reason in it when not. */
  post: (spot: Spot, body: string) => Promise<void>
}
const Context = createContext<Comments | null>(null)
/** null when this page has no server behind it. */
export const useComments = () => useContext(Context)

export function CommentsProvider({ children }: { children: ReactNode }) {
  const { live, review } = useWalkthroughFile(), head = review?.w.head
  const [got, setGot] = useState<z.infer<typeof answer> | null>(null)
  const [posted, setPosted] = useState<Thread[]>([])
  const [problem, setProblem] = useState('')
  const [forms, setForms] = useState<Comments['forms']>({})
  const [drafts] = useState(() => new Map<string, string>())
  const hasDraft = useCallback(() => [...drafts.values()].some((t) => t.trim()), [drafts])
  const reload = useCallback(() => {
    setProblem('')
    ask().then((data) => setGot(answer.parse(data))).catch((e: Error) => setProblem(e.message))
  }, [])
  useEffect(() => { if (live) reload() }, [live, reload])
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (hasDraft()) e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasDraft])

  const value = useMemo<Comments | null>(() => {
    if (!live) return null
    const threads = got?.threads ?? [], known = new Set(threads.flatMap((t) => t.comments.map((c) => c.url)))
    const close = (key: string) => { drafts.delete(key); setForms((now) => Object.fromEntries(Object.entries(now).filter(([k]) => k !== key))) }
    return {
      // The list may have been read before or after a comment was posted. Only the address tells: the ids differ.
      threads: [...threads, ...posted.filter((t) => !t.comments.some((c) => known.has(c.url)))],
      problem, reload, forms, drafts, hasDraft, close, behind: Boolean(got && got.head !== head),
      open: (key) => setForms((now) => ({ [key]: { busy: false, error: '' }, ...now })),
      post: async (spot, body) => {
        const key = spotKey(spot), set = (busy: boolean, error = '') => setForms((now) => ({ ...now, [key]: { busy, error } }))
        set(true)
        try {
          const added = thread.safeParse(await ask({ method: 'POST', body: JSON.stringify({ ...spot, body }) }))
          if (!added.success) throw new Error(`The answer could not be read. ${UNSURE}`)
          setPosted((now) => [...now, added.data])
          close(key)
        } catch (e) { set(false, (e as Error).message) }
      },
    }
  }, [live, got, posted, problem, reload, forms, drafts, hasDraft, head])
  return <Context value={value}>{children}</Context>
}
