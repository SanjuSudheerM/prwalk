import { getRouteApi, Link } from '@tanstack/react-router'
import { type ReactElement, useMemo, useRef } from 'react'
import { appSvg } from '@prwalk/appmap.js'
import { STATUS } from '@prwalk/map.js'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ChangeLinks } from '../components/change'
import { Quote } from '../components/code'
import { FlowDot, MapKey, SvgMap } from '../components/map'
import { useReview } from '../state'

const route = getRouteApi('/')

export function OverviewPage(): ReactElement {
  const { w } = useReview(), { part, flow } = route.useSearch(), navigate = route.useNavigate()
  const { app } = w, order = useMemo(() => w.flows.map((f) => f.id), [w])
  const svg = useMemo(() => (app?.parts.length ? appSvg(app, order) : ''), [app, order])
  const panel = useRef<HTMLDivElement>(null)
  const select = (id: string) => {
    void navigate({ search: (s) => ({ ...s, part: id }), resetScroll: false, replace: true })
    panel.current?.scrollIntoView?.({ block: 'nearest' }) // on a narrow window it sits below the map
  }
  const picked = flow && order.includes(flow) ? flow : undefined

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">The application, and where this change sits</h1>
        <p className="text-sm text-muted-foreground">Dark outlines are the parts this change touches. Select one to see its files and changes.</p>
      </header>
      {w.notes.map((n) => <Alert key={n} variant="warning"><AlertDescription>{n}</AlertDescription></Alert>)}
      {svg && app ? (
        <>
          {w.flows.length > 1 && (
            <ToggleGroup aria-label="Show on the map" className="flex-wrap" value={[picked ?? 'all']}
              onValueChange={([v]) => navigate({ search: (s) => ({ ...s, flow: v === 'all' ? undefined : v }), resetScroll: false, replace: true })}>
              <ToggleGroupItem value="all">All flows</ToggleGroupItem>
              {w.flows.map((f, i) => <ToggleGroupItem key={f.id} value={f.id} aria-label={`Only flow ${i + 1}: ${f.title}`} title={f.title}><FlowDot index={i} /></ToggleGroupItem>)}
            </ToggleGroup>
          )}
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
            <div className="min-w-0">
              <SvgMap svg={svg} selected={part} onSelect={select} flow={picked ? order.indexOf(picked) : undefined} />
              <MapKey app />
              <p className="max-w-prose text-sm text-muted-foreground">
                The AI chose the parts and the order of each flow. Code worked out which parts changed. The parts hold {app.covered} of the repository's {app.total} files; the others are not on this map.
                {app.leftOut + app.dropped > 0 && ` ${app.leftOut} part(s) and ${app.dropped} connection(s) were left out because the code did not back them up.`}
              </p>
            </div>
            <div ref={panel} className="beside"><PartPanel id={part} onSelect={select} /></div>
          </div>
        </>
      ) : <Alert><AlertDescription>There is no map for this pull request. Start from the flows in the list instead.</AlertDescription></Alert>}
      {w.docs && (
        <section className="space-y-2">
          <h2 className="font-semibold">In the code, not in the documents</h2>
          <p className="text-sm text-muted-foreground">Compared with {w.docs.names.join(', ')}</p>
          {w.docs.notMentioned.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {w.docs.notMentioned.map((s) => <li key={s.id}>{s.text} <Link to="/flow/$flowId" params={{ flowId: s.flowId }} search={{ tab: 'behaviour' }} className="text-info-foreground hover:underline">{s.flowTitle}</Link></li>)}
            </ul>
          ) : <p className="text-sm">Every checked statement is mentioned in the documents.</p>}
        </section>
      )}
      <Alert>
        <AlertTitle>What the checks prove</AlertTitle>
        <AlertDescription>
          <p>
            An AI wrote each statement. It is kept only if the code it quotes exists at that place, which does not prove the statement reads the code correctly. Open the code for anything that matters.
            {w.removedStatements > 0 && ` ${w.removedStatements} statement(s) were removed because their code was not found.`}
          </p>
        </AlertDescription>
      </Alert>
    </div>
  )
}

function PartPanel({ id, onSelect }: { id?: string; onSelect: (id: string) => void }) {
  const { w } = useReview(), app = w.app!
  if (id === 'app.elsewhere') return (
    <aside aria-label="Changes outside the map" className="panel">
      <h2 className="font-semibold">Changes outside these parts</h2>
      <ChangeLinks ids={app.elsewhere} />
    </aside>
  )
  const part = app.parts.find((p) => p.id === id)
  if (!part) return <aside aria-label="Selected part" className="panel text-sm text-muted-foreground">Select a part on the map to see its files, its changes and what it uses.</aside>
  const uses = app.connections.filter((c) => c.from === part.id), name = (x: string) => app.parts.find((p) => p.id === x)!.name
  const seen = part.after ?? part.before
  return (
    <aside aria-label={part.name} className="panel">
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{part.name}</h2><Badge variant="outline">{part.status === 'same' ? 'Not changed' : STATUS[part.status]}</Badge></div>
      {part.files > 0
        ? <p className="text-sm text-muted-foreground">{part.files} file{part.files === 1 ? '' : 's'} in {part.paths.map((p) => <code key={p} className="mr-2 inline-block break-all font-mono text-xs">{p}</code>)}</p>
        : <><p className="text-sm text-muted-foreground">It has no code of its own here. It is seen at:</p>{seen && <Quote cite={seen} />}</>}
      {part.flowIds.length > 0 && (
        <section>
          <h3>Flows through it</h3>
          <ul className="space-y-1.5">
            {part.flowIds.map((f) => {
              const i = w.flows.findIndex((x) => x.id === f)
              return <li key={f}><Link to="/flow/$flowId" params={{ flowId: f }} className="flex gap-2 text-sm hover:underline"><FlowDot index={i} />{w.flows[i].title}</Link></li>
            })}
          </ul>
        </section>
      )}
      {part.regionIds.length > 0 && <section><h3>{part.regionIds.length} change{part.regionIds.length === 1 ? '' : 's'}</h3><ChangeLinks ids={part.regionIds} /></section>}
      {uses.length > 0 && (
        <section>
          <h3>Uses</h3>
          <ul className="space-y-3">
            {uses.map((c) => {
              const cite = c.after ?? c.before
              return (
                <li key={c.to} className="space-y-1">
                  <button type="button" className="cursor-pointer text-sm font-medium hover:underline" onClick={() => onSelect(c.to)}>{name(c.to)}</button>
                  {cite && <Quote cite={cite} />}
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </aside>
  )
}
