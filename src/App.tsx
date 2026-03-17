import { useState, useEffect, useRef } from 'react'

type Tab = 'console' | 'files' | 'create' | 'settings'
type Status = 'stopped' | 'starting' | 'running' | 'stopping' | 'downloading' | 'installing'

interface FileItem { name: string; isDir: boolean; path: string }

const statusText: Record<Status, string> = {
  stopped: 'Остановлен',
  starting: 'Запускается...',
  running: 'Работает',
  stopping: 'Останавливается...',
  downloading: 'Скачивание...',
  installing: 'Установка...'
}

const statusColor: Record<Status, string> = {
  stopped: '#ef4444',
  starting: '#f59e0b',
  running: '#22c55e',
  stopping: '#f59e0b',
  downloading: '#3b82f6',
  installing: '#8b5cf6'
}

export default function App() {
  const [tab, setTab] = useState<Tab>('console')
  const [status, setStatus] = useState<Status>('stopped')
  const [logs, setLogs] = useState<string[]>([])
  const [tcp, setTcp] = useState('')
  const [cmd, setCmd] = useState('')
  const [files, setFiles] = useState<FileItem[]>([])
  const [filePath, setFilePath] = useState('')
  const [fileContent, setFileContent] = useState('')
  const [editFile, setEditFile] = useState('')
  const [installed, setInstalled] = useState(false)
  const [config, setConfig] = useState({ gamemode: 'survival', difficulty: 'normal', maxPlayers: 10, pvp: true, seed: '' })
  const logRef = useRef<HTMLDivElement>(null)
  const ws = useRef<WebSocket | null>(null)

  useEffect(() => {
    const connect = () => {
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      ws.current = new WebSocket(`${protocol}//${location.host}`)
      ws.current.onmessage = e => {
        const msg = JSON.parse(e.data)
        if (msg.type === 'status') setStatus(msg.data)
        if (msg.type === 'log') setLogs(l => [...l.slice(-499), msg.data])
        if (msg.type === 'logs') setLogs(msg.data)
        if (msg.type === 'tcp') setTcp(msg.data)
      }
      ws.current.onclose = () => setTimeout(connect, 2000)
    }
    connect()
    fetch('/api/status').then(r => r.json()).then(d => {
      setStatus(d.status)
      setTcp(d.tcp)
      setInstalled(d.installed)
    })
    return () => ws.current?.close()
  }, [])

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [logs])

  useEffect(() => {
    if (tab === 'files') loadFiles('')
  }, [tab])

  const loadFiles = (p: string) => {
    setFilePath(p)
    fetch(`/api/files?path=${encodeURIComponent(p)}`).then(r => r.json()).then(setFiles)
  }

  const openFile = (f: FileItem) => {
    if (f.isDir) loadFiles(f.path)
    else fetch(`/api/file?path=${encodeURIComponent(f.path)}`).then(r => r.json()).then(d => {
      if (!d.error) { setEditFile(f.path); setFileContent(d.content) }
    })
  }

  const saveFile = () => {
    fetch('/api/file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: editFile, content: fileContent }) })
      .then(() => setEditFile(''))
  }

  const deleteFile = (p: string) => {
    fetch('/api/file', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }) })
      .then(() => loadFiles(filePath))
  }

  const install = () => {
    fetch('/api/install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) })
      .then(() => setInstalled(true))
  }

  const start = () => fetch('/api/start', { method: 'POST' })
  const stop = () => fetch('/api/stop', { method: 'POST' })
  const send = () => { if (cmd) { fetch('/api/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: cmd }) }); setCmd('') } }

  const copy = () => navigator.clipboard.writeText(tcp)

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="logo">
          <img src="https://i.pinimg.com/474x/9f/ec/7d/9fec7dff793a56ad550d17e1a0c26031.jpg" alt="" />
          <span>MineHost</span>
        </div>
        <nav>
          <button className={tab === 'console' ? 'active' : ''} onClick={() => setTab('console')}>Консоль</button>
          <button className={tab === 'files' ? 'active' : ''} onClick={() => setTab('files')}>Файлы</button>
          <button className={tab === 'create' ? 'active' : ''} onClick={() => setTab('create')}>Создать</button>
          <button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>Настройки</button>
        </nav>
      </aside>
      
      <main className="content">
        {tab === 'console' && (
          <div className="console-panel">
            <div className="console-header">
              <div className="status-box">
                <span className="status-dot" style={{ background: statusColor[status] }} />
                <span className="status-text">{statusText[status]}</span>
              </div>
              <div className="ip-box">
                <span>IP: {tcp}</span>
                <button onClick={copy}>Копировать</button>
              </div>
              <div className="control-btns">
                {status === 'stopped' && installed && <button className="btn-start" onClick={start}>Запустить</button>}
                {status === 'running' && <button className="btn-stop" onClick={stop}>Остановить</button>}
                {(status === 'starting' || status === 'stopping' || status === 'downloading' || status === 'installing') && <button disabled>Подождите...</button>}
              </div>
            </div>
            <div className="console-logs" ref={logRef}>
              {logs.map((l, i) => <div key={i}>{l}</div>)}
            </div>
            <div className="console-input">
              <input value={cmd} onChange={e => setCmd(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} placeholder="Введите команду..." />
              <button onClick={send}>Отправить</button>
            </div>
          </div>
        )}

        {tab === 'files' && (
          <div className="files-panel">
            {editFile ? (
              <>
                <div className="files-header">
                  <button onClick={() => setEditFile('')}>Назад</button>
                  <span>{editFile}</span>
                  <button onClick={saveFile}>Сохранить</button>
                </div>
                <textarea value={fileContent} onChange={e => setFileContent(e.target.value)} />
              </>
            ) : (
              <>
                <div className="files-header">
                  {filePath && <button onClick={() => loadFiles(filePath.split('/').slice(0, -1).join('/'))}>Назад</button>}
                  <span>/{filePath}</span>
                </div>
                <div className="files-list">
                  {files.map(f => (
                    <div key={f.path} className="file-item">
                      <span onClick={() => openFile(f)}>{f.isDir ? '[D] ' : ''}{f.name}</span>
                      <button onClick={() => deleteFile(f.path)}>X</button>
                    </div>
                  ))}
                  {files.length === 0 && <div className="empty">Папка пуста</div>}
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'create' && (
          <div className="create-panel">
            <h2>Создать сервер</h2>
            <div className="form-group">
              <label>Режим игры</label>
              <select value={config.gamemode} onChange={e => setConfig({ ...config, gamemode: e.target.value })}>
                <option value="survival">Выживание</option>
                <option value="creative">Творческий</option>
                <option value="adventure">Приключение</option>
                <option value="spectator">Наблюдатель</option>
              </select>
            </div>
            <div className="form-group">
              <label>Сложность</label>
              <select value={config.difficulty} onChange={e => setConfig({ ...config, difficulty: e.target.value })}>
                <option value="peaceful">Мирная</option>
                <option value="easy">Легкая</option>
                <option value="normal">Нормальная</option>
                <option value="hard">Сложная</option>
              </select>
            </div>
            <div className="form-group">
              <label>Макс. игроков</label>
              <input type="number" value={config.maxPlayers} onChange={e => setConfig({ ...config, maxPlayers: +e.target.value })} />
            </div>
            <div className="form-group">
              <label>PVP</label>
              <input type="checkbox" checked={config.pvp} onChange={e => setConfig({ ...config, pvp: e.target.checked })} />
            </div>
            <div className="form-group">
              <label>Сид мира</label>
              <input value={config.seed} onChange={e => setConfig({ ...config, seed: e.target.value })} placeholder="Оставьте пустым для случайного" />
            </div>
            <button className="btn-create" onClick={install}>Создать сервер</button>
          </div>
        )}

        {tab === 'settings' && (
          <div className="settings-panel">
            <h2>Настройки</h2>
            <div className="info-card">
              <div>Версия: Minecraft 1.16.5</div>
              <div>RAM: 768 MB</div>
              <div>IP: {tcp}</div>
              <div>Статус: {statusText[status]}</div>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
