// A review surface built from the application's actual controls and preference hook.
import { createRoot } from 'react-dom/client'
import { Check, Plus, ShieldQuestion, X } from 'lucide-react'
import { useTheme } from '@/hooks/use-theme'
import { AppMenu } from '@/components/app-menu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PanelState } from '@/components/ui/panel-state'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useState } from 'react'
import { audit } from './atlas.mjs'

function Specimen() {
  const theme = useTheme()
  const [archived, setArchived] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const rows = audit.filter(row => row.title.toLowerCase().includes(query.trim().toLowerCase()))
  return <TooltipProvider>
    <main>
      <header>
        <img src="/icon.svg" alt=""/>
        <h1>Atlas release audit</h1>
        <small>{theme.palette} · {theme.density}</small>
        <AppMenu themePreference={theme.preference} onThemeChange={theme.setPreference}
          density={theme.density} onDensityChange={theme.setDensity}
          showArchived={archived} onShowArchivedChange={setArchived}
          release={{currentVersion:'dev', latestVersion:null, releaseURL:null, updateAvailable:false, checking:false}}/>
      </header>
      <p>One session is ready for review. No changes have been made.</p>
      <div className="sample-row" id="actions">
        <Button onClick={() => setSelected('New session')}><Plus/>New session</Button>
        <Button variant="secondary" onClick={() => setSelected('Files')}>Files</Button>
        <Button variant="outline" onClick={() => setSelected('Activity')}>Activity</Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" onClick={() => setSelected(null)}>Clear selection</Button>
          </TooltipTrigger>
          <TooltipContent>Return to the full list</TooltipContent>
        </Tooltip>
        <Button variant="destructive" disabled={!selected} onClick={() => setSelected(null)}>Discard</Button>
      </div>
      <div className="sample-row" id="labels">
        <Badge variant="success"><Check/>Deployed</Badge>
        <Badge variant="warning"><ShieldQuestion/>Needs approval</Badge>
        <Badge variant="destructive"><X/>Check failed</Badge>
        <Badge variant="info">In review</Badge>
      </div>
      <Tabs defaultValue="report">
        <TabsList aria-label="Sample states">
          {['Report','Empty','Loading','Error','Offline'].map(name =>
            <TabsTrigger key={name} value={name.toLowerCase()}>{name}</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="report">
          <Input type="search" aria-label="Find a ticket" placeholder="Find a ticket" value={query} onChange={e=>setQuery(e.target.value)}/>
          <div className="sample-table">
            <table className="reading-table">
              <thead><tr><th>Session</th><th>Status</th><th>Evidence</th></tr></thead>
              <tbody>{rows.map(row => <tr key={row.id}>
                <td><code>{row.key}</code> {row.label}</td><td>{row.stage}</td><td>{row.source}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {!rows.length && <PanelState kind="empty" title="No matching tickets">Try a different title or ID.</PanelState>}
        </TabsContent>
        <TabsContent value="empty"><PanelState kind="empty" title="No sessions yet">Start with a task in your workspace.</PanelState></TabsContent>
        <TabsContent value="loading"><PanelState kind="loading" title="Loading session..."/></TabsContent>
        <TabsContent value="error"><PanelState kind="error" title="Couldn’t load changes">The workspace is unavailable.</PanelState></TabsContent>
        <TabsContent value="offline"><PanelState kind="offline" title="Offline">Saved work is still available.</PanelState></TabsContent>
      </Tabs>
      <footer>{selected && <span>{selected} selected · </span>}Local component preview · No live actions</footer>
    </main>
  </TooltipProvider>
}
createRoot(document.getElementById('root')).render(<Specimen/>)
