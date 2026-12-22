import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { can, fmtSize } from '../lib/format.js';
import FilePreview from './FilePreview.jsx';
import SearchResults from './SearchResults.jsx';
import { FileIcon, FolderIcon, SearchIcon } from './AppChrome.jsx';

export default function FilesPanel({ ctx }) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tree = useQuery({ queryKey: ['tree', ctx.matterId], queryFn: () => api.get(`/matters/${ctx.matterId}/tree`) });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [results, setResults] = useState(null);
  const [searched, setSearched] = useState(''); // the words the shown results are for
  const manage = can(ctx.permissions, 'manage_files');
  const canUpload = can(ctx.permissions, 'upload');
  const openFileId = params.get('file');
  const openPara = params.get('p');
  const openSentence = params.get('s');

  const folders = tree.data?.folders || [];
  const files = tree.data?.files || [];
  const folderPath = useMemo(() => {
    const byId = Object.fromEntries(folders.map((f) => [f.id, f]));
    const pathOf = (id) => (id ? [...pathOf(byId[id]?.parent_id), byId[id]?.name] : []);
    return Object.fromEntries(folders.map((f) => [f.id, pathOf(f.id).join(' / ')]));
  }, [folders]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['tree', ctx.matterId] });
    qc.invalidateQueries({ queryKey: ['overview', ctx.matterId] });
  };
  async function act(fn, ok) {
    setError('');
    setNotice('');
    try {
      await fn();
      if (ok) setNotice(ok);
      refresh();
    } catch (e) {
      setError(e.message);
    }
  }
  const openFile = (fileId, p) => setParams(p !== undefined ? { file: fileId, p } : { file: fileId });

  return (
    <div className="two-col files-layout">
      <div>
        <section className="card">
          <div className="card-head files-head">
            <h2>Files</h2>
            {tree.data && <span className="count" title="Active files">{files.filter((f) => f.status === 'active').length}</span>}
            <form
            className="inline-search"
            role="search"
            onSubmit={async (e) => {
              e.preventDefault();
              if (search.trim().length < 2) return;
              try {
                setResults((await api.get(`/matters/${ctx.matterId}/search${qs({ q: search.trim() })}`)).results);
                setSearched(search.trim());
              } catch (err) {
                setError(err.message);
              }
            }}
          >
            <span className="inline-search-icon" aria-hidden="true"><SearchIcon size={16} /></span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search this case…" aria-label="Search this case" />
            <button className="btn">Search</button>
            {results && <button type="button" className="btn small" onClick={() => setResults(null)}>Clear</button>}
            </form>
          </div>
          {results && (
            <div className="search-box-results">
              <div className="search-box-head">{results.length} result{results.length === 1 ? '' : 's'} for “{searched}”</div>
              <SearchResults results={results} q={searched} onOpenFile={openFile} />
            </div>
          )}
          {error && <div className="banner bad" role="alert">{error}</div>}
          {notice && <div className="banner ok" role="status">{notice}</div>}
          <Folder
            parentId={null}
            folders={folders}
            files={files}
            depth={0}
            openFile={openFile}
            openFileId={openFileId}
            manage={manage}
            act={act}
            folderPath={folderPath}
            ctx={ctx}
          />
          {tree.isLoading && <p>Loading…</p>}
        </section>

        {(canUpload || manage) && (
          <section className="card add-card">
            <div className="card-head"><h2>Add to this case</h2></div>
            {canUpload && <div className="add-block"><div className="add-label">Upload a file</div><UploadForm ctx={ctx} folders={folders} folderPath={folderPath} act={act} /></div>}
            {manage && <div className="add-block"><div className="add-label">New folder</div><NewFolderForm ctx={ctx} folders={folders} folderPath={folderPath} act={act} /></div>}
          </section>
        )}
      </div>
      <div className="preview-col">
        {openFileId ? (
          <FilePreview key={openFileId} fileId={openFileId} highlight={openPara !== null ? Number(openPara) : null} sentence={openSentence} onClose={() => setParams({})} />
        ) : (
          <section className="card empty-state">
            <FileIcon size={34} />
            <p><strong>Select a file to preview it.</strong></p>
            <p className="muted small">PDF and Word files open here, together with their extracted text for exact citations.</p>
          </section>
        )}
      </div>
    </div>
  );
}

function Folder({ parentId, folders, files, depth, ...rest }) {
  const subfolders = folders.filter((f) => (f.parent_id || null) === parentId);
  const here = files.filter((f) => (f.folder_id || null) === parentId);
  return (
    <ul className={`tree${depth ? ' nested' : ''}`}>
      {subfolders.map((f) => (
        <li key={f.id}>
          <FolderRow folder={f} folders={folders} count={countIn(f.id, folders, files)} {...rest} />
          <Folder parentId={f.id} folders={folders} files={files} depth={depth + 1} {...rest} />
        </li>
      ))}
      {here.map((f) => <FileRow key={f.id} file={f} folders={folders} {...rest} />)}
    </ul>
  );
}

// Files in a folder and all its subfolders.
function countIn(folderId, folders, files) {
  const kids = folders.filter((f) => f.parent_id === folderId).map((f) => f.id);
  return files.filter((f) => f.folder_id === folderId).length + kids.reduce((n, id) => n + countIn(id, folders, files), 0);
}

function FolderRow({ folder, folders, count, manage, act, folderPath }) {
  return (
    <div className="tree-row folder-row">
      <span className="tree-icon folder"><FolderIcon /></span>
      <strong className="tree-name">{folder.name}</strong>
      <span className="folder-count">{count} file{count === 1 ? '' : 's'}</span>
      {manage && (
        <span className="actions">
          <RowMenu label={`More actions for folder ${folder.name}`}>
          <button className="menu-item" onClick={() => {
            const name = window.prompt('Rename folder', folder.name);
            if (name) act(() => api.patch(`/folders/${folder.id}`, { name }));
          }}>Rename</button>
          <select
            value=""
            onChange={(e) => e.target.value && act(() => api.patch(`/folders/${folder.id}`, { parentId: e.target.value === 'ROOT' ? null : e.target.value }))}
          >
            <option value="">Move to…</option>
            <option value="ROOT">(top level)</option>
            {folders.filter((f) => f.id !== folder.id).map((f) => <option key={f.id} value={f.id}>{folderPath[f.id]}</option>)}
          </select>
          </RowMenu>
        </span>
      )}
    </div>
  );
}

function FileRow({ file, folders, openFile, openFileId, manage, act, folderPath, ctx }) {
  const replaceRef = useRef(null);
  return (
    <li className={`tree-row file-row ${openFileId === file.id ? 'selected' : ''}`}>
      <span className={`tree-icon ${file.kind}`}><FileIcon /></span>
      <span className="file-main">
        <button className="link file-name" title={file.name} onClick={() => openFile(file.id)}>{file.name}</button>
        <small className="muted">
          <span className="file-type">{file.kind === 'pdf' ? 'PDF' : 'DOCX'}</span> {fmtSize(file.size)}{file.source_id ? ` · ${file.source_id} v${file.source_revision}` : ''}
          {file.status === 'superseded' && <span className="badge warn">Older version</span>}
          {file.status === 'archived' && <span className="badge">Archived</span>}
        </small>
      </span>
      {manage && file.status === 'active' && (
        <input
          ref={replaceRef}
          type="file"
          hidden
          accept=".pdf,.docx"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const fd = new FormData();
            fd.append('file', f);
            fd.append('replacesFileId', file.id);
            act(() => api.upload(`/matters/${ctx.matterId}/files`, fd), `Uploaded ${f.name} as a newer version. The older file is kept.`);
          }}
        />
      )}
      <span className="actions">
        <a className="btn small" href={`/files/${file.id}/download`}>Download</a>
        {manage && (
          <RowMenu label={`More actions for ${file.name}`}>
            <button className="menu-item" onClick={() => {
              const name = window.prompt('Rename file', file.name);
              if (name) act(() => api.patch(`/files/${file.id}`, { name }));
            }}>Rename</button>
            <select value="" aria-label="Move to folder" onChange={(e) => e.target.value && act(() => api.patch(`/files/${file.id}`, { folderId: e.target.value === 'ROOT' ? null : e.target.value }))}>
              <option value="">Move to…</option>
              <option value="ROOT">(top level)</option>
              {folders.map((f) => <option key={f.id} value={f.id}>{folderPath[f.id]}</option>)}
            </select>
            {file.status === 'active' && (
              <>
                <button className="menu-item" title="Upload a newer version of this source. The current file is kept unchanged and labelled “Older version”." onClick={() => replaceRef.current?.click()}>Replace with newer version…</button>
                <button className="menu-item danger" onClick={() => window.confirm('Archive this file? It stays readable and labelled “Archived”.') && act(() => api.post(`/files/${file.id}/archive`))}>Archive</button>
              </>
            )}
          </RowMenu>
        )}
      </span>
    </li>
  );
}

function UploadForm({ ctx, folders, folderPath, act }) {
  const [folderId, setFolderId] = useState('');
  const [chosen, setChosen] = useState('');
  const ref = useRef(null);
  return (
    <form
      className="upload-form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = ref.current?.files?.[0];
        if (!f) return;
        const fd = new FormData();
        fd.append('file', f);
        if (folderId) fd.append('folderId', folderId);
        act(async () => {
          const res = await api.upload(`/matters/${ctx.matterId}/files`, fd);
          ref.current.value = '';
          setChosen('');
          return res;
        }, `Uploaded ${f.name}`);
      }}
    >
      <label className={`drop-zone${chosen ? ' chosen' : ''}`}>
        <input ref={ref} type="file" accept=".pdf,.docx" onChange={(e) => setChosen(e.target.files?.[0]?.name || '')} />
        <span className="drop-icon" aria-hidden="true"><FileIcon size={22} /></span>
        <span className="drop-text">
          <strong>{chosen || 'Choose a PDF or Word file'}</strong>
          <small>{chosen ? 'Click to choose a different file' : 'PDF or Word (.docx), max 10 MB. Stored encrypted.'}</small>
        </span>
      </label>
      <div className="add-row">
        <label className="inline-label">Folder
          <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
            <option value="">(top level)</option>
            {folders.map((f) => <option key={f.id} value={f.id}>{folderPath[f.id]}</option>)}
          </select>
        </label>
        <button className="btn primary" disabled={!chosen}>Upload</button>
      </div>
    </form>
  );
}

function NewFolderForm({ ctx, folders, folderPath, act }) {
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  return (
    <form
      className="add-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        act(() => api.post(`/matters/${ctx.matterId}/folders`, { name: name.trim(), parentId: parentId || null }));
        setName('');
      }}
    >
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New folder name" aria-label="New folder name" />
      <label className="inline-label">Inside
        <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
          <option value="">(top level)</option>
          {folders.map((f) => <option key={f.id} value={f.id}>{folderPath[f.id]}</option>)}
        </select>
      </label>
      <button className="btn" disabled={!name.trim()}>Create folder</button>
    </form>
  );
}

// "More ▾" menu for a row's less common actions. Closes after an action, on
// Escape, or when clicking elsewhere.
function RowMenu({ label, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => {
      if (ref.current?.open && !ref.current.contains(e.target)) ref.current.open = false;
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const shut = () => { if (ref.current) ref.current.open = false; };
  return (
    <details
      className="row-menu"
      ref={ref}
      onKeyDown={(e) => e.key === 'Escape' && shut()}
      onClick={(e) => { if (e.target.closest('.menu-item')) shut(); }}
    >
      <summary className="btn small" aria-label={label} title={label}>More ▾</summary>
      <div className="row-menu-pop" role="menu" onChange={shut}>{children}</div>
    </details>
  );
}
