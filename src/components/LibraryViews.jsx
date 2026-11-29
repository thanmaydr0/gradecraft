import React from 'react';
import { motion } from 'framer-motion';
import {
  ArrowDownToLine,
  Award,
  BarChart3,
  BookOpen,
  Check,
  Eye,
  History,
  Plus,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { staggerContainer, staggerItem } from '@/components/MotionPrimitives';

export function HistoryView({
  history,
  historyStats,
  historySearch,
  setHistorySearch,
  historyFilter,
  setHistoryFilter,
  filteredHistory,
  basesCount,
  onStartNew,
  onViewResult,
  onDownloadPdf,
}) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-950">
            Grading{' '}
            <span className="font-editorial italic font-normal text-indigo-600 text-[36px]">
              History
            </span>{' '}
            &amp; Archive
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Browse past evaluations, inspect criterion feedback, and export PDF reports.
          </p>
        </div>
        <Button variant="indigo" size="sm" onClick={onStartNew}>
          <Plus className="h-3.5 w-3.5" />
          <span>Grade New Paper</span>
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Total Evaluated</span>
              <History className="h-4 w-4 text-indigo-600" />
            </div>
            <div className="mt-1.5 text-2xl font-extrabold text-slate-950 tabular-nums">
              {historyStats.total}
            </div>
            <div className="text-[11px] text-slate-500">Booklets persisted</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Mean Score</span>
              <BarChart3 className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-1.5 text-2xl font-extrabold text-emerald-600 tabular-nums">
              {historyStats.avg} / 50
            </div>
            <div className="text-[11px] text-slate-500">Across workspace</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Top Score</span>
              <Award className="h-4 w-4 text-violet-600" />
            </div>
            <div className="mt-1.5 text-2xl font-extrabold text-violet-600 tabular-nums">
              {historyStats.highest} / 50
            </div>
            <div className="text-[11px] text-slate-500">Highest mark recorded</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Marking Schemes</span>
              <BookOpen className="h-4 w-4 text-slate-600" />
            </div>
            <div className="mt-1.5 text-2xl font-extrabold text-slate-950 tabular-nums">
              {basesCount}
            </div>
            <div className="text-[11px] text-slate-500">Active reference keys</div>
          </CardContent>
        </Card>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder="Search by student name or scheme..."
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            className="pl-9 h-9 text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'all', label: `All (${history.length})` },
            { id: 'distinction', label: '>= 75%' },
            { id: 'first_class', label: '60% – 74%' },
            { id: 'pass', label: '< 60%' },
          ].map((f) => (
            <Button
              key={f.id}
              variant={historyFilter === f.id ? 'default' : 'outline'}
              size="sm"
              onClick={() => setHistoryFilter(f.id)}
            >
              {f.label}
            </Button>
          ))}
        </div>
      </div>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          {filteredHistory.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-5 py-3.5">Student Booklet</th>
                    <th className="px-5 py-3.5">Marking Scheme</th>
                    <th className="px-5 py-3.5">Score (/50)</th>
                    <th className="px-5 py-3.5">Best Five</th>
                    <th className="px-5 py-3.5">Date Graded</th>
                    <th className="px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70">
                  {filteredHistory.map((item) => {
                    const pct = item.summary?.percentage ?? 0;
                    const badgeVariant = pct >= 75 ? 'success' : pct >= 60 ? 'indigo' : 'warning';
                    const bestFive =
                      item.summary?.best_five ||
                      item.summary?.counted_questions?.join(', ') ||
                      'N/A';
                    return (
                      <tr key={item.id} className="transition-colors hover:bg-slate-50/70">
                        <td className="px-5 py-3.5">
                          <div className="font-bold text-slate-950">{item.student}</div>
                          <div className="font-code text-[11px] text-slate-400">
                            ID: {item.id.slice(0, 8)}
                          </div>
                        </td>
                        <td className="px-5 py-3.5">
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                            <BookOpen className="h-3.5 w-3.5 text-indigo-600" />
                            {item.knowledgeBase || 'Standard'}
                          </span>
                        </td>
                        <td className="px-5 py-3.5">
                          <Badge variant={badgeVariant} className="font-code">
                            {item.summary?.total ?? 0} ({pct}%)
                          </Badge>
                        </td>
                        <td className="px-5 py-3.5 font-code text-[11px] text-slate-600">
                          {bestFive}
                        </td>
                        <td className="px-5 py-3.5 text-slate-500">
                          {item.created_at ? new Date(item.created_at).toLocaleDateString() : 'Recent'}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button variant="outline" size="sm" onClick={() => onViewResult(item)}>
                              <Eye className="h-3.5 w-3.5" />
                              <span>View</span>
                            </Button>
                            <Button
                              variant="outline"
                              size="icon"
                              onClick={() => onDownloadPdf(item.id, item.student)}
                              title="Download PDF"
                            >
                              <ArrowDownToLine className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <History className="h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-semibold text-slate-700">No evaluation records found</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Try adjusting your filters or evaluate a student booklet in the Studio.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function SchemesView({ bases, onOpenAddKb, onUseScheme }) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-950">
            Marking Scheme{' '}
            <span className="font-editorial italic font-normal text-indigo-600 text-[36px]">
              Library
            </span>
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage official answer keys, rubric splits, and model solutions in your workspace.
          </p>
        </div>
        <Button variant="indigo" size="sm" onClick={onOpenAddKb}>
          <Plus className="h-3.5 w-3.5" />
          <span>Add New Scheme</span>
        </Button>
      </div>

      {bases.length > 0 ? (
        <motion.div
          variants={staggerContainer}
          initial="hidden"
          animate="show"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {bases.map((b) => (
            <motion.div key={b.id} variants={staggerItem}>
              <Card className="h-full flex flex-col justify-between hover:border-indigo-200 hover:shadow-md">
                <CardHeader>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100">
                      <BookOpen className="h-5 w-5" />
                    </div>
                    <Badge variant="success">
                      <Check className="h-3 w-3" /> Active
                    </Badge>
                  </div>
                  <CardTitle className="mt-3 text-base">{b.name}</CardTitle>
                  <p className="text-xs text-slate-500">
                    {b.pages ? `${b.pages} Pages extracted` : 'Document stored'}
                  </p>
                </CardHeader>
                <CardContent className="pt-0 flex items-center justify-between border-t border-slate-100 pt-4 mt-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                    Supabase Storage
                  </span>
                  <Button variant="outline" size="sm" onClick={() => onUseScheme(b.id)}>
                    Use Scheme
                  </Button>
                </CardContent>
              </Card>
            </motion.div>
          ))}
        </motion.div>
      ) : (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100">
              <BookOpen className="h-6 w-6" />
            </div>
            <p className="mt-3 text-sm font-bold text-slate-900">No Marking Schemes Added Yet</p>
            <p className="mt-1 max-w-sm text-xs text-slate-500">
              Upload your official solution key PDF or rubric file to begin parallel OCR and automated grading.
            </p>
            <Button variant="indigo" size="sm" className="mt-4" onClick={onOpenAddKb}>
              <Plus className="h-3.5 w-3.5" />
              <span>Upload Marking Scheme</span>
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
