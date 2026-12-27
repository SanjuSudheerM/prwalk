import { type FormEvent, useId, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { type Comments, type Spot, spotKey, type Thread } from '../comments'
import { useReview } from '../state'
import { siteName } from '../walkthrough'

const count = (n: number) => `${n} comment${n === 1 ? '' : 's'}`
const sizeOf = (t: Thread) => t.comments.length + t.more
export const total = (threads: Thread[]) => count(threads.reduce((n, t) => n + sizeOf(t), 0))

/** One conversation. Its text is shown as written: it comes from other people, so none of it is turned into HTML. */
export function ThreadBox({ thread: t }: { thread: Thread }) {
  const site = siteName(useReview().w)
  const list = (
    <ul className="space-y-3 p-3">
      {t.comments.map((c) => (
        <li key={c.url} className="space-y-1">
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{c.author}</span>
            <time dateTime={c.at}>{new Date(c.at).toLocaleDateString(undefined, { dateStyle: 'medium' })}</time>
            {c.draft && <Badge variant="outline">Only you can see this until you submit your review</Badge>}
            <a className="text-info-foreground underline-offset-2 hover:underline" href={c.url} target="_blank" rel="noreferrer">View on {site}</a>
          </p>
          <p className="whitespace-pre-wrap break-words text-sm">{c.body}</p>
        </li>
      ))}
      {t.more > 0 && <li className="text-xs text-muted-foreground">{t.more} more on {site}.</li>}
    </ul>
  )
  const box = 'rounded-md border bg-background font-sans'
  if (!t.resolved) return <div role="group" aria-label={`Comments by ${t.comments[0]?.author}`} className={box}>{list}</div>
  return <details className={box}><summary className="cursor-pointer px-3 py-2 text-xs">Resolved: {count(sizeOf(t))}</summary>{list}</details>
}

export function CommentForm({ spot, comments }: { spot: Spot; comments: Comments }) {
  const site = siteName(useReview().w), key = spotKey(spot), id = useId(), { busy, error } = comments.forms[key]
  const [body, setBody] = useState(comments.drafts.get(key) ?? '')
  const write = (text: string) => { setBody(text); comments.drafts.set(key, text) }
  const submit = (e: FormEvent) => { e.preventDefault(); void comments.post(spot, body) }
  return (
    <form onSubmit={submit} className="space-y-2 rounded-md border bg-background p-3 font-sans">
      <label htmlFor={id} className="block text-xs font-medium">Comment on line {spot.line}{spot.side === 'LEFT' && ' (before)'}</label>
      <textarea id={id} autoFocus rows={3} maxLength={65536} value={body} disabled={busy} onChange={(e) => write(e.target.value)} className="block w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      {comments.behind && <Alert variant="warning"><AlertDescription>The pull request has newer commits than this walkthrough. {site === 'Bitbucket' ? 'Bitbucket takes comments only on the newest one, so build the walkthrough again to comment.' : `${site} may show your comment as outdated.`}</AlertDescription></Alert>}
      {error && <Alert variant="error"><AlertDescription className="break-words">Posting did not finish. {error}</AlertDescription></Alert>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" loading={busy} disabled={!body.trim()}>Post to {site}</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => comments.close(key)}>{body.trim() ? 'Discard' : 'Cancel'}</Button>
        <span className="text-xs text-muted-foreground">Posts now, from your {site} account.</span>
      </div>
    </form>
  )
}
