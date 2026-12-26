import React, { useEffect, useState } from 'react';
import { Check, X, Edit, Loader, Save, GitMerge, Plus, FlaskConical } from 'lucide-react';
import { getProjects, getTranspilations, startTranspilation, updateTranspilation, runDifferentialTest } from '../services/api';
import BeforeAfterSlider from '../components/BeforeAfterSlider';
import './Transpilation.css';

const SAMPLE_C = `#include <string.h>
#include <stdlib.h>

void copy_telemetry(char *dest, const char *src, int len) {
    memcpy(dest, src, len);
    char *buf = malloc(len * sizeof(int));
    buf[len] = 1;
    free(buf);
}`;

export default function Transpilation() {
  const [items, setItems] = useState([]);
  const [projects, setProjects] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [editCode, setEditCode] = useState('');
  const [mergeMsg, setMergeMsg] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showFfi, setShowFfi] = useState(false);
  const [newForm, setNewForm] = useState({ projectId: '', sourceFile: 'src/packet_handler.c', sourceCode: SAMPLE_C });

  const user = (() => {
    try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; }
  })();
  const canMutate = user.role !== 'viewer';

  useEffect(() => {
    getProjects().then((res) => {
      setProjects(res.data);
      if (res.data.length) {
        setNewForm((f) => ({ ...f, projectId: res.data[0]._id }));
      }
    }).catch(() => {});

    load();
    const interval = setInterval(load, 2500);
    return () => clearInterval(interval);
  }, []);

  const load = async () => {
    try {
      const res = await getTranspilations();
      setItems(res.data);
      setSelected((prev) => {
        if (!prev && res.data.length) return res.data[0];
        if (prev) return res.data.find((i) => i._id === prev._id) || prev;
        return null;
      });
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleAction = async (id, status) => {
    setActionLoading(true);
    setMergeMsg('');
    try {
      await updateTranspilation(id, { status });
      await load();
    } catch (err) {
      setMergeMsg(err.response?.data?.error || 'Action failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleStartNew = async (e) => {
    e.preventDefault();
    if (!newForm.projectId) return;
    setActionLoading(true);
    setMergeMsg('');
    try {
      const res = await startTranspilation({
        projectId: newForm.projectId,
        sourceFile: newForm.sourceFile,
        sourceLanguage: 'c',
        sourceCode: newForm.sourceCode
      });
      setShowNew(false);
      setSelected(res.data);
      await load();
    } catch (err) {
      setMergeMsg(err.response?.data?.error || 'Failed to start transpilation');
    } finally {
      setActionLoading(false);
    }
  };

  const startEdit = () => {
    setEditCode(selected?.rustCode || '');
    setEditing(true);
    setMergeMsg('');
  };

  const saveEdit = async () => {
    if (!selected) return;
    setActionLoading(true);
    try {
      const res = await updateTranspilation(selected._id, { rustCode: editCode, status: 'completed' });
      setSelected(res.data);
      setEditing(false);
      setMergeMsg('Rust code updated and re-checked.');
      await load();
    } catch (err) {
      setMergeMsg(err.response?.data?.error || 'Failed to save edit.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleMerge = async () => {
    if (!selected) return;
    setActionLoading(true);
    try {
      await updateTranspilation(selected._id, { status: 'accepted' });
      setMergeMsg(`Approved safe Rust patch for ${selected.sourceFile} (ready for codebase integration).`);
      await load();
    } catch (err) {
      setMergeMsg(err.response?.data?.error || 'Approval failed.');
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="transpilation-page">
      <div className="page-header">
        <div>
          <h1>Transpilation</h1>
          <p>C/C++ → Safe Rust · Before/After Sliding Correction Window · Repaired Guarantees</p>
        </div>
        {canMutate && (
          <button className="btn btn-primary" onClick={() => setShowNew(!showNew)}>
            <Plus size={14} /> {showNew ? 'Close' : 'New C → Rust Job'}
          </button>
        )}
      </div>

      {showNew && (
        <form className="card" style={{ marginBottom: 16 }} onSubmit={handleStartNew}>
          <h3 style={{ fontSize: 14, marginBottom: 12 }}>Transpile C/C++ Snippet to Safe Rust</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>Project</label>
              <select
                style={{ width: '100%' }}
                value={newForm.projectId}
                onChange={(e) => setNewForm({ ...newForm, projectId: e.target.value })}
                required
              >
                {projects.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>Source File Path</label>
              <input
                style={{ width: '100%' }}
                value={newForm.sourceFile}
                onChange={(e) => setNewForm({ ...newForm, sourceFile: e.target.value })}
                required
              />
            </div>
          </div>
          <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>Original C/C++ Code</label>
          <textarea
            className="code-editor"
            rows={8}
            value={newForm.sourceCode}
            onChange={(e) => setNewForm({ ...newForm, sourceCode: e.target.value })}
            required
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setShowNew(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={actionLoading}>Transpile & Analyze Repairs</button>
          </div>
        </form>
      )}

      <div className="trans-layout">
        <div className="card queue-list">
          <div className="queue-header">Batch Queue</div>
          {loading && items.length === 0 ? (
            <div className="empty-msg">Loading...</div>
          ) : items.length === 0 ? (
            <div className="empty-msg">No transpilation jobs yet. Create one or send a finding.</div>
          ) : items.map((item) => (
            <div
              key={item._id}
              className={`queue-item ${selected?._id === item._id ? 'selected' : ''}`}
              onClick={() => { setSelected(item); setEditing(false); setMergeMsg(''); }}
            >
              <div className="queue-file">{item.sourceFile}</div>
              <div className="queue-meta">
                <span className={`badge badge-${item.status === 'completed' || item.status === 'accepted' ? 'low' : item.status === 'failed' || item.status === 'rejected' ? 'critical' : 'info'}`}>
                  {item.status}
                </span>
                {item.status === 'processing' && <Loader size={12} className="spin" />}
                <span className="progress-text">{(item.repairs || []).length} repairs</span>
              </div>
            </div>
          ))}
        </div>

        <div className="diff-panel">
          {selected ? (
            <>
              <div className="diff-header card">
                <div>
                  <strong>{selected.sourceFile}</strong>
                  <span className="borrow-status">
                    Borrow-checker:{' '}
                    <span className={`badge badge-${selected.borrowCheckerStatus === 'pass' ? 'low' : selected.borrowCheckerStatus === 'fail' ? 'critical' : 'medium'}`}>
                      {selected.borrowCheckerStatus}
                    </span>
                  </span>
                  {selected.compilerEngine && (
                    <span className="borrow-status mono" style={{ fontSize: 11 }}>
                      Engine: {selected.compilerEngine}
                    </span>
                  )}
                </div>
                {canMutate && (
                  <div className="diff-actions">
                    {!editing ? (
                      <>
                        <button className="btn btn-secondary btn-sm" onClick={startEdit} disabled={actionLoading}>
                          <Edit size={13} /> Edit Rust
                        </button>
                        <button
                          className="btn btn-success btn-sm"
                          onClick={() => handleAction(selected._id, 'accepted')}
                          disabled={selected.status === 'accepted' || actionLoading}
                        >
                          <Check size={13} /> Accept
                        </button>
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleAction(selected._id, 'rejected')}
                          disabled={actionLoading}
                        >
                          <X size={13} /> Reject
                        </button>
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={async () => {
                            setActionLoading(true);
                            try {
                              const res = await runDifferentialTest(selected._id);
                              setSelected(res.data.item);
                              setMergeMsg(`Differential test finished (${res.data.differentialResult.mode}).`);
                            } catch (err) {
                              setMergeMsg(err.response?.data?.error || 'Differential test failed');
                            } finally {
                              setActionLoading(false);
                            }
                          }}
                          disabled={actionLoading}
                        >
                          <FlaskConical size={13} /> Differential Test
                        </button>
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={handleMerge}
                          disabled={actionLoading || selected.status === 'rejected'}
                        >
                          <GitMerge size={13} /> Approve & Mark Merged
                        </button>
                      </>
                    ) : (
                      <>
                        <button className="btn btn-primary btn-sm" onClick={saveEdit} disabled={actionLoading}>
                          <Save size={13} /> Save & Re-check
                        </button>
                        <button className="btn btn-secondary btn-sm" onClick={() => setEditing(false)}>
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {mergeMsg && <div className="card merge-msg">{mergeMsg}</div>}

              {editing ? (
                <div className="card">
                  <div className="pane-label">Editing Safe Rust Output</div>
                  <textarea
                    className="code-editor"
                    value={editCode}
                    onChange={(e) => setEditCode(e.target.value)}
                    rows={16}
                    spellCheck={false}
                  />
                </div>
              ) : (
                <BeforeAfterSlider
                  beforeCode={selected.sourceCode}
                  afterCode={selected.rustCode}
                  beforeLang={selected.sourceLanguage || 'c'}
                  afterLang="rust"
                  beforeLabel={`Before · Unsafe ${(selected.sourceLanguage || 'C').toUpperCase()}`}
                  afterLabel="After · Safe Rust"
                  repairs={selected.repairs || []}
                />
              )}

              {selected.borrowCheckerErrors?.length > 0 && (
                <div className="card errors-card">
                  <h4>Compiler / Borrow-Checker & Unsupported Syntax Diagnostics</h4>
                  <ul>
                    {selected.borrowCheckerErrors.map((e, i) => <li key={i} className="mono">{e}</li>)}
                  </ul>
                </div>
              )}

              {selected.differentialResult && (
                <div className="card" style={{ marginTop: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <h4 style={{ fontSize: 13 }}>Differential Behavioral Check ({selected.differentialResult.mode})</h4>
                    <span className={`badge badge-${selected.differentialResult.compiled ? 'low' : 'critical'}`}>
                      {selected.differentialResult.compiled ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
                    {selected.differentialResult.equivalenceNote}
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {(selected.differentialResult.vectors || []).map((v, i) => (
                      <div key={i} className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                        • {v.name}: dest={v.destLen}, src={v.srcLen} → expected={v.expected}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selected.ffiShim && (
                <div className="card" style={{ marginTop: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <h4 style={{ fontSize: 13 }}>Audited C-ABI <code>extern "C"</code> FFI Boundary</h4>
                      <p style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        Core Rust stays <code>#![forbid(unsafe_code)]</code>; raw C pointers are checked in a thin isolated FFI shim.
                      </p>
                    </div>
                    <button className="btn btn-secondary btn-sm" onClick={() => setShowFfi(!showFfi)}>
                      {showFfi ? 'Hide FFI Shim' : 'Inspect FFI Shim'}
                    </button>
                  </div>
                  {showFfi && (
                    <pre className="code-block" style={{ marginTop: 10, background: '#0a0f1a', color: '#e2e8f0', padding: 12, borderRadius: 6, fontSize: 11, overflowX: 'auto' }}>
                      {selected.ffiShim}
                    </pre>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="card empty-msg" style={{ padding: 60 }}>Select a job from the queue</div>
          )}
        </div>
      </div>
    </div>
  );
}
