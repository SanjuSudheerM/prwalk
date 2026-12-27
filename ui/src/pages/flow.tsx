import { getRouteApi, Link } from '@tanstack/react-router'
import { type ReactElement, useMemo, useRef } from 'react'
import { mapSvg, STATUS, stepName } from '@prwalk/map.js'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/ui/tabs'
import { ChangeLinks, ChangeTitle, ReadBox } from '../components/change'
import { CodeRef, Diff, Quote } from '../components/code'
import { FlowDot, MapKey, SvgMap } from '../components/map'
import { toRead, useReview } from '../state'
import { changesAt, type Flow, type Region, type Statement } from '../walkthrough'

const route = getRouteApi('/flow/$flowId')

export function FlowPage(): ReactElement {
  const { w, byId, isRead, setRead } = useReview(), { flowId } = route.useParams(), { tab = 'map' } = route.useSearch(), navigate = route.useNavigate()
  const index = w.flows.findIndex((f) => f.id === flowId), flow = w.flows[index]
  if (!flow) return <p>This walkthrough has no such flow. <Link to="/" className="underline">Go to the application map</Link></p>
  const regions = flow.regionIds.map((id) => byId.get(id)!.region), counted = toRead(regions)
  const done = counted.filter((r) => isRead(r.id)).length, all = done === counted.length
  const next = w.flows[index + 1]
  const more = flow.cases.length + flow.callers.length + flow.possibleRefs.length + flow.couldNotTrace.length

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="flex items-start gap-2.5 text-xl font-semibold tracking-tight"><FlowDot index={index} className="mt-0.5" />{flow.title}</h1>
          <p className="text-sm text-muted-foreground">Starts at <CodeRef {...flow.entry} /></p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm tabular-nums text-muted-foreground">{done} of {counted.length} read</span>
          <Button variant="outline" onClick={() => setRead(counted.map((r) => r.id), !all)}>{all ? 'Mark flow as unread' : 'Mark flow as read'}</Button>
        </div>
      </header>
      <Tabs value={tab} onValueChange={(v) => navigate({ search: (s) => ({ ...s, tab: v as typeof tab }), resetScroll: false })}>
        <div className="overflow-x-auto overflow-y-hidden border-b">
          <TabsList variant="underline">
            <TabsTab value="map">Map</TabsTab>
            <TabsTab value="behaviour">Before and after</TabsTab>
            <TabsTab value="cases">Cases and callers ({more})</TabsTab>
            <TabsTab value="changes">Changes ({regions.length})</TabsTab>
          </TabsList>
        </div>
        <TabsPanel value="map" className="pt-3"><FlowMap flow={flow} index={index} /></TabsPanel>
        <TabsPanel value="behaviour" className="space-y-8 pt-3"><Behaviour flow={flow} regions={regions} /></TabsPanel>
        <TabsPanel value="cases" className="grid items-start gap-6 pt-3 lg:grid-cols-2"><Cases flow={flow} /></TabsPanel>
        <TabsPanel value="changes" className="space-y-6 pt-3">
          {regions.map((r) => (
            <article key={r.id} className="space-y-2" aria-label={`Change ${r.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2"><ChangeTitle region={r} /><ReadBox region={r} label="Read" /></div>
              {byId.get(r.id)!.flows.length > 1 && <p className="text-sm text-muted-foreground">Also part of another flow.</p>}
              {flow.notDescribed.includes(r.id) && <Alert variant="warning"><AlertDescription>No statement describes this change. Read its lines.</AlertDescription></Alert>}
              <Diff region={r} />
            </article>
          ))}
        </TabsPanel>
      </Tabs>
      {next && <p className="border-t pt-4 text-sm">Next: <Link to="/flow/$flowId" params={{ flowId: next.id }} className="font-medium underline-offset-2 hover:underline">{next.title}</Link></p>}
    </div>
  )
}

function FlowMap({ flow, index }: { flow: Flow; index: number }) {
  const { step: chosen } = route.useSearch(), navigate = route.useNavigate(), { byId } = useReview()
  const panel = useRef<HTMLElement>(null)
  const drawable = flow.steps.length > 1 && flow.links.length > 0
  const svg = useMemo(() => (drawable ? mapSvg(flow, index) : ''), [drawable, flow, index])
  const step = flow.steps.find((s) => s.id === chosen) ?? flow.steps.find((s) => s.status !== 'same') ?? flow.steps[0]
  if (!step) return <p className="text-sm text-muted-foreground">No step of this flow could be read. Go through its changes instead.</p>
  const select = (id: string) => {
    void navigate({ search: (s) => ({ ...s, step: id }), resetScroll: false, replace: true })
    panel.current?.scrollIntoView?.({ block: 'nearest' }) // on a narrow window it sits below the map
  }
  const cites = [step.before, step.after], changes = changesAt(flow.regionIds.map((id) => byId.get(id)!.region), cites)
  const links = flow.links.filter((l) => l.from === step.id), nameOf = (id: string) => stepName(flow.steps.find((s) => s.id === id)!)

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_26rem]">
      <div className="min-w-0 space-y-4">
        {svg ? <div><SvgMap svg={svg} selected={step.id} onSelect={select} /><MapKey /></div> : <p className="text-sm text-muted-foreground">Too few steps could be read to draw a map.</p>}
        {flow.notOnMap.length > 0 && (
          <details className="rounded-lg border border-warning/40 bg-warning/8 p-3 text-sm">
            <summary className="cursor-pointer">{flow.notOnMap.length} change{flow.notOnMap.length === 1 ? ' in this flow is' : 's in this flow are'} not on the map</summary>
            <div className="pt-3"><ChangeLinks ids={flow.notOnMap} /></div>
          </details>
        )}
        <p className="text-sm text-muted-foreground">Code worked out what is new, changed or removed. The order of the steps is the AI's reading and is not checked.</p>
      </div>
      <section ref={panel} aria-label="Selected step" className="panel beside">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">{stepName(step)}</h2>
          <Badge variant={step.status === 'untraced' || step.status === 'unconfirmed' ? 'warning' : 'outline'}>{STATUS[step.status]}</Badge>
        </div>
        {step.status === 'unconfirmed' && <p className="text-sm">The AI described a step here, but the code it quoted is not in <code className="font-mono text-xs">{step.citedFile}</code>. Read that file.</p>}
        {step.status === 'untraced' && <p className="text-sm">The AI could not follow the code here. This step is yours to check.</p>}
        {cites.map((c) => c && <section key={c.side} className="min-w-0"><h3>{c.side === 'before' ? 'Before' : 'After'}</h3><Quote cite={c} /></section>)}
        {links.length > 0 && (
          <section>
            <h3>What comes next</h3>
            <ul className="space-y-1.5">
              {links.map((l) => (
                <li key={l.to} className="flex flex-wrap items-center gap-2 text-sm">
                  <Button variant="outline" size="sm" onClick={() => select(l.to)}>{nameOf(l.to)}</Button>
                  {l.route === 'before' && <span className="text-muted-foreground">old route only</span>}
                  {l.when && <span>when {l.when}</span>}
                  {l.cite && <CodeRef {...l.cite} />}
                  {l.unconfirmed && <Badge variant="warning">Condition not confirmed</Badge>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {changes.length > 0 && <section><h3>Changes at this step</h3><ChangeLinks ids={changes.map((r) => r.id)} /></section>}
      </section>
    </div>
  )
}

/** Before and after. Where both sides talk about the same changed lines, those lines are shown once, as a diff. */
function Behaviour({ flow, regions }: { flow: Flow; regions: Region[] }) {
  const used = new Set<string>() // a statement goes with the first change it quotes
  const pairs = regions.flatMap((region) => {
    const at = (list: Statement[]) => list.filter((s) => !used.has(s.id) && changesAt([region], [s]).length)
    const before = at(flow.before), after = at(flow.after)
    if (!before.length || !after.length) return []
    for (const s of [...before, ...after]) used.add(s.id)
    return [{ region, before, after }]
  })
  const rest = (list: Statement[]) => list.filter((s) => !used.has(s.id))
  const before = rest(flow.before), after = rest(flow.after)
  const said = (list: Statement[]) => list.map((s) => <p key={s.id} className="max-w-prose">{s.text}<span className="block"><CodeRef {...s} /></span></p>)
  return (
    <>
      {pairs.map(({ region, before, after }) => (
        <section key={region.id} aria-label={`Before and after in ${region.file}`} className="space-y-3">
          <div className="grid items-start gap-x-6 gap-y-3 lg:grid-cols-2">
            <div className="min-w-0 space-y-2"><h2 className="font-semibold">Before</h2>{said(before)}</div>
            <div className="min-w-0 space-y-2"><h2 className="font-semibold">After</h2>{said(after)}</div>
          </div>
          <Diff region={region} />
        </section>
      ))}
      {(!pairs.length || before.length > 0 || after.length > 0) && (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <section className="min-w-0 space-y-4"><h2 className="font-semibold">Before</h2>{flow.isNew && !flow.before.length ? <p className="text-sm">This flow did not exist.</p> : <Statements list={before} empty={pairs.length ? 'Nothing more.' : undefined} />}</section>
          <section className="min-w-0 space-y-4"><h2 className="font-semibold">After</h2><Statements list={after} empty={pairs.length ? 'Nothing more.' : undefined} /></section>
        </div>
      )}
    </>
  )
}

function Statements({ list, empty = 'No checked statement.' }: { list: Statement[]; empty?: string }) {
  if (!list.length) return <p className="text-sm text-muted-foreground">{empty}</p>
  return list.map((s) => <div key={s.id} className="space-y-2"><p className="max-w-prose">{s.text}</p><Quote cite={s} /></div>)
}

function Cases({ flow }: { flow: Flow }) {
  return (
    <>
      <section className="min-w-0 space-y-4"><h2 className="font-semibold">Cases handled</h2><Statements list={flow.cases} empty="None stated." /></section>
      <section className="min-w-0 space-y-4">
        <h2 className="font-semibold">Callers found</h2>
        <Statements list={flow.callers} empty="None found by reading." />
        <p className="text-sm text-muted-foreground">This is what was found, not a complete list.</p>
      </section>
      {flow.couldNotTrace.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold">Could not trace</h2>
          <ul className="space-y-3">
            {flow.couldNotTrace.map((c, i) => <li key={i} className="rounded-lg border border-warning/40 bg-warning/8 p-3 text-sm">{c.what}<br /><span className="text-muted-foreground">Where to look: {c.whereToLook}</span></li>)}
          </ul>
        </section>
      )}
      {flow.possibleRefs.length > 0 && (
        <section className="min-w-0 space-y-3">
          <h2 className="font-semibold">Possible references, not confirmed</h2>
          {flow.possibleRefs.map((p) => (
            <details key={p.name} className="text-sm">
              <summary className="cursor-pointer"><code className="font-mono">{p.name}</code>: {p.notSearched ? 'not searched (unusual name)' : `${p.total} name match${p.total === 1 ? '' : 'es'}`}{p.total > p.hits.length && `, first ${p.hits.length} shown`}</summary>
              <ul className="space-y-2 py-2 pl-4">
                {p.hits.map((h) => <li key={`${h.file}:${h.line}`}><CodeRef side="after" file={h.file} start={h.line} end={h.line} /><code className="block truncate font-mono text-xs">{h.text}</code></li>)}
              </ul>
            </details>
          ))}
        </section>
      )}
    </>
  )
}
