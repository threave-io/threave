// Isolated reference. Only visual preferences can persist, never sessions or drafts.
import React, {createContext, useContext, useEffect, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {
  PanelLeft, PanelRight, Search, Inbox, Plus, X, Pin, Ellipsis, ChevronDown, ChevronRight,
  ArrowLeft, ArrowUp, ArrowUpRight, BookOpen, ChartColumn, Settings2,
  Circle, CircleDashed, CircleCheck, CircleX, BellOff, LoaderCircle, Check,
  ShieldQuestion, MessageCircleQuestion, MessageSquare, GitPullRequest, GitBranch,
  FileCode2, FolderClosed, Files, SquareTerminal, SquarePen, Server,
  Layers3, ListChecks, WifiOff, CircleDot,
  FileDiff, ListFilter, Activity,
} from 'lucide-react'
import {title, workspace, branch, prompt, summary, note, caveat, children, audit,
        tools, failed, permission, question, choices, files} from './atlas.mjs'

const Project=createContext(null)
const useStudy=()=>useContext(Project)
const names={codex:'Codex',claude:'Claude',opencode:'OpenCode',pi:'Pi',direct:'Direct'}
const states={
  approval:[ShieldQuestion,'Needs approval'], question:[MessageCircleQuestion,'Needs input'],
  failed:[CircleX,'Run failed'], running:[LoaderCircle,'Running'], idle:[Circle,'Idle'],
  unread:[CircleDot,'Unread result'], muted:[BellOff,'Muted'],
}
const panels={inspector:'Inspector',workspace:'Workspace', activity:'Activity', inbox:'Inbox', search:'Search sessions',
  settings:'Session settings', tools:'Tools', create:'New session', skills:'Skills', menu:'Session tools',
  session:'Sessions', preferences:'Preferences', insights:'Insights', mode:'Agent options',
  attach:'Add context', files:'Files', console:'Terminal', history:'Earlier messages'}
function Btn({icon:Icon,label,children,className='',...props}){
  return <button aria-label={label} title={label} className={className} {...props}>
    {Icon && <Icon/>}{children}
  </button>
}
function Mark({word=false}) {
  return <span className={word?'word':'mark'}><img alt="" src={MARK}/>{word && <span>threave<b>.</b></span>}</span>
}
function Status({value,withText=false}){
  const [Icon,label]=states[value]
  return <span className={'state '+value} title={label} role="img" aria-label={label}>
    <Icon aria-hidden="true"/>{withText && label}
  </span>
}
function Meter(){
  return <span className="meter" aria-label="38% context used">
    <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.6"/><circle cx="10" cy="10" r="7.6" pathLength="100" strokeDasharray="38 100"/></svg>
    38%
  </span>
}
function NewSession(){
  const {open}=useStudy()
  return <Btn className="new" icon={Plus} label="New session" onClick={()=>open('create')}><span>New session</span></Btn>
}
function Tree(){
  const {active,go,open,collapsed,setCollapsed,modifier,items}=useStudy()
  return <aside className="tree" aria-label="Session navigator">
    <div className="tree-title"><span>Sessions</span><span className="spacer"/>
      <Btn label="Filter sessions" icon={ListFilter} onClick={()=>open('search')}/>
      <Btn label="New session" icon={SquarePen} onClick={()=>open('create')}/>
    </div>
    <div className="session-scroll">
      <div className={'parent'+(!active?' selected':'')}>
        <Btn label={(collapsed?'Expand':'Collapse')+' children'} aria-expanded={!collapsed}
          icon={collapsed?ChevronRight:ChevronDown} onClick={()=>setCollapsed(!collapsed)}/>
        <Btn label={title} onClick={()=>go(0)} aria-current={!active?'page':undefined}>
          <strong>{title}</strong><span className="count">20</span>{modifier?<kbd>⌘1</kbd>:<Pin/>}
        </Btn>
      </div>
      {!collapsed&&<div className="branches">{items.map(c=>
        <Btn key={c.id} className={'branch'+(active?.id===c.id?' selected':'')} onClick={()=>go(c.id)}
          label={c.title+' · '+states[c.state][1]} aria-current={active?.id===c.id?'page':undefined}>
          <Status value={c.state}/>
          <code>{modifier&&c.index<4?'⌘'+(c.index+2):c.key}</code>
          <span className="name">{c.label}
            {['approval','question','failed'].includes(c.state)&&<small className={'exception '+c.state}>{states[c.state][1]}</small>}
          </span>
        </Btn>)}</div>}
    </div>
  </aside>
}
function Masthead(){
  const {open,hidden,waiting}=useStudy()
  return <div className="mast">
    <div className="mast-left">
      <div className="branding"><Mark word/><Btn label={hidden?'Show sessions':'Collapse sessions'} icon={PanelLeft} onClick={()=>open('collapse')}/></div>
      <Btn className="project" label="Workspace selector" icon={FolderClosed} onClick={()=>open('workspace')}>atlas-web<ChevronDown/></Btn>
    </div>
    <Btn label="Search" className="find" icon={Search} onClick={()=>open('search')}>Search sessions<kbd>⌘ K</kbd></Btn>
    <nav className="mast-tools" aria-label="Global">
      <Btn label="Inbox" icon={Inbox} onClick={()=>open('inbox')}>Inbox {waiting.length>0&&<b className="badge">{waiting.length}</b>}</Btn>
      <Btn label="Skills" icon={BookOpen} onClick={()=>open('skills')}/>
      <Btn label="Preferences" icon={Settings2} onClick={()=>open('preferences')}/>
      <NewSession/>
    </nav>
  </div>
}
function WorkspaceLink(){
  const {open}=useStudy()
  return <Btn label="Workspace" icon={FolderClosed} className="project" onClick={()=>open('workspace')}>atlas-web</Btn>
}
function Header(){
  const {active,go,open,tab,setTab,inspector,toggleInspector,waiting}=useStudy()
  return <header>
    <div className="location">
      <Btn className="mobile" label="Sessions" icon={PanelLeft} onClick={()=>open('session')}/>
      {active&&<Btn label="Back to lead" className="return" icon={ArrowLeft} onClick={()=>go(0)}><span>Lead</span></Btn>}
      <h1 tabIndex={-1}>{active?active.key+' · '+active.label:title}</h1>
      <Btn className="mobile inbox" label="Inbox" icon={Inbox} onClick={()=>open('inbox')}>{waiting.length>0&&<b>{waiting.length}</b>}</Btn>
      <Btn className="mobile" icon={Ellipsis} label="Session tools" onClick={()=>open('menu')}/>
    </div>
    <div className="tabs">
      <Btn className={tab==='chat'?'current':''} aria-pressed={tab==='chat'} icon={MessageSquare} onClick={()=>setTab('chat')}>Chat</Btn>
      {!active&&<Btn className={tab==='work'?'current':''} aria-pressed={tab==='work'} icon={Layers3} onClick={()=>setTab('work')}>Work <b className="count">20</b></Btn>}
      <Btn icon={Files} onClick={()=>open('files')}>Files</Btn>
      <Btn icon={SquareTerminal} onClick={()=>open('console')}>Terminal</Btn>
    </div>
    <div className="header-actions">
      <Btn label="Session tools" icon={Ellipsis} onClick={()=>open('menu')}/>
      <Btn label={inspector?'Close inspector':'Open inspector'} icon={PanelRight} aria-pressed={inspector} onClick={toggleInspector}/>
    </div>
    <div className="mobile-context">
      <WorkspaceLink/><span className="spacer"/>
      {!active&&<Btn onClick={()=>setTab(tab==='chat'?'work':'chat')} icon={tab==='chat'?Layers3:MessageSquare}>{tab==='chat'?'Work · 20':'Chat'}</Btn>}
      {!active&&<Btn onClick={()=>open('workspace')} label="Context"><Meter/></Btn>}
    </div>
  </header>
}

function ToolList({expanded}){
  return <div className="tool-list">{tools.map((t,i)=><details key={t.command} open={i===expanded}>
    <summary><ChevronRight/><code>{t.command}</code><Check/></summary>
    <div className="raw">
      <pre>{t.output}</pre>
      <small>{t.time} UTC · Exit {t.exit}</small>
    </div>
  </details>)}</div>
}
function ActivityLine(){
  const {open}=useStudy()
  return <Btn label="Inspect 4 commands" className="activity-line" onClick={()=>open('activity')}>
    <SquareTerminal/><span>Checked release log, PRs and CI</span><span className="activity-count">4 commands</span><ChevronRight/>
  </Btn>
}
function Audit(){
  const {go,open}=useStudy()
  return <div className="report">
    <table aria-label="Lead recommendations">
      <thead><tr><th>Session</th><th>Status</th><th>Evidence</th><th>Recommendation</th></tr></thead>
      <tbody>{audit.map(({id,key,label,stage,source,advice},i)=>{
        const Icon=[CircleCheck,CircleDashed,GitPullRequest,CircleX][i]
        return <tr key={id}>
          <td><Btn label={'Open '+key} onClick={()=>go(id)}><code>{key}</code><span>{label}</span></Btn></td>
          <td><span className={'stage stage-'+i}><Icon/>{stage}</span></td>
          <td><Btn label={'Inspect evidence for '+key} onClick={()=>open('activity',[1,2,2,3][i])}>{source}</Btn></td>
          <td><span className={i===0?'recommend':''}>{i===0?'Candidate':advice}</span></td>
        </tr>
      })}</tbody>
    </table>
  </div>
}
function Lead(){
  return <article className="lead">
    <div className="request">
      <div className="byline"><strong>You</strong><time>10:41</time></div>
      <p>{prompt}</p>
    </div>
    <div className="author">
      <Mark/><strong>Codex</strong><span className="role">Lead</span>
      <time>10:42</time><span className="elapsed">· 59s</span>
    </div>
    <ActivityLine/>
    <p className="summary"><strong>{summary.split('. ')[0]}.</strong>{' '+summary.slice(summary.indexOf('. ')+2)} <span>{caveat}</span></p>
    <Audit/>
    <p className="conclusion">{note}</p>

  </article>
}
function WorkList({items}){
  const {go}=useStudy()
  return <div className="list">{items.map(c=>
    <Btn key={c.id} label={c.title+' · '+states[c.state][1]} onClick={()=>go(c.id)}>
      <Status value={c.state}/><span><strong>{c.key} · {c.label}</strong>
        <small>{c.detail}</small>{['question','approval'].includes(c.state)&&<small className="request-label">{states[c.state][1]}</small>}</span>
      <span className="list-state">{states[c.state][1]}</span><ChevronRight/>
    </Btn>)}</div>
}
function Work(){
  const {items,waiting,setTab}=useStudy()
  const [filter,setFilter]=useState('All')
  const groups={All:items,Waiting:waiting,Failed:items.filter(c=>c.state==='failed'),Unread:items.filter(c=>c.state==='unread')}
  return <article className="work">
    <Btn className="return" icon={ArrowLeft} onClick={()=>setTab('chat')}>Back to chat</Btn>
    <h2>Child sessions</h2>
    <div className="filters">{Object.entries(groups).map(([name,group])=>
      <Btn key={name} className={filter===name?'current':''} onClick={()=>setFilter(name)}>{name} {group.length}</Btn>)}</div>
    <WorkList items={groups[filter]}/>
  </article>
}
function Child(){
  const {active:c,go,resolve,offline,decisions}=useStudy()
  const [selection,select]=useState('')
  return <article className="child">
    <div className="return"><WorkspaceLink/><ChevronRight/><Btn label="Return to Atlas release audit" onClick={()=>go(0)}>{title}</Btn></div>
    <h2>{c.key} · {c.label}</h2>
    <p>{c.detail}</p>
    <div className="author"><Mark/><strong>{names[c.agent]}</strong><Status value={c.state} withText/></div>
    {decisions[c.id]?<p role="status">Simulated response · {decisions[c.id]}. No command ran.</p>:
      c.state==='approval'?<div className="response">
        <h3><ShieldQuestion/>Approve command?</h3>
        <p>{permission.reason}</p>
        <pre>{permission.command}</pre>
        <small>Working directory</small><code>{permission.cwd}</code>
        <div className="actions">{permission.options.map(option=>
          <Btn key={option.id} disabled={offline} className={option.id==='accept'?'primary':''}
            onClick={()=>resolve(option.label)}>{option.label}</Btn>)}</div>
        <small>Preview only · Commands cannot run.</small>
      </div>:c.state==='question'?<div className="response">
        <h3><MessageCircleQuestion/>{question}</h3>
        {choices.map(text=><label key={text}><input type="radio" name="copy" checked={selection===text} onChange={()=>select(text)}/>{text}</label>)}
        <Btn className="primary" disabled={!selection||offline} onClick={()=>resolve(selection)}>Answer</Btn>
        <small>Preview only · No reply will be sent.</small>
      </div>:c.state==='failed'?<div className="response">
        <h3><CircleX/>Checkout test failed</h3>
        <p>The order confirmation did not appear within five seconds.</p>
        <pre>$ {failed.command}{'\n\n'}{failed.output}</pre>
        <span className="state failed">Exit {failed.exit} · {failed.time} UTC</span>
      </div>:c.status==='running'?<div className="response">
        <h3><LoaderCircle/>Checking {c.label.toLowerCase()}</h3>
        <p>Reviewing {c.key} against the release checklist. No result yet.</p>
      </div>:c.id===284?<p>{summary} {caveat}</p>:<p>No deployment evidence in this report.</p>}
  </article>
}
function Composer(){
  const {open,active,offline,post,drafts,changeDraft,mode}=useStudy()
  const running=active?.status==='running'
  const value=drafts[active?.id||0]||''
  const blocked=!value.trim()||offline||active?.state==='approval'||active?.state==='question'
  const send=()=>{if(!blocked)post(value)}
  const label=running?'Queue':'Send'
  return <div className="compose-area">
    {offline&&<div className="offline" role="status"><WifiOff/>Offline · Saved at 10:42. Sending is unavailable.</div>}
    <div className="composer">
      <textarea rows="1" aria-label="Follow-up" placeholder={offline?'Draft a follow-up…':running?'Queue a follow-up…':'Ask a follow-up…'} value={value}
        onChange={e=>changeDraft(e.target.value)} onKeyDown={e=>{
          if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send()}
        }}/>
      <div className="composer-actions">
        <Btn icon={Plus} label="Add context" onClick={()=>open('attach')}/>
        <Btn label="Skills" icon={BookOpen} onClick={()=>open('skills')}><span>Skills</span></Btn>
        <Btn label="Agent options" className="agent" onClick={()=>open('settings')}>{names[active?.agent||'codex']}<ChevronDown/></Btn>
        <span className="spacer"/>
        <Btn className="mode" icon={ListChecks} onClick={()=>open('mode')}>{mode}<ChevronDown/></Btn>
        <Btn className="send" label={label} disabled={blocked} onClick={send}>
          {running&&<span>Queue</span>}<ArrowUp/>
        </Btn>
      </div>
    </div>
  </div>
}
function Chat(){
  const {active,tab,messages,open}=useStudy()
  const id=active?.id||0
  const scroll=useRef(null)
  const local=messages[id]||[]
  useEffect(()=>{if(local.length)scroll.current.scrollTop=scroll.current.scrollHeight},[id,local.length])
  return <section className="chat">
    <div className="transcript" ref={scroll} key={id+'-'+tab}>
      <div className="read">
        {tab==='work'?<Work/>:active?<Child key={id}/>:<Lead/>}
        {tab==='chat'&&local.map(({text,action},i)=><div className="local" key={i}><p>{text}</p><small role="status">{action} · Preview only</small></div>)}
      </div>
    </div>
    {tab==='chat'?<Composer/>:<Btn className="work-inbox" icon={Inbox} onClick={()=>open('inbox')}>Review requests</Btn>}
  </section>
}

function Changes(){
  return <div className="changes">
    <div className="file-heading"><strong>Changed files</strong><span className="count">4</span></div>

    {files.map(([name,type])=><div key={name} title={name}>
      <FileCode2/><code>{name.split('/').pop()}</code><b className={type==='A'?'added':''}>{type}</b>
    </div>)}
  </div>
}
function InspectorBody(){
  const {open,waiting,active}=useStudy()
  return <div className="inspector-body">
    {!active?<>{waiting.length>0&&<section className="attention-list">
      <div className="file-heading"><strong>Waiting for you</strong><b className="badge">{waiting.length}</b></div>
      <WorkList items={waiting}/>
    </section>}
    <section className="recent">
      <div className="file-heading"><strong>Recent activity</strong><small>59s</small></div>
      <div className="log">
        <div><CircleCheck/>Report ready<time>10:42</time></div>
        {[...tools].reverse().map((t,i)=>
          <Btn key={i} onClick={()=>open('activity',tools.length-1-i)} label={t.command}>
            <SquareTerminal/><span>{['Read CI failure','Listed open PRs','Read release log','Checked tag'][i]}</span>
            <time>{t.time.slice(0,5)}</time>
          </Btn>)}
      </div>
      <Btn className="text-link" onClick={()=>open('activity')}>View raw activity <ArrowUpRight/></Btn>
    </section></>:<section><Status value={active.state} withText/><p>{active.title}</p></section>}
    <section><Changes/></section>
    {!active&&<section className="usage"><div className="file-heading"><strong>Context</strong><small>98k / 258k</small></div>
      <div className="bar"><i/></div>
      <div className="stats"><div><b>968</b>Events</div><div><b>123</b>Tools</div><div><b>98k</b>Tokens</div></div>
    </section>}
  </div>
}
function Inspector(){
  const {width,setWidth,maxWidth}=useStudy()
  const drag=useRef(null)
  return <aside className="inspector" aria-label="Inspector" style={{width}}>
    <div role="separator" aria-label="Resize inspector" aria-orientation="vertical"
      aria-valuemin={240} aria-valuemax={maxWidth} aria-valuenow={width} tabIndex={0} className="grip"
      onKeyDown={e=>{
        const step=e.shiftKey?48:16
        const next={ArrowLeft:width+step,ArrowRight:width-step,Home:240,End:maxWidth}[e.key]
        if(next!==undefined){e.preventDefault();setWidth(next)}
      }}
      onPointerDown={e=>{
        if(e.button!==0)return
        drag.current={x:e.clientX,width}
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e=>{if(drag.current)setWidth(drag.current.width+drag.current.x-e.clientX)}}
      onLostPointerCapture={()=>drag.current=null}
      onDoubleClick={()=>setWidth(282)}/>
    <InspectorBody/>
  </aside>
}
function Preferences(){
  const {palette,density,preferredOpen,update}=useStudy()
  return <div className="settings">
    <h3>Appearance</h3>
    {['system','paper','midnight','forest'].map(p=><Btn aria-pressed={palette===p} key={p}
      onClick={()=>update({palette:p})}><span className={'sample '+p}/>{p[0].toUpperCase()+p.slice(1)}{p===palette&&<Check/>}</Btn>)}
    <h3>Density</h3>
    {['compact','comfortable'].map(d=><Btn aria-pressed={d===density} key={d} onClick={()=>update({density:d})}>{d[0].toUpperCase()+d.slice(1)}{d===density&&<Check/>}</Btn>)}
    <h3>Layout</h3>
    <Btn aria-pressed={preferredOpen} onClick={()=>update({inspector:!preferredOpen})}>Show inspector on wide screens {preferredOpen&&<Check/>}</Btn>
    <Btn onClick={()=>update({width:282})}>Reset inspector width</Btn>
    <h3>Shortcuts</h3><p>⌘ / Ctrl + K to search · 1–5 with the same modifier to switch sessions · Escape to close</p>
    <p>Local preview with synthetic data. Changes here only affect this reference.</p>
  </div>
}
function Drawer({panel,close}){
  const {items,waiting,open,go,changeDraft,mode,setMode,active,offline,evidence}=useStudy()
  const dialog=useRef()
  const [query,search]=useState('')
  const [preview,setPreview]=useState(false)
  const searchRef=useRef()
  useEffect(()=>{
    const el=dialog.current
    el.showModal()
    if(searchRef.current)searchRef.current.focus()
    return ()=>el.close()
  },[])
  const link=(key,Icon)=><Btn key={key} icon={Icon} onClick={()=>open(key)}>{panels[key]}<ChevronRight/></Btn>
  const matches=items.filter(c=>c.title.toLowerCase().includes(query.toLowerCase()))
  const unread=items.filter(c=>c.state==='unread')
  return <dialog ref={dialog} className={'drawer '+panel} onCancel={e=>{e.preventDefault();close()}}
    onClick={e=>{if(e.target===dialog.current)close()}} aria-label={panels[panel]}>
    <div className="sheet">
      <div className="sheet-title"><h2>{panels[panel]}</h2><Btn label="Close" icon={X} onClick={close}/></div>
      {panel==='session'?<Tree/>:panel==='inspector'?<InspectorBody/>:<div className="sheet-body">
        {panel==='inbox'?<>
          <h3>Waiting for you · {waiting.length}</h3>
          <WorkList items={waiting}/>{!waiting.length&&<p>No open requests.</p>}
          <h3>Failed runs</h3><WorkList items={items.filter(c=>c.state==='failed')}/>
          <h3>Unread results · {unread.length}</h3><WorkList items={unread}/>
          {offline&&<p>Saved snapshot · 10:42 UTC</p>}
        </>:panel==='activity'?<>
          <h3>{title}</h3>
          <p>10:41–10:42 UTC · Four commands · 59 seconds</p>
          <ToolList expanded={evidence}/>
          {evidence===3&&<p>CI job 931 failed. Reading its log succeeded.</p>}
          <details className="diagnostics"><summary>Token diagnostics</summary>
            <pre>{'thread/tokenUsage/updated\n98,000 / 258,400 tokens'}</pre>
          </details>
        </>:panel==='search'?<>
          <input ref={searchRef} type="search" placeholder="Title or ticket ID" aria-label="Title or ticket ID" value={query}
            onChange={e=>search(e.target.value)}
            onKeyDown={e=>{if(e.key==='Enter'&&matches.length===1)go(matches[0].id)}}/>
          {title.toLowerCase().includes(query.toLowerCase())&&<Btn className="return" onClick={()=>go(0)}>{title}</Btn>}
          <WorkList items={matches}/>
          {!matches.length&&!title.toLowerCase().includes(query.toLowerCase())&&<p>No matching sessions.</p>}
        </>:panel==='menu'?<div className="links">
          {link('session',PanelLeft)}{link('inspector',PanelRight)}{link('preferences',Settings2)}{link('inbox',Inbox)}{link('create',SquarePen)}{link('workspace',FolderClosed)}{!active&&link('activity',Activity)}
          {link('files',Files)}{link('console',SquareTerminal)}{link('settings',Settings2)}
          {link('search',Search)}{link('skills',BookOpen)}{link('insights',ChartColumn)}
        </div>:panel==='workspace'||panel==='files'?<>
          <h3>{offline?'Saved workspace · Offline':'Local server'}</h3>
          {panel==='workspace'&&<div className="links"><Btn onClick={close} icon={FolderClosed}>atlas-web<Check/></Btn></div>}
          <pre>{workspace}</pre>
          <Changes/>
          {!active&&<><h3>Context</h3><p>98,000 of 258,400 tokens used · 38%</p></>}
          <div className="links">{!active&&link('activity',Activity)}{link('console',SquareTerminal)}</div>
        </>:panel==='mode'?<>
          <h3>{names[active?.agent||'codex']}</h3>
          <p>Choose a mode for the example composer.</p>
          <div className="links">{['Agent','Plan','Goal'].map(name=><Btn key={name} onClick={()=>{setMode(name);close()}}>{name}{name===mode&&<Check/>}</Btn>)}</div>
        </>:panel==='skills'||panel==='attach'?<>
          <p>Insert a sample reference in this draft.</p>
          <div className="links">{(panel==='skills'?['$release-audit','$review-changes']:files.map(([name])=>'@'+name)).map(text=>
            <Btn key={text} onClick={()=>{changeDraft(value=>value+text+' ');close()}}>{text}<Plus/></Btn>)}</div>
        </>:panel==='create'?<>
          <h3>Start in atlas-web</h3><p>Codex · Ask for permission</p>
          <textarea placeholder="Describe a task…" aria-label="Example task" value={query} onChange={e=>search(e.target.value)}/>
          <Btn className="primary" disabled={!query.trim()||offline} onClick={()=>setPreview(true)}>Preview session</Btn>
          {preview&&<p role="status">Preview only · {query} · No session created.</p>}
        </>:panel==='console'?<><p>Read-only terminal preview</p><pre>{workspace+'\n$ git status --short\n'+files.map(([name,s])=>s+' '+name).join('\n')}</pre></>
          :panel==='insights'?<><h3>Atlas release audit</h3><p>120 turns · 968 events · 123 tool calls</p><p>Run counts do not establish deployment status.</p></>
          :panel==='preferences'?<Preferences/>
          :<><h3>{active?.title||title}</h3><p>{names[active?.agent||'codex']} · Local server</p>
          <div className="links">{link('workspace',FolderClosed)}{link('mode',ListChecks)}{link('preferences',Settings2)}</div></>}
      </div>}
    </div>
  </dialog>
}
function Welcome({missing}){
  const {open}=useStudy()
  return <div className="welcome">
    <div><Mark word/><h1>{missing?'Connect an agent':'Where shall we start?'}</h1>
      <p>{missing?'No agent is available on this server. Check the provider setup before starting a session.':'Start with a task in atlas-web. You can return to the work from any device.'}</p>
      {missing?<Btn icon={FolderClosed} className="primary" onClick={()=>open('workspace')}>Review workspace</Btn>:<NewSession/>}
    </div>
    <img alt="" src={LANDSCAPE}/>
  </div>
}

const referenceKey='threave.e01.reference.v1'
const params=new URLSearchParams(location.search)
function initialSettings(){
  let saved={}
  try {saved=JSON.parse(localStorage.getItem(referenceKey))||{}} catch {/* Storage may be disabled. */}
  const palette=params.get('palette')||saved.palette
  return {
    palette:['system','paper','midnight','forest'].includes(palette)?palette:'system',
    density:(params.get('density')||saved.density)==='comfortable'?'comfortable':'compact',
    inspector:params.has('inspector')?params.get('inspector')==='open':saved.inspector!==false,
    width:Number.isFinite(saved.width)?Math.max(240,Math.min(480,Math.round(saved.width))):282,
  }
}
function Study(){
  const state=params.get('state')||'busy'
  const [prefs,setPrefs]=useState(initialSettings)
  const {palette,density,inspector:preferredOpen}=prefs
  const update=next=>setPrefs(prev=>({...prev,...next}))
  useEffect(()=>{
    if(!params.size)try{localStorage.setItem(referenceKey,JSON.stringify(prefs))}catch{/* session only */}
  },[prefs])
  const [viewport,setViewport]=useState(innerWidth)
  const [systemDark,setSystemDark]=useState(()=>matchMedia('(prefers-color-scheme: dark)').matches)
  const resolved=palette==='system'?(systemDark?'midnight':'paper'):palette
  const offline=state==='offline'
  const [evidence,setEvidence]=useState(3)
  useEffect(()=>{
    const media=matchMedia('(prefers-color-scheme: dark)')
    const sync=()=>setSystemDark(media.matches)
    const resize=()=>setViewport(innerWidth)
    window.addEventListener('resize',resize)
    media.addEventListener('change',sync)
    return ()=>{window.removeEventListener('resize',resize);media.removeEventListener('change',sync)}
  },[])
  const [panel,setPanel]=useState(({activity:'activity',inbox:'inbox',tree:'session',workspace:'workspace'})[state])
  const [selected,setSelected]=useState(({approval:291,question:287,failed:289,running:286})[state]||0)
  const [tab,setTab]=useState(state==='work'?'work':'chat')
  const [collapsed,setCollapsed]=useState(false)
  const [hidden,setHidden]=useState(false)
  const [modifier,setModifier]=useState(false)
  const [drafts,setDrafts]=useState({})
  const [messages,setMessages]=useState({})
  const [mode,setMode]=useState('Agent')
  const [decisions,setDecisions]=useState({})
  const [read,setRead]=useState([])
  const lastOpener=useRef()
  const items=children.map(c=>decisions[c.id]?{...c,state:'running'}:
    read.includes(c.id)&&c.state==='unread'?{...c,state:'idle'}:c)
  const waiting=items.filter(c=>c.state==='approval'||c.state==='question')
  const active=items.find(c=>c.id===selected)
  const go=id=>{
    setPanel(null);setSelected(id);setTab('chat')
    if(!offline)setRead(prev=>[...new Set([...prev,id])])
    requestAnimationFrame(()=>document.querySelector('h1')?.focus({preventScroll:true}))
  }
  const open=(key,index=3)=>{
    if(key==='activity')setEvidence(index)
    if(key==='collapse'){setHidden(!hidden);return}
    if(!panel)lastOpener.current=document.activeElement
    setPanel(key)
  }
  const close=()=>{setPanel(null);requestAnimationFrame(()=>lastOpener.current?.focus())}
  const available=viewport-(hidden?0:density==='compact'?260:280)
  const maxWidth=Math.min(480,available-640)
  const wide=viewport>930&&maxWidth>=240
  const inspector=preferredOpen&&wide
  const width=Math.min(maxWidth,prefs.width)
  const setWidth=n=>update({width:Math.max(240,Math.min(maxWidth,Math.round(n)))})
  const toggleInspector=()=>wide?update({inspector:!preferredOpen}):open('inspector')
  const changeDraft=value=>setDrafts(prev=>({...prev,[selected]:typeof value==='function'?value(prev[selected]||''):value}))
  const post=text=>{
    const action=active?.status==='running'?'Queued':'Sent'
    setMessages(prev=>({...prev,[selected]:[...(prev[selected]||[]),{text,action}]}))
    changeDraft('')
  }
  const resolve=value=>setDecisions(prev=>({...prev,[selected]:value}))
  useEffect(()=>{
    const keydown=e=>{
      if(panel||e.isComposing||e.repeat||e.shiftKey||e.altKey||state==='empty'||state==='no-provider')return
      if(e.key==='Escape'&&inspector)update({inspector:false})
      if(!(e.ctrlKey||e.metaKey))return
      setModifier(true)
      if(e.key.toLowerCase()==='k'){e.preventDefault();open('search')}
      if(/^[1-5]$/.test(e.key)){e.preventDefault();go([0,291,287,289,284][Number(e.key)-1])}
    }
    const reset=()=>setModifier(false)
    window.addEventListener('keydown',keydown)
    window.addEventListener('keyup',reset)
    window.addEventListener('blur',reset)
    return ()=>{
      window.removeEventListener('keydown',keydown)
      window.removeEventListener('keyup',reset)
      window.removeEventListener('blur',reset)
    }
  })
  const value={active,go,open,hidden,evidence,inspector,toggleInspector,collapsed,setCollapsed,modifier,
    tab,setTab,items,waiting,decisions,resolve,drafts,changeDraft,messages,post,offline,mode,setMode,
    palette,density,preferredOpen,update,width,setWidth,maxWidth}
  return <Project.Provider value={value}>
    <div className="study" data-palette={resolved} data-density={density} data-theme={resolved==='paper'?'light':'dark'}>
      {state==='empty'||state==='no-provider'?<Welcome missing={state==='no-provider'}/>:<>
        <Masthead/>
        <div className="shell">
          {!hidden&&<Tree/>}
          <main>
            <Header/>
            <div className="body"><Chat/>{inspector&&<Inspector/>}</div>
          </main>
        </div>
        <footer>
          <Btn icon={GitBranch} onClick={()=>open('workspace')}>{branch}</Btn>
          <Btn icon={FileDiff} onClick={()=>open('files')}>4 changes</Btn>
          <span className="spacer"/>
          <Btn label="Appearance and density" className="pref-link" onClick={()=>open('preferences')}>{resolved[0].toUpperCase()+resolved.slice(1)} · {density[0].toUpperCase()+density.slice(1)}</Btn>
          <Btn icon={Server} onClick={()=>open('workspace')}>{offline?'Offline':'Local server'}</Btn>
          {!active&&<Btn onClick={()=>open('workspace')}><Meter/> context</Btn>}
        </footer>
      </>}
      {panel&&<Drawer key={panel} panel={panel} close={close}/>}
    </div>
  </Project.Provider>
}
createRoot(document.getElementById('root')).render(<Study/>)
