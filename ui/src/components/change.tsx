import { Link } from '@tanstack/react-router'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { useReview } from '../state'
import type { Region } from '../walkthrough'

export function ReadBox({ region, label }: { region: Region; label?: string }) {
  const { isRead, setRead } = useReview()
  if (region.neutral) return null
  const box = <Checkbox aria-label={label ? undefined : `Mark ${region.id} as read`} checked={isRead(region.id)} onCheckedChange={(on) => setRead([region.id], on)} />
  return label ? <label className="flex cursor-pointer items-center gap-2 text-sm">{box}{label}</label> : box
}

const WHAT: Record<string, string> = { A: 'Added file', D: 'Deleted file', R: 'Renamed' }

/** What a change is. Its file name is on the box with its lines, which always follows. */
export function ChangeTitle({ region }: { region: Region }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-mono text-xs text-muted-foreground">{region.id}</span>
      {WHAT[region.status] && <Badge variant="outline">{WHAT[region.status]}</Badge>}
      {region.label && <Badge variant="outline">{region.label}</Badge>}
      {region.symbol && <span className="text-xs text-muted-foreground">in <code className="font-mono">{region.symbol}</code></span>}
      {region.status === 'R' && region.oldPath && <span className="text-xs text-muted-foreground">was <code className="break-all font-mono">{region.oldPath}</code></span>}
    </div>
  )
}

/** Short list of changes, each opening in the full list. */
export function ChangeLinks({ ids }: { ids: string[] }) {
  const { byId } = useReview()
  return (
    <ul className="space-y-1.5">
      {ids.map((id) => {
        const { region } = byId.get(id)!
        return (
          <li key={id} className="flex items-start gap-2">
            <span className="mt-0.5 flex w-4 shrink-0"><ReadBox region={region} /></span>
            <Link to="/changes" search={{ id }} className="break-all font-mono text-xs leading-5 underline-offset-2 hover:underline">{region.file}{region.after && `:${region.after.start}`}</Link>
          </li>
        )
      })}
    </ul>
  )
}
