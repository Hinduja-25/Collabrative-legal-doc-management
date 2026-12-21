import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../lib/api.js';
import { can, fmtSize } from '../lib/format.js';
import FilePreview from './FilePreview.jsx';
import SearchResults from './SearchResults.jsx';

export default function FilesPanel({ ctx }) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tree = useQuery({ queryKey: ['tree', ctx.matterId], queryFn: () => api.get(`/api/matters/${ctx.matterId}/tree`) });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [results, setResults] = useState(null);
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
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              if (search.trim().length < 2) return;
              try {
                setResults((await api.get(`/api/matters/${ctx.matterId}/search${qs({ q: search.trim() })}`)).results);
              } catch (err) {
                setError(err.message);
              }
            }}
          >
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search this case…" />
            <button className="btn">Search</button>
            {results && <button type="button" className="btn small" onClick={() => setResults(null)}>Clear</button>}
          </form>
          {results && <SearchResults results={results} onOpenFile={openFile} />}
        </section>

        <section className="card">
          <h2>Files</h2>
          {error && <p className="error">{error}</p>}
          {notice && <p className="ok">{notice}</p>}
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
          <section className="card">
            <h3>Add</h3>
            {canUpload && <UploadForm ctx={ctx} folders={folders} folderPath={folderPath} act={act} />}
            {manage && <NewFolderForm ctx={ctx} folders={folders} folderPath={folderPath} act={act} />}
          </section>
        )}
      </div>
      <div>
        {openFileId ? (
          <FilePreview key={openFileId} fileId={openFileId} highlight={openPara !== null ? Number(openPara) : null} sentence={openSentence} onClose={() => setParams({})} />
        ) : (
          <section className="card muted">Select a file to preview it.</section>
        )}
      </div>
    </div>
  );
}

function Folder({ parentId, folders, files, depth, ...rest }) {
  const subfolders = folders.filter((f) => (f.parent_id || null) === parentId);
  const here = files.filter((f) => (f.folder_id || null) === parentId);
  return (
    <ul className="tree" style={{ paddingLeft: depth ? 16 : 0 }}>
      {subfolders.map((f) => (
        <li key={f.id}>
          <FolderRow folder={f} folders={folders} {...rest} />
          <Folder parentId={f.id} folders={folders} files={files} depth={depth + 1} {...rest} />
        </li>
      ))}
      {here.map((f) => <FileRow key={f.id} file={f} folders={folders} {...rest} />)}
    </ul>
  );
}

function FolderRow({ folder, folders, manage, act, folderPath }) {
  return (
    <div className="tree-row">
      📁 <strong>{folder.name}</strong>
      {manage && (
        <span className="actions">
          <button className="btn small" onClick={() => {
            const name = window.prompt('Rename folder', folder.name);
            if (name) act(() => api.patch(`/api/folders/${folder.id}`, { name }));
          }}>Rename</button>
          <select
            value=""
            onChange={(e) => e.target.value && act(() => api.patch(`/api/folders/${folder.id}`, { parentId: e.target.value === 'ROOT' ? null : e.target.value }))}
          >
            <option value="">Move to…</option>
            <option value="ROOT">(top level)</option>
            {folders.filter((f) => f.id !== folder.id).map((f) => <option key={f.id} value={f.id}>{folderPath[f.id]}</option>)}
          </select>
        </span>
      )}
    </div>
  );
}

function FileRow({ file, folders, openFile, openFileId, manage, act, folderPath, ctx }) {
  const replaceRef = useRef(null);
  return (
    <li className={`tree-row ${openFileId === file.id ? 'selected' : ''}`}>
      <button className="link" onClick={() => openFile(file.id)}>{file.kind === 'pdf' ? '📕' : '📘'} {file.name}</button>{' '}
      <small className="muted">{fmtSize(file.size)}{file.source_id ? ` · ${file.source_id} v${file.source_revision}` : ''}</small>
      {file.status === 'superseded' && <span className="badge warn">Older version</span>}
      {file.status === 'archived' && <span className="badge">Archived</span>}
      <span className="actions">
        <a className="btn small" href={`/api/files/${file.id}/download`}>Download</a>
        {manage && (
          <>
            <button className="btn small" onClick={() => {
              const name = window.prompt('Rename file', file.name);
              if (name) act(() => api.patch(`/api/files/${file.id}`, { name }));
            }}>Rename</button>
            <select value="" onChange={(e) => e.target.value && act(() => api.patch(`/api/files/${file.id}`, { folderId: e.target.value === 'ROOT' ? null : e.target.value }))}>
              <option value="">Move to…</option>
              <option value="ROOT">(top level)</option>
              {folders.map((f) => <option key={f.id} value={f.id}>{folderPath[f.id]}</option>)}
            </select>
            {file.status === 'active' && (
              <>
                <button className="btn small" title="Upload a newer version of this source. The current file is kept unchanged and labelled “Older version”." onClick={() => replaceRef.current?.click()}>Replace…</button>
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
                    act(() => api.upload(`/api/matters/${ctx.matterId}/files`, fd), `Uploaded ${f.name} as a newer version. The older file is kept.`);
                  }}
                />
                <button className="btn small" onClick={() => window.confirm('Archive this file? It stays readable and labelled “Archived”.') && act(() => api.post(`/api/files/${file.id}/archive`))}>Archive</button>
              </>
            )}
          </>
        )}
      </span>
    </li>
  );
}

function UploadForm({ ctx, folders, folderPath, act }) {
  const [folderId, setFolderId] = useState('');
  const ref = useRef(null);
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        const f = ref.current?.files?.[0];
        if (!f) return;
        const fd = new FormData();
        fd.append('file', f);
        if (folderId) fd.append('folderId', folderId);
        act(async () => {
          const res = await api.upload(`/api/matters/${ctx.matterId}/files`, fd);
          ref.current.value = '';
          return res;
        }, `Uploaded ${f.name}`);
      }}
    >
      <input ref={ref} type="file" accept=".pdf,.docx" />
      <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
        <option value="">(top level)</option>
        {folders.map((f) => <option key={f.id} value={f.id}>{folderPath[f.id]}</option>)}
      </select>
      <button className="btn primary">Upload</button>
      <small className="muted">PDF or Word (.docx), max 10 MB. Stored encrypted.</small>
    </form>
  );
}

function NewFolderForm({ ctx, folders, folderPath, act }) {
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        act(() => api.post(`/api/matters/${ctx.matterId}/folders`, { name: name.trim(), parentId: parentId || null }));
        setName('');
      }}
    >
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New folder name" />
      <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
        <option value="">(top level)</option>
        {folders.map((f) => <option key={f.id} value={f.id}>{folderPath[f.id]}</option>)}
      </select>
      <button className="btn">Create folder</button>
    </form>
  );
}
