import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  CheckCircle2,
  Cpu,
  Eye,
  FileCheck2,
  Info,
  Layers,
  RefreshCw,
  ScanSearch,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  Zap,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  AccuracyRing,
  AnimatedNumber,
  staggerContainer,
  staggerItem,
} from '@/components/MotionPrimitives';

function MetricBar({ label, value, detail, colorClass = 'from-indigo-500 to-emerald-400' }) {
  const hasVal = value !== null && value !== undefined;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-slate-300">{label}</span>
        <span className="font-code font-semibold text-white tabular-nums">
          {hasVal ? `${value}%` : '—'}
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
        <motion.div
          className={`h-full rounded-full bg-gradient-to-r ${colorClass}`}
          initial={{ width: 0 }}
          animate={{ width: `${hasVal ? Math.max(0, Math.min(100, value)) : 0}%` }}
          transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
        />
      </div>
      {detail && <p className="text-[11px] text-slate-400">{detail}</p>}
    </div>
  );
}

function PctBadge({ value }) {
  if (value === null || value === undefined) {
    return <Badge variant="secondary">Pending</Badge>;
  }
  if (value >= 90) return <Badge variant="success">{value}%</Badge>;
  if (value >= 75) return <Badge variant="indigo">{value}%</Badge>;
  return <Badge variant="warning">{value}%</Badge>;
}

export function AccuracyDashboard({ accuracy, loading, onRefresh, onOpenStudio }) {
  const [search, setSearch] = useState('');
  const [inspectAudit, setInspectAudit] = useState(null);

  const counts = accuracy?.counts || {};
  const averages = accuracy?.averages || {};
  const bands = accuracy?.score_bands || {};
  const scheduler = accuracy?.scheduler || {};
  const audits = accuracy?.audits || [];
  const byScheme = accuracy?.by_scheme || [];

  const filteredAudits = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return audits;
    return audits.filter(
      (item) =>
        item.student?.toLowerCase().includes(q) ||
        item.knowledgeBase?.toLowerCase().includes(q)
    );
  }, [audits, search]);

  const totalBandScripts =
    (bands.distinction || 0) +
    (bands.first_class || 0) +
    (bands.pass || 0) +
    (bands.support || 0);

  return (
    <TooltipProvider delayDuration={150}>
      <div className="space-y-6">
        {/* Page Heading */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200/80 bg-indigo-50/80 px-3 py-1 text-[11px] font-semibold text-indigo-700">
              <Target className="h-3.5 w-3.5" />
              <span>VERIFIED TELEMETRY &amp; BENCHMARKS</span>
            </div>
            <h1 className="mt-2.5 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-[34px]">
              Evaluation{' '}
              <span className="font-editorial italic font-normal text-indigo-600 text-[38px]">
                Accuracy
              </span>{' '}
              &amp; Audit
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">
              Live measurement of OCR question-margin precision, human-examiner label agreement,
              rubric criterion calibration, and parallel Gemini execution health.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <Button variant="outline" size="sm" onClick={onRefresh} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh Metrics</span>
            </Button>
            <Button variant="indigo" size="sm" onClick={onOpenStudio}>
              <Sparkles className="h-3.5 w-3.5" />
              <span>Evaluate Scripts</span>
            </Button>
          </div>
        </div>

        {/* Hero Obsidian Precision Showcase */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="relative overflow-hidden rounded-3xl border border-slate-900/10 bg-[#0B0D12] p-6 sm:p-8 text-white shadow-[0_24px_60px_-15px_rgba(11,13,18,0.45)]"
        >
          {/* Ambient radial glow */}
          <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-indigo-600/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 left-1/3 h-72 w-72 rounded-full bg-emerald-500/15 blur-3xl" />

          <div className="relative z-10 grid gap-8 lg:grid-cols-[auto_1fr_320px] lg:items-center">
            <div className="flex flex-col items-center gap-3">
              <AccuracyRing
                percentage={accuracy?.overall_accuracy_pct}
                size={156}
                strokeWidth={11}
                label="Composite"
              />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-medium text-slate-300">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                {counts.total_scripts_graded || 0} scripts audited
              </span>
            </div>

            <div className="space-y-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
                  <Activity className="h-3.5 w-3.5" />
                  <span>Four-Pillar Verification Score</span>
                </div>
                <h2 className="mt-1.5 text-xl font-bold tracking-tight text-white sm:text-2xl">
                  {accuracy?.overall_accuracy_pct != null
                    ? `${accuracy.overall_accuracy_pct}% verified accuracy across OCR & grading`
                    : 'Awaiting graded scripts in this workspace'}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-400 max-w-xl">
                  Calculated directly from Supabase workspace records: 35% AI-vs-examiner label
                  agreement, 25% geometric OCR margin confidence, 25% 10-mark rubric criterion
                  integrity, and 15% textual evidence grounding.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <MetricBar
                  label="Question Label Agreement"
                  value={accuracy?.label_accuracy_pct}
                  colorClass="from-indigo-400 to-violet-400"
                  detail={
                    counts.comparable_mappings
                      ? `${counts.agreed_mappings}/${counts.comparable_mappings} exact auto-pairings approved`
                      : 'No confirmed mappings yet'
                  }
                />
                <MetricBar
                  label="OCR Margin Clarity"
                  value={accuracy?.ocr_clarity_pct}
                  colorClass="from-emerald-400 to-teal-300"
                  detail={
                    counts.total_detected_questions
                      ? `${counts.high_confidence_labels}/${counts.total_detected_questions} labels clear without review`
                      : 'No OCR detections yet'
                  }
                />
                <MetricBar
                  label="Rubric Criterion Integrity"
                  value={accuracy?.rubric_integrity_pct}
                  colorClass="from-sky-400 to-indigo-400"
                  detail={
                    counts.total_questions_graded
                      ? `${counts.valid_rubric_questions}/${counts.total_questions_graded} questions strictly sum to 10`
                      : 'No graded questions yet'
                  }
                />
                <MetricBar
                  label="Evidence Grounding Coverage"
                  value={accuracy?.evidence_coverage_pct}
                  colorClass="from-amber-300 to-emerald-400"
                  detail={
                    counts.total_criteria
                      ? `${counts.criteria_with_evidence}/${counts.total_criteria} criteria cite script evidence`
                      : 'No rubric criteria yet'
                  }
                />
              </div>
            </div>

            {/* Live Scheduler Telemetry Panel */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-md space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Cpu className="h-4 w-4 text-indigo-400" />
                  <span>Gemini Adaptive Gate</span>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 border border-emerald-400/20">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  AIMD Active
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-black/30 p-2.5 border border-white/5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Pipeline Success</div>
                  <div className="mt-1 text-lg font-bold text-white tabular-nums">
                    {accuracy?.pipeline_success_pct != null ? `${accuracy.pipeline_success_pct}%` : '—'}
                  </div>
                </div>
                <div className="rounded-xl bg-black/30 p-2.5 border border-white/5">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">Max Parallel</div>
                  <div className="mt-1 text-lg font-bold text-emerald-300 tabular-nums">
                    {scheduler.max_in_flight || 12} slots
                  </div>
                </div>
              </div>
              <div className="space-y-1.5 pt-1">
                {(scheduler.buckets || []).length > 0 ? (
                  scheduler.buckets.slice(0, 3).map((b, idx) => (
                    <div
                      key={`${b.model}-${idx}`}
                      className="flex items-center justify-between rounded-lg bg-white/[0.03] px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-code text-slate-300 truncate max-w-[140px]">{b.model}</span>
                      <span className="font-code text-slate-400 tabular-nums">
                        {b.rpm} rpm · cwnd {b.cwnd} · 429:{b.total_429s}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="rounded-lg bg-white/[0.03] px-2.5 py-2 text-[11px] text-slate-400">
                    Adaptive token buckets spin up automatically on first OCR or grading call.
                  </div>
                )}
              </div>
            </div>
          </div>
        </motion.div>

        {/* 4 KPI Cards */}
        <motion.div
          variants={staggerContainer}
          initial="hidden"
          animate="show"
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          <motion.div variants={staggerItem}>
            <Card className="h-full hover:shadow-md">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Auto-Label Match
                  </span>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button type="button" className="text-slate-400 hover:text-slate-700">
                        <Info className="h-3.5 w-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>
                      Share of questions where OCR &amp; reconciliation paired the right scheme question
                      without manual remapping.
                    </TooltipContent>
                  </Tooltip>
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold tracking-tight text-slate-950 tabular-nums">
                    {accuracy?.label_accuracy_pct != null ? (
                      <AnimatedNumber value={accuracy.label_accuracy_pct} decimals={1} suffix="%" />
                    ) : (
                      '—'
                    )}
                  </span>
                  <Badge variant="indigo">
                    {counts.agreed_mappings || 0}/{counts.comparable_mappings || 0}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-slate-500">
                  {counts.remapped_count || 0} question(s) manually adjusted during examiner verification.
                </p>
              </CardContent>
            </Card>
          </motion.div>

          <motion.div variants={staggerItem}>
            <Card className="h-full hover:shadow-md">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Zero-Warning OCR
                  </span>
                  <ScanSearch className="h-4 w-4 text-emerald-600" />
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold tracking-tight text-slate-950 tabular-nums">
                    {counts.prepared_with_questions ? (
                      <AnimatedNumber
                        value={(100 * (counts.zero_warning_papers || 0)) / counts.prepared_with_questions}
                        decimals={1}
                        suffix="%"
                      />
                    ) : (
                      '—'
                    )}
                  </span>
                  <Badge variant="success">
                    {counts.zero_warning_papers || 0}/{counts.prepared_with_questions || 0} clean
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-slate-500">
                  {counts.high_confidence_labels || 0} of {counts.total_detected_questions || 0} margin
                  numbers read at high confidence.
                </p>
              </CardContent>
            </Card>
          </motion.div>

          <motion.div variants={staggerItem}>
            <Card className="h-full hover:shadow-md">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Rubric Validation
                  </span>
                  <FileCheck2 className="h-4 w-4 text-indigo-600" />
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold tracking-tight text-slate-950 tabular-nums">
                    {accuracy?.rubric_integrity_pct != null ? (
                      <AnimatedNumber value={accuracy.rubric_integrity_pct} decimals={1} suffix="%" />
                    ) : (
                      '—'
                    )}
                  </span>
                  <Badge variant="violet">10-pt scale</Badge>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-slate-500">
                  {counts.criteria_with_evidence || 0}/{counts.total_criteria || 0} rubric items include
                  direct student answer evidence.
                </p>
              </CardContent>
            </Card>
          </motion.div>

          <motion.div variants={staggerItem}>
            <Card className="h-full hover:shadow-md">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Class Mean Score
                  </span>
                  <Award className="h-4 w-4 text-amber-500" />
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold tracking-tight text-slate-950 tabular-nums">
                    {counts.total_scripts_graded ? (
                      <>
                        <AnimatedNumber value={averages.average_score || 0} decimals={1} />
                        <span className="text-base font-semibold text-slate-400"> / 50</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </span>
                  {counts.total_scripts_graded > 0 && (
                    <Badge variant="outline">{averages.average_percentage || 0}% avg</Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-slate-500">
                  Peak recorded mark: {averages.highest_score || 0} / 50 across best-five scoring.
                </p>
              </CardContent>
            </Card>
          </motion.div>
        </motion.div>

        {/* Per-Scheme Accuracy & Score Distribution */}
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Accuracy by Marking Scheme</CardTitle>
                  <CardDescription className="mt-1">
                    Label detection precision and rubric validation segmented per exam paper.
                  </CardDescription>
                </div>
                <Layers className="h-4 w-4 text-slate-400" />
              </div>
            </CardHeader>
            <CardContent>
              {byScheme.length > 0 ? (
                <div className="space-y-3">
                  {byScheme.map((row) => (
                    <div
                      key={row.scheme}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 transition-colors hover:bg-slate-50"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-sm text-slate-950">{row.scheme}</div>
                          <div className="text-xs text-slate-500">
                            {row.scripts} script{row.scripts === 1 ? '' : 's'} · Avg {row.avg_score}/50 (
                            {row.avg_pct}%)
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-medium text-slate-500">Label Match</span>
                          <PctBadge value={row.label_accuracy_pct} />
                          <span className="text-[11px] font-medium text-slate-500 ml-1">Rubric</span>
                          <PctBadge value={row.rubric_integrity_pct} />
                        </div>
                      </div>
                      <div className="mt-2.5">
                        <Progress value={row.label_accuracy_pct ?? row.rubric_integrity_pct ?? 0} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 py-10 text-center">
                  <Target className="h-8 w-8 text-slate-300" />
                  <p className="mt-2 text-sm font-semibold text-slate-700">No scheme analytics yet</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Grade at least one script to populate scheme-level accuracy metrics.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Score Calibration Bands</CardTitle>
                  <CardDescription className="mt-1">
                    Outcome spread across evaluated answer scripts.
                  </CardDescription>
                </div>
                <Zap className="h-4 w-4 text-amber-500" />
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {[
                {
                  key: 'distinction',
                  label: 'Distinction (>= 75%)',
                  count: bands.distinction || 0,
                  bar: 'from-emerald-500 to-teal-500',
                },
                {
                  key: 'first_class',
                  label: 'First Class (60–74%)',
                  count: bands.first_class || 0,
                  bar: 'from-indigo-500 to-violet-500',
                },
                {
                  key: 'pass',
                  label: 'Pass (40–59%)',
                  count: bands.pass || 0,
                  bar: 'from-amber-500 to-orange-400',
                },
                {
                  key: 'support',
                  label: 'Needs Support (< 40%)',
                  count: bands.support || 0,
                  bar: 'from-rose-500 to-pink-500',
                },
              ].map((band) => {
                const share = totalBandScripts ? Math.round((100 * band.count) / totalBandScripts) : 0;
                return (
                  <div key={band.key} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">{band.label}</span>
                      <span className="font-code text-slate-500 tabular-nums">
                        {band.count} ({share}%)
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <motion.div
                        className={`h-full rounded-full bg-gradient-to-r ${band.bar}`}
                        initial={{ width: 0 }}
                        animate={{ width: `${share}%` }}
                        transition={{ duration: 0.75, ease: [0.22, 1, 0.36, 1] }}
                      />
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>

        {/* Script-by-Script Audit Log */}
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Script-Level Evaluation Audit Log</CardTitle>
              <CardDescription className="mt-1">
                Inspect AI label predictions vs examiner confirmations and criterion evidence for any graded script.
              </CardDescription>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by student or scheme..."
                className="pl-9 h-9 text-xs"
              />
            </div>
          </CardHeader>
          <CardContent>
            {filteredAudits.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-slate-200/80">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/90 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Student Script</th>
                      <th className="px-4 py-3">Marking Scheme</th>
                      <th className="px-4 py-3">Label Agreement</th>
                      <th className="px-4 py-3">Rubric Check</th>
                      <th className="px-4 py-3">Score</th>
                      <th className="px-4 py-3 text-right">Audit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 bg-white">
                    {filteredAudits.map((item) => (
                      <tr key={item.id} className="transition-colors hover:bg-slate-50/80">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-950">{item.student}</div>
                          <div className="font-code text-[11px] text-slate-400">
                            {item.questions_detected} detected · {item.questions_graded} graded
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-700 font-medium">{item.knowledgeBase}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <PctBadge value={item.label_accuracy_pct} />
                            {item.human_remapped > 0 && (
                              <span className="text-[11px] text-amber-700 font-medium">
                                {item.human_remapped} remapped
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <PctBadge value={item.rubric_integrity_pct} />
                        </td>
                        <td className="px-4 py-3 font-code font-semibold text-slate-900 tabular-nums">
                          {item.total}/50 ({item.percentage}%)
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button variant="outline" size="sm" onClick={() => setInspectAudit(item)}>
                            <Eye className="h-3.5 w-3.5" />
                            <span>Inspect</span>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 py-12 text-center">
                <CheckCircle2 className="h-8 w-8 text-slate-300" />
                <p className="mt-2 text-sm font-semibold text-slate-700">No audited evaluations match</p>
                <p className="mt-1 text-xs text-slate-500">
                  Run an evaluation in the Studio to inspect question-level accuracy records here.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Per-Script Audit Drill-Down Dialog */}
        <Dialog open={!!inspectAudit} onOpenChange={(open) => !open && setInspectAudit(null)}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            {inspectAudit && (
              <>
                <DialogHeader>
                  <DialogTitle className="text-xl">{inspectAudit.student}</DialogTitle>
                  <DialogDescription>
                    Scheme: {inspectAudit.knowledgeBase} · Model:{' '}
                    <span className="font-code text-slate-700">{inspectAudit.model}</span> · Score:{' '}
                    <strong>
                      {inspectAudit.total}/50 ({inspectAudit.percentage}%)
                    </strong>
                  </DialogDescription>
                </DialogHeader>

                {inspectAudit.warnings?.length > 0 && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                    <div>{inspectAudit.warnings.join(' · ')}</div>
                  </div>
                )}

                <div className="mt-4 space-y-2.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Question-Level Mapping &amp; Evidence Verification
                  </div>
                  {(inspectAudit.question_checks || []).map((qc, idx) => (
                    <div
                      key={`${qc.student_label}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <Badge variant="default" className="font-code">
                          {qc.student_label}
                        </Badge>
                        <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                        <Badge variant={qc.exact_match ? 'success' : 'warning'} className="font-code">
                          {qc.final_reference_label || 'Skipped'}
                        </Badge>
                        {!qc.exact_match && qc.ai_suggested_label && (
                          <span className="text-[11px] text-slate-500">
                            (AI suggested {qc.ai_suggested_label})
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-code text-slate-600">
                          {qc.evidence_count}/{qc.criteria_count} evidence
                        </span>
                        {qc.awarded !== null && qc.awarded !== undefined && (
                          <Badge variant="outline" className="font-code">
                            {qc.awarded}/{qc.maximum}
                          </Badge>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}
