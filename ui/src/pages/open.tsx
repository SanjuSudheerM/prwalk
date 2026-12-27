import { useNavigate } from '@tanstack/react-router'
import { type DragEvent, type ReactElement, useRef, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import logo from '../../../assets/brand/prwalk-logo.svg'
import { useWalkthroughFile } from '../state'

export function OpenPage(): ReactElement {
  const { open, problem } = useWalkthroughFile(), navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState(problem)
  const show = async (read: () => Promise<string>) => {
    try {
      open(await read())
      await navigate({ to: '/' })
    } catch (e) { setError((e as Error).message) }
  }
  const choose = (file?: File) => file && show(() => file.text())
  const drop = (e: DragEvent) => { e.preventDefault(); void choose(e.dataTransfer.files[0]) }

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 p-6" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      <img src={logo} alt="PRwalk" className="h-14 w-auto self-start" />
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Open a walkthrough</h1>
        <p className="text-muted-foreground">Work through a pull request one flow at a time, and keep track of what you have read.</p>
      </div>
      <div className="space-y-4 rounded-xl border border-dashed border-foreground/25 p-6">
        <p className="text-sm">Make the file with <code className="font-mono">prwalk --json</code>:</p>
        <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">prwalk https://github.com/OWNER/REPO/pull/123 --json pr-123.walkthrough.json</pre>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => input.current?.click()}>Choose file</Button>
          <Button variant="outline" onClick={() => show(async () => JSON.stringify((await import('../sample.json')).default))}>Try the sample</Button>
        </div>
        <input ref={input} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-label="Walkthrough file" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = '' }} />
        <p className="text-sm text-muted-foreground">You can also drop the file here. It stays in this browser and is not uploaded.</p>
      </div>
      {error && <Alert variant="error"><AlertTitle>The file could not be opened</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
    </main>
  )
}
