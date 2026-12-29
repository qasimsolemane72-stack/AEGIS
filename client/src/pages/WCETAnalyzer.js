import React, { useEffect, useState } from 'react';
import { Play, CheckCircle, XCircle, Cpu } from 'lucide-react';
import { getProjects, getWCET, runWCET, getHilStatus, runHilCheck } from '../services/api';
import './WCETAnalyzer.css';

export default function WCETAnalyzer() {
  const [projects, setProjects] = useState([]);
  const [selectedProject, setSelectedProject] = useState('');
  const [arch, setArch] = useState('x86_64');
  const [results, setResults] = useState([]);
  const [current, setCurrent] = useState(null);
  const [hilStatus, setHilStatus] = useState(null);
  const [hilNotice, setHilNotice] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    getProjects().then((res) => {
      setProjects(res.data);
      if (res.data.length) setSelectedProject(res.data[0]._id);
    });
    getHilStatus().then((res) => setHilStatus(res.data)).catch(() => {});
  }, []);

  useEffect(() => {
    if (selectedProject) {
      getWCET({ projectId: selectedProject }).then((res) => {
        setResults(res.data);
        if (res.data.length) setCurrent(res.data[0]);
      });
    }
  }, [selectedProject]);

  const handleRun = async () => {
    if (!selectedProject) return;
    setLoading(true);
    setHilNotice('');
    try {
      const res = await runWCET({ projectId: selectedProject, architecture: arch });
      setCurrent(res.data);
      setResults([res.data, ...results]);
    } catch (err) {
      setHilNotice(err.response?.data?.error || 'Cycle estimation failed');
    } finally {
      setLoading(false);
    }
  };

  const handleRunHil = async () => {
    if (!selectedProject) return;
    setLoading(true);
    setHilNotice('');
    try {
      const res = await runHilCheck({ projectId: selectedProject });
      setCurrent(res.data.wcet);
      setResults([res.data.wcet, ...results]);
      if (res.data.fallbackReason) {
        setHilNotice(`Auto-fallback to software_simulated: ${res.data.fallbackReason}`);
      } else {
        setHilNotice('HIL silicon execution & ATECC608B attestation completed.');
      }
    } catch (err) {
      setHilNotice(err.response?.data?.error || 'HIL check rejected by pre-flash gate');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="wcet-page">
      <div className="page-header">
        <div>
          <h1>Static Heuristic Cycle Estimator & HIL Timing</h1>
          <p>Source-level control-flow heuristic alongside optional ESP32-C3 RISC-V Hardware-in-the-Loop observations</p>
        </div>
        {hilStatus && (
          <span className={`badge badge-${hilStatus.detected ? 'low' : 'info'}`}>
            <Cpu size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
            {hilStatus.detected ? `HIL Silicon (${hilStatus.port})` : 'Software Mode (No USB Board)'}
          </span>
        )}
      </div>

      <div className="card controls-bar">
        <div className="control-group">
          <label>Project</label>
          <select value={selectedProject} onChange={(e) => setSelectedProject(e.target.value)}>
            {projects.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
          </select>
        </div>
        <div className="control-group">
          <label>CPU / Architecture</label>
          <select value={arch} onChange={(e) => setArch(e.target.value)}>
            <option value="x86_64">x86_64</option>
            <option value="armv8">ARMv8-A</option>
            <option value="armv7">ARMv7-M (Cortex-M)</option>
            <option value="riscv64">RISC-V 64</option>
            <option value="powerpc">PowerPC</option>
          </select>
        </div>
        <button className="btn btn-primary" onClick={handleRun} disabled={loading}>
          <Play size={14} /> {loading ? 'Analyzing...' : 'Estimate Cycles'}
        </button>
        <button className="btn btn-secondary" onClick={handleRunHil} disabled={loading}>
          <Cpu size={14} /> Run ESP32-C3 HIL Check
        </button>
      </div>

      {hilNotice && (
        <div className="card" style={{ marginBottom: 12, padding: '10px 14px', fontSize: 12 }}>
          {hilNotice}
        </div>
      )}

      <div className="card" style={{ marginBottom: 12, padding: '10px 14px', fontSize: 12, color: 'var(--text-secondary)' }}>
        <strong>Timing Scope:</strong> Static Heuristic Estimates derive from AST/control-flow counts. HIL Observed High-Water Mark
        (ESP32-C3 RISC-V) reflects tested boundary inputs rather than exhaustive binary WCET (instruction caches, branch prediction, bus contention).
      </div>

      {current && (
        <>
          <div className="card overall-status" style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
            <div>
              Overall Status:{' '}
              <span className={`badge badge-${current.overallStatus === 'pass' ? 'low' : 'critical'}`}>
                {current.overallStatus.toUpperCase()}
              </span>
            </div>
            <span className="arch-label">Architecture: {current.architecture}</span>
            <span className="arch-label">Mode: <strong>{current.mode || 'software_simulated'}</strong></span>
            <span className="arch-label">
              Static Heuristic Estimate: <strong>{(current.staticHeuristicCycles || 0).toLocaleString()} cycles</strong>
            </span>
            <span className="arch-label">
              HIL Observed High-Water Mark (ESP32-C3 RISC-V):{' '}
              <strong>{current.hilObservedMaxUs != null ? `${current.hilObservedMaxUs} µs (jitter ${current.hilObservedJitterUs ?? 0} µs)` : 'N/A (software_simulated)'}</strong>
            </span>
            <span className="arch-label mono" style={{ fontSize: 11 }}>
              Method: {current.timingMethod || 'STATIC_HEURISTIC'}
            </span>
          </div>

          {current.hardwareAttestation && (
            <div className="card" style={{ marginBottom: 12, fontSize: 12 }}>
              <strong>Hardware Root-of-Trust Attestation (ATECC608B)</strong>
              <div className="mono" style={{ marginTop: 6, color: 'var(--text-secondary)' }}>
                Device: {current.hardwareAttestation.deviceId} · Fingerprint: {current.hardwareAttestation.publicKeyFingerprint} · Physical Sign-off: {String(current.hardwareAttestation.physicalSignOff)}
              </div>
              <div className="mono" style={{ marginTop: 4, fontSize: 11, color: 'var(--text-muted)' }}>
                SHA-256 Digest: {current.hardwareAttestation.digestSha256}
              </div>
            </div>
          )}

          <div className="card table-container">
            <table>
              <thead>
                <tr>
                  <th>Function</th>
                  <th>File</th>
                  <th>Static Cycles</th>
                  <th>Deadline</th>
                  <th>Margin</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(current.functions || []).map((fn, i) => (
                  <tr key={i}>
                    <td className="mono">{fn.functionName}</td>
                    <td className="mono file-cell">{fn.filePath}</td>
                    <td>{fn.wcetCycles?.toLocaleString()}</td>
                    <td>{fn.deadlineCycles?.toLocaleString()}</td>
                    <td style={{ color: fn.margin >= 0 ? 'var(--success)' : 'var(--critical)' }}>
                      {fn.margin >= 0 ? '+' : ''}{fn.margin?.toLocaleString()}
                    </td>
                    <td>
                      {fn.status === 'pass' ? (
                        <span className="status-icon pass"><CheckCircle size={14} /> Pass</span>
                      ) : (
                        <span className="status-icon fail"><XCircle size={14} /> Fail</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card">
            <h3 style={{ fontSize: 13, marginBottom: 12, color: 'var(--text-secondary)' }}>Static Heuristic Timeline vs Deadline</h3>
            <div className="timeline">
              {(current.functions || []).map((fn, i) => {
                const maxD = Math.max(...current.functions.map((f) => f.deadlineCycles));
                const wcetPct = (fn.wcetCycles / maxD) * 100;
                const deadlinePct = (fn.deadlineCycles / maxD) * 100;
                return (
                  <div key={i} className="timeline-row">
                    <div className="timeline-label">{fn.functionName}</div>
                    <div className="timeline-bar-wrap">
                      <div className="timeline-deadline" style={{ width: `${deadlinePct}%` }} />
                      <div
                        className={`timeline-wcet ${fn.status}`}
                        style={{ width: `${wcetPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {!current && !loading && (
        <div className="card empty-msg" style={{ padding: 40 }}>
          Select a project and run cycle estimation
        </div>
      )}
    </div>
  );
}
