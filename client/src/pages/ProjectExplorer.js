import React, { useEffect, useState } from 'react';
import { FolderTree, FileCode, Play, Plus, ChevronRight, ChevronDown, Upload, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getProjects, createProject, deleteProject, startScan } from '../services/api';
import './ProjectExplorer.css';

const langIcons = { c: 'C', cpp: 'C++', rust: 'Rs', h: 'H' };

const SAMPLE_VULNERABLE_C = `#include <string.h>
#include <stdlib.h>

void parse_frame(char *dest, const char *src, int len) {
    memcpy(dest, src, len);
}

int init_ring(int count) {
    size_t sz = count * sizeof(int);
    int *ring = malloc(sz);
    ring[0] = 42;
    free(ring);
    return ring[0];
}
`;

export default function ProjectExplorer() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState([]);
  const [selected, setSelected] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [expanded, setExpanded] = useState({});
  const [scope, setScope] = useState('full');
  const [loading, setLoading] = useState(true);
  const [showImport, setShowImport] = useState(false);
  const [notice, setNotice] = useState('');
  const [uploadedFiles, setUploadedFiles] = useState([
    { path: 'src/main.c', name: 'main.c', language: 'c', content: SAMPLE_VULNERABLE_C }
  ]);
  const [importForm, setImportForm] = useState({ name: '', rootPath: '', language: 'c' });

  const user = (() => {
    try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; }
  })();
  const canMutate = user.role !== 'viewer';
  const isAdmin = user.role === 'admin';

  useEffect(() => {
    load();
  }, []);

  const load = async () => {
    try {
      const res = await getProjects();
      setProjects(res.data);
      if (res.data.length && !selected) {
        setSelected(res.data[0]);
        setSelectedFile(res.data[0].files?.[0] || null);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleFilePick = async (e) => {
    const fileList = Array.from(e.target.files || []);
    if (!fileList.length) return;
    const loaded = await Promise.all(
      fileList.slice(0, 25).map(async (file) => {
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        const language = ext === 'cpp' || ext === 'cc' || ext === 'hpp' ? 'cpp' : ext === 'h' ? 'h' : 'c';
        const content = await file.text();
        return {
          path: file.webkitRelativePath || `src/${file.name}`,
          name: file.name,
          language,
          content: content.slice(0, 256 * 1024),
          size: file.size
        };
      })
    );
    setUploadedFiles(loaded);
    setNotice(`Loaded ${loaded.length} local source file(s) ready for AST + Z3 verification.`);
  };

  const handleImport = async (e) => {
    e.preventDefault();
    setNotice('');
    try {
      const res = await createProject({
        ...importForm,
        files: uploadedFiles
      });
      setProjects([res.data, ...projects]);
      setSelected(res.data);
      setSelectedFile(res.data.files?.[0] || null);
      setShowImport(false);
      setImportForm({ name: '', rootPath: '', language: 'c' });
      setNotice(`Imported "${res.data.name}" with ${res.data.files?.length || 0} file(s).`);
    } catch (err) {
      setNotice(err.response?.data?.error || 'Failed to import project');
    }
  };

  const handleScan = async () => {
    if (!selected) return;
    setNotice('');
    try {
      await startScan({ projectId: selected._id, scope });
      setNotice('Pipeline scan started — redirecting to Dashboard for live SSE progress.');
      setTimeout(() => navigate('/'), 700);
    } catch (err) {
      setNotice(err.response?.data?.error || 'Failed to start scan');
    }
  };

  const handleDelete = async (id) => {
    try {
      await deleteProject(id);
      const remaining = projects.filter((p) => p._id !== id);
      setProjects(remaining);
      setSelected(remaining[0] || null);
      setSelectedFile(remaining[0]?.files?.[0] || null);
      setNotice('Project deleted.');
    } catch (err) {
      setNotice(err.response?.data?.error || 'Delete requires admin role');
    }
  };

  const toggleExpand = (id) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (loading) return <div className="loading-state">Loading projects...</div>;

  return (
    <div className="project-explorer">
      <div className="page-header">
        <div>
          <h1>Project / File Explorer</h1>
          <p>Import local C/C++ files for real Clang AST + Z3 verification</p>
        </div>
        {canMutate && (
          <button className="btn btn-primary" onClick={() => setShowImport(!showImport)}>
            <Plus size={14} /> Import Project
          </button>
        )}
      </div>

      {notice && (
        <div className="card" style={{ marginBottom: 12, padding: '10px 14px', fontSize: 13 }}>
          {notice}
        </div>
      )}

      {showImport && (
        <div className="card import-form">
          <h3>Import Local Project</h3>
          <form onSubmit={handleImport}>
            <div className="form-row">
              <label>Project Name</label>
              <input required value={importForm.name} onChange={(e) => setImportForm({ ...importForm, name: e.target.value })} placeholder="My Firmware" />
            </div>
            <div className="form-row">
              <label>Root Path (local)</label>
              <input required value={importForm.rootPath} onChange={(e) => setImportForm({ ...importForm, rootPath: e.target.value })} placeholder="/opt/projects/my-firmware" />
            </div>
            <div className="form-row">
              <label>Primary Language</label>
              <select value={importForm.language} onChange={(e) => setImportForm({ ...importForm, language: e.target.value })}>
                <option value="c">C</option>
                <option value="cpp">C++</option>
                <option value="mixed">Mixed</option>
              </select>
            </div>
            <div className="form-row">
              <label>Attach C/C++ Source Files ({uploadedFiles.length} staged)</label>
              <label className="btn btn-secondary btn-sm" style={{ display: 'inline-flex', gap: 6, width: 'fit-content' }}>
                <Upload size={13} /> Choose .c / .cpp / .h files
                <input type="file" multiple accept=".c,.cpp,.cc,.h,.hpp" style={{ display: 'none' }} onChange={handleFilePick} />
              </label>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setShowImport(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Import</button>
            </div>
          </form>
        </div>
      )}

      <div className="explorer-layout">
        <div className="card file-tree">
          <div className="tree-header">Projects</div>
          {projects.map((p) => (
            <div key={p._id}>
              <div
                className={`tree-item project ${selected?._id === p._id ? 'selected' : ''}`}
                onClick={() => {
                  setSelected(p);
                  setSelectedFile(p.files?.[0] || null);
                  toggleExpand(p._id);
                }}
              >
                {expanded[p._id] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <FolderTree size={14} />
                <span className="tree-name">{p.name}</span>
                {p.riskScore > 0 && <span className="risk-badge">{p.riskScore}</span>}
              </div>
              {expanded[p._id] && (p.files || []).map((f) => (
                <div
                  key={f.path}
                  className={`tree-item file ${selectedFile?.path === f.path ? 'selected' : ''}`}
                  onClick={() => setSelectedFile(f)}
                >
                  <FileCode size={13} />
                  <span className="tree-name">{f.name}</span>
                  <span className="lang-tag">{langIcons[f.language] || f.language}</span>
                  {f.riskScore > 0 && <span className="risk-badge small">{f.riskScore}</span>}
                </div>
              ))}
            </div>
          ))}
          {projects.length === 0 && <div className="empty-msg">No projects imported</div>}
        </div>

        <div className="card project-detail">
          {selected ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <h2>{selected.name}</h2>
                  <p className="desc">{selected.description || 'No description'}</p>
                </div>
                {isAdmin && (
                  <button className="btn btn-secondary btn-sm" onClick={() => handleDelete(selected._id)} title="Delete project (admin)">
                    <Trash2 size={14} /> Delete
                  </button>
                )}
              </div>
              <div className="meta-grid">
                <div><span className="meta-label">Path</span><span className="mono">{selected.rootPath}</span></div>
                <div><span className="meta-label">Language</span><span>{selected.language}</span></div>
                <div><span className="meta-label">Status</span><span className="badge badge-info">{selected.status}</span></div>
                <div><span className="meta-label">Risk Score</span><span style={{ fontWeight: 700, fontSize: 18 }}>{selected.riskScore}</span></div>
                <div><span className="meta-label">Files</span><span>{(selected.files || []).length}</span></div>
              </div>

              <div className="scope-picker">
                <label>Scan Scope</label>
                <div className="scope-options">
                  {['full', 'diff', 'folder', 'file'].map((s) => (
                    <button
                      key={s}
                      className={`scope-btn ${scope === s ? 'active' : ''}`}
                      onClick={() => setScope(s)}
                    >
                      {s.charAt(0).toUpperCase() + s.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              {canMutate && (
                <button className="btn btn-primary" onClick={handleScan} style={{ marginTop: 16 }}>
                  <Play size={14} /> Run Pipeline Scan
                </button>
              )}

              {selectedFile && (
                <div style={{ marginTop: 20 }}>
                  <div className="meta-label" style={{ marginBottom: 6 }}>
                    Source Preview · <span className="mono">{selectedFile.path}</span>
                  </div>
                  <pre className="code-block" style={{ maxHeight: 260, overflow: 'auto', background: '#0a0f1a', color: '#e2e8f0', padding: 12, borderRadius: 8, fontSize: 12 }}>
                    {selectedFile.content || '// Metadata-only file (no inline source stored)'}
                  </pre>
                </div>
              )}
            </>
          ) : (
            <div className="empty-msg">Select a project</div>
          )}
        </div>
      </div>
    </div>
  );
}
