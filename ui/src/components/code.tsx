import { ChevronRight, Plus } from 'lucide-react'
import { Fragment, type ReactNode, useState } from 'react'
import { diffLines } from '@prwalk/diff.js'
import { codeUrl } from '@prwalk/link.js'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { type Spot, spotKey, useComments } from '../comments'
import { useReview } from '../state'
import { type Cite, type Region, siteName } from '../walkthrough'
import { CommentForm, ThreadBox, total } from './thread'

type Place = Pick<Cite, 'side' | 'file' | 'start' | 'end'>

/** Address of some code where the pull request is, when it came from a site. */
function useCodeUrl(place: Place | null) {
  const { w } = useReview()
  return place && codeUrl(w, place.side, place.file, place.start, place.end)
}

/** Where some code is, for a mention in running text. */
export function CodeRef(place: Place) {
  const { side, file, start, end } = place, url = useCodeUrl(place)
  const where = <><span className="break-all">{file}</span>:{start}{end > start && `-${end}`}{side === 'before' && ' (before)'}</>
  if (!url) return <code className="font-mono text-xs text-muted-foreground">{where}</code>
  return <a className="font-mono text-xs text-info-foreground underline-offset-2 hover:underline" href={url} target="_blank" rel="noreferrer">{where}</a>
}

export function regionPlace(r: Region): Place | null {
  if (r.after) return { side: 'after', file: r.file, ...r.after }
  return r.before && { side: 'before', file: r.oldPath ?? r.file, ...r.before }
}

/** A file as a code host shows it: a bar with its path that opens and closes what is under it. */
function FileBox({ place, file, extra, children }: { place: Place | null; file: string; extra?: ReactNode; children: ReactNode }) {
  const url = useCodeUrl(place), site = siteName(useReview().w)
  const where = place ? `${place.file}:${place.start}${place.end > place.start ? `-${place.end}` : ''}` : file
  return (
    <details open className="group/file overflow-hidden rounded-md border">
      <summary className="flex cursor-pointer list-none items-center gap-2 bg-muted px-3 py-2 text-xs group-open/file:border-b [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground group-open/file:rotate-90" />
        <span className="min-w-0 break-all font-mono">{where}{place?.side === 'before' && <span className="text-muted-foreground"> before</span>}{extra}</span>
        {url && <a className="ml-auto shrink-0 text-info-foreground underline-offset-2 hover:underline" href={url} target="_blank" rel="noreferrer" aria-label={`View on ${site}: ${where}${place?.side === 'before' ? ' (before)' : ''}`}>View on {site}</a>}
      </summary>
      {children}
    </details>
  )
}

/** Numbers are drawn by CSS, so copying code leaves them out. */
const Num = ({ n }: { n: number | null }) => <span data-n={n ?? ''} className="mr-3 inline-block w-8 select-none text-right text-muted-foreground before:content-[attr(data-n)]" />

const Lines = ({ label, children }: { label?: string; children: ReactNode }) => (
  <pre className="@container overflow-x-auto bg-code font-mono text-xs leading-5" tabIndex={0} aria-label={label}><div className="w-max min-w-full">{children}</div></pre>
)

export function Quote({ cite }: { cite: Cite }) {
  return (
    <FileBox place={cite} file={cite.file}>
      <Lines>{cite.quote.split('\n').map((text, i) => <div key={i} className="px-2"><Num n={cite.start + i} />{text}</div>)}</Lines>
    </FileBox>
  )
}

const FIRST = 400 // lines shown before asking, so a huge added file does not stall the page
const TINT = { hunk: 'bg-muted text-muted-foreground', add: 'bg-added', del: 'bg-deleted', same: '' }

export function Diff({ region }: { region: Region }) {
  const [all, setAll] = useState(false), comments = useComments()
  const lines = region.diff ? diffLines(region.diff) : []
  const spots = lines.map((l): Spot | null => (l.kind === 'del' ? { file: region.file, side: 'LEFT', line: l.before! } : l.after === null ? null : { file: region.file, side: 'RIGHT', line: l.after }))
  const threads = comments?.threads.filter((t) => t.file === region.file) ?? []
  const loose = threads.filter((t) => t.line === null)
  const marked = new Set([...Object.keys(comments?.forms ?? {}), ...threads.map(spotKey)])
  // A comment further down must not hide behind the button that shows the rest.
  const shown = all || spots.some((s, i) => i >= FIRST && s && marked.has(spotKey(s))) ? lines : lines.slice(0, FIRST)
  const count = (kind: string) => lines.filter((l) => l.kind === kind).length
  return (
    <FileBox place={regionPlace(region)} file={region.file} extra={lines.length > 0 && <span className="ml-2 whitespace-nowrap"><span className="text-success-foreground">+{count('add')}</span> <span className="text-destructive-foreground">-{count('del')}</span></span>}>
      {lines.length ? (
        <Lines label="Changed lines">
          {shown.map((l, i) => {
            const spot = spots[i], key = spot && spotKey(spot)
            return (
              <Fragment key={i}>
                <div className={cn('group/line relative px-2', TINT[l.kind])}>
                  {comments && key && (
                    <button type="button" aria-label={`Comment on line ${spot.line}${spot.side === 'LEFT' ? ' (before)' : ''}`} onClick={() => comments.open(key)}
                      className="absolute left-0 cursor-pointer rounded-sm bg-primary p-0.5 text-primary-foreground opacity-0 focus-visible:opacity-100 group-hover/line:opacity-100 pointer-coarse:opacity-100"><Plus aria-hidden className="size-4" /></button>
                  )}
                  <Num n={l.before} /><Num n={l.after} />{l.text}
                </div>
                {comments && key && marked.has(key) && (
                  <div className="sticky left-0 w-[100cqw] space-y-2 whitespace-normal border-y bg-muted p-2">
                    {threads.filter((t) => spotKey(t) === key).map((t) => <ThreadBox key={t.id} thread={t} />)}
                    {comments.forms[key] && <CommentForm spot={spot} comments={comments} />}
                  </div>
                )}
              </Fragment>
            )
          })}
        </Lines>
      ) : <p className="p-3 text-sm text-muted-foreground">There are no lines to show for this change.</p>}
      {shown.length < lines.length && <Button variant="outline" size="sm" className="m-2" onClick={() => setAll(true)}>Show the other {lines.length - FIRST} lines</Button>}
      {loose.length > 0 && (
        <details className="border-t text-sm">
          <summary className="cursor-pointer px-3 py-2 text-xs">{total(loose)} on this file, not on a line shown in this walkthrough</summary>
          <div className="space-y-2 p-2">{loose.map((t) => <ThreadBox key={t.id} thread={t} />)}</div>
        </details>
      )}
    </FileBox>
  )
}
