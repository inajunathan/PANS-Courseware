'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Search,
  X,
  BookOpen,
  FileText,
  Video,
  ArrowRight,
  Sparkles,
  CornerDownLeft,
  ChevronRight
} from 'lucide-react';
import { searchCourseware, SearchResponse, SearchRecordType } from '@/lib/searchService';

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialQuery?: string;
}

export default function SearchModal({
  isOpen,
  onClose,
  initialQuery = '',
}: SearchModalProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState(initialQuery);
  const [selectedType, setSelectedType] = useState<SearchRecordType | 'all'>('all');
  const [selectedLevel, setSelectedLevel] = useState<string>('all');
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Lock background scroll & autofocus input when modal opens
  useEffect(() => {
    if (!isOpen) return;

    document.body.style.overflow = 'hidden';
    setQuery(initialQuery);
    setSelectedIndex(0);

    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 50);

    return () => {
      document.body.style.overflow = '';
      clearTimeout(focusTimer);
    };
  }, [isOpen, initialQuery]);

  // Execute instant search
  useEffect(() => {
    if (!isOpen) return;

    let isCurrent = true;
    setIsLoading(true);

    const timer = setTimeout(async () => {
      try {
        const res = await searchCourseware(query, {
          type: selectedType !== 'all' ? selectedType : undefined,
          level: selectedLevel !== 'all' ? selectedLevel : undefined,
        });

        if (isCurrent) {
          setResults(res);
          setSelectedIndex(0);
        }
      } catch (err) {
        console.error('Instant search failed:', err);
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    }, 40);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [isOpen, query, selectedType, selectedLevel]);

  // Handle keyboard navigation inside the modal
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      const hits = results?.hits || [];
      if (hits.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % hits.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + hits.length) % hits.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const selected = hits[selectedIndex];
        if (selected) {
          onClose();
          router.push(selected.url);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, results, selectedIndex, onClose, router]);

  if (!isOpen) return null;

  const hits = results?.hits || [];
  const facets = results?.facets || { all: 0, courses: 0, pdfs: 0, pastQuestions: 0, tutorials: 0 };

  const quickSuggestions = [
    { label: 'PCH 401', query: 'PCH 401' },
    { label: 'PCO 401', query: 'PCO 401' },
    { label: '2024 Past Papers', query: '2024' },
    { label: 'Pharmacokinetics', query: 'Pharmacokinetics' },
  ];

  const categoryTabs: {
    id: SearchRecordType | 'all';
    label: string;
    mobileLabel: string;
    count: number;
  }[] = [
    { id: 'all', label: 'All', mobileLabel: 'All', count: facets.all },
    { id: 'course', label: 'Courses', mobileLabel: 'Courses', count: facets.courses },
    { id: 'pdf', label: 'PDFs & Slides', mobileLabel: 'PDFs', count: facets.pdfs },
    { id: 'past_question', label: 'Past Questions', mobileLabel: 'Past Papers', count: facets.pastQuestions },
    { id: 'tutorial', label: 'Tutorials', mobileLabel: 'Tutorials', count: facets.tutorials },
  ];

  const levels = ['all', '100', '200', '300', '400', '500', '600'];

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'course':
        return <BookOpen className="w-4 h-4 text-[#7C3AED]" />;
      case 'pdf':
        return <FileText className="w-4 h-4 text-emerald-600" />;
      case 'past_question':
        return <FileText className="w-4 h-4 text-[#126F9A]" />;
      case 'tutorial':
        return <Video className="w-4 h-4 text-amber-600" />;
      default:
        return <Sparkles className="w-4 h-4 text-purple-600" />;
    }
  };

  const getBadgeStyle = (color: string) => {
    switch (color) {
      case 'purple':
        return 'bg-[#F3E8FF] text-[#6B21A8] border-[#E9D5FF]';
      case 'emerald':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'blue':
        return 'bg-sky-50 text-sky-700 border-sky-200';
      case 'amber':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-10 sm:pt-20 px-5 sm:px-8 bg-[#03152D]/65 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-3xl bg-white rounded-3xl sm:rounded-2xl shadow-2xl border border-slate-200/90 overflow-hidden flex flex-col max-h-[82vh] sm:max-h-[85vh] animate-in zoom-in-95 duration-150">

        {/* Clean Search Input Header */}
        <div className="relative flex items-center gap-3 px-5 sm:px-6 py-4 border-b border-slate-100 bg-white">
          <Search className="w-5 h-5 text-[#7C3AED] sm:text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search courses, PDFs, past papers..."
            className="w-full text-base sm:text-lg text-[#0F172A] placeholder:text-slate-400 bg-transparent focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="px-2 py-1 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1 rounded-full sm:rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 transition-colors shrink-0"
          >
            <X className="w-4 h-4 sm:hidden" />
            <span className="hidden sm:inline text-xs font-semibold">Esc</span>
          </button>
        </div>

        {/* Simplified Single-Row Filter Strip */}
        <div className="px-5 sm:px-6 py-2.5 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between gap-3">
          {/* Category Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            {categoryTabs.map((tab) => {
              const isActive = selectedType === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSelectedType(tab.id)}
                  className={`px-3 py-1.5 rounded-full sm:rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                    isActive
                      ? 'bg-[#7C3AED] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-[#6B21A8] hover:bg-white'
                  }`}
                >
                  <span className="sm:hidden">{tab.mobileLabel}</span>
                  <span className="hidden sm:inline">
                    {tab.label} ({tab.count})
                  </span>
                </button>
              );
            })}
          </div>

          {/* Desktop Level Switcher (hidden on mobile to keep UI uncluttered) */}
          <div className="hidden sm:flex items-center gap-1 shrink-0">
            {levels.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setSelectedLevel(lvl)}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-all ${
                  selectedLevel === lvl
                    ? 'bg-[#03152D] text-white'
                    : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/60'
                }`}
              >
                {lvl === 'all' ? 'All' : `${lvl}L`}
              </button>
            ))}
          </div>
        </div>

        {/* Results / Quick Suggestions Body */}
        <div className="flex-1 overflow-y-auto px-3 sm:px-3 py-2 sm:py-3">
          {/* Minimal Quick Searches when input is empty */}
          {!query && (
            <div className="px-2 pt-1.5 pb-3 mb-1 border-b border-slate-100">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Quick searches
              </p>
              <div className="flex flex-wrap gap-2">
                {quickSuggestions.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => setQuery(item.query)}
                    className="px-3 py-1.5 rounded-full bg-[#FAF5FF] hover:bg-[#F3E8FF] border border-[#E9D5FF] text-xs font-medium text-[#6B21A8] transition-colors"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {isLoading && hits.length === 0 ? (
            <div className="text-center py-12 px-4 text-xs text-slate-400">
              Searching...
            </div>
          ) : hits.length === 0 ? (
            <div className="text-center py-12 px-4">
              <div className="w-11 h-11 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto text-slate-400 mb-3">
                <Search className="w-5 h-5" />
              </div>
              <h3 className="font-semibold text-slate-800 text-sm">
                No results for &ldquo;{query}&rdquo;
              </h3>
              <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                Try a course code like PCH 401 or a topic like Pharmacokinetics.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100/80 sm:divide-y-0 sm:space-y-0.5">
              {hits.map((hit, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <Link
                    key={hit.objectID}
                    href={hit.url}
                    onClick={onClose}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    className={`flex items-center sm:items-start gap-3 sm:gap-4 px-2.5 sm:px-3.5 py-3.5 rounded-xl transition-all duration-150 group active:bg-slate-50 ${
                      isSelected ? 'sm:bg-[#F3E8FF]/70 sm:shadow-2xs' : 'sm:hover:bg-slate-50'
                    }`}
                  >
                    <div
                      className={`p-2.5 rounded-xl border shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-[#f8f9ff] border-slate-200 sm:bg-white sm:border-[#C084FC] sm:shadow-2xs'
                          : 'bg-[#f8f9ff] border-slate-200'
                      }`}
                    >
                      {getTypeIcon(hit.type)}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-semibold text-sm sm:text-base leading-snug truncate transition-colors ${
                            isSelected ? 'text-[#0F172A] sm:text-[#6B21A8]' : 'text-[#0F172A]'
                          }`}
                        >
                          {hit.title}
                        </span>
                        <span
                          className={`hidden sm:inline-flex text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${getBadgeStyle(
                            hit.badgeColor
                          )}`}
                        >
                          {hit.badge}
                        </span>
                      </div>

                      <p className="text-xs text-slate-500 sm:text-slate-600 truncate mt-0.5 sm:font-medium">
                        {hit.subtitle}
                      </p>

                      <p className="hidden sm:block text-xs text-slate-500 line-clamp-2 leading-relaxed mt-1">
                        {hit.description}
                      </p>
                    </div>

                    <div className="self-center pl-1 shrink-0">
                      <ChevronRight className="w-4 h-4 text-slate-300 sm:hidden" />
                      <div className="hidden sm:block">
                        {isSelected ? (
                          <div className="flex items-center gap-1 px-2 py-1 rounded bg-[#7C3AED] text-white text-[11px] font-medium shadow-xs">
                            <span>Open</span>
                            <CornerDownLeft className="w-3 h-3" />
                          </div>
                        ) : (
                          <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-slate-500 transition-colors" />
                        )}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Desktop Footer Bar (hidden on mobile for a cleaner view) */}
        <div className="hidden sm:flex px-6 py-3 bg-[#f8f9ff] border-t border-slate-200 items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span>{hits.length} result{hits.length !== 1 ? 's' : ''}</span>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-slate-400 font-medium">
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">↑</kbd>
              <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">↓</kbd>
              <span>navigate</span>
            </span>
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">↵</kbd>
              <span>select</span>
            </span>
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">esc</kbd>
              <span>close</span>
            </span>
          </div>
        </div>

      </div>
    </div>
  );
}
