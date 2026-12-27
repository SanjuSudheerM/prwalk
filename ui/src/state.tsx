import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { loadFile, saveFile } from './saved-file'
import { parseWalkthrough, place, type Placed, type Region, type Walkthrough } from './walkthrough'

type Review = {
  w: Walkthrough
  placed: Placed[]
  byId: Map<string, Placed>
  isRead: (id: string) => boolean
  setRead: (ids: string[], read: boolean) => void
}
type State = { review: Review | null; live: boolean; loading: boolean; problem: string; open: (text: string) => void; close: () => void }

const Context = createContext<State | null>(null)
const readKey = (w: Walkthrough) => `prwalk-read:${w.base}:${w.head}`
function savedMarks(w: Walkthrough): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(readKey(w)) ?? '[]')
    return new Set(Array.isArray(ids) ? ids : [])
  } catch { return new Set() }
}

export function ReviewProvider({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState<{ w: Walkthrough; read: Set<string>; live: boolean } | null>(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState('')

  const show = useCallback((text: string, live = false) => {
    const w = parseWalkthrough(text)
    setOpened({ w, read: savedMarks(w), live })
  }, [])
  useEffect(() => {
    // A page written by prwalk --app carries its walkthrough and opens straight into it, or says why it cannot.
    // An older saved file this version cannot read is the same as no file: the opening page is shown.
    const data = document.getElementById('walkthrough-data'), inPage = data?.textContent
    // The server behind a page is for that page's pull request only, so a file opened later is not live.
    const live = Boolean(data?.hasAttribute('data-live'))
    Promise.resolve(inPage || loadFile()).then((text) => { if (text) show(text, live) }).catch((e: Error) => { if (inPage) setProblem(e.message) }).finally(() => setLoading(false))
  }, [show])

  const w = opened?.w
  const placed = useMemo(() => (w ? place(w) : []), [w])
  const byId = useMemo(() => new Map(placed.map((p) => [p.region.id, p])), [placed])
  const review = opened && {
    w: opened.w, placed, byId,
    isRead: (id: string) => opened.read.has(id),
    setRead: (ids: string[], on: boolean) => {
      const read = new Set(opened.read)
      for (const id of ids) if (on) read.add(id); else read.delete(id)
      setOpened({ ...opened, read })
      try { localStorage.setItem(readKey(opened.w), JSON.stringify([...read])) } catch { /* storage is full or off: marks last until the page closes */ }
    },
  }
  const state: State = {
    review, loading, problem, live: Boolean(opened?.live),
    open: (text) => { show(text); void saveFile(text) },
    close: () => { setOpened(null); void saveFile(null) },
  }
  return <Context value={state}>{children}</Context>
}

export function useWalkthroughFile() {
  const s = useContext(Context)
  if (!s) throw new Error('ReviewProvider is missing')
  return s
}
/** For pages shown only once a file is open. */
export function useReview() {
  const { review } = useWalkthroughFile()
  if (!review) throw new Error('No walkthrough is open')
  return review
}

/** Changes shown to have no effect need no reading, so they are not counted. */
export const toRead = (regions: Region[]) => regions.filter((r) => !r.neutral)
