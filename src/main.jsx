import React, { useEffect, useState, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  CloudUpload,
  FilePlus2,
  FileText,
  GraduationCap,
  LoaderCircle,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
  Search,
  History,
  BarChart3,
  Award,
  Star,
  AlertCircle,
  Printer,
  ExternalLink,
  Eye,
  Layers,
} from './icons.jsx';
import './style.css';

const API = '/api';
const SESSION_STORAGE_KEY = 'gradecraft-anonymous-session-v1';
let sessionTokenPromise;

async function getSessionToken() {
  let token = window.localStorage.getItem(SESSION_STORAGE_KEY);
  if (token) return token;
  if (!sessionTokenPromise) {
    sessionTokenPromise = window.fetch(`${API}/session`, { method: 'POST' })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.session_token) {
          throw new Error(data.detail || 'Could not create a private GradeCraft workspace.');
        }
        window.localStorage.setItem(SESSION_STORAGE_KEY, data.session_token);
        return data.session_token;
      })
      .finally(() => { sessionTokenPromise = undefined; });
  }
  return sessionTokenPromise;
}

async function apiFetch(url, options = {}) {
  const token = await getSessionToken();
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  return window.fetch(url, { ...options, headers });
}

function suggestedMappings(prepared) {
  const restored = {};
  for (const match of prepared?.matches || []) {
    if (match.exact_label_match && match.confidence === 'high') {
      restored[match.student_id] = match.reference_id;
    }
  }
  for (const review of prepared?.reviewed_questions || []) {
    if (review.student_question_id && review.reference_question_id) {
      restored[review.student_question_id] = review.reference_question_id;
    }
  }
  return restored;
}

function App() {
  // Navigation & Views
  const [activeTab, setActiveTab] = useState('studio'); // 'studio' | 'history' | 'knowledge'
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Core Data
  const [bases, setBases] = useState([]);
  const [selectedKb, setSelectedKb] = useState('');
  const [answerFiles, setAnswerFiles] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState('Processing...');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [health, setHealth] = useState(null);

  // Evaluation & Review State
  const [prepared, setPrepared] = useState(null);
  const [preparedBatch, setPreparedBatch] = useState([]);
  const [batchId, setBatchId] = useState('');
  const [mappings, setMappings] = useState({});
  const [batchMappings, setBatchMappings] = useState({});
  const [batchFailures, setBatchFailures] = useState([]);
  const [reviewFilter, setReviewFilter] = useState('all'); // 'all' | 'needs_review' | 'matched'
  const [expandedOcr, setExpandedOcr] = useState({});

  // Result State
  const [result, setResult] = useState(null);
  const [batchResults, setBatchResults] = useState([]);
  const [resultTab, setResultTab] = useState('breakdown'); // 'breakdown' | 'report'
  const [copiedReport, setCopiedReport] = useState(false);

  // History & KB State
  const [history, setHistory] = useState([]);
  const [historySearch, setHistorySearch] = useState('');
  const [historyFilter, setHistoryFilter] = useState('all');

  // Add KB Modal
  const [showAddKb, setShowAddKb] = useState(false);
  const [newKbName, setNewKbName] = useState('');
  const [newKbFile, setNewKbFile] = useState(null);

  // KB Preview Modal
  const [previewKb, setPreviewKb] = useState(null);

  // Timer for busy actions
  useEffect(() => {
    if (!busy) return;
    setElapsed(0);
    const timer = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  // Initial Load & Refresh
  const refreshData = async (restoreReview = false) => {
    try {
      const [kbRes, healthRes, prepRes, histRes] = await Promise.all([
        apiFetch(`${API}/knowledge-bases`),
        apiFetch(`${API}/health`),
        apiFetch(`${API}/prepared`),
        apiFetch(`${API}/results`),
      ]);

      const kbData = await kbRes.json().catch(() => []);
      const healthData = await healthRes.json().catch(() => null);
      const prepData = prepRes.ok ? await prepRes.json().catch(() => []) : [];
      const histData = histRes.ok ? await histRes.json().catch(() => []) : [];

      setHealth(healthData);

      if (Array.isArray(kbData)) {
        setBases(kbData);
        setSelectedKb((curr) => (kbData.some((b) => b.id === curr) ? curr : kbData[0]?.id || ''));
      }

      if (Array.isArray(histData)) {
        setHistory(histData);
      }

      // Restore an in-flight review if applicable
      if (restoreReview && Array.isArray(prepData) && prepData.length > 0) {
        let restoredBatch = [];
        let restoredFailures = [];
        const savedReview = prepData[0];
        if (savedReview.batch_id) {
          const batchRes = await apiFetch(`${API}/batches/${savedReview.batch_id}`);
          if (batchRes.ok) {
            const batchData = await batchRes.json();
            restoredBatch = (batchData.items || []).filter((item) => item.prepared).map((item) => item.prepared);
            restoredFailures = (batchData.items || []).filter((item) => item.error).map((item) => ({ student: item.student, error: item.error }));
            setBatchId(savedReview.batch_id);
            setPreparedBatch(restoredBatch);
            setBatchFailures(restoredFailures);
          }
        }
        const saved = restoredBatch[0] || savedReview;
        setPrepared(saved);
        if (saved.knowledgeBaseId) setSelectedKb(saved.knowledgeBaseId);
        const restored = suggestedMappings(saved);
        setMappings(restored);
        if (restoredBatch.length > 0) {
          setBatchMappings(Object.fromEntries(restoredBatch.map((item) => [item.prepared_id, suggestedMappings(item)])));
        } else if (saved.batch_id) {
          setBatchMappings({ [saved.prepared_id]: restored });
        }

        if (saved.status === 'grading_failed') {
          setError(saved.error || 'The previous grading process was interrupted. Your mappings have been restored.');
        }
      }
    } catch (err) {
      setError(err.message || 'Cannot reach GradeCraft server. Please make sure the API is running.');
    }
  };

  useEffect(() => {
    refreshData(true);
  }, []);

  // Autosave mapping reviews to backend
  useEffect(() => {
    if (!prepared?.prepared_id || busy) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        await apiFetch(`${API}/prepared/${prepared.prepared_id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            mappings: prepared.student_questions.map((q) => ({
              student_id: q.id,
              reference_id: mappings[q.id] || null,
            })),
          }),
        });
      } catch (err) {
        if (err.name !== 'AbortError') {
          console.warn('Autosave mapping warning:', err.message);
        }
      }
    }, 400);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [prepared?.prepared_id, mappings, busy]);

  useEffect(() => {
    if (preparedBatch.length < 2 || !prepared?.prepared_id) return;
    setBatchMappings((current) => ({ ...current, [prepared.prepared_id]: mappings }));
  }, [prepared?.prepared_id, mappings, preparedBatch.length]);

  // Handle Knowledge Base Upload
  const handleUploadKb = async (e) => {
    e.preventDefault();
    if (!newKbName.trim() || !newKbFile) return;

    setBusy(true);
    setBusyAction('Analyzing & reading marking scheme...');
    setError('');

    try {
      const body = new FormData();
      body.append('name', newKbName.trim());
      body.append('file', newKbFile);

      const res = await apiFetch(`${API}/knowledge-bases`, { method: 'POST', body });
      const data = await res.json();

      if (!res.ok) throw new Error(data.detail || 'Failed to add marking scheme.');

      await refreshData();
      setSelectedKb(data.id);
      setShowAddKb(false);
      setNewKbName('');
      setNewKbFile(null);
      setSuccessMsg(`Marking scheme "${data.name}" added successfully.`);
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Handle Drag & Drop
  const handleDragOver = (e) => {
    e.preventDefault();
    setDragging(true);
  };

  const handleDragLeave = () => {
    setDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length && files.every((file) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
      setAnswerFiles(files);
      setError('');
    } else {
      setError('Please upload PDF student booklets only.');
    }
  };

  // Phase 1: Prepare Paper (OCR & Question Detection)
  const handlePreparePaper = async (e) => {
    e.preventDefault();
    if (!answerFiles.length || !selectedKb) return;

    setBusy(true);
    setBusyAction('Running Gemini OCR & detecting question layout...');
    setError('');
    setResult(null);
    setBatchResults([]);
    setPrepared(null);
    setPreparedBatch([]);
    setBatchFailures([]);
    setBatchMappings({});
    setBatchId('');

    try {
      if (answerFiles.length === 1) {
        const body = new FormData();
        body.append('kb_id', selectedKb);
        body.append('file', answerFiles[0]);
        const res = await apiFetch(`${API}/prepare`, { method: 'POST', body });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Could not recognize question labels in student paper.');
        setPrepared(data);
        setMappings(suggestedMappings(data));
      } else {
        const body = new FormData();
        body.append('kb_id', selectedKb);
        answerFiles.forEach((file) => body.append('files', file));
        const start = await apiFetch(`${API}/prepare-batch`, { method: 'POST', body });
        const started = await start.json();
        if (!start.ok) throw new Error(started.detail || 'Could not start the paper batch.');
        setBatchId(started.batch_id);

        let batchState;
        do {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const statusRes = await apiFetch(`${API}/batches/${started.batch_id}`);
          batchState = await statusRes.json();
          if (!statusRes.ok) throw new Error(batchState.detail || 'Could not read paper batch progress.');
          const finished = (batchState.items || []).filter((item) => item.prepared || item.error).length;
          setBusyAction(`Reading & detecting question margins in parallel: ${finished} of ${answerFiles.length} scripts ready...`);
        } while (batchState.status === 'preparing');

        const ready = (batchState.items || []).filter((item) => item.prepared).map((item) => item.prepared);
        const failed = (batchState.items || []).filter((item) => item.error).map((item) => ({ student: item.student, error: item.error }));
        setPreparedBatch(ready);
        setBatchFailures(failed);
        const nextMaps = Object.fromEntries(ready.map((item) => [item.prepared_id, suggestedMappings(item)]));
        setBatchMappings(nextMaps);
        if (!ready.length) {
          throw new Error(failed.map((item) => `${item.student}: ${item.error}`).join('\n') || 'No scripts could be prepared.');
        }
        setPrepared(ready[0]);
        setMappings(nextMaps[ready[0].prepared_id] || {});
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Phase 2: Run Final Evaluation
  const handleEvaluate = async () => {
    if (!prepared) return;

    setBusy(true);
    setBusyAction('Running AI Rubric Grading & Computing Best 5 Scores...');
    setError('');

    try {
      if (preparedBatch.length > 1 && batchId) {
        const items = preparedBatch.map((paper) => {
          const paperMappings = paper.prepared_id === prepared.prepared_id
            ? mappings
            : (batchMappings[paper.prepared_id] || suggestedMappings(paper));
          return {
            prepared_id: paper.prepared_id,
            mappings: paper.student_questions.map((question) => ({
              student_id: question.id,
              reference_id: paperMappings[question.id] || null,
            })),
          };
        });
        const start = await apiFetch(`${API}/evaluate-batch`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        });
        const started = await start.json();
        if (!start.ok) throw new Error(started.detail || 'Could not start batch grading.');

        let batchState;
        do {
          await new Promise((resolve) => setTimeout(resolve, 1200));
          const response = await apiFetch(`${API}/batches/${batchId}`);
          batchState = await response.json();
          if (!response.ok) throw new Error(batchState.detail || 'Could not read grading progress.');
          const completed = (batchState.items || []).filter((item) => item.status === 'complete' || item.status === 'grading_failed').length;
          setBusyAction(`Grading scripts in parallel: ${completed} of ${items.length} complete...`);
        } while (batchState.status === 'grading' || batchState.status === 'preparing');

        const completedResults = (batchState.items || []).map((item) => item.result).filter(Boolean);
        const failed = (batchState.items || []).filter((item) => item.status !== 'complete');
        if (!completedResults.length) throw new Error(failed.map((item) => `${item.student}: ${item.error}`).join('\n') || 'No scripts completed grading.');
        setBatchResults(completedResults);
        setResult(completedResults[0]);
        setBatchFailures((current) => [...current, ...failed.map((item) => ({ student: item.student, error: item.error || `Status: ${item.status}` }))]);
        setSuccessMsg(`Grading complete for ${completedResults.length} scripts. Review each report below.`);
      } else {
        const res = await apiFetch(`${API}/evaluate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prepared_id: prepared.prepared_id,
            mappings: prepared.student_questions.map((q) => ({
              student_id: q.id,
              reference_id: mappings[q.id] || null,
            })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Evaluation failed.');
        setResult(data);
        setBatchResults([]);
        setSuccessMsg('Grading complete! Review the detailed score breakdown below.');
      }

      setPrepared(null);
      setPreparedBatch([]);
      setTimeout(() => setSuccessMsg(''), 5000);

      // Refresh history list
      apiFetch(`${API}/results`)
        .then((r) => r.json())
        .then((items) => {
          if (Array.isArray(items)) setHistory(items);
        })
        .catch(() => {});
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Helper actions
  const handleDownloadPdf = async (resultId, studentName) => {
    const id = resultId || result?.id;
    const name = studentName || result?.student || 'evaluation';
    if (!id) return;
    try {
      const response = await apiFetch(`${API}/results/${id}/pdf`);
      if (!response.ok) throw new Error('Could not download this report.');
      const href = URL.createObjectURL(await response.blob());
      const a = document.createElement('a');
      a.href = href;
      a.download = `${name}-GradeCraft-Report.pdf`;
      a.click();
      URL.revokeObjectURL(href);
    } catch (err) {
      setError(err.message || 'Could not download this report.');
    }
  };

  const handleCopyReport = () => {
    if (!result?.report) return;
    navigator.clipboard.writeText(result.report).then(() => {
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2500);
    });
  };

  const handleAutoAlignMatches = () => {
    if (!prepared) return;
    const next = { ...mappings };
    for (const match of prepared.matches || []) {
      if (match.exact_label_match) {
        next[match.student_id] = match.reference_id;
      }
    }
    setMappings(next);
  };

  const handleResetEvaluation = () => {
    setResult(null);
    setBatchResults([]);
    setPrepared(null);
    setPreparedBatch([]);
    setBatchId('');
    setBatchMappings({});
    setBatchFailures([]);
    setAnswerFiles([]);
    setMappings({});
    setError('');
  };

  const handleSelectBatchPaper = (next) => {
    if (!next || next.prepared_id === prepared?.prepared_id) return;
    if (prepared?.prepared_id) {
      setBatchMappings((current) => ({ ...current, [prepared.prepared_id]: mappings }));
    }
    setPrepared(next);
    setMappings(batchMappings[next.prepared_id] || suggestedMappings(next));
    setExpandedOcr({});
    setReviewFilter('all');
  };

  // Stats calculation for history
  const historyStats = useMemo(() => {
    if (!history.length) return { total: 0, avg: 0, highest: 0 };
    const scores = history.map((h) => h.summary?.total || 0);
    const sum = scores.reduce((a, b) => a + b, 0);
    return {
      total: history.length,
      avg: (sum / history.length).toFixed(1),
      highest: Math.max(...scores),
    };
  }, [history]);

  // Filtered History
  const filteredHistory = useMemo(() => {
    return history.filter((item) => {
      const q = historySearch.toLowerCase();
      const matchSearch =
        !q ||
        item.student?.toLowerCase().includes(q) ||
        item.knowledgeBase?.toLowerCase().includes(q);

      if (!matchSearch) return false;

      const pct = item.summary?.percentage || 0;
      if (historyFilter === 'distinction') return pct >= 75;
      if (historyFilter === 'first_class') return pct >= 60 && pct < 75;
      if (historyFilter === 'pass') return pct < 60;
      return true;
    });
  }, [history, historySearch, historyFilter]);

  // Filtered Review Questions
  const filteredQuestions = useMemo(() => {
    if (!prepared?.student_questions) return [];
    return prepared.student_questions.filter((q) => {
      const isMapped = !!mappings[q.id];
      if (reviewFilter === 'needs_review') return q.needs_review || !isMapped;
      if (reviewFilter === 'matched') return isMapped;
      return true;
    });
  }, [prepared, mappings, reviewFilter]);

  return (
    <div className="app-shell">
      {/* ================================================================= */}
      {/* SIDEBAR NAVIGATION                                                */}
      {/* ================================================================= */}
      <aside className={`sidebar ${mobileMenuOpen ? 'mobile-open' : ''}`}>
        <div className="brand-wrapper">
          <a href="#" className="brand" onClick={(e) => { e.preventDefault(); setActiveTab('studio'); }}>
            <div className="brand-logo">
              <GraduationCap size={22} strokeWidth={2.2} />
            </div>
            <div>
              <div className="brand-text">
                GradeCraft<span className="brand-dot">.</span>
              </div>
            </div>
          </a>
          <span className="brand-badge">v2.4 Pro</span>
        </div>

        <div className="nav-section-title">WORKSPACE</div>
        <button
          className={`nav-item ${activeTab === 'studio' ? 'active' : ''}`}
          onClick={() => { setActiveTab('studio'); setMobileMenuOpen(false); }}
        >
          <ClipboardCheck size={18} />
          <span>Evaluation Studio</span>
        </button>

        <button
          className={`nav-item ${activeTab === 'history' ? 'active' : ''}`}
          onClick={() => { setActiveTab('history'); setMobileMenuOpen(false); }}
        >
          <History size={18} />
          <span>Grading History</span>
          {history.length > 0 && <span className="nav-count-badge">{history.length}</span>}
        </button>

        <button
          className={`nav-item ${activeTab === 'knowledge' ? 'active' : ''}`}
          onClick={() => { setActiveTab('knowledge'); setMobileMenuOpen(false); }}
        >
          <BookOpen size={18} />
          <span>Marking Schemes</span>
          <span className="nav-count-badge">{bases.length}</span>
        </button>

        <div className="sidebar-kb-block">
          <div className="nav-section-title">ACTIVE SCHEME</div>
          <div className="kb-list">
            {bases.map((b) => (
              <button
                key={b.id}
                className={`kb-item ${selectedKb === b.id ? 'selected' : ''}`}
                onClick={() => {
                  setSelectedKb(b.id);
                  setResult(null);
                  setPrepared(null);
                  setMappings({});
                }}
                title={b.name}
              >
                <BookOpen size={15} />
                <span className="kb-item-name">{b.name}</span>
                {selectedKb === b.id && <span className="kb-dot-active" />}
              </button>
            ))}
            {!bases.length && (
              <div style={{ padding: '8px', fontSize: '12px', color: '#64748b' }}>
                No schemes added yet.
              </div>
            )}
          </div>

          <button className="add-kb-btn" onClick={() => { setShowAddKb(true); setError(''); }}>
            <Plus size={16} />
            <span>Add Marking Scheme</span>
          </button>
        </div>

        <div className="sidebar-footer">
          <div className="system-status-box">
            <div className="status-header">
              <span>SYSTEM STATUS</span>
              <div className="pulse-indicator">
                <span className="pulse-dot" />
                <span>{health?.ready ? 'Ready' : 'Needs setup'}</span>
              </div>
            </div>
            <div className="status-desc">
              {health?.ready ? 'Gemini OCR and grading · Supabase connected' : (health?.error || 'Configure Gemini and Supabase in .env')}
            </div>
          </div>
        </div>
      </aside>

      {/* ================================================================= */}
      {/* MAIN VIEWPORT                                                     */}
      {/* ================================================================= */}
      <main className="main-area">
        {/* Top Sticky Bar */}
        <header className="topbar">
          <div className="breadcrumb">
            <span className="breadcrumb-root">GradeCraft</span>
            <span className="breadcrumb-separator">/</span>
            <span className="breadcrumb-current">
              {activeTab === 'studio' && 'Evaluation Studio'}
              {activeTab === 'history' && 'Grading History & Records'}
              {activeTab === 'knowledge' && 'Marking Scheme Library'}
            </span>
          </div>

          <div className="topbar-actions">
            <div className="ai-engine-pill">
              <span className={`ai-engine-dot ${health?.ready ? '' : 'offline'}`} />
              <span>{health?.ready ? 'Gemini + Supabase Ready' : 'Gemini / Supabase Setup Needed'}</span>
            </div>
            {activeTab !== 'studio' && (
              <button className="btn-primary" onClick={() => setActiveTab('studio')} style={{ padding: '8px 16px', fontSize: '13px' }}>
                <Plus size={15} /> New Evaluation
              </button>
            )}
          </div>
        </header>

        <div className="content-container">
          {/* Status Notifications */}
          {error && (
            <div className="alert-banner error" role="alert">
              <div className="alert-content">
                <AlertCircle size={18} />
                <span>{error}</span>
              </div>
              <button className="alert-close" onClick={() => setError('')} aria-label="Dismiss">
                <X size={16} />
              </button>
            </div>
          )}

          {successMsg && (
            <div className="alert-banner info" role="status">
              <div className="alert-content">
                <CheckCircle2 size={18} />
                <span>{successMsg}</span>
              </div>
              <button className="alert-close" onClick={() => setSuccessMsg('')} aria-label="Dismiss">
                <X size={16} />
              </button>
            </div>
          )}

          {busy && (
            <div className="alert-banner info" role="status">
              <div className="alert-content">
                <LoaderCircle size={20} className="spin" />
                <div>
                  <strong>{busyAction}</strong>
                  <div style={{ fontSize: '12px', opacity: 0.85, marginTop: '2px' }}>
                    Elapsed: {elapsed}s · Processed pages are cached automatically for instant re-runs.
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 1: EVALUATION STUDIO                                        */}
          {/* =============================================================== */}
          {activeTab === 'studio' && (
            <>
              {/* Stepper Header */}
              <div className="stepper-bar">
                <div className={`step-item ${!prepared && !result ? 'active' : 'completed'}`}>
                  <span className="step-num">{prepared || result ? <Check size={14} /> : '1'}</span>
                  <span>Scheme & Booklet Upload</span>
                </div>
                <div className="step-divider" />
                <div className={`step-item ${prepared ? 'active' : result ? 'completed' : ''}`}>
                  <span className="step-num">{result ? <Check size={14} /> : '2'}</span>
                  <span>Question Margin Verification</span>
                </div>
                <div className="step-divider" />
                <div className={`step-item ${result ? 'active completed' : ''}`}>
                  <span className="step-num">3</span>
                  <span>AI Rubric Evaluation</span>
                </div>
              </div>

              {/* Quick History Access Pill Bar (when idle) */}
              {!prepared && !result && !busy && history.length > 0 && (
                <div className="quick-recent-bar">
                  <div className="quick-recent-label">
                    <History size={16} />
                    <span>Recent Evaluations:</span>
                  </div>
                  {history.slice(0, 4).map((item) => (
                    <button
                      key={item.id}
                      className="recent-chip"
                      onClick={() => {
                        setResult(item);
                        setBatchResults([]);
                        setPrepared(null);
                      }}
                    >
                      <span>{item.student}</span>
                      <span className="recent-chip-score">
                        {item.summary?.total}/50
                      </span>
                    </button>
                  ))}
                  <button
                    className="btn-text"
                    onClick={() => setActiveTab('history')}
                    style={{ marginLeft: 'auto', fontSize: '12.5px' }}
                  >
                    View all ({history.length}) <ArrowRight size={14} />
                  </button>
                </div>
              )}

              {/* VIEW A: UPLOAD & SETUP FORM */}
              {!prepared && !result && (
                <form onSubmit={handlePreparePaper} className="studio-grid">
                  {/* Step 1: Scheme Selection Card */}
                  <div className="card-panel">
                    <div className="card-header">
                      <div className="card-title-group">
                        <div className="card-icon-badge">
                          <BookOpen size={20} />
                        </div>
                        <div className="card-title-text">
                          <h3>1. Select Marking Scheme</h3>
                          <p>Choose the official answer key and rubrics for this exam.</p>
                        </div>
                      </div>
                    </div>

                    <div className="field-group">
                      <label className="field-label" htmlFor="scheme-select">
                        REFERENCE SCHEME / KNOWLEDGE BASE
                      </label>
                      {bases.length > 0 ? (
                        <div className="select-control-wrap">
                          <BookOpen size={17} className="select-icon-left" />
                          <select
                            id="scheme-select"
                            className="select-control"
                            value={selectedKb}
                            onChange={(e) => {
                              setSelectedKb(e.target.value);
                              setResult(null);
                              setBatchResults([]);
                              setPrepared(null);
                              setPreparedBatch([]);
                              setBatchId('');
                              setBatchMappings({});
                              setMappings({});
                            }}
                          >
                            {bases.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name} {b.pages ? `(${b.pages} pages)` : ''}
                              </option>
                            ))}
                          </select>
                          <ChevronDown size={17} className="select-icon-right" />
                        </div>
                      ) : (
                        <div className="empty-kb-banner">
                          <div className="empty-kb-icon">
                            <BookOpen size={22} />
                          </div>
                          <strong>No Marking Schemes Found</strong>
                          <span style={{ fontSize: '12.5px', color: '#64748b' }}>
                            Upload the solution key PDF to evaluate papers against it.
                          </span>
                        </div>
                      )}
                    </div>

                    <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <button
                        type="button"
                        className="btn-text"
                        onClick={() => { setShowAddKb(true); setError(''); }}
                      >
                        <FilePlus2 size={16} />
                        <span>Add New Marking Scheme</span>
                      </button>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12px', color: '#64748b' }}>
                        <ShieldCheck size={14} style={{ color: '#059669' }} />
                        <span>Stored securely in Supabase</span>
                      </div>
                    </div>
                  </div>

                  {/* Step 2: Student Booklet Dropzone Card */}
                  <div className="card-panel">
                    <div className="card-header">
                      <div className="card-title-group">
                        <div className="card-icon-badge" style={{ background: '#f5f3ff', color: '#7c3aed' }}>
                          <CloudUpload size={20} />
                        </div>
                        <div className="card-title-text">
                          <h3>2. Upload Student Booklet</h3>
                          <p>Scanned handwritten exam booklet or digital PDF.</p>
                        </div>
                      </div>
                    </div>

                    <div
                      className={`dropzone-container ${dragging ? 'is-dragging' : ''}`}
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={handleDrop}
                      onClick={() => document.getElementById('student-file-input').click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && document.getElementById('student-file-input').click()}
                    >
                      <input
                        id="student-file-input"
                        type="file"
                        accept="application/pdf,.pdf"
                        multiple
                        hidden
                        onChange={(e) => {
                          setAnswerFiles(Array.from(e.target.files || []));
                          setError('');
                        }}
                      />

                      {!answerFiles.length ? (
                        <>
                          <div className="dropzone-icon-ring">
                            <CloudUpload size={28} />
                          </div>
                          <div className="dropzone-title">Drag & drop up to {health?.max_parallel_scripts || 10} student booklets</div>
                          <div className="dropzone-subtitle">
                            or <em>browse files</em> on your device
                          </div>
                          <span className="dropzone-hint">PDF formats · up to 30 MB per script · batch OCR and grading</span>
                        </>
                      ) : (
                        <div className="file-selected-box" onClick={(e) => e.stopPropagation()}>
                          <div className="file-icon-badge">
                            <Layers size={26} />
                          </div>
                          <div className="file-info-col">
                            <div className="file-name-row">
                              {answerFiles.length === 1 ? answerFiles[0].name : `${answerFiles.length} student scripts selected`}
                            </div>
                            <div className="file-meta-row">
                              <CheckCircle2 size={14} />
                              <span>{(answerFiles.reduce((total, file) => total + file.size, 0) / (1024 * 1024)).toFixed(2)} MB total · Ready for Gemini OCR</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="remove-file-btn"
                            onClick={() => setAnswerFiles([])}
                            title="Remove selected files"
                          >
                            <X size={18} />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* OCR Perks row */}
                    <div className="ocr-perks-row">
                      <div className="perk-chip">
                        <Check size={14} />
                        <span>Handwritten OCR</span>
                      </div>
                      <div className="perk-chip">
                        <Check size={14} />
                        <span>Diagram Analysis</span>
                      </div>
                      <div className="perk-chip">
                        <Check size={14} />
                        <span>Page Continuity</span>
                      </div>
                    </div>
                  </div>

                  {/* Bottom Action Strip */}
                  <div className="studio-action-strip">
                    <div className="action-strip-content">
                      <div className="action-strip-icon">
                        <Sparkles size={22} />
                      </div>
                      <div className="action-strip-text">
                        <strong>Two-Phase Verified Grading</strong>
                        <p>
                          Question numbers in margins are detected first for your review before AI grading rubrics are applied.
                        </p>
                      </div>
                    </div>

                    <button
                      className="btn-primary"
                      type="submit"
                      disabled={!selectedKb || !answerFiles.length || busy}
                      style={{ padding: '14px 28px', fontSize: '15px' }}
                    >
                      {busy ? (
                        <>
                          <LoaderCircle size={18} className="spin" />
                          <span>Processing OCR...</span>
                        </>
                      ) : (
                        <>
                          <span>{answerFiles.length > 1 ? `Read & Match ${answerFiles.length} Scripts` : 'Read & Match Questions'}</span>
                          <ArrowRight size={18} />
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}

              {/* VIEW B: QUESTION MAPPING & REVIEW PANEL (STEP 2) */}
              {prepared && !result && (
                <div className="review-container">
                  {/* Stats Bar */}
                  <div className="review-stats-card">
                    <div className="review-stats-left">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#2563eb', fontWeight: '700', fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        <ClipboardCheck size={15} />
                        <span>PRE-GRADING QUESTION AUDIT</span>
                      </div>
                      <h2>Verify Recognized Questions</h2>
                      <p>
                        Verify student handwritten question numbers with the marking scheme. Numbers in the outer margin are recognized as primary questions, while indented numbers remain sub-parts.
                      </p>
                    </div>

                    <div className="review-badge-counter">
                      <div className="counter-block">
                        <div className="counter-num">{prepared.student_questions.length}</div>
                        <div className="counter-label">Detected</div>
                      </div>
                      <div style={{ width: '1px', height: '32px', background: '#cbd5e1' }} />
                      <div className="counter-block">
                        <div className="counter-num" style={{ color: '#059669' }}>
                          {Object.values(mappings).filter(Boolean).length}
                        </div>
                        <div className="counter-label">Paired</div>
                      </div>
                    </div>
                  </div>

                  {preparedBatch.length > 1 && (
                    <div className="card-panel" style={{ padding: '14px 18px' }}>
                      <strong style={{ display: 'block', marginBottom: '10px' }}>
                        Review each script before parallel batch grading ({preparedBatch.length} scripts ready)
                      </strong>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        {preparedBatch.map((paper, index) => {
                          const paperMap = paper.prepared_id === prepared.prepared_id
                            ? mappings
                            : (batchMappings[paper.prepared_id] || suggestedMappings(paper));
                          const pairedCount = Object.values(paperMap).filter(Boolean).length;
                          const totalCount = paper.student_questions?.length || 0;
                          const isActive = paper.prepared_id === prepared.prepared_id;
                          return (
                            <button
                              key={paper.prepared_id}
                              type="button"
                              className={`btn-secondary ${isActive ? 'active' : ''}`}
                              onClick={() => handleSelectBatchPaper(paper)}
                              style={isActive ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' } : {}}
                            >
                              {index + 1}. {paper.student} ({pairedCount}/{totalCount})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {batchFailures.length > 0 && (
                    <div className="alert-banner warning">
                      <div className="alert-content">
                        <AlertCircle size={18} />
                        <div><strong>Some scripts need attention:</strong> {batchFailures.map((item) => `${item.student}: ${item.error}`).join(' · ')}</div>
                      </div>
                    </div>
                  )}

                  {/* Warning Strip if any */}
                  {prepared.warnings?.length > 0 && (
                    <div className="alert-banner warning">
                      <div className="alert-content">
                        <AlertCircle size={18} />
                        <div>
                          <strong>Review suggested:</strong> {prepared.warnings.join(' ')}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Filter & Bulk Action Row */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button
                        className={`btn-secondary ${reviewFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setReviewFilter('all')}
                        style={reviewFilter === 'all' ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' } : {}}
                      >
                        All Questions ({prepared.student_questions.length})
                      </button>
                      <button
                        className={`btn-secondary ${reviewFilter === 'needs_review' ? 'active' : ''}`}
                        onClick={() => setReviewFilter('needs_review')}
                        style={reviewFilter === 'needs_review' ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' } : {}}
                      >
                        Needs Verification
                      </button>
                      <button
                        className={`btn-secondary ${reviewFilter === 'matched' ? 'active' : ''}`}
                        onClick={() => setReviewFilter('matched')}
                        style={reviewFilter === 'matched' ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' } : {}}
                      >
                        Paired ({Object.values(mappings).filter(Boolean).length})
                      </button>
                    </div>

                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button className="btn-secondary" onClick={handleAutoAlignMatches}>
                        <Sparkles size={15} /> Auto-Pair Exact Numbers
                      </button>
                      <button className="btn-secondary" onClick={() => setMappings({})}>
                        Clear Mappings
                      </button>
                    </div>
                  </div>

                  {/* Mapping Cards Grid */}
                  <div className="mapping-cards-grid">
                    {filteredQuestions.map((q) => {
                      const suggestion = prepared.matches?.find((m) => m.student_id === q.id);
                      const isHighConf = suggestion?.confidence === 'high' && suggestion?.exact_label_match && !q.needs_review;
                      const isExpanded = !!expandedOcr[q.id];

                      // Used reference questions for validation
                      const referenceAlreadyUsed = new Set(
                        Object.entries(mappings)
                          .filter(([studentId, refId]) => studentId !== q.id && refId)
                          .map(([, refId]) => refId)
                      );

                      return (
                        <div className="mapping-row-card" key={q.id}>
                          {/* Student Question Card */}
                          <div className="student-column">
                            <div className="tag-row">
                              <span className="q-label-badge">{q.label || 'Unlabeled'}</span>
                              {isHighConf ? (
                                <span className="confidence-pill high">
                                  <Check size={12} /> Exact Number Match
                                </span>
                              ) : (
                                <span className="confidence-pill verify">
                                  <AlertCircle size={12} /> Verify Number
                                </span>
                              )}
                              {q.pages?.length > 0 && (
                                <span className="page-chip">Page {q.pages.join(', ')}</span>
                              )}
                              {q.subparts?.length > 0 && (
                                <span className="subparts-chip">
                                  Sub-parts: {q.subparts.join(', ')}
                                </span>
                              )}
                            </div>

                            <p className="student-q-text">
                              {q.question_text || 'Student handwritten answer text follows:'}
                            </p>

                            <div>
                              <button
                                type="button"
                                className="btn-text"
                                onClick={() =>
                                  setExpandedOcr((curr) => ({ ...curr, [q.id]: !curr[q.id] }))
                                }
                              >
                                <Eye size={14} />
                                <span>{isExpanded ? 'Hide' : 'Inspect'} Handwritten OCR Answer</span>
                                {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                              </button>

                              {isExpanded && (
                                <div className="ocr-details-content">
                                  {q.answer_text || 'No answer text extracted.'}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Connector Arrow */}
                          <div className="mapping-connector">
                            <div className="mapping-connector-circle">
                              <ArrowRight size={18} />
                            </div>
                          </div>

                          {/* Scheme Mapping Choice */}
                          <div className="scheme-column">
                            <label className="scheme-label" htmlFor={`map-${q.id}`}>
                              MATCH WITH MARKING SCHEME:
                            </label>

                            <div className="select-control-wrap">
                              <BookOpen size={16} className="select-icon-left" />
                              <select
                                id={`map-${q.id}`}
                                className="select-control"
                                value={mappings[q.id] || ''}
                                onChange={(e) =>
                                  setMappings((curr) => ({
                                    ...curr,
                                    [q.id]: e.target.value || null,
                                  }))
                                }
                              >
                                <option value="">Do not grade / Skip this question</option>
                                {prepared.reference_questions.map((ref) => (
                                  <option
                                    key={ref.id}
                                    value={ref.id}
                                    disabled={referenceAlreadyUsed.has(ref.id)}
                                  >
                                    {ref.label || 'Question'}
                                    {ref.question_text ? ` — ${ref.question_text.slice(0, 75)}...` : ''}
                                    {referenceAlreadyUsed.has(ref.id) ? ' (Already assigned)' : ''}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown size={16} className="select-icon-right" />
                            </div>

                            {suggestion && (!mappings[q.id] || mappings[q.id] !== suggestion.reference_id) && (
                              <div className="scheme-suggest-hint">
                                <Sparkles size={13} />
                                <span>
                                  Suggested match:{' '}
                                  <strong>
                                    {prepared.reference_questions.find((r) => r.id === suggestion.reference_id)?.label || 'key'}
                                  </strong>
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Sticky Action Footer */}
                  <div className="review-footer-bar">
                    <button className="btn-secondary" onClick={() => handleResetEvaluation()}>
                      <ArrowLeft size={16} /> Change Paper
                    </button>

                    <div className="review-footer-right">
                      <span className="mapped-count-text">
                        {Object.values(mappings).filter(Boolean).length} of {prepared.student_questions.length} questions mapped
                      </span>

                      <button
                        className="btn-primary"
                        onClick={handleEvaluate}
                        disabled={busy || !Object.values(mappings).some(Boolean)}
                        style={{ padding: '12px 24px' }}
                      >
                        {busy ? (
                          <>
                            <LoaderCircle size={18} className="spin" />
                            <span>Grading...</span>
                          </>
                        ) : (
                          <>
                            <span>
                              {preparedBatch.length > 1
                                ? `Confirm Matches & Grade ${preparedBatch.length} Scripts in Parallel`
                                : 'Confirm Matches & Grade Paper'}
                            </span>
                            <ArrowRight size={17} />
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* VIEW C: DETAILED RESULTS VIEW (STEP 3) */}
              {result && (
                <div className="result-container">
                  {batchResults.length > 1 && (
                    <div className="card-panel" style={{ padding: '18px 22px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '12px' }}>
                        <div>
                          <h3 style={{ margin: 0 }}>Batch grading results</h3>
                          <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: '13px' }}>{batchResults.length} scripts completed in parallel</p>
                        </div>
                      </div>
                      <div style={{ display: 'grid', gap: '8px' }}>
                        {batchResults.map((item) => (
                          <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: '10px' }}>
                            <span style={{ flex: 1, fontWeight: '650' }}>{item.student}</span>
                            <span>{item.summary?.total ?? 0} / 50</span>
                            <span style={{ color: '#64748b' }}>{item.summary?.percentage ?? 0}%</span>
                            <button className="btn-secondary" onClick={() => setResult(item)} style={{ padding: '6px 10px' }} title="View details"><Eye size={14} /></button>
                            <button className="btn-secondary" onClick={() => handleDownloadPdf(item.id, item.student)} style={{ padding: '6px 10px' }} title="Download PDF"><ArrowDownToLine size={14} /></button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Hero Score Card */}
                  <div className="score-hero-card">
                    <div className="score-hero-info">
                      <div className="eval-complete-badge">
                        <CheckCircle2 size={14} />
                        <span>Grading Complete</span>
                      </div>
                      <h2 className="score-student-name">{result.student}</h2>
                      <div className="score-scheme-name">
                        Graded against <strong>{result.knowledgeBase}</strong>
                      </div>

                      <div className="score-hero-actions">
                        <button className="btn-hero-primary" onClick={() => handleDownloadPdf(result.id, result.student)}>
                          <ArrowDownToLine size={16} /> Download Official PDF
                        </button>
                        <button className="btn-hero-secondary" onClick={() => window.print()}>
                          <Printer size={16} /> Print Report
                        </button>
                        <button className="btn-hero-secondary" onClick={handleCopyReport}>
                          <ClipboardCheck size={16} /> {copiedReport ? 'Copied to Clipboard!' : 'Copy Summary'}
                        </button>
                        <button className="btn-hero-secondary" onClick={handleResetEvaluation}>
                          <RotateCcw size={16} /> Evaluate Next Paper
                        </button>
                      </div>
                    </div>

                    {/* Score Meter Visual */}
                    <div className="score-meter-box">
                      <div className="score-circle-display">
                        <div className="score-huge-num">
                          {result.summary?.total ?? 0}
                          <span>/ 50</span>
                        </div>
                        <div className="score-percentage-tag">
                          {result.summary?.percentage ?? 0}% Overall
                        </div>
                      </div>

                      <div className="score-meter-divider" />

                      <div className="score-details-list">
                        <div className="score-detail-item">
                          <Award size={15} style={{ color: '#38bdf8' }} />
                          <span>Best 5 Rule Applied</span>
                        </div>
                        <div className="score-detail-item">
                          <CheckCircle2 size={15} style={{ color: '#4ade80' }} />
                          <span>{result.summary?.questions?.filter((q) => q.counted)?.length || 5} Questions Counted</span>
                        </div>
                        <div className="score-detail-item">
                          <ShieldCheck size={15} style={{ color: '#a78bfa' }} />
                          <span>AI Rubrics Validated</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Summary Metrics Row */}
                  <div className="metrics-row">
                    <div className="metric-card">
                      <div className="metric-card-top">
                        <span>Total Score</span>
                        <Award size={16} />
                      </div>
                      <div className="metric-card-val" style={{ color: '#2563eb' }}>
                        {result.summary?.total} / 50
                      </div>
                      <div className="metric-card-sub">{result.summary?.percentage}% Final Percentage</div>
                    </div>

                    <div className="metric-card">
                      <div className="metric-card-top">
                        <span>Best Scoring Question</span>
                        <Star size={16} />
                      </div>
                      <div className="metric-card-val" style={{ color: '#059669' }}>
                        {(() => {
                          const top = [...(result.summary?.questions || [])].sort((a, b) => b.awarded - a.awarded)[0];
                          return top ? `${top.label}: ${top.awarded}/${top.maximum}` : 'N/A';
                        })()}
                      </div>
                      <div className="metric-card-sub">Highest individual score</div>
                    </div>

                    <div className="metric-card">
                      <div className="metric-card-top">
                        <span>Questions Evaluated</span>
                        <ClipboardCheck size={16} />
                      </div>
                      <div className="metric-card-val">
                        {result.summary?.questions?.length || 0}
                      </div>
                      <div className="metric-card-sub">Top 5 counted, lower dropped</div>
                    </div>

                    <div className="metric-card">
                      <div className="metric-card-top">
                        <span>Average Per Question</span>
                        <BarChart3 size={16} />
                      </div>
                      <div className="metric-card-val">
                        {(() => {
                          const qs = result.summary?.questions?.filter((q) => q.counted) || [];
                          if (!qs.length) return '0';
                          const avg = qs.reduce((s, q) => s + q.awarded, 0) / qs.length;
                          return `${avg.toFixed(1)} / 10`;
                        })()}
                      </div>
                      <div className="metric-card-sub">Across best five answers</div>
                    </div>
                  </div>

                  {/* Tab Navigation inside Result */}
                  <div className="tabs-bar">
                    <button
                      className={`tab-btn ${resultTab === 'breakdown' ? 'active' : ''}`}
                      onClick={() => setResultTab('breakdown')}
                    >
                      <Layers size={16} />
                      <span>Question & Criteria Breakdown</span>
                    </button>
                    <button
                      className={`tab-btn ${resultTab === 'report' ? 'active' : ''}`}
                      onClick={() => setResultTab('report')}
                    >
                      <FileText size={16} />
                      <span>Full Examiner Report</span>
                    </button>
                  </div>

                  {/* Result Tab 1: Breakdown */}
                  {resultTab === 'breakdown' && (
                    <div className="questions-results-list">
                      {result.summary?.questions?.map((q, idx) => (
                        <div
                          className={`eval-question-card ${q.counted ? 'counted' : 'excluded'}`}
                          key={q.label || idx}
                        >
                          <div className="q-card-head">
                            <div className="q-card-title-col">
                              <span className="q-badge-num">{q.label}</span>
                              {q.counted ? (
                                <span className="counted-badge">
                                  <Star size={13} /> Counted in Best Five
                                </span>
                              ) : (
                                <span className="excluded-badge">
                                  Not Counted (Optional / Lower Score)
                                </span>
                              )}
                            </div>

                            <div className="q-marks-pill">
                              <span className="q-marks-awarded">{q.awarded}</span>
                              <span className="q-marks-max">/ {q.maximum} marks</span>
                            </div>
                          </div>

                          {/* Criteria List if present */}
                          {q.criteria && q.criteria.length > 0 && (
                            <div className="criteria-container">
                              <div className="criteria-header">Criterion-Level Rubric Breakdown</div>
                              <div className="criteria-list">
                                {q.criteria.map((c, cIdx) => (
                                  <div className="criteria-item" key={cIdx}>
                                    <div className="criteria-item-top">
                                      <span>{c.criterion}</span>
                                      <span className="criteria-score-badge">
                                        {c.awarded} / {c.maximum} marks
                                      </span>
                                    </div>
                                    {c.evidence && (
                                      <p className="criteria-evidence">{c.evidence}</p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Detailed Feedback */}
                          {q.reason && (
                            <div className="feedback-box">
                              <div className="feedback-label">Examiner Evaluation & Feedback</div>
                              <p className="feedback-text">{q.reason}</p>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Result Tab 2: Raw Monospace Report */}
                  {resultTab === 'report' && (
                    <div className="raw-report-box">
                      <button className="raw-report-copy-btn" onClick={handleCopyReport}>
                        <ClipboardCheck size={14} />
                        <span>{copiedReport ? 'Copied!' : 'Copy Report'}</span>
                      </button>
                      {result.report || 'No raw report available.'}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* =============================================================== */}
          {/* TAB 2: GRADING HISTORY & RECORDS                                */}
          {/* =============================================================== */}
          {activeTab === 'history' && (
            <div className="history-view-container">
              <div className="page-header">
                <div className="page-header-text">
                  <h1>Grading <span>History & Archive</span></h1>
                  <p>Browse all past student evaluations, review scoring breakdowns, and export PDF reports.</p>
                </div>

                <div style={{ display: 'flex', gap: '12px' }}>
                  <button className="btn-primary" onClick={() => { setActiveTab('studio'); handleResetEvaluation(); }}>
                    <Plus size={16} /> Grade New Paper
                  </button>
                </div>
              </div>

              {/* Quick Stats Top */}
              <div className="metrics-row">
                <div className="metric-card">
                  <div className="metric-card-top">
                    <span>Total Evaluated</span>
                    <History size={16} />
                  </div>
                  <div className="metric-card-val" style={{ color: '#2563eb' }}>
                    {historyStats.total}
                  </div>
                  <div className="metric-card-sub">Student booklets processed</div>
                </div>

                <div className="metric-card">
                  <div className="metric-card-top">
                    <span>Average Mark</span>
                    <BarChart3 size={16} />
                  </div>
                  <div className="metric-card-val" style={{ color: '#059669' }}>
                    {historyStats.avg} / 50
                  </div>
                  <div className="metric-card-sub">Class average score</div>
                </div>

                <div className="metric-card">
                  <div className="metric-card-top">
                    <span>Top Score</span>
                    <Award size={16} />
                  </div>
                  <div className="metric-card-val" style={{ color: '#7c3aed' }}>
                    {historyStats.highest} / 50
                  </div>
                  <div className="metric-card-sub">Highest recorded mark</div>
                </div>

                <div className="metric-card">
                  <div className="metric-card-top">
                    <span>Marking Schemes</span>
                    <BookOpen size={16} />
                  </div>
                  <div className="metric-card-val">{bases.length}</div>
                  <div className="metric-card-sub">Active reference keys</div>
                </div>
              </div>

              {/* History Search & Filters Toolbar */}
              <div className="history-toolbar">
                <div className="search-input-wrap">
                  <Search size={16} className="search-icon" />
                  <input
                    type="text"
                    className="search-input"
                    placeholder="Search by student name or scheme..."
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                  />
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    className={`btn-secondary ${historyFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setHistoryFilter('all')}
                    style={historyFilter === 'all' ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' } : {}}
                  >
                    All Records ({history.length})
                  </button>
                  <button
                    className={`btn-secondary ${historyFilter === 'distinction' ? 'active' : ''}`}
                    onClick={() => setHistoryFilter('distinction')}
                    style={historyFilter === 'distinction' ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' } : {}}
                  >
                    &ge; 75%
                  </button>
                  <button
                    className={`btn-secondary ${historyFilter === 'first_class' ? 'active' : ''}`}
                    onClick={() => setHistoryFilter('first_class')}
                    style={historyFilter === 'first_class' ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' } : {}}
                  >
                    60% - 74%
                  </button>
                  <button
                    className={`btn-secondary ${historyFilter === 'pass' ? 'active' : ''}`}
                    onClick={() => setHistoryFilter('pass')}
                    style={historyFilter === 'pass' ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' } : {}}
                  >
                    &lt; 60%
                  </button>
                </div>
              </div>

              {/* History Table */}
              <div className="history-table-card">
                {filteredHistory.length > 0 ? (
                  <table className="history-table">
                    <thead>
                      <tr>
                        <th>Student Booklet</th>
                        <th>Marking Scheme</th>
                        <th>Score (/50)</th>
                        <th>Best Five</th>
                        <th>Date Graded</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredHistory.map((item) => {
                        const pct = item.summary?.percentage ?? 0;
                        const badgeClass =
                          pct >= 75 ? 'distinction' : pct >= 60 ? 'pass' : 'low';

                        return (
                          <tr key={item.id}>
                            <td>
                              <div className="student-col-info">
                                <strong>{item.student}</strong>
                                <span>ID: {item.id.slice(0, 8)}</span>
                              </div>
                            </td>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <BookOpen size={15} style={{ color: '#2563eb' }} />
                                <span>{item.knowledgeBase || 'Standard'}</span>
                              </div>
                            </td>
                            <td>
                              <div className={`score-badge-table ${badgeClass}`}>
                                <span>{item.summary?.total ?? 0}</span>
                                <span style={{ opacity: 0.8, fontSize: '11px' }}>({pct}%)</span>
                              </div>
                            </td>
                            <td>
                              <span style={{ fontSize: '12.5px', color: '#64748b' }}>
                                {item.summary?.best_five || item.summary?.counted_questions?.join(', ') || 'N/A'}
                              </span>
                            </td>
                            <td>
                              <span style={{ fontSize: '12.5px', color: '#64748b' }}>
                                {item.created_at ? new Date(item.created_at).toLocaleDateString() : 'Recent'}
                              </span>
                            </td>
                            <td>
                              <div className="table-actions">
                                <button
                                  className="btn-secondary"
                                  onClick={() => {
                                    setResult(item);
                                    setActiveTab('studio');
                                  }}
                                  style={{ padding: '6px 12px', fontSize: '12.5px' }}
                                >
                                  <Eye size={14} /> View
                                </button>
                                <button
                                  className="btn-secondary"
                                  onClick={() => handleDownloadPdf(item.id, item.student)}
                                  style={{ padding: '6px 10px', fontSize: '12.5px' }}
                                  title="Download PDF"
                                >
                                  <ArrowDownToLine size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <div style={{ padding: '48px 24px', textAlign: 'center', color: '#64748b' }}>
                    <History size={32} style={{ marginBottom: '12px', opacity: 0.5 }} />
                    <p style={{ fontWeight: '600', fontSize: '15px' }}>No evaluation records found</p>
                    <p style={{ fontSize: '13px', marginTop: '4px' }}>
                      Try adjusting your search query or grade a student paper.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 3: MARKING SCHEME LIBRARY                                   */}
          {/* =============================================================== */}
          {activeTab === 'knowledge' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div className="page-header">
                <div className="page-header-text">
                  <h1>Marking Scheme <span>Library</span></h1>
                  <p>Manage syllabus rubrics, answer keys, and model solutions used to grade student papers.</p>
                </div>

                <button className="btn-primary" onClick={() => { setShowAddKb(true); setError(''); }}>
                  <Plus size={16} /> Add New Scheme
                </button>
              </div>

              <div className="kb-grid">
                {bases.map((b) => (
                  <div className="kb-card" key={b.id}>
                    <div className="kb-card-top">
                      <div className="kb-card-icon">
                        <BookOpen size={22} />
                      </div>
                      <span className="confidence-pill high">
                        <Check size={12} /> Active Scheme
                      </span>
                    </div>

                    <div>
                      <h4 className="kb-card-h4">{b.name}</h4>
                      <div className="kb-card-pages">
                        {b.pages ? `${b.pages} Pages recognized` : 'Document stored'}
                      </div>
                    </div>

                    <div className="kb-card-footer">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#64748b' }}>
                        <ShieldCheck size={14} style={{ color: '#059669' }} />
                        <span>Supabase Storage</span>
                      </div>

                      <button
                        className="btn-secondary"
                        onClick={() => {
                          setSelectedKb(b.id);
                          setActiveTab('studio');
                          setResult(null);
                          setBatchResults([]);
                          setPrepared(null);
                          setPreparedBatch([]);
                          setBatchId('');
                          setBatchMappings({});
                        }}
                        style={{ padding: '6px 14px', fontSize: '12.5px' }}
                      >
                        Use Scheme
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Global Footer */}
        <footer className="app-footer">
          <div className="footer-left">
            <strong>GRADECRAFT</strong>
            <span>— Intelligent Handwritten Exam Evaluation Studio</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <ShieldCheck size={14} style={{ color: '#059669' }} />
            <span>Gemini + Supabase · Examiner Verified</span>
          </div>
        </footer>
      </main>

      {/* ================================================================= */}
      {/* MODAL: ADD MARKING SCHEME                                         */}
      {/* ================================================================= */}
      {showAddKb && (
        <div
          className="modal-overlay"
          onMouseDown={(e) => e.target === e.currentTarget && setShowAddKb(false)}
        >
          <div className="modal-card">
            <button
              className="modal-close-btn"
              onClick={() => setShowAddKb(false)}
              aria-label="Close"
            >
              <X size={20} />
            </button>

            <div className="modal-icon-circle">
              <BookOpen size={24} />
            </div>

            <div>
              <h2>Add Marking Scheme</h2>
              <p>Upload an official solution key or rubric PDF for GradeCraft to evaluate student responses against.</p>
            </div>

            <form onSubmit={handleUploadKb} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="field-group">
                <label className="field-label" htmlFor="kb-name-input">
                  SCHEME NAME / SUBJECT CODE
                </label>
                <input
                  id="kb-name-input"
                  className="modal-input"
                  placeholder="e.g. NLP BAI601 — IAT 1 (2025)"
                  value={newKbName}
                  onChange={(e) => setNewKbName(e.target.value)}
                  required
                  maxLength={80}
                />
              </div>

              <div className="field-group">
                <label className="field-label">SOLUTION KEY PDF OR TEXT FILE</label>
                <label className={`modal-drop-label ${newKbFile ? 'attached' : ''}`} htmlFor="kb-file-input">
                  <input
                    id="kb-file-input"
                    type="file"
                    accept="application/pdf,.pdf,text/plain,.txt"
                    hidden
                    onChange={(e) => setNewKbFile(e.target.files?.[0] || null)}
                  />
                  {newKbFile ? (
                    <>
                      <FileText size={22} />
                      <div style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        <strong>{newKbFile.name}</strong>
                      </div>
                      <Check size={18} />
                    </>
                  ) : (
                    <>
                      <CloudUpload size={22} />
                      <span>
                        <strong>Click to select PDF</strong> or drop document here
                      </span>
                    </>
                  )}
                </label>
              </div>

              <div className="modal-privacy-note">
                <ShieldCheck size={16} style={{ color: '#059669' }} />
                <span>Gemini reads the document; source files and records are stored in Supabase.</span>
              </div>

              <button
                className="btn-primary"
                type="submit"
                disabled={!newKbName.trim() || !newKbFile || busy}
                style={{ width: '100%', padding: '13px' }}
              >
                {busy ? (
                  <>
                    <LoaderCircle size={18} className="spin" />
                    <span>Extracting Scheme...</span>
                  </>
                ) : (
                  <>
                    <span>Save Marking Scheme</span>
                    <ArrowRight size={17} />
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
