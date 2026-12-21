import React, { useState, useMemo, useEffect } from 'react';
import { ExamProgress, ExamQuestion } from '../types';
import { ArrowLeft, Trophy, Play, Search, Layers, RefreshCw, Check } from 'lucide-react';
import ConfirmResetModal from './ConfirmResetModal';

export default function ExamList({
  exams,
  loaders,
  onSelectExam,
  onGoToHub,
  completedExams,
  totalExams,
  totalCorrectExamAnswers,
  totalExamQuestions,
  examProgressRecords,
  onResetExamProgress,
}: {
  exams: { id: string; title: string; count: number; category?: string; categoryTitle?: string; topic?: string }[];
  loaders: Record<string, () => Promise<any>>;
  onSelectExam: (examId: string, questions: ExamQuestion[]) => void;
  onGoToHub: () => void;
  completedExams: number;
  totalExams: number;
  totalCorrectExamAnswers: number;
  totalExamQuestions: number;
  examProgressRecords: ExamProgress[];
  onResetExamProgress?: () => void;
}) {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showResetModal, setShowResetModal] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string>('');

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(''), 2500);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const handleConfirmReset = () => {
    setShowResetModal(false);
    if (onResetExamProgress) onResetExamProgress();
    setToastMessage('ล้างสถิติสอบเรียบร้อยแล้ว');
  };

  const handleStart = async (examId: string) => {
    try {
      const loader = loaders[examId];
      if (loader) {
        const module: any = await loader();
        const questions = module.default as ExamQuestion[];
        onSelectExam(examId, questions);
      }
    } catch (e) {
      console.error("Error loading exam:", e);
    }
  };

  const overallExamPct = totalExamQuestions > 0 ? (totalCorrectExamAnswers / totalExamQuestions) * 100 : 0;

  const getExamCategory = (exam: { title: string; category?: string }) => {
    if (exam.category) return exam.category;
    const m = exam.title.match(/^\[([^\]]+)\]\s*/);
    return m ? m[1] : null;
  };

  const categoryLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of exams) {
      const cat = getExamCategory(e);
      if (cat && e.categoryTitle && !map.has(cat)) map.set(cat, e.categoryTitle);
    }
    return map;
  }, [exams]);

  // Check if exams have categories (curriculum sections or title prefixes like [ภาค ก])
  const hasCategories = useMemo(() => {
    return exams.some(e => getExamCategory(e) !== null);
  }, [exams]);

  const categories = useMemo(() => {
    if (!hasCategories) return [];
    const counts = new Map<string, number>();
    for (const e of exams) {
      const cat = getExamCategory(e);
      if (cat) counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    return [
      { id: 'all', label: 'ทั้งหมด', count: exams.length },
      ...Array.from(counts.entries()).map(([label, count]) => ({ id: label, label, count })),
    ];
  }, [exams, hasCategories]);

  const filteredExams = useMemo(() => {
    return exams.filter(exam => {
      // Category filter
      if (hasCategories && selectedCategory !== 'all') {
        if (getExamCategory(exam) !== selectedCategory) return false;
      }
      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        return exam.title.toLowerCase().includes(q);
      }
      return true;
    });
  }, [exams, hasCategories, selectedCategory, searchQuery]);

  // Keep curriculum order (5.1 -> 5.5) and sub-topic order within each section
  const groupedExams = useMemo(() => {
    const groups: { key: string; label: string | null; items: typeof filteredExams }[] = [];
    if (!hasCategories) {
      if (filteredExams.length > 0) groups.push({ key: '__all', label: null, items: filteredExams });
      return groups;
    }
    const byCat = new Map<string, { key: string; label: string | null; items: typeof filteredExams }>();
    for (const exam of filteredExams) {
      const cat = getExamCategory(exam) || 'อื่น ๆ';
      let group = byCat.get(cat);
      if (!group) {
        group = { key: cat, label: categoryLabels.get(cat) || cat, items: [] };
        byCat.set(cat, group);
        groups.push(group);
      }
      group.items.push(exam);
    }
    return groups;
  }, [filteredExams, hasCategories, categoryLabels]);

  const groupItemsByTopic = (items: typeof filteredExams) => {
    const groups: { key: string; topic: string | null; items: typeof filteredExams }[] = [];
    const byTopic = new Map<string, { key: string; topic: string | null; items: typeof filteredExams }>();
    for (const exam of items) {
      const topic = exam.topic || '';
      let group = byTopic.get(topic);
      if (!group) {
        group = { key: topic || '__notopic', topic: topic || null, items: [] };
        byTopic.set(topic, group);
        groups.push(group);
      }
      group.items.push(exam);
    }
    return groups;
  };

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 pb-24 font-sans select-none animate-[fadeIn_300ms_ease]">
      {/* Back to Hub Button */}
      <div className="mb-4 flex justify-start">
        <button
          onClick={onGoToHub}
          className="flex items-center gap-1.5 text-[13px] font-bold text-[#ff8c30]/90 bg-[#0c1f38] border border-[#8c3e08]/30 px-3.5 py-1.5 rounded-lg active:scale-95 transition-all cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>กลับหน้าแรก</span>
        </button>
      </div>

      {/* Upper Statistics HUD Card for Exams */}
      <div className="w-full bg-[#0c1f38] border border-indigo-500/30 rounded-2xl p-4.5 mb-6 shadow-[0_4px_24px_rgba(0,0,0,0.4)] flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-[#ff8c30]" />
            <span className="text-[14px] font-bold text-white/95">โหมดทำข้อสอบ (Exam Mode)</span>
          </div>
          <span className="text-[10px] bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
            ALL SETS
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 mt-1">
          <div className="bg-[#061422]/70 rounded-xl p-2.5 border border-indigo-500/15 text-center">
            <div className="text-[18px] font-extrabold text-[#ff8c30] font-mono leading-none mb-1">
              {completedExams} / {totalExams}
            </div>
            <div className="text-[9px] text-[#ff8c30]/60 font-medium">ชุดที่สอบแล้ว</div>
          </div>
          <div className="bg-[#061422]/70 rounded-xl p-2.5 border border-indigo-500/15 text-center">
            <div className="text-[18px] font-extrabold text-[#4ade80] font-mono leading-none mb-1">
              {totalCorrectExamAnswers}
            </div>
            <div className="text-[9px] text-[#4ade80]/60 font-medium">ตอบถูกทั้งหมด</div>
          </div>
          <div className="bg-[#061422]/70 rounded-xl p-2.5 border border-indigo-500/15 text-center">
            <div className="text-[18px] font-extrabold text-white/30 font-mono leading-none mb-1">
              {totalExamQuestions}
            </div>
            <div className="text-[9px] text-white/30 font-medium">ข้อสอบทั้งหมด</div>
          </div>
        </div>

        {/* Global Progress Bar */}
        <div className="w-full mt-2">
          <div className="flex justify-between text-[10px] text-white/40 mb-1 font-semibold">
            <span>ภาพรวมความถูกต้องรวม</span>
            <span className="text-indigo-400 font-bold">
              {Math.round(overallExamPct)}%
            </span>
          </div>
          <div className="h-2 w-full bg-[#061422] rounded-full overflow-hidden border border-white/5">
            <div 
              className="h-full bg-gradient-to-r from-indigo-600 to-[#4ade80] rounded-full transition-all duration-300" 
              style={{ width: `${overallExamPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col gap-3 mb-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-indigo-400" />
            <h2 className="text-base sm:text-lg font-bold text-white/90">
              รายการชุดข้อสอบ ({filteredExams.length} / {exams.length} ชุด)
            </h2>
          </div>

          {/* Actions & Search */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            {onResetExamProgress && (examProgressRecords.length > 0 || completedExams > 0) && (
              <button
                onClick={() => setShowResetModal(true)}
                className="flex items-center gap-1.5 text-[11px] font-bold text-white/50 hover:text-red-400 bg-white/5 hover:bg-red-500/10 border border-white/10 hover:border-red-500/30 transition-all cursor-pointer px-3 py-1.5 rounded-xl shrink-0 active:scale-95"
                title="ล้างสถิติการสอบ"
              >
                <RefreshCw className="h-3 w-3" />
                <span>ล้างสถิติสอบ</span>
              </button>
            )}

            {/* Search Box */}
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/40" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชุดข้อสอบ..."
                className="w-full bg-[#0c1f38] border border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-white/40 focus:outline-none focus:border-indigo-500/50"
              />
            </div>
          </div>
        </div>

        {/* Category Tabs (if available) */}
        {hasCategories && categories.length > 1 && (
          <div className="flex flex-wrap gap-1.5 p-1 bg-[#0c1f38]/80 border border-white/5 rounded-xl">
            {categories.map((cat) => {
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                    active
                      ? 'bg-gradient-to-r from-indigo-600 to-indigo-500 text-white shadow-[0_2px_8px_rgba(99,102,241,0.25)]'
                      : 'text-white/50 hover:text-white/80 hover:bg-white/5'
                  }`}
                >
                  <span>{cat.label}</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                    active ? 'bg-white/20 text-white' : 'bg-white/5 text-white/40'
                  }`}>
                    {cat.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {filteredExams.length === 0 ? (
        <div className="text-center py-12 bg-[#0c1f38]/40 border border-white/5 rounded-2xl text-white/40 text-sm">
          ไม่พบชุดข้อสอบที่ตรงกับการค้นหา
        </div>
      ) : (
        <div className="flex flex-col">
          {groupedExams.map((group) => (
            <div key={group.key} className={group.label ? 'mb-7' : ''}>
              {group.label && (
                <div className="flex items-center gap-2 mb-3 mt-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-indigo-400 shrink-0" />
                  <h3 className="text-sm font-extrabold text-indigo-300 leading-snug">{group.label}</h3>
                  <span className="text-[10px] font-bold text-white/40 bg-white/5 border border-white/10 px-2 py-0.5 rounded-full shrink-0">
                    {group.items.length} ชุด
                  </span>
                </div>
              )}

              {groupItemsByTopic(group.items).map((topicGroup) => (
                <div key={topicGroup.key} className={topicGroup.topic ? 'mb-4' : ''}>
                  {topicGroup.topic && (
                    <div className="flex items-start gap-1.5 mb-2 pl-2">
                      <span className="text-[10px] text-indigo-400/80 mt-0.5">▸</span>
                      <span className="text-[12px] font-bold text-white/60 leading-snug">{topicGroup.topic}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-4">
                    {topicGroup.items.map((exam) => {
                      const progress = examProgressRecords.find((r) => r.examId === exam.id);
                      const scorePct = progress ? Math.round((progress.score / progress.totalQuestions) * 100) : null;

                      return (
                        <div
                          key={exam.id}
                          className="bg-[#0c1f38] border border-white/5 hover:border-indigo-500/30 rounded-2xl p-5 shadow-[0_2px_12px_rgba(0,0,0,0.2)] hover:bg-[#12243e] transition-all flex flex-col group"
                        >
                          <h3 className="text-base font-bold text-white/95 group-hover:text-indigo-400 transition-colors flex-1">{exam.title}</h3>

                          {scorePct !== null && (
                            <div className="mt-2.5 self-start">
                              <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-lg">
                                คะแนนล่าสุด: {progress?.score} / {progress?.totalQuestions} ({scorePct}%)
                              </span>
                            </div>
                          )}

                          <div className="flex items-center justify-between mt-4.5 pt-3 border-t border-white/5">
                            <span className="text-xs text-white/40 font-semibold">{exam.count} คำถาม</span>
                            <button
                              onClick={() => handleStart(exam.id)}
                              className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:brightness-105 active:scale-95 text-white text-[12px] font-bold rounded-xl flex items-center gap-1.5 transition-all cursor-pointer shadow-[0_2px_8px_rgba(99,102,241,0.2)]"
                            >
                              <Play className="h-3.5 w-3.5 fill-white" />
                              <span>เริ่มทำข้อสอบ</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Reset Confirmation Modal */}
      <ConfirmResetModal
        isOpen={showResetModal}
        title="ยืนยันการล้างสถิติสอบ"
        description="คุณต้องการล้างคะแนนและประวัติการสอบทั้งหมดของตำแหน่งนี้ใช่หรือไม่?"
        confirmText="ยืนยันล้างสถิติสอบ"
        onConfirm={handleConfirmReset}
        onCancel={() => setShowResetModal(false)}
      />

      {/* Success Toast */}
      {toastMessage && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[110] bg-[#0c1f38] border border-green-500/50 shadow-[0_4px_20px_rgba(0,0,0,0.7)] px-4 py-2.5 rounded-xl flex items-center gap-2 text-xs font-bold text-green-400 animate-[fadeIn_150ms_ease-out]">
          <Check className="h-4 w-4 text-green-400" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
