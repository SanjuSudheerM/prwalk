import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { App } from './app'
import sample from './sample.json'
import { parseWalkthrough } from './walkthrough'

const file = (text: string) => new File([text], 'pr.walkthrough.json', { type: 'application/json' })
const copy = () => structuredClone(sample) as any

async function openApp(text = JSON.stringify(sample)) {
  const user = userEvent.setup()
  render(<App />)
  await user.upload(await screen.findByLabelText('Walkthrough file'), file(text))
  return user
}
const nav = () => within(screen.getByRole('navigation', { name: 'Walkthrough' }))
const panel = (name: string) => within(screen.getByRole('region', { name }))

test('opens a file and shows the application map', async () => {
  await openApp()
  expect(await screen.findByRole('heading', { name: /where this change sits/ })).toBeVisible()
  expect(nav().getByRole('link', { name: /Checkout charges the customer/ })).toBeVisible()
  expect(screen.getByText('0 of 7 read')).toBeVisible()
})

test('says why a wrong file cannot be opened, and stays on the opening page', async () => {
  await openApp('<!doctype html>')
  expect(await screen.findByText(/This is not a walkthrough file/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Choose file' })).toBeVisible()
})

test('selecting a part on the map shows its files and changes', async () => {
  const user = await openApp()
  await user.click(await screen.findByRole('link', { name: /^Payments/ }))
  const part = within(await screen.findByRole('complementary', { name: 'Payments' }))
  expect(part.getByText('src/pay.ts:2')).toBeVisible()
  expect(part.getByRole('button', { name: 'Order store' })).toBeVisible()
})

test('choosing one flow fades the parts it does not pass through', async () => {
  const user = await openApp()
  await user.click(await screen.findByRole('button', { name: /Only flow 1/ }))
  expect(await screen.findByRole('link', { name: /^Nightly job/ })).toHaveClass('off')
  expect(screen.getByRole('link', { name: /^Payments/ })).not.toHaveClass('off')
})

test('selecting a step shows its code, where it leads, and the changes behind it', async () => {
  const user = await openApp()
  await user.click(nav().getByRole('link', { name: /Checkout charges/ }))
  await user.click(await screen.findByRole('link', { name: /^Check the total/ }))
  const step = panel('Selected step')
  expect(step.getByText('New')).toBeVisible()
  expect(step.getByText('if (order.total <= 0) {')).toBeVisible()
  expect(step.getByText('when zero or less')).toBeVisible()
  await user.click(step.getByRole('button', { name: 'Refuse the order' }))
  expect(await panel('Selected step').findByRole('heading', { name: 'Refuse the order' })).toBeVisible()
})

test('before and after on the same changed lines are shown as one diff', async () => {
  const user = await openApp()
  await user.click(nav().getByRole('link', { name: /Checkout charges/ }))
  await user.click(await screen.findByRole('tab', { name: 'Before and after' }))
  const both = within(await screen.findByRole('region', { name: 'Before and after in src/pay.ts' }))
  const flow = sample.flows[0]
  expect(both.getByText(flow.before[0].text, { exact: false })).toBeVisible()
  expect(both.getByText(flow.after[0].text, { exact: false })).toBeVisible()
  const lines = both.getByLabelText('Changed lines').textContent!
  expect(lines).toMatch(/^@@/)
  expect(lines).toContain('-')
  expect(lines).toContain('+')
  await user.click(both.getByLabelText('Changed lines').closest('details')!.querySelector('summary')!)
  expect(both.getByLabelText('Changed lines')).not.toBeVisible()
})

const SHOP = 'https://github.com/acme/shop/pull/7'
test('a file box says which lines it holds, and its GitHub link says so too', async () => {
  const w = copy()
  Object.assign(w.meta, { url: SHOP })
  const user = await openApp(JSON.stringify(w))
  await user.click(nav().getByRole('link', { name: /Checkout charges/ }))
  await user.click(await screen.findByRole('tab', { name: /Changes/ }))
  const { after } = sample.regions.find((r) => r.id === 'r5')!
  const where = `src/pay.ts:${after!.start}-${after!.end}`
  const change = within(await screen.findByRole('article', { name: 'Change r5' }))
  expect(change.getByText(where)).toBeVisible()
  expect(change.getByRole('link', { name: `View on GitHub: ${where}` })).toHaveAttribute('href', expect.stringContaining('/acme/shop/blob/'))
})

test('the tabs show behaviour, cases and changed lines', async () => {
  const user = await openApp()
  await user.click(nav().getByRole('link', { name: /Nightly retry/ }))
  await user.click(await screen.findByRole('tab', { name: 'Before and after' }))
  expect(await screen.findByText('This flow did not exist.')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: /Cases and callers/ }))
  expect(await screen.findByText(/What starts the nightly job/)).toBeVisible()
  await user.click(screen.getByRole('tab', { name: /Changes/ }))
  expect(await screen.findByRole('article', { name: 'Change r7' })).toHaveTextContent('+export function nightly() {')
})

test('read marks count everywhere and survive reopening the same commits', async () => {
  const user = await openApp()
  await user.click(nav().getByRole('link', { name: /Checkout charges/ }))
  await user.click(await screen.findByRole('button', { name: 'Mark flow as read' }))
  expect(await screen.findByText('2 of 7 read')).toBeVisible()
  expect(nav().getByRole('link', { name: /Nightly retry/ })).toHaveTextContent('1/2') // shares one change
  await user.click(screen.getByRole('button', { name: 'Open another' }))
  await user.upload(await screen.findByLabelText('Walkthrough file'), file(JSON.stringify(sample)))
  expect(await screen.findByText('2 of 7 read')).toBeVisible()
})

test('the list of changes can be searched, narrowed and worked through', async () => {
  const user = await openApp()
  await user.click(nav().getByRole('link', { name: /Every change/ }))
  const rows = () => within(screen.getByRole('table')).getAllByRole('row').length - 1
  expect(await screen.findByRole('table')).toBeVisible()
  expect(rows()).toBe(8)

  await user.type(screen.getByRole('searchbox'), 'failed_payments')
  expect(rows()).toBe(1)
  await user.clear(screen.getByRole('searchbox'))

  await user.click(nav().getByRole('link', { name: /Needs reading/ }))
  expect(rows()).toBe(2)
  await user.click(screen.getByRole('checkbox', { name: 'Unread only' }))
  await user.click(screen.getByRole('button', { name: 'Open the first unread' }))
  expect(panel('Selected change').getByText(/Not analysed: generated or data file/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Mark read, go to next' }))
  expect(await panel('Selected change').findByText(/Search the services that import this package/)).toBeVisible()
  expect(rows()).toBe(1)
  expect(screen.getByText('1 of 7 read')).toBeVisible()
})

test('sorting by lines puts the largest change first', async () => {
  const user = await openApp()
  await user.click(nav().getByRole('link', { name: /Every change/ }))
  await user.click(await screen.findByRole('button', { name: 'Lines' }))
  expect(screen.getByRole('columnheader', { name: /Lines/ })).toHaveAttribute('aria-sort', 'descending')
  expect(within(screen.getByRole('table')).getAllByRole('row')[1]).toHaveTextContent('src/pay.ts')
})

test('code from the pull request is shown as text, never run', async () => {
  const w = copy(), nasty = '<img src=x onerror=alert(1)>'
  w.app.parts[0].name = nasty
  w.flows[0].steps[0].name = nasty
  w.flows[0].title = nasty
  const user = await openApp(JSON.stringify(w))
  await screen.findByRole('heading', { name: /where this change sits/ })
  expect(document.querySelector('img:not([alt="PRwalk"])')).toBeNull()
  await user.click(nav().getByRole('link', { name: /onerror/ }))
  await screen.findByRole('region', { name: 'Selected step' })
  expect(document.querySelector('img:not([alt="PRwalk"])')).toBeNull()
})

test('a damaged or hostile file is refused', () => {
  const change = (edit: (w: any) => void) => { const w = copy(); edit(w); return () => parseWalkthrough(JSON.stringify(w)) }
  expect(change(() => {})).not.toThrow()
  expect(change((w) => { w.app.parts[0].id = '"><script>' })).toThrow(/damaged/)
  expect(change((w) => { w.meta.url = 'javascript:alert(1)' })).toThrow(/damaged/)
  expect(change((w) => { w.flows[0].regionIds.push('r99') })).toThrow(/"r99" is named but not in the file/)
  expect(change((w) => { w.flows[0].links[0].to = 'f9.s9' })).toThrow(/f9\.s9/)
  expect(change((w) => { w.prwalk = 2 })).toThrow(/different version/)
  expect(() => parseWalkthrough('null')).toThrow(/not written by prwalk/)
})

async function openPageWith(text: string, check: () => Promise<void>, live = false) {
  // Only a walkthrough of a pull request can be served.
  if (live) { const w = JSON.parse(text); w.meta.url ??= SHOP; text = JSON.stringify(w) }
  const data = Object.assign(document.createElement('script'), { type: 'application/json', id: 'walkthrough-data', textContent: text })
  if (live) data.setAttribute('data-live', '')
  document.body.append(data)
  try { render(<App />); await check() } finally { data.remove() }
}

test('a page that carries its walkthrough opens straight into it', () => openPageWith(JSON.stringify(sample), async () => {
  expect(await screen.findByRole('navigation', { name: 'Walkthrough' })).toBeVisible()
}))

test('a page whose own walkthrough cannot be read says why', () => openPageWith('{"prwalk":2}', async () => {
  expect(await screen.findByText(/written by a different version of prwalk/)).toBeVisible()
}))

afterEach(() => vi.unstubAllGlobals())
const talk = (id: string, line: number | null, body: string, x = {}) => ({ id, file: 'src/pay.ts', side: 'RIGHT', line, resolved: false, more: 0, comments: [{ author: 'sam', body, url: `https://github.com/acme/shop/pull/7#${id}`, at: '2026-01-02T00:00:00Z', draft: false }], ...x })
/** Stands in for prwalk --serve. */
function server(threads: object[] | Promise<object[]>, posted: (body: any) => [number, object] | Promise<[number, object]>, head = sample.head) {
  const sent: any[] = []
  vi.stubGlobal('fetch', async (_: string, init?: RequestInit) => {
    if (!init) return Response.json({ head, threads: await threads })
    sent.push(JSON.parse(String(init.body)))
    const [status, data] = await posted(sent.at(-1))
    return Response.json(data, { status })
  })
  return sent
}
const openChange = async (user: ReturnType<typeof userEvent.setup>, id: string) => {
  await user.click(await screen.findByRole('link', { name: /Every change/ }))
  const { file: name, after } = sample.regions.find((r) => r.id === id)!
  await user.click(await screen.findByRole('link', { name: new RegExp(`^${name}:${after!.start}(?!\\d)`) }))
  return panel('Selected change')
}
const { start: LINE } = sample.regions.find((r) => r.id === 'r5')!.after!

test('comments on the pull request are shown beside the code, as text', () => {
  server([talk('t1', LINE, 'Why <img src=x> here?'), talk('t2', null, 'About an older commit')], () => [500, {}])
  return openPageWith(JSON.stringify(sample), async () => {
    const change = await openChange(userEvent.setup(), 'r5')
    expect(await change.findByText('Why <img src=x> here?')).toBeVisible()
    expect(document.querySelector('img:not([alt="PRwalk"])')).toBeNull()
    expect(change.getByText(/1 comment on this file, not on a line/)).toBeVisible()
    expect(change.getByText('About an older commit')).not.toBeVisible()
  }, true)
})

test.each([
  ['GitLab', 'https://gitlab.com/acme/web/shop/-/merge_requests/7', `/acme/web/shop/-/blob/`, /GitLab may show your comment as outdated/],
  ['Bitbucket', 'https://bitbucket.org/acme/shop/pull-requests/7', `/acme/shop/src/`, /Bitbucket takes comments only on the newest one/],
])('%s: links, comments and buttons name the site', (site, url, code, behind) => {
  server([{ ...talk('t1', LINE, 'Why?'), comments: [{ author: 'sam', body: 'Why?', url: `${url}#1`, at: '2026-01-02T00:00:00Z', draft: false }] }], () => [500, {}], 'f'.repeat(40))
  return openPageWith(JSON.stringify({ ...sample, meta: { title: 'T', url } }), async () => {
    const user = userEvent.setup(), change = await openChange(user, 'r5')
    expect(await change.findByRole('link', { name: `View on ${site}` })).toHaveAttribute('href', `${url}#1`)
    expect(change.getByRole('link', { name: new RegExp(`^View on ${site}: `) })).toHaveAttribute('href', expect.stringContaining(code))
    await user.click(change.getByRole('button', { name: `Comment on line ${LINE}` }))
    expect(change.getByRole('button', { name: `Post to ${site}` })).toBeVisible()
    expect(change.getByText(behind)).toBeVisible()
  }, true)
})

test('a comment is posted on its line, and a refused one keeps its text', () => {
  let refuse = true
  const sent = server([], ({ line, body }) => (refuse ? [502, { error: 'HTTP 422' }] : [201, talk('new', line, body)]), 'f'.repeat(40))
  return openPageWith(JSON.stringify(sample), async () => {
    const user = userEvent.setup(), change = await openChange(user, 'r5')
    await user.click(await change.findByRole('button', { name: `Comment on line ${LINE}` }))
    expect(change.getByText(/newer commits than this walkthrough/)).toBeVisible()
    await user.type(change.getByRole('textbox'), 'Is zero valid?')
    await user.click(change.getByRole('button', { name: 'Post to GitHub' }))
    expect(await change.findByText(/Posting did not finish. HTTP 422/)).toBeVisible()
    expect(change.getByRole('textbox')).toHaveValue('Is zero valid?')
    refuse = false
    await user.click(change.getByRole('button', { name: 'Post to GitHub' }))
    expect(await change.findByText('Is zero valid?')).toBeVisible()
    expect(change.queryByRole('textbox')).toBeNull()
    expect(sent.at(-1)).toEqual({ file: 'src/pay.ts', side: 'RIGHT', line: LINE, body: 'Is zero valid?' })
  }, true)
})

/** A promise settled by hand, to choose what GitHub answers and when. */
function later<T>() {
  let resolve!: (value: T) => void
  return { promise: new Promise<T>((r) => { resolve = r }), resolve }
}
const write = async (user: ReturnType<typeof userEvent.setup>, change: ReturnType<typeof panel>, text: string) => {
  await user.click(await change.findByRole('button', { name: `Comment on line ${LINE}` }))
  await user.type(change.getByRole('textbox'), text)
  await user.click(change.getByRole('button', { name: 'Post to GitHub' }))
}

test('a comment posted while the others are still loading stays, and is shown once', () => {
  const { promise: loaded, resolve: load } = later<object[]>()
  // GitHub names a new comment and the thread it starts differently; only the address is the same.
  const mine = (id: string, body: string) => { const t = talk('c1', LINE, body); return { ...t, id } }
  server(loaded, ({ body }) => [201, mine('comment-id', body)])
  return openPageWith(JSON.stringify(sample), async () => {
    const user = userEvent.setup(), change = await openChange(user, 'r5')
    await write(user, change, 'Mine')
    expect(await change.findByText('Mine')).toBeVisible()
    load([talk('t1', LINE, 'Older'), mine('thread-id', 'Mine')])
    expect(await change.findByText('Older')).toBeVisible()
    expect(change.getAllByText('Mine')).toHaveLength(1)
  }, true)
})

test('a list of comments read before a post does not remove the posted one', () => {
  const { promise: loaded, resolve: load } = later<object[]>()
  server(loaded, ({ line, body }) => [201, talk('new', line, body)])
  return openPageWith(JSON.stringify(sample), async () => {
    const user = userEvent.setup(), change = await openChange(user, 'r5')
    await write(user, change, 'Mine')
    expect(await change.findByText('Mine')).toBeVisible()
    load([talk('t1', LINE, 'Older')])
    expect(await change.findByText('Older')).toBeVisible()
    expect(change.getByText('Mine')).toBeVisible()
  }, true)
})

test.each([
  ['a refusal', [502, { error: 'HTTP 422' }] as [number, object]],
  ['a success', [201, talk('new', LINE, 'Mine')] as [number, object]],
])('leaving a change while its comment is being posted cannot post it twice, and %s is shown after coming back', (_, reply) => {
  const { promise, resolve } = later<[number, object]>()
  const sent = server([], () => promise)
  return openPageWith(JSON.stringify(sample), async () => {
    const user = userEvent.setup()
    await write(user, await openChange(user, 'r5'), 'Mine')
    await user.click(nav().getByRole('link', { name: /Application map/ }))
    const change = await openChange(user, 'r5')
    expect(change.getByRole('textbox')).toHaveValue('Mine')
    expect(change.getByRole('textbox')).toBeDisabled()
    await user.click(change.getByRole('button', { name: /Post to GitHub/ }))
    expect(sent).toHaveLength(1)
    resolve(reply)
    if (reply[0] === 201) {
      expect(await change.findByRole('group', { name: 'Comments by sam' })).toBeVisible()
      expect(change.queryByRole('textbox')).toBeNull()
    } else {
      expect(await change.findByText(/HTTP 422/)).toBeVisible()
      expect(change.getByRole('textbox')).toBeEnabled()
    }
  }, true)
})

test('a post that fails after the reader has left says so when they come back', () => {
  const { promise, resolve } = later<[number, object]>()
  server([], () => promise)
  return openPageWith(JSON.stringify(sample), async () => {
    const user = userEvent.setup()
    await write(user, await openChange(user, 'r5'), 'Mine')
    await user.click(nav().getByRole('link', { name: /Application map/ }))
    resolve([502, { error: 'HTTP 422' }])
    const change = await openChange(user, 'r5')
    expect(await change.findByText(/HTTP 422/)).toBeVisible()
    expect(change.getByRole('textbox')).toHaveValue('Mine')
  }, true)
})

test.each([
  ['the connection drops', () => { throw new TypeError('Failed to fetch') }, [/may have been posted/, /open the new address/]],
  ['the answer cannot be read', () => [201, {}], [/may have been posted/]],
  ['prwalk was started again at a new address', () => [404, {}], [/open the new address/]],
] as [string, () => [number, object], RegExp[]][])('when %s, the reader is told what to do and never that nothing was posted', (_, reply, says) => {
  server([], reply)
  return openPageWith(JSON.stringify(sample), async () => {
    const user = userEvent.setup(), change = await openChange(user, 'r5')
    await write(user, change, 'Mine')
    const alert = await change.findByText(/Posting did not finish/)
    for (const words of says) expect(alert).toHaveTextContent(words)
    expect(alert).not.toHaveTextContent(/not posted/)
    expect(change.getByRole('textbox')).toHaveValue('Mine')
  }, true)
})

test('without prwalk --serve behind the page there is nothing to comment with', async () => {
  const user = await openApp()
  const change = await openChange(user, 'r5')
  expect(change.getByLabelText('Changed lines')).toBeVisible()
  expect(change.queryByRole('button', { name: /^Comment on line/ })).toBeNull()
})

/** Stands in for prwalk --serve when approving. */
function approvals(answer: () => [number, object] | Promise<[number, object]>, head = sample.head) {
  const sent: string[] = []
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (!init) return Response.json({ head, threads: [] })
    sent.push(`${init.method} ${path}`)
    const [status, data] = await answer()
    return Response.json(data, { status })
  })
  return sent
}

test('approving asks first, shows a refusal, and says when it is done', () => {
  let refuse = true
  const sent = approvals(() => (refuse ? [502, { error: 'Can not approve your own pull request' }] : [201, {}]))
  return openPageWith(JSON.stringify(sample), async () => {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    const box = within(await screen.findByRole('alertdialog', { name: 'Approve this pull request on GitHub?' }))
    expect(box.getByText(/You have read 0 of 7 changes/)).toBeVisible()
    expect(sent).toEqual([])
    await user.click(box.getByRole('button', { name: 'Approve on GitHub' }))
    expect(await box.findByText(/Approving did not finish. Can not approve your own/)).toBeVisible()
    refuse = false
    await user.click(box.getByRole('button', { name: 'Approve on GitHub' }))
    expect(await screen.findByText('Approved')).toBeVisible()
    expect(sent).toEqual(['POST approve', 'POST approve'])
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  }, true)
})

test('cancelling approves nothing, and neither can a walkthrough that is behind', () => {
  const sent = approvals(() => [201, {}], 'f'.repeat(40))
  return openPageWith(JSON.stringify(sample), async () => {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    const box = within(await screen.findByRole('alertdialog'))
    expect(await box.findByText(/newer commits than this walkthrough/)).toBeVisible()
    expect(box.getByRole('button', { name: 'Approve on GitHub' })).toBeDisabled()
    await user.click(box.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(sent).toEqual([])
  }, true)
})

test('a lost connection says the approval may have gone through', () => {
  approvals(() => { throw new TypeError('Failed to fetch') })
  return openPageWith(JSON.stringify(sample), async () => {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    await user.click(await screen.findByRole('button', { name: 'Approve on GitHub' }))
    expect(await screen.findByText(/approval may have gone through/)).toBeVisible()
  }, true)
})

test('without prwalk --serve behind the page there is no approve button', async () => {
  await openApp()
  expect(await screen.findByText('0 of 7 read')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
})

test('opening another file asks first when a comment is not sent, and the new file cannot reach the pull request', () => {
  server([], () => [500, {}])
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  return openPageWith(JSON.stringify(sample), async () => {
    const user = userEvent.setup(), change = await openChange(user, 'r5')
    await user.click(await change.findByRole('button', { name: `Comment on line ${LINE}` }))
    await user.type(change.getByRole('textbox'), 'Half a thought')
    await user.click(screen.getByRole('button', { name: 'Open another' }))
    expect(confirm).toHaveBeenCalledOnce()
    expect(change.getByRole('textbox')).toHaveValue('Half a thought')
    confirm.mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: 'Open another' }))
    await user.upload(await screen.findByLabelText('Walkthrough file'), file(JSON.stringify(sample)))
    expect(await screen.findByText('0 of 7 read')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    const again = await openChange(user, 'r5')
    expect(again.queryByRole('button', { name: /^Comment on line/ })).toBeNull()
    // The comment was given up, so leaving the page has nothing to warn about.
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  }, true)
})

test('opening another file does not ask when nothing is written', () => {
  server([], () => [500, {}])
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  return openPageWith(JSON.stringify(sample), async () => {
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Open another' }))
    expect(await screen.findByRole('button', { name: 'Choose file' })).toBeVisible()
    expect(confirm).not.toHaveBeenCalled()
  }, true)
})
