import { createHashHistory, createRootRoute, createRoute, createRouter, Link, Outlet, RouterProvider } from '@tanstack/react-router'
import { type ReactElement, useState } from 'react'
import { z } from 'zod'
import icon from '../../assets/brand/prwalk-icon.svg'
import { Button } from '@/components/ui/button'
import { Progress, ProgressIndicator, ProgressTrack } from '@/components/ui/progress'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { ApproveButton } from './components/approve'
import { CommentsProvider, useComments } from './comments'
import { total } from './components/thread'
import { FlowDot, MapStyles } from './components/map'
import { ChangesPage } from './pages/changes'
import { FlowPage } from './pages/flow'
import { OpenPage } from './pages/open'
import { OverviewPage } from './pages/overview'
import { ReviewProvider, toRead, useReview, useWalkthroughFile } from './state'
import { type Group, GROUPS, siteName } from './walkthrough'

function Root(): ReactElement | null {
  const { review, loading } = useWalkthroughFile()
  if (loading) return null
  return review ? <Shell /> : <OpenPage />
}

const navItem = 'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm hover:bg-accent aria-[current=page]:bg-accent aria-[current=page]:font-medium'

function Shell() {
  const { w, placed, isRead } = useReview(), { close } = useWalkthroughFile(), comments = useComments()
  const count = (ids: string[]) => ids.filter((id) => isRead(id)).length
  const all = toRead(w.regions).map((r) => r.id), done = count(all)
  const openAnother = () => {
    if (comments?.hasDraft() && !window.confirm('You have a comment that is not posted. Open another walkthrough and lose it?')) return
    comments?.drafts.clear()
    close()
  }
  const title = w.meta.title || w.meta.url || 'Change walkthrough'
  return (
    <div className="min-h-dvh">
      <MapStyles />
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-x-6 gap-y-2 border-b bg-background px-5 py-2.5">
        <div className="flex min-w-0 flex-1 basis-72 items-center gap-3">
          <img src={icon} alt="PRwalk" className="size-8 shrink-0" />
          <div className="min-w-0">
            <p className="truncate font-semibold">{w.meta.url ? <a href={w.meta.url} target="_blank" rel="noreferrer" className="hover:underline">{title}</a> : title}</p>
            <p className="truncate text-xs text-muted-foreground">Commit <code className="font-mono">{w.head.slice(0, 9)}</code> compared with <code className="font-mono">{w.base.slice(0, 9)}</code></p>
          </div>
        </div>
        <Progress value={all.length ? (done / all.length) * 100 : 100} aria-label="Changes read" className="w-56 flex-row items-center gap-3">
          <ProgressTrack><ProgressIndicator /></ProgressTrack><span className="shrink-0 text-sm tabular-nums">{done} of {all.length} read</span>
        </Progress>
        <ApproveButton read={done} of={all.length} />
        <Button variant="outline" size="sm" onClick={openAnother}>Open another</Button>
      </header>
      <div className="lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
        <nav aria-label="Walkthrough" className="space-y-5 border-b p-3 max-lg:max-h-64 max-lg:overflow-y-auto lg:sticky lg:top-15 lg:h-[calc(100dvh-3.75rem)] lg:overflow-y-auto lg:border-r lg:border-b-0">
          <Link to="/" className={navItem} activeOptions={{ includeSearch: false, exact: true }}>Application map</Link>
          <div>
            <h2 className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">Flows</h2>
            {w.flows.length === 0 && <p className="px-2.5 text-sm text-muted-foreground">None were identified.</p>}
            {w.flows.map((f, i) => {
              const ids = toRead(w.regions.filter((r) => f.regionIds.includes(r.id))).map((r) => r.id)
              return (
                <Link key={f.id} to="/flow/$flowId" params={{ flowId: f.id }} className={navItem} activeOptions={{ includeSearch: false }}>
                  <FlowDot index={i} /><span className="line-clamp-2 min-w-0 flex-1" title={f.title}>{f.title}</span><Tally read={count(ids)} of={ids.length} />
                </Link>
              )
            })}
          </div>
          <div>
            <h2 className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">Changes</h2>
            <Link to="/changes" className={navItem} activeOptions={{ explicitUndefined: true }} search={{ group: undefined }}><span className="flex-1">Every change</span><Tally read={done} of={all.length} /></Link>
            {(['attention', 'outside', 'docs'] as Group[]).map((g) => {
              const ids = placed.filter((p) => p.group === g).map((p) => p.region.id)
              return ids.length > 0 && <Link key={g} to="/changes" search={{ group: g }} className={navItem}><span className="flex-1">{GROUPS[g]}</span><Tally read={count(ids)} of={ids.length} /></Link>
            })}
          </div>
        </nav>
        <main className="min-w-0 p-5 lg:p-7"><CommentsNotice /><Outlet /></main>
      </div>
    </div>
  )
}

/** What the reader would otherwise not know: comments that could not be read, or have no file here to sit under. */
function CommentsNotice() {
  const comments = useComments(), { w } = useReview()
  if (!comments) return null
  const files = new Set(w.regions.map((r) => r.file)), lost = comments.threads.filter((t) => !files.has(t.file))
  if (comments.problem) return <Alert variant="error" className="mb-5"><AlertDescription className="break-words">The comments on the pull request could not be read. {comments.problem}<Button variant="outline" size="sm" className="self-start" onClick={comments.reload}>Try again</Button></AlertDescription></Alert>
  if (!lost.length) return null
  return <Alert className="mb-5"><AlertDescription><span>{total(lost)} on files that are not in this walkthrough. <a className="underline" href={w.meta.url} target="_blank" rel="noreferrer">Read them on {siteName(w)}</a></span></AlertDescription></Alert>
}

const Tally = ({ read, of }: { read: number; of: number }) => (read === of
  ? <span className="text-xs text-success-foreground">Read</span>
  : <span className="text-xs tabular-nums text-muted-foreground">{read}/{of}</span>)

// A link typed by hand may hold anything: a value that does not fit is dropped, not an error.
const text = z.string().optional().catch(undefined)
// Page components state their return type: working it out would need the route types, which need the pages.
function NotFound(): ReactElement { return <p>There is no such page. <Link to="/" className="underline">Go to the application map</Link></p> }
const root = createRootRoute({ component: Root, notFoundComponent: NotFound })
const overview = createRoute({ getParentRoute: () => root, path: '/', component: OverviewPage, validateSearch: z.object({ part: text, flow: text }) })
const flow = createRoute({
  getParentRoute: () => root, path: '/flow/$flowId', component: FlowPage,
  validateSearch: z.object({ step: text, tab: z.enum(['map', 'behaviour', 'cases', 'changes']).optional().catch(undefined) }),
})
const changes = createRoute({
  getParentRoute: () => root, path: '/changes', component: ChangesPage,
  validateSearch: z.object({ q: text, id: text, group: z.enum(Object.keys(GROUPS) as [Group, ...Group[]]).optional().catch(undefined), unread: z.literal(true).optional().catch(undefined) }),
})
const routeTree = root.addChildren([overview, flow, changes])
// Links live after the "#", so the built app works from any folder on a plain file server.
const makeRouter = () => createRouter({ routeTree, history: createHashHistory(), scrollRestoration: true })
declare module '@tanstack/react-router' { interface Register { router: ReturnType<typeof makeRouter> } }

export function App() {
  const [router] = useState(makeRouter)
  // React moves the link into the head, so the page prwalk --app writes has the icon too.
  return <ReviewProvider><link rel="icon" type="image/svg+xml" href={icon} /><CommentsProvider><RouterProvider router={router} /></CommentsProvider></ReviewProvider>
}
