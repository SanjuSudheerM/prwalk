import { getRouteApi, Link } from '@tanstack/react-router'
import { createColumnHelper, createSortedRowModel, rowSortingFeature, sortFn_alphanumeric, sortFn_text, tableFeatures, useTable } from '@tanstack/react-table'
import { type ReactElement, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ChangeTitle, ReadBox } from '../components/change'
import { Diff } from '../components/code'
import { FlowDot } from '../components/map'
import { useComments } from '../comments'
import { total } from '../components/thread'
import { useReview } from '../state'
import { type Group, GROUPS, type Placed } from '../walkthrough'

const route = getRouteApi('/changes')
const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), sortFns: { alphanumeric: sortFn_alphanumeric, text: sortFn_text } })
const column = createColumnHelper<typeof features, Placed>()
const lineCount = (p: Placed) => p.region.diff.split('\n').filter((l) => l[0] === '+' || l[0] === '-').length

function Where({ placed }: { placed: Placed }) {
  const { w } = useReview()
  if (placed.group !== 'flows') return GROUPS[placed.group]
  return <span className="flex gap-1">{placed.flows.map((f) => <FlowDot key={f.id} index={w.flows.indexOf(f)} />)}</span>
}

/** How many comments sit on a file's lines, so the changes people are talking about can be found. */
function Talk({ file }: { file: string }) {
  const threads = useComments()?.threads.filter((t) => t.file === file) ?? []
  return threads.length > 0 && <span className="block text-xs text-info-foreground">{total(threads)} on this file</span>
}

const columns = column.columns([
  column.display({ id: 'read', header: 'Read', cell: ({ row }) => <ReadBox region={row.original.region} /> }),
  column.accessor((p) => p.region.file, {
    id: 'file', header: 'File', sortFn: 'text',
    cell: ({ row: { original: { region: r } } }) => (
      <><Link to="/changes" search={(s) => ({ ...s, id: r.id })} resetScroll={false} className="block break-all font-mono text-xs underline-offset-2 hover:underline">
        {r.file}{r.after && `:${r.after.start}`}{r.symbol && <span className="block text-muted-foreground">{r.symbol}</span>}
      </Link>
      <Talk file={r.file} /></>
    ),
  }),
  column.accessor((p) => (p.group === 'flows' ? p.flows[0].id : GROUPS[p.group]), { id: 'where', header: 'Where', sortFn: 'alphanumeric', cell: ({ row }) => <Where placed={row.original} /> }),
  column.accessor(lineCount, { id: 'lines', header: 'Lines', cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span> }),
])

export function ChangesPage(): ReactElement {
  const { w, placed, byId, isRead, setRead } = useReview(), { q = '', group, unread, id } = route.useSearch(), navigate = route.useNavigate()
  const set = (next: { q?: string; group?: Group; unread?: true; id?: string }, replace = true) => navigate({ search: (s) => ({ ...s, ...next }), replace, resetScroll: false })

  const texts = useMemo(() => new Map(placed.map(({ region: r }) => [r.id, `${r.id} ${r.file} ${r.symbol ?? ''} ${r.diff}`.toLowerCase()])), [placed])
  const found = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return placed.filter((p) => words.every((x) => texts.get(p.region.id)!.includes(x)))
  }, [placed, texts, q])
  // The change being read stays in the list when it is marked, or it would vanish under the reader.
  const data = useMemo(() => found.filter((p) => (!group || p.group === group) && (!unread || p.region.id === id || (!p.region.neutral && !isRead(p.region.id)))), [found, group, unread, id, isRead])
  const table = useTable({ features, columns, data, getRowId: (p) => p.region.id })
  const rows = table.getRowModel().rows
  const open = byId.get(id ?? '')
  const at = rows.findIndex((r) => r.id === id)
  const nextUnread = [...rows.slice(at + 1), ...rows.slice(0, Math.max(at, 0))].find((r) => !r.original.region.neutral && !isRead(r.id))

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Every change</h1>
        <p className="text-sm text-muted-foreground">Nothing is left out. {placed.some((p) => p.group === 'attention') ? '"Needs reading" holds the changes that could not be explained, so start there.' : 'Every change found a place, so none are listed under "Needs reading".'}</p>
      </header>
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-72 max-w-full"><Input type="search" aria-label="Search changes" placeholder="Search files, names and code" value={q} onChange={(e) => set({ q: e.target.value || undefined })} /></div>
        <ToggleGroup aria-label="Show" className="flex-wrap" value={[group ?? 'all']} onValueChange={([v]) => set({ group: v === 'all' ? undefined : (v as Group | undefined) })}>
          <ToggleGroupItem value="all">All {found.length}</ToggleGroupItem>
          {(Object.keys(GROUPS) as Group[]).map((g) => <ToggleGroupItem key={g} value={g}>{GROUPS[g]} {found.filter((p) => p.group === g).length}</ToggleGroupItem>)}
        </ToggleGroup>
        <label className="flex cursor-pointer items-center gap-2 text-sm"><Checkbox checked={Boolean(unread)} onCheckedChange={(on) => set({ unread: on || undefined })} />Unread only</label>
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="min-w-0 rounded-xl border max-xl:max-h-96 max-xl:overflow-y-auto">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((g) => (
                <TableRow key={g.id}>
                  {g.headers.map((h) => {
                    const sorted = h.column.getIsSorted()
                    return (
                      <TableHead key={h.id} aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}>
                        {h.column.getCanSort() ? (
                          <button type="button" className="cursor-pointer hover:text-foreground" onClick={h.column.getToggleSortingHandler()}>
                            <table.FlexRender header={h} /><span aria-hidden>{sorted ? (sorted === 'asc' ? ' ↑' : ' ↓') : ''}</span>
                          </button>
                        ) : <table.FlexRender header={h} />}
                      </TableHead>
                    )
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} data-state={row.id === id ? 'selected' : undefined} aria-current={row.id === id || undefined}>
                  {row.getAllCells().map((cell) => <TableCell key={cell.id} className="whitespace-normal align-top"><table.FlexRender cell={cell} /></TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!rows.length && <p className="p-6 text-center text-sm text-muted-foreground">No change matches. Clear the search or choose another group.</p>}
        </div>
        <section aria-label="Selected change" className="panel beside">
          {open ? (
            <>
              <ChangeTitle region={open.region} />
              {open.reason && <p className="text-sm">{open.reason}</p>}
              {open.flows.map((f) => <Link key={f.id} to="/flow/$flowId" params={{ flowId: f.id }} className="flex gap-2 text-sm hover:underline"><FlowDot index={w.flows.indexOf(f)} />{f.title}</Link>)}
              <div className="flex flex-wrap items-center gap-4">
                <ReadBox region={open.region} label="Read" />
                {nextUnread && (
                  <Button size="sm" onClick={() => { if (!open.region.neutral) setRead([open.region.id], true); void set({ id: nextUnread.id }, false) }}>
                    {open.region.neutral || isRead(open.region.id) ? 'Next unread' : 'Mark read, go to next'}
                  </Button>
                )}
              </div>
              <Diff key={open.region.id} region={open.region} />
            </>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Select a change to read its lines here.</p>
              {nextUnread && <Button size="sm" className="self-start" onClick={() => set({ id: nextUnread.id }, false)}>Open the first unread</Button>}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
