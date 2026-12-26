import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, Clock, Play, RefreshCw,
  ChevronRight, CheckCircle, Loader
} from 'lucide-react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Cell,
  AreaChart, Area, CartesianGrid
} from 'recharts';
import { getDashboard, startScan } from '../services/api';
import './Dashboard.css';

const SEVERITY_COLORS = {
  critical: '#ef4444',
  high: '#f97316',
  medium: '#ca8a04',
  low: '#16a34a',
  info: '#0891b2'
};

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);

  const user = (() => {
    try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; }
  })();
  const canScan = user.role !== 'viewer';

  const load = async () => {
    try {
      const res = await getDashboard();
      setData(res.data);
      setScanning(Boolean(res.data.runningScanId));
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const interval = setInterval(load, 5000);
    return () => clearInterval(interval);
  }, []);

  // Subscribe to SSE stream when a scan is running
  useEffect(() => {
    if (!data?.runningScanId) return undefined;
    const token = localStorage.getItem('token');
    if (!token) return undefined;

    const controller = new AbortController();
    const apiBase = process.env.REACT_APP_API_URL || '/api';

    fetch(`${apiBase}/scans/${data.runningScanId}/stream`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal
    }).then(async (res) => {
      if (!res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const events = buf.split('\n\n');
        buf = events.pop() || '';
        for (const ev of events) {
          if (!ev.startsWith('data: ')) continue;
          try {
            const payload = JSON.parse(ev.slice(6));
            if (payload.scan?.pipeline) {
              setData((prev) => (prev ? { ...prev, pipelineStatus: payload.scan.pipeline } : prev));
            }
            if (payload.type === 'completed' || payload.type === 'failed' || payload.type === 'cancelled') {
              setScanning(false);
              load();
            }
          } catch { /* ignore partial chunk */ }
        }
      }
    }).catch(() => {});

    return () => controller.abort();
  }, [data?.runningScanId]);

  const handleNewScan = async () => {
    if (!data?.recentProjects?.[0]) return;
    setScanning(true);
    try {
      await startScan({ projectId: data.recentProjects[0]._id, scope: 'full' });
      load();
    } catch (err) {
      console.error(err);
      setScanning(false);
    }
  };

  if (loading) {
    return <div className="loading-state"><Loader className="spin" size={24} /> Loading dashboard...</div>;
  }

  const severity = data?.severityBreakdown || {};
  const severityChartData = ['critical', 'high', 'medium', 'low', 'info'].map((key) => ({
    name: key.toUpperCase(),
    key,
    count: severity[key] || 0
  }));
  const trendData = data?.scanTrend || [];
  const pipeline = data?.pipelineStatus;

  return (
    <div className="dashboard">
      <div className="page-header">
        <div>
          <h1>Dashboard</h1>
          <p>Air-gapped verification overview · live metrics</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary" onClick={load}>
            <RefreshCw size={14} /> Refresh
          </button>
          {canScan && (
            <button className="btn btn-primary" onClick={handleNewScan} disabled={scanning}>
              {scanning ? <Loader size={14} className="spin" /> : <Play size={14} />}
              {scanning ? 'Scanning...' : 'New Scan'}
            </button>
          )}
        </div>
      </div>

      {/* Summary Cards */}
      <div className="cards-grid">
        <div className="card metric-card">
          <div className="metric-label">Overall Risk Score</div>
          <div className="metric-value" style={{ color: data.riskScore > 60 ? 'var(--critical)' : data.riskScore > 40 ? 'var(--high)' : 'var(--success)' }}>
            {data.riskScore}
          </div>
          <div className="metric-sub">Average across projects</div>
        </div>
        <div className="card metric-card">
          <div className="metric-label">Open Findings</div>
          <div className="metric-value">{data.totalOpenFindings}</div>
          <div className="severity-pills">
            {Object.entries(severity).map(([sev, count]) => count > 0 && (
              <span key={sev} className={`badge badge-${sev}`}>{count} {sev}</span>
            ))}
          </div>
        </div>
        <div className="card metric-card">
          <div className="metric-label">False Positive Rate</div>
          <div className="metric-value">{((data.fpRate || 0) * 100).toFixed(1)}%</div>
          <div className="metric-sub">Computed from triaged findings</div>
        </div>
        <div className="card metric-card">
          <div className="metric-label">Cycle Model Pass</div>
          <div className="metric-value" style={{ color: 'var(--success)' }}>
            {((data.wcetCompliance || 0) * 100).toFixed(0)}%
          </div>
          <div className="metric-sub">Static heuristic cycle estimate</div>
        </div>
      </div>

      {/* Pipeline Status */}
      {pipeline && (
        <div className="card pipeline-card">
          <div className="pipeline-header">
            <Activity size={16} />
            <span>Pipeline Status (SSE Live)</span>
            <span className="badge badge-info">Running</span>
          </div>
          <div className="pipeline-stages">
            {['ast', 'gnn', 'sae', 'z3'].map((stage) => {
              const s = pipeline[stage] || {};
              const status = s.status || 'pending';
              return (
                <div key={stage} className={`stage ${status}`}>
                  <div className="stage-icon">
                    {status === 'completed' ? <CheckCircle size={16} /> :
                     status === 'running' ? <Loader size={16} className="spin" /> :
                     <Clock size={16} />}
                  </div>
                  <div className="stage-name">{stage.toUpperCase()}</div>
                  <div className="stage-bar">
                    <div className="stage-fill" style={{ width: `${s.progress || 0}%` }} />
                  </div>
                  <div className="stage-pct">{s.progress || 0}%</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recharts Analytics */}
      <div className="dashboard-grid" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-header">
            <h3>Open Severity Distribution</h3>
          </div>
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer>
              <BarChart data={severityChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.06)" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                  {severityChartData.map((entry) => (
                    <Cell key={entry.key} fill={SEVERITY_COLORS[entry.key]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3>Scan Risk Trend</h3>
          </div>
          <div style={{ width: '100%', height: 220 }}>
            {trendData.length === 0 ? (
              <div className="empty-msg">Run scans to plot risk trajectory</div>
            ) : (
              <ResponsiveContainer>
                <AreaChart data={trendData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.06)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="riskScore" stroke="#0a0a0a" fill="rgba(10,10,10,0.12)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      <div className="dashboard-grid">
        <div className="card">
          <div className="card-header">
            <h3>Recent Findings</h3>
            <Link to="/findings" className="link-more">View all <ChevronRight size={14} /></Link>
          </div>
          <div className="findings-list">
            {(data.recentFindings || []).slice(0, 5).map((f) => (
              <Link to={`/findings/${f._id}`} key={f._id} className="finding-row">
                <span className={`badge badge-${f.severity}`}>{f.severity}</span>
                <div className="finding-info">
                  <div className="finding-title">{f.title}</div>
                  <div className="finding-meta">{f.filePath} · {f.cwe}</div>
                </div>
                <div className="finding-conf">{(f.confidence * 100).toFixed(0)}%</div>
              </Link>
            ))}
            {(!data.recentFindings || data.recentFindings.length === 0) && (
              <div className="empty-msg">No open findings</div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3>Recent Scans</h3>
            <Link to="/history" className="link-more">History <ChevronRight size={14} /></Link>
          </div>
          <div className="scans-list">
            {(data.recentScans || []).map((s) => (
              <div key={s._id} className="scan-row">
                <div>
                  <div className="scan-project">{s.projectId?.name || 'Unknown'}</div>
                  <div className="scan-meta">
                    {s.scope} · {s.status} · {s.summary?.totalFindings || 0} findings
                  </div>
                </div>
                <div className="scan-risk">{s.summary?.riskScore ?? '—'}</div>
              </div>
            ))}
            {(!data.recentScans || data.recentScans.length === 0) && (
              <div className="empty-msg">No scans yet</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
