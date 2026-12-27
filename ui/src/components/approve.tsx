import { AlertDialog } from '@base-ui/react/alert-dialog'
import { useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { approve, useComments } from '../comments'
import { useReview } from '../state'
import { siteName } from '../walkthrough'

/** Approves the pull request, after asking. Shown only when prwalk --serve is behind the page. */
export function ApproveButton({ read, of }: { read: number; of: number }) {
  const { w } = useReview(), comments = useComments(), site = siteName(w)
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [done, setDone] = useState(false), [error, setError] = useState('')
  if (!comments) return null
  const confirm = async () => {
    setBusy(true); setError('')
    try { await approve(); setDone(true); setOpen(false) } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  return (
    // While the answer is awaited the box stays, so that a refusal is seen.
    <AlertDialog.Root open={open} onOpenChange={(to) => { if (!busy) { setOpen(to); setError('') } }}>
      <span role="status" className="text-sm font-medium text-success-foreground empty:hidden">{done && 'Approved'}</span>
      {!done && <AlertDialog.Trigger render={<Button size="sm" />}>Approve</AlertDialog.Trigger>}
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-black/40" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-xl border bg-popover p-5 text-popover-foreground shadow-lg outline-none">
          <AlertDialog.Title className="font-semibold">Approve this pull request on {site}?</AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground">
            {of > 0 && `You have read ${read} of ${of} changes. `}This approves it right away, from your {site} account.
          </AlertDialog.Description>
          {comments.behind && <Alert variant="warning"><AlertDescription>The pull request has newer commits than this walkthrough. Build the walkthrough again to approve.</AlertDescription></Alert>}
          {error && <Alert variant="error"><AlertDescription className="break-words">Approving did not finish. {error}</AlertDescription></Alert>}
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialog.Close render={<Button variant="outline" size="sm" />} disabled={busy}>Cancel</AlertDialog.Close>
            <Button size="sm" loading={busy} disabled={comments.behind} onClick={confirm}>Approve on {site}</Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
