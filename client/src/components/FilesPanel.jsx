// The case's Files tab, one folder at a time: open a folder to see what is in it
// and a file to read it. The path above the list leads back.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { can, fmtDay, fmtSize } from '../lib/format.js';
import FilePreview from './FilePreview.jsx';
import SearchResults from './SearchResults.jsx';
import { DocIcon, FileIcon, FolderIcon, SearchIcon } from './AppChrome.jsx';
import { Form, Window } from './Window.jsx';

const parentOf = (folder) => folder.parent_id || null;
const folderOf = (file) => file.folder_id || null;
const filesText = (n) => `${n} file${n === 1 ? '' : 's'}`;

const fileKind = (f) => `${f.kind === 'pdf' ? 'PDF' : 'Word'}, ${fmtSize(f.size)}`;
// Why a chosen file cannot be used, or ''. The server checks the content as well.
const refuse = (f) => (/\.(pdf|docx)$/i.test(f.name) ? '' : `${f.name} is not a PDF or Word (.docx) file. Older Word files (.doc) must first be saved as .docx.`);

const ORDER = {
  name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
  added: (a, b) => new Date(b.created_at) - new Date(a.created_at) || ORDER.name(a, b),
};

// Files in a folder and all its subfolders, not counting older and archived ones.
const countIn = (id, folders, files) => files.filter((f) => folderOf(f) === id && f.status === 'active').length
  + folders.filter((f) => parentOf(f) === id).reduce((n, f) => n + countIn(f.id, folders, files), 0);

// A folder and everything below it: places it cannot be moved into.
const withInner = (id, folders) => [id, ...folders.filter((f) => parentOf(f) === id).flatMap((f) => withInner(f.id, folders))];

export default function FilesPanel({ ctx }) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tree = useQuery({ queryKey: ['tree', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/tree`) });
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [search, setSearch] = useState('');
  const [found, setFound] = useState(null); // { q, results }
  const [task, setTask] = useState(null); // the open window: { type, item, isFolder, file }
  const [order, setOrder] = useState('name'); // 'name' or 'added' (newest first)
  const [over, setOver] = useState(false); // a file is being dragged over the page
  const manage = can(ctx.permissions, 'manage_files');
  const canUpload = can(ctx.permissions, 'upload');

  const folders = tree.data?.folders || [];
  const files = tree.data?.files || [];
  const folderPath = useMemo(() => {
    const byId = Object.fromEntries(folders.map((f) => [f.id, f]));
    const pathOf = (id) => (id ? [...pathOf(byId[id]?.parent_id), byId[id]?.name] : []);
    return Object.fromEntries(folders.map((f) => [f.id, pathOf(f.id).join(' / ')]));
  }, [folders]);

  // The open folder and file are in the address, so the browser's Back button works.
  const fileId = params.get('file');
  const para = params.get('p');
  const openFile = (id, p) => { setDone(''); setError(''); setParams(p !== undefined ? { file: id, p } : { file: id }); };
  const openFolder = (id) => { setDone(''); setError(''); setParams(id ? { folder: id } : {}); };
  const file = files.find((f) => f.id === fileId);
  const wanted = file ? folderOf(file) : params.get('folder');
  const here = folders.find((f) => f.id === wanted) || null; // null = not in a folder
  const hereId = here?.id || null;
  const trail = [];
  for (let f = here; f; f = folders.find((x) => x.id === f.parent_id)) trail.unshift(f);
  const inner = folders.filter((f) => parentOf(f) === hereId);
  const inside = files.filter((f) => folderOf(f) === hereId).sort(ORDER[order]);
  const current = inside.filter((f) => f.status === 'active');
  const older = inside.filter((f) => f.status !== 'active');

  // Runs a change and shows what happened. An error goes to the caller, so a
  // window stays open with everything the user typed.
  async function run(fn, text) {
    setError('');
    setDone('');
    await fn();
    setDone(text);
    setTask(null);
    qc.invalidateQueries({ queryKey: ['tree', ctx.matterId] });
    qc.invalidateQueries({ queryKey: ['overview', ctx.matterId] });
  }
  async function uploadNewer(old, f) {
    setDone('');
    if (refuse(f)) return setError(refuse(f));
    const fd = new FormData();
    fd.append('file', f);
    fd.append('replacesFileId', old.id);
    try {
      await run(() => api.upload(`/matters/${ctx.matterId}/files`, fd), `${f.name} was uploaded as the newer version. The older file is kept.`);
    } catch (e) {
      setError(e.message);
    }
    return undefined;
  }
  const start = (next) => { setDone(''); setError(''); setTask(next); };
  const windowProps = {
    ctx,
    run,
    hereId,
    files,
    onClose: () => setTask(null),
    folderOptions: (
      <>
        <option value="">Not in a folder</option>
        {folders.filter((f) => !(task?.isFolder && withInner(task.item.id, folders).includes(f.id))).map((f) => <option key={f.id} value={f.id}>{folderPath[f.id]}</option>)}
      </>
    ),
  };
  const fileRow = (f) => <FileRow key={f.id} file={f} manage={manage} onOpen={() => openFile(f.id)} start={start} uploadNewer={uploadNewer} />;

  // The path to the open folder or file. The last part is where the user is.
  const path = (last) => (
    <nav className="files-path" aria-label="Folder">
      <button type="button" className="link" onClick={() => openFolder(null)}>All files</button>
      {trail.map((f) => (
        <Fragment key={f.id}>
          <span aria-hidden="true">›</span>
          {f.id === hereId && !last ? <strong>{f.name}</strong> : <button type="button" className="link" onClick={() => openFolder(f.id)}>{f.name}</button>}
        </Fragment>
      ))}
      {last && <><span aria-hidden="true">›</span><strong>{last}</strong></>}
    </nav>
  );

  if (fileId) {
    return (
      <div className="files files-open">
        {found
          ? <nav className="files-path" aria-label="Folder"><button type="button" className="link" onClick={() => setParams({})}>← Back to the search results</button></nav>
          : path(file?.name || 'File')}
        <FilePreview key={fileId} fileId={fileId} highlight={para !== null ? Number(para) : null} sentence={params.get('s')} onOpenFile={openFile} />
      </div>
    );
  }

  // Dropping a file on the page opens the upload window with that file chosen.
  const drop = canUpload && !task ? {
    onDragOver: (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: (e) => {
      e.preventDefault();
      setOver(false);
      const f = e.dataTransfer.files?.[0];
      if (f) start({ type: 'upload', file: f });
    },
  } : {};
  return (
    <div className={over ? 'files dropping' : 'files'} {...drop}>
      {over && <div className="files-drop-note" aria-hidden="true">Drop the file to upload it{here && <> to <strong>{here.name}</strong></>}</div>}
      <div className="files-bar">
        <h2 className="people-title">Files{tree.data && <span>{filesText(files.filter((f) => f.status === 'active').length)}</span>}</h2>
        <form
          className="files-search"
          role="search"
          onSubmit={async (e) => {
            e.preventDefault();
            const q = search.trim();
            if (q.length < 2) return;
            setError('');
            try {
              setFound({ q, results: (await api.get(`/matters/${ctx.matterId}/search${qs({ q })}`)).results });
            } catch (err) {
              setError(err.message);
            }
          }}
        >
          <SearchIcon size={16} />
          <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); if (!e.target.value) setFound(null); }} placeholder="Search names and text" aria-label="Search files in this case" />
          {search.trim().length > 1 && <button className="btn">Search</button>}
        </form>
        {manage && <button type="button" className="btn" onClick={() => start({ type: 'folder' })}>Create folder</button>}
        {canUpload && <button type="button" className="btn primary" onClick={() => start({ type: 'upload' })}>Upload file</button>}
      </div>

      {error && <div className="banner bad" role="alert">{error}</div>}
      {done && <p className="people-done" role="status">✓ {done}</p>}
      {tree.isLoading && <div className="skeleton files-skeleton" role="status" aria-label="Loading the files" />}
      {tree.error && (
        <div className="banner bad" role="alert">
          The files could not be loaded. {tree.error.message} <button type="button" className="btn small" onClick={() => tree.refetch()}>Try again</button>
        </div>
      )}

      {found && (
        <>
          <div className="files-path">
            <strong>{found.results.length} result{found.results.length === 1 ? '' : 's'} for “{found.q}”</strong>
            <button type="button" className="link push" onClick={() => { setFound(null); setSearch(''); }}>Show all files</button>
          </div>
          <div className="files-found"><SearchResults results={found.results} q={found.q} onOpenFile={openFile} /></div>
        </>
      )}
      {!found && tree.data && (
        <>
          {here && path()}
          {inner.length + current.length > 0 ? (
            <>
              {current.length > 1 && (
                <div className="files-order" role="group" aria-label="Order of the files">
                  {[['name', 'Name'], ['added', 'Newest first']].map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={order === id} onClick={() => setOrder(id)}>{label}</button>
                  ))}
                </div>
              )}
              <ul className="files-list">
              {inner.map((f) => <FolderRow key={f.id} folder={f} count={countIn(f.id, folders, files)} manage={manage} onOpen={() => openFolder(f.id)} start={start} />)}
              {current.map(fileRow)}
              </ul>
            </>
          ) : (
            <div className="files-empty">
              <strong>{here ? 'This folder is empty.' : 'There are no files in this case yet.'}</strong>
              {canUpload && <p>Choose “Upload file”, or drop a PDF or Word file here.</p>}
            </div>
          )}
          {older.length > 0 && (
            <details className="files-older">
              <summary>Older and archived files ({older.length})</summary>
              <ul className="files-list">{older.map(fileRow)}</ul>
            </details>
          )}
        </>
      )}

      {task?.type === 'upload' && <UploadWindow {...windowProps} dropped={task.file} />}
      {task?.type === 'folder' && <FolderWindow {...windowProps} />}
      {task?.type === 'rename' && <RenameWindow {...windowProps} {...task} />}
      {task?.type === 'move' && <MoveWindow {...windowProps} {...task} />}
      {task?.type === 'archive' && (
        <Window title="Archive this file?" onClose={windowProps.onClose}>
          <Form focusBack submit="Yes, archive" onBack={windowProps.onClose} onSubmit={() => run(() => api.post(`/files/${task.item.id}/archive`), `${task.item.name} was archived.`)}>
            <p><strong>{task.item.name}</strong> stays in the case and can still be read. It moves to “Older and archived files”.</p>
          </Form>
        </Window>
      )}
    </div>
  );
}

function FolderRow({ folder, count, manage, onOpen, start }) {
  return (
    <li>
      <span className="item-icon folder" aria-hidden="true"><FolderIcon size={20} /></span>
      <span className="item-text">
        <button type="button" className="item-name" onClick={onOpen}>{folder.name}</button>
        <small>{filesText(count)}</small>
      </span>
      <span className="item-actions">
        <button type="button" className="btn" aria-label={`Open folder ${folder.name}`} onClick={onOpen}>Open</button>
        {manage && (
          <MoreMenu label={`More for folder ${folder.name}`}>
            <button type="button" className="menu-item" onClick={() => start({ type: 'rename', item: folder, isFolder: true })}>Rename</button>
            <button type="button" className="menu-item" onClick={() => start({ type: 'move', item: folder, isFolder: true })}>Move to another folder</button>
          </MoreMenu>
        )}
      </span>
    </li>
  );
}

function FileRow({ file, manage, onOpen, start, uploadNewer }) {
  const picker = useRef(null);
  const active = file.status === 'active';
  return (
    <li>
      <span className="item-icon" aria-hidden="true"><DocIcon size={20} /></span>
      <span className="item-text">
        <button type="button" className="item-name" onClick={onOpen}>{file.name}</button>
        <small>
          {fileKind(file)}
          {!active && <span className={`badge ${file.status === 'superseded' ? 'warn' : ''}`}>{file.status === 'superseded' ? 'Older version' : 'Archived'}</span>}
        </small>
      </span>
      <span className="item-added">{fmtDay(file.created_at)}{file.uploaded_by_name && <small>{file.uploaded_by_name}</small>}</span>
      <span className="item-actions">
        <button type="button" className="btn" aria-label={`Open ${file.name}`} onClick={onOpen}>Open</button>
        <MoreMenu label={`More for ${file.name}`}>
          <a className="menu-item" href={`/files/${file.id}/download`}>Download</a>
          {manage && <button type="button" className="menu-item" onClick={() => start({ type: 'rename', item: file })}>Rename</button>}
          {manage && <button type="button" className="menu-item" onClick={() => start({ type: 'move', item: file })}>Move to another folder</button>}
          {manage && active && <button type="button" className="menu-item" onClick={() => picker.current?.click()}>Upload a newer version<small>The current file is kept</small></button>}
          {manage && active && <button type="button" className="menu-item" onClick={() => start({ type: 'archive', item: file })}>Archive</button>}
        </MoreMenu>
      </span>
      {manage && active && (
        <input
          ref={picker}
          type="file"
          hidden
          accept=".pdf,.docx"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) uploadNewer(file, f);
          }}
        />
      )}
    </li>
  );
}

function UploadWindow({ ctx, run, hereId, files, folderOptions, dropped, onClose }) {
  const [file, setFile] = useState(dropped || null);
  const [folderId, setFolderId] = useState(hereId || '');
  const wrong = file ? refuse(file) : '';
  const same = file && files.some((f) => f.status === 'active' && (folderOf(f) || '') === folderId && f.name.toLowerCase() === file.name.toLowerCase());
  return (
    <Window title="Upload a file" onClose={onClose}>
      <Form
        submit="Upload"
        busyText="Uploading…"
        ready={!!file && !wrong}
        onBack={onClose}
        onSubmit={() => {
          const fd = new FormData();
          fd.append('file', file);
          if (folderId) fd.append('folderId', folderId);
          return run(() => api.upload(`/matters/${ctx.matterId}/files`, fd), `${file.name} was uploaded.`);
        }}
      >
        <label
          className={`drop-zone${file ? ' chosen' : ''}`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files?.[0]) setFile(e.dataTransfer.files[0]); }}
        >
          <input type="file" accept=".pdf,.docx" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          <span className="drop-icon" aria-hidden="true"><FileIcon size={22} /></span>
          <span className="drop-text">
            <strong>{file?.name || 'Choose a file or drop it here'}</strong>
            <small>{file ? `${fmtSize(file.size)}. Click to choose a different file.` : 'PDF or Word (.docx), up to 10 MB'}</small>
          </span>
        </label>
        {wrong && <div className="banner bad" role="alert">{wrong}</div>}
        {same && <p className="people-warning" role="status">A file with this name is already in this folder. To replace it, use “Upload a newer version” in its More menu. Uploading here keeps both.</p>}
        <label className="pop-field">Folder<select value={folderId} onChange={(e) => setFolderId(e.target.value)}>{folderOptions}</select></label>
      </Form>
    </Window>
  );
}

function FolderWindow({ ctx, run, hereId, folderOptions, onClose }) {
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState(hereId || '');
  return (
    <Window title="Create a folder" onClose={onClose}>
      <Form
        submit="Create folder"
        ready={!!name.trim()}
        onBack={onClose}
        onSubmit={() => run(() => api.post(`/matters/${ctx.matterId}/folders`, { name: name.trim(), parentId: parentId || null }), `The folder ${name.trim()} was created.`)}
      >
        <label className="pop-field">Folder name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="pop-field">Put it inside<select value={parentId} onChange={(e) => setParentId(e.target.value)}>{folderOptions}</select></label>
      </Form>
    </Window>
  );
}

function RenameWindow({ item, isFolder, run, onClose }) {
  const [name, setName] = useState(item.name);
  return (
    <Window title={isFolder ? 'Rename folder' : 'Rename file'} onClose={onClose}>
      <Form
        submit="Save"
        ready={!!name.trim() && name.trim() !== item.name}
        onBack={onClose}
        onSubmit={() => run(() => api.patch(`/${isFolder ? 'folders' : 'files'}/${item.id}`, { name: name.trim() }), `Renamed to ${name.trim()}.`)}
      >
        <label className="pop-field">New name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      </Form>
    </Window>
  );
}

function MoveWindow({ item, isFolder, run, folderOptions, onClose }) {
  const now = (isFolder ? parentOf(item) : folderOf(item)) || '';
  const [to, setTo] = useState(now);
  return (
    <Window title={`Move ${item.name}`} onClose={onClose}>
      <Form
        submit="Move"
        ready={to !== now}
        onBack={onClose}
        onSubmit={() => run(() => api.patch(`/${isFolder ? 'folders' : 'files'}/${item.id}`, { [isFolder ? 'parentId' : 'folderId']: to || null }), `${item.name} was moved.`)}
      >
        <label className="pop-field">Move it to<select value={to} onChange={(e) => setTo(e.target.value)}>{folderOptions}</select></label>
      </Form>
    </Window>
  );
}

// "More ▾": a row's less common actions. Closes after a choice, on Escape, or
// when clicking elsewhere.
function MoreMenu({ label, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const away = (e) => {
      if (ref.current?.open && !ref.current.contains(e.target)) ref.current.open = false;
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, []);
  // Focus goes back to the button, so a window returns it there when it closes.
  const shut = () => {
    ref.current.open = false;
    ref.current.querySelector('summary').focus();
  };
  return (
    <details
      className="row-menu"
      ref={ref}
      onToggle={() => ref.current?.open && ref.current.lastElementChild.scrollIntoView({ block: 'nearest' })}
      onKeyDown={(e) => e.key === 'Escape' && ref.current.open && shut()}
      onClickCapture={(e) => { if (e.target.closest('.menu-item')) shut(); }}
    >
      <summary className="btn" aria-label={label}>More ▾</summary>
      <div className="row-menu-pop">{children}</div>
    </details>
  );
}
