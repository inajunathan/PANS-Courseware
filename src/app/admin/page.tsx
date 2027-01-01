'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import { coursesData } from '@/data/coursesData';
import {
  UploadCloud,
  FileText,
  BookOpen,
  Video,
  Lock,
  LogOut,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
  ExternalLink,
  Eye,
  EyeOff,
  Database,
  FolderGit2,
  X,
  RefreshCw,
  ArrowUp,
  ArrowDown,
  Images,
  Plus,
} from 'lucide-react';
import {
  isImageFile,
  isPdfFile,
  mergeFilesToPdf,
} from '@/lib/mergeFilesToPdf';

type UploadTab = 'slide' | 'past_question' | 'course' | 'tutorial';

interface SessionState {
  checked: boolean;
  authenticated: boolean;
  passwordConfigured: boolean;
  supabaseConfigured: boolean;
  githubConfigured: boolean;
}

interface UploadSuccessInfo {
  message: string;
  previewUrl?: string;
  courseUrl?: string;
  downloadUrl?: string;
}

const FALLBACK_DEPARTMENTS = [
  'Department of Pharmaceutical Chemistry',
  'Department of Pharmacology & Toxicology',
  'Department of Pharmaceutics & Pharmaceutical Technology',
  'Department of Pharmaceutics',
  'Department of Pharmacognosy',
  'Department of Clinical Pharmacy',
  'Pharmaceutical Microbiology and Biotechnology',
  'Department of Social & Administrative Pharmacy',
  'Department of Chemistry',
  'Department of Mathematics',
  'Department of Biological Sciences',
  'Department of Physics',
  'Faculty of Pharmacy',
];

const LEVELS = ['100', '200', '300', '400', '500', '600'];
const SEMESTERS = ['First', 'Second'];
const EXAM_TYPES = [
  'First Semester Examination',
  'Second Semester Examination',
  'Compiled Past Questions',
  'Continuous Assessment Test',
  'Professional Board Mock',
];

function extractLevelFromCode(code: string): string {
  const match = (code || '').match(/([1-6])\d{2}/);
  return match ? `${match[1]}00` : '400';
}

function inferDepartmentFromCode(code: string): string {
  const prefix = (code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  switch (prefix) {
    case 'PCH':
      return 'Department of Pharmaceutical Chemistry';
    case 'PCO':
    case 'PHA':
      return 'Department of Pharmacology & Toxicology';
    case 'PCT':
      return 'Department of Pharmaceutics & Pharmaceutical Technology';
    case 'PCG':
      return 'Department of Pharmacognosy';
    case 'PCP':
    case 'PCL':
      return 'Department of Clinical Pharmacy';
    case 'PMB':
      return 'Pharmaceutical Microbiology and Biotechnology';
    case 'SAP':
    case 'PSA':
      return 'Department of Social & Administrative Pharmacy';
    case 'CHM':
      return 'Department of Chemistry';
    case 'MTH':
      return 'Department of Mathematics';
    case 'BIO':
      return 'Department of Biological Sciences';
    case 'PHY':
      return 'Department of Physics';
    default:
      return 'Faculty of Pharmacy';
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Uploads a PDF to our server-side GitHub Releases endpoint (`/api/admin/upload-pdf`)
 * with real-time progress reporting via XMLHttpRequest.
 */
async function uploadPdfToGitHubReleases(params: {
  file: File;
  category: 'slides' | 'past-questions' | 'courses';
  courseCode: string;
  title: string;
  onProgress: (percent: number) => void;
}): Promise<{ browserDownloadUrl: string; assetName: string; fileSize: string }> {
  const { file, category, courseCode, title, onProgress } = params;
  const formData = new FormData();
  formData.append('file', file);
  formData.append('category', category);
  formData.append('courseCode', courseCode);
  formData.append('title', title);

  return await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/admin/upload-pdf', true);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        const pct = Math.min(85, Math.round((evt.loaded / evt.total) * 85));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && json.browserDownloadUrl) {
          onProgress(95);
          resolve({
            browserDownloadUrl: json.browserDownloadUrl,
            assetName: json.assetName,
            fileSize: json.fileSize || formatFileSize(file.size),
          });
        } else {
          reject(
            new Error(
              json.error || `GitHub Release upload failed (HTTP ${xhr.status}).`
            )
          );
        }
      } catch {
        reject(new Error(`Unexpected server response (HTTP ${xhr.status}).`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading PDF to GitHub Releases.'));
    };

    xhr.send(formData);
  });
}

export default function AdminDashboardPage() {
  const [session, setSession] = useState<SessionState>({
    checked: false,
    authenticated: false,
    passwordConfigured: true,
    supabaseConfigured: false,
    githubConfigured: false,
  });

  // Login form state
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<UploadTab>('slide');
  const [dbCourses, setDbCourses] = useState<any[]>([]);
  const [dbSlides, setDbSlides] = useState<any[]>([]);
  const [dbPastQuestions, setDbPastQuestions] = useState<any[]>([]);
  const [dbTutorials, setDbTutorials] = useState<any[]>([]);
  const [dbDepartments, setDbDepartments] = useState<string[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(false);

  // Shared course picker / custom mode
  const [useCustomCourse, setUseCustomCourse] = useState(false);
  const [selectedCourseCode, setSelectedCourseCode] = useState('PCH 401');
  const [customCourseCode, setCustomCourseCode] = useState('');
  const [courseTitle, setCourseTitle] = useState('Pharmaceutical Chemistry: SAR & Drug Design');
  const [level, setLevel] = useState('400');
  const [semester, setSemester] = useState('First');
  const [department, setDepartment] = useState('Department of Pharmaceutical Chemistry');

  // Slide fields
  const [slideUploadMode, setSlideUploadMode] = useState<'single' | 'bulk'>('single');
  const [slideTitle, setSlideTitle] = useState('');
  const [slideBatchTitles, setSlideBatchTitles] = useState<string[]>([]);

  // Academic session (shared by slides & past questions)
  const [academicYear, setAcademicYear] = useState('2025/2026');
  const [examType, setExamType] = useState(EXAM_TYPES[0]);
  const [hasVerifiedSolutions, setHasVerifiedSolutions] = useState(true);
  // Optional compiled-PDF mode for Past Questions (skip specific course details)
  const [skipPqCourseDetails, setSkipPqCourseDetails] = useState(false);
  const [pqPaperTitle, setPqPaperTitle] = useState('');
  const [pqCompiledLevel, setPqCompiledLevel] = useState('');
  const [pqCompiledSemester, setPqCompiledSemester] = useState('All');
  const [pqCompiledDepartment, setPqCompiledDepartment] = useState('');

  // Course description field
  const [courseDescription, setCourseDescription] = useState('');

  // Tutorial fields (Unlisted/Public YouTube URLs — no video uploads)
  const [tutorialTitle, setTutorialTitle] = useState('');
  const [tutorialType, setTutorialType] = useState<'video' | 'text'>('video');
  const [videoUrl, setVideoUrl] = useState('');
  const [writtenContent, setWrittenContent] = useState('');
  const [tutorName, setTutorName] = useState('');
  const [duration, setDuration] = useState('30:00');

  // Drag-and-drop PDF / multi-image state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [filePreviews, setFilePreviews] = useState<(string | null)[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  // Maintain object URL previews for image thumbnails and revoke cleanly
  useEffect(() => {
    const urls = selectedFiles.map((f) =>
      isImageFile(f) ? URL.createObjectURL(f) : null
    );
    setFilePreviews(urls);
    return () => {
      urls.forEach((u) => {
        if (u) URL.revokeObjectURL(u);
      });
    };
  }, [selectedFiles]);

  // Upload feedback state
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStepText, setUploadStepText] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploadSuccess, setUploadSuccess] = useState<UploadSuccessInfo | null>(null);

  // Dynamic department list: live Supabase departments first, merged with fallbacks (no duplicates)
  const departmentOptions = useMemo(() => {
    const map = new Map<string, string>();
    // Prefer exact department names straight from Supabase first
    for (const d of dbDepartments) {
      const clean = d.trim();
      if (clean && !map.has(clean.toLowerCase())) {
        map.set(clean.toLowerCase(), clean);
      }
    }
    for (const c of dbCourses) {
      const clean = String(c.department || '').trim();
      if (clean && !map.has(clean.toLowerCase())) {
        map.set(clean.toLowerCase(), clean);
      }
    }
    // If Supabase returned live departments, use them as the primary list; add fallbacks only if none loaded yet
    if (map.size === 0) {
      for (const d of FALLBACK_DEPARTMENTS) {
        map.set(d.toLowerCase(), d);
      }
    }
    // Always ensure the currently selected department is present so the dropdown never looks blank
    if (department.trim() && !map.has(department.trim().toLowerCase())) {
      map.set(department.trim().toLowerCase(), department.trim());
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [dbDepartments, dbCourses, department]);

  const courseOptions = useMemo(() => {
    const map = new Map<
      string,
      { code: string; title: string; level: string; semester: string; department: string }
    >();

    for (const c of coursesData) {
      map.set(c.code.toUpperCase().replace(/\s+/g, ''), {
        code: c.code,
        title: c.title,
        level: c.level,
        semester: c.semester,
        department: c.department,
      });
    }

    for (const c of dbCourses) {
      const code = String(c.course_code || '').trim();
      if (!code) continue;
      map.set(code.toUpperCase().replace(/\s+/g, ''), {
        code,
        title: c.course_title || code,
        level: c.level || extractLevelFromCode(code),
        semester: c.semester || 'First',
        department: c.department || inferDepartmentFromCode(code),
      });
    }

    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [dbCourses]);

  useEffect(() => {
    async function checkSession() {
      try {
        const res = await fetch('/api/admin/session');
        const json = await res.json();
        setSession({
          checked: true,
          authenticated: Boolean(json.authenticated),
          passwordConfigured: Boolean(json.passwordConfigured),
          supabaseConfigured: Boolean(json.supabaseConfigured),
          githubConfigured: Boolean(json.githubConfigured),
        });
      } catch {
        setSession((prev) => ({ ...prev, checked: true }));
      }
    }
    checkSession();
  }, []);

  const loadRecords = async () => {
    setLoadingRecords(true);
    try {
      const res = await fetch('/api/admin/records');
      if (res.ok) {
        const json = await res.json();
        const loadedCourses = json.courses || [];
        const loadedDepts: string[] = json.departments || [];
        setDbCourses(loadedCourses);
        setDbSlides(json.slides || []);
        setDbPastQuestions(json.pastQuestions || []);
        setDbTutorials(json.tutorials || []);
        setDbDepartments(loadedDepts);

        // Keep selected course's department synced with live Supabase value
        const match = loadedCourses.find(
          (c: any) =>
            String(c.course_code || '').toUpperCase().replace(/\s+/g, '') ===
            selectedCourseCode.toUpperCase().replace(/\s+/g, '')
        );
        if (match?.department) {
          setDepartment(String(match.department).trim());
        } else if (loadedDepts.length > 0 && !loadedDepts.includes(department)) {
          setDepartment(loadedDepts[0]);
        }
      }
    } catch {
      // ignore
    } finally {
      setLoadingRecords(false);
    }
  };

  useEffect(() => {
    if (session.authenticated) {
      loadRecords();
    }
  }, [session.authenticated]);

  const handleSelectCourse = (code: string) => {
    setSelectedCourseCode(code);
    const found = courseOptions.find((c) => c.code === code);
    if (found) {
      setCourseTitle(found.title);
      setLevel(found.level);
      setSemester(found.semester);
      setDepartment(found.department);
    }
  };

  const handleCustomCodeChange = (val: string) => {
    setCustomCourseCode(val);
    if (val.trim().length >= 3) {
      setLevel(extractLevelFromCode(val));
      setDepartment(inferDepartmentFromCode(val));
    }
  };

  const cleanTitleFromFilename = (filename: string) =>
    filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || filename;

  const switchSlideMode = (mode: 'single' | 'bulk') => {
    setSlideUploadMode(mode);
    setUploadError('');
    setUploadSuccess(null);
    if (mode === 'single') {
      if (selectedFiles.length > 0) {
        const firstFile = selectedFiles[0];
        const firstTitle = slideBatchTitles[0] || slideTitle || cleanTitleFromFilename(firstFile.name);
        setSelectedFiles([firstFile]);
        setSlideBatchTitles([firstTitle]);
        if (!slideTitle.trim()) setSlideTitle(firstTitle);
      }
    } else {
      if (selectedFiles.length > 0) {
        setSlideBatchTitles(
          selectedFiles.map((f, idx) =>
            idx === 0 && slideTitle.trim()
              ? slideTitle.trim()
              : slideBatchTitles[idx] || cleanTitleFromFilename(f.name)
          )
        );
      }
    }
  };

  const handleFilesChosen = (incoming: FileList | File[] | null, append = false) => {
    setUploadError('');
    setUploadSuccess(null);

    if (!incoming || incoming.length === 0) {
      if (!append) {
        setSelectedFiles([]);
        setSlideBatchTitles([]);
      }
      return;
    }

    const picked = Array.from(incoming);

    if (activeTab === 'past_question') {
      const valid = picked.filter((f) => isImageFile(f) || isPdfFile(f));
      if (valid.length === 0) {
        setUploadError(
          'Past questions support PDF files and picture formats (JPEG, PNG, WEBP, GIF).'
        );
        return;
      }
      if (valid.length < picked.length) {
        setUploadError(
          'Some unsupported files were skipped. Past questions accept PDFs and images (JPEG, PNG, WEBP, GIF).'
        );
      }
      setSelectedFiles((prev) => (append ? [...prev, ...valid] : valid));
      if (skipPqCourseDetails && !pqPaperTitle.trim() && valid[0]) {
        const base = cleanTitleFromFilename(valid[0].name);
        if (base) setPqPaperTitle(base);
      }
    } else if (activeTab === 'slide') {
      const useBulk = slideUploadMode === 'bulk' || picked.length > 1 || append;
      if (useBulk) {
        if (slideUploadMode !== 'bulk') {
          setSlideUploadMode('bulk');
        }
        const incomingTitles = picked.map((f) => cleanTitleFromFilename(f.name));
        setSelectedFiles((prev) => (append ? [...prev, ...picked] : picked));
        setSlideBatchTitles((prev) =>
          append ? [...prev, ...incomingTitles] : incomingTitles
        );
      } else {
        const first = picked[0];
        setSelectedFiles(first ? [first] : []);
        if (first) {
          const base = cleanTitleFromFilename(first.name);
          setSlideBatchTitles([base]);
          if (!slideTitle.trim()) {
            setSlideTitle(base);
          }
        }
      }
    } else {
      const first = picked[0];
      setSelectedFiles(first ? [first] : []);
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const updateSlideBatchTitle = (index: number, value: string) => {
    setSlideBatchTitles((prev) => {
      const next = [...prev];
      next[index] = value;
      return next;
    });
  };

  const moveSelectedFile = (index: number, direction: -1 | 1) => {
    setSelectedFiles((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
    if (activeTab === 'slide') {
      setSlideBatchTitles((prev) => {
        const target = index + direction;
        if (target < 0 || target >= prev.length) return prev;
        const next = [...prev];
        const [moved] = next.splice(index, 1);
        next.splice(target, 0, moved);
        return next;
      });
    }
  };

  const removeSelectedFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
    if (activeTab === 'slide') {
      setSlideBatchTitles((prev) => prev.filter((_, i) => i !== index));
    }
  };

  const clearSelectedFiles = () => {
    setSelectedFiles([]);
    setSlideBatchTitles([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      const shouldAppend =
        (activeTab === 'past_question' ||
          (activeTab === 'slide' && slideUploadMode === 'bulk')) &&
        selectedFiles.length > 0;
      handleFilesChosen(files, shouldAppend);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/admin/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const json = await res.json();
      if (!res.ok) {
        setAuthError(json.error || 'Login failed.');
      } else {
        setPassword('');
        setSession((prev) => ({ ...prev, authenticated: true }));
      }
    } catch {
      setAuthError('Network error during login.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/admin/session', { method: 'DELETE' });
    setSession((prev) => ({ ...prev, authenticated: false }));
  };

  const handleDeleteRecord = async (
    recordType: 'slide' | 'past_question' | 'course' | 'tutorial',
    id: string,
    label: string
  ) => {
    if (!window.confirm(`Delete "${label}" from Supabase and GitHub Releases?`)) return;
    try {
      const res = await fetch('/api/admin/records', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recordType, id }),
      });
      if (res.ok) {
        await loadRecords();
      }
    } catch {
      // ignore
    }
  };

  // Main One-Step Submit: Upload PDF to GitHub Releases -> Save file_url in Supabase PostgreSQL
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError('');
    setUploadSuccess(null);

    const activeCourseCode = (
      useCustomCourse || activeTab === 'course'
        ? customCourseCode
        : selectedCourseCode
    ).trim();

    const isCompiledPq =
      activeTab === 'past_question' && (skipPqCourseDetails || !activeCourseCode);

    if (!activeCourseCode && activeTab !== 'past_question') {
      setUploadError('Please enter or select a Course Code (e.g. PCH 401).');
      return;
    }

    const isBulkSlideUpload =
      activeTab === 'slide' && (slideUploadMode === 'bulk' || selectedFiles.length > 1);

    if (activeTab === 'slide' && !isBulkSlideUpload && !slideTitle.trim()) {
      setUploadError('Please enter a title for this lecture slide or PDF.');
      return;
    }

    if ((activeTab === 'slide' || activeTab === 'past_question') && selectedFiles.length === 0) {
      setUploadError(
        activeTab === 'past_question'
          ? 'Please drag and drop (or select) a PDF or one or more past question pictures.'
          : isBulkSlideUpload
            ? 'Please drag and drop (or select) one or more slides/PDFs to upload.'
            : 'Please drag and drop (or select) a file to upload.'
      );
      return;
    }

    if (activeTab === 'tutorial') {
      if (!tutorialTitle.trim()) {
        setUploadError('Please enter a tutorial title.');
        return;
      }
      if (
        tutorialType === 'video' &&
        !/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(
          videoUrl.trim()
        )
      ) {
        setUploadError(
          'Please enter a valid Unlisted or Public YouTube URL (e.g. https://youtu.be/... or https://www.youtube.com/watch?v=...).'
        );
        return;
      }
    }

    setUploading(true);
    setUploadProgress(5);

    try {
      // Dedicated Bulk Slide Upload Path (uploads multiple slides/PDFs for the same course in one go)
      if (isBulkSlideUpload) {
        const total = selectedFiles.length;
        const effectiveAcademicYear = academicYear.trim() || '2025/2026';
        const effectiveCourseTitle = courseTitle.trim() || activeCourseCode;
        const courseSlug = activeCourseCode.toLowerCase().replace(/\s+/g, '-');

        let succeededCount = 0;
        let lastCreatedId: string | undefined;
        let lastDownloadUrl: string | undefined;
        const failedFiles: File[] = [];
        const failedTitles: string[] = [];
        const failureReasons: string[] = [];

        for (let i = 0; i < total; i++) {
          const file = selectedFiles[i];
          const itemTitle = (
            slideBatchTitles[i] || cleanTitleFromFilename(file.name)
          ).trim();

          try {
            setUploadStepText(
              `Uploading ${i + 1} of ${total}: "${itemTitle}" to GitHub Releases...`
            );
            const itemUploaded = await uploadPdfToGitHubReleases({
              file,
              category: 'slides',
              courseCode: activeCourseCode,
              title: itemTitle,
              onProgress: (pct) => {
                const overall = Math.min(
                  99,
                  Math.round(((i + pct / 100) / total) * 100)
                );
                setUploadProgress(overall);
              },
            });

            setUploadStepText(
              `Saving ${i + 1} of ${total}: "${itemTitle}" in Supabase...`
            );
            const saveRes = await fetch('/api/admin/records', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                recordType: 'slide',
                course_code: activeCourseCode,
                course_title: effectiveCourseTitle,
                department,
                level,
                semester,
                title: itemTitle,
                academic_session: effectiveAcademicYear,
                file_url: itemUploaded.browserDownloadUrl,
                pdf_url: itemUploaded.browserDownloadUrl,
                file_size: itemUploaded.fileSize,
                is_verified: true,
              }),
            });

            const saveJson = await saveRes.json();
            if (!saveRes.ok) {
              throw new Error(saveJson.error || 'Failed to save slide in Supabase.');
            }

            succeededCount += 1;
            lastCreatedId = saveJson?.result?.id || lastCreatedId;
            lastDownloadUrl = itemUploaded.browserDownloadUrl;
          } catch (itemErr: any) {
            failedFiles.push(file);
            failedTitles.push(itemTitle);
            failureReasons.push(
              `${file.name}: ${itemErr?.message || 'Upload failed'}`
            );
          }
        }

        await loadRecords();
        setUploadProgress(100);

        if (failedFiles.length === 0) {
          setUploadSuccess({
            message: `Uploaded all ${succeededCount} slide${succeededCount === 1 ? '' : 's'} to ${activeCourseCode} (${effectiveCourseTitle})!`,
            previewUrl:
              succeededCount === 1 && lastCreatedId
                ? `/viewer/${lastCreatedId}`
                : undefined,
            courseUrl: `/courses/${courseSlug}`,
            downloadUrl: succeededCount === 1 ? lastDownloadUrl : undefined,
          });
          setSlideTitle('');
          clearSelectedFiles();
        } else {
          // Keep only the failed items in queue so user can retry without re-uploading succeeded ones
          setSelectedFiles(failedFiles);
          setSlideBatchTitles(failedTitles);
          if (succeededCount > 0) {
            setUploadSuccess({
              message: `Uploaded ${succeededCount} of ${total} slides to ${activeCourseCode}. ${failedFiles.length} file${failedFiles.length === 1 ? '' : 's'} remained in the queue to retry.`,
              courseUrl: `/courses/${courseSlug}`,
            });
          }
          setUploadError(
            `Failed to upload ${failedFiles.length} file${failedFiles.length === 1 ? '' : 's'}: ${failureReasons.join(' | ')}`
          );
        }
        return;
      }

      let uploaded: {
        browserDownloadUrl: string;
        assetName: string;
        fileSize: string;
      } | null = null;
      let mergedPageCount: number | undefined;

      // Resolve effective identifiers for GitHub Release filename & Supabase record
      const effectivePqCode = isCompiledPq
        ? pqCompiledLevel
          ? `${pqCompiledLevel}L-COMPILED`
          : 'COMPILED-PQ'
        : activeCourseCode;
      const effectiveAcademicYear = academicYear.trim() || '2025/2026';
      const firstFileBaseTitle = selectedFiles[0]
        ? selectedFiles[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
        : '';
      const effectivePqTitle = isCompiledPq
        ? pqPaperTitle.trim() ||
          firstFileBaseTitle ||
          [
            pqCompiledLevel ? `${pqCompiledLevel}L` : '',
            pqCompiledSemester && pqCompiledSemester !== 'All'
              ? `${pqCompiledSemester} Semester`
              : '',
            'Compiled Past Questions',
          ]
            .filter(Boolean)
            .join(' ')
        : pqPaperTitle.trim() ||
          courseTitle.trim() ||
          `${activeCourseCode} Past Question`;

      // Step 1: Prepare file (auto-combine multiple images/PDFs on Past Question tab into one multi-page PDF)
      if (selectedFiles.length > 0 && activeTab !== 'tutorial') {
        let fileToUpload = selectedFiles[0];
        const shouldBundleToPdf =
          activeTab === 'past_question' &&
          (selectedFiles.length > 1 || isImageFile(selectedFiles[0]));

        if (shouldBundleToPdf) {
          setUploadStepText(
            selectedFiles.length > 1
              ? `Combining ${selectedFiles.length} pages into a single PDF...`
              : 'Converting image to PDF for the viewer...'
          );
          const merged = await mergeFilesToPdf({
            files: selectedFiles,
            outputFileName: `${effectivePqCode}-${effectiveAcademicYear}-${examType}`,
            onProgress: (current, total) => {
              setUploadStepText(`Processing page ${current} of ${total} into PDF...`);
              setUploadProgress(5 + Math.round((current / total) * 20));
            },
          });
          fileToUpload = merged.file;
          mergedPageCount = merged.pageCount;
        }

        setUploadStepText('Uploading PDF asset to GitHub Releases...');
        uploaded = await uploadPdfToGitHubReleases({
          file: fileToUpload,
          category:
            activeTab === 'past_question'
              ? 'past-questions'
              : activeTab === 'course'
                ? 'courses'
                : 'slides',
          courseCode: activeTab === 'past_question' ? effectivePqCode : activeCourseCode,
          title:
            activeTab === 'slide'
              ? slideTitle.trim()
              : activeTab === 'past_question'
                ? isCompiledPq
                  ? `${effectivePqTitle}-${effectiveAcademicYear}`
                  : `${effectiveAcademicYear}-${examType}`
                : courseTitle.trim(),
          onProgress: (pct) => {
            const mappedPct = shouldBundleToPdf
              ? Math.min(95, 25 + Math.round(pct * 0.7))
              : pct;
            setUploadProgress(mappedPct);
          },
        });
      }

      // Step 2: Save record (with browser_download_url in `file_url`) in Supabase
      setUploadStepText('Saving metadata record in Supabase PostgreSQL...');
      setUploadProgress(96);

      let payload: Record<string, any> = {};

      if (activeTab === 'slide') {
        payload = {
          recordType: 'slide',
          course_code: activeCourseCode,
          course_title: courseTitle.trim() || activeCourseCode,
          department,
          level,
          semester,
          title: slideTitle.trim(),
          academic_session: effectiveAcademicYear,
          file_url: uploaded!.browserDownloadUrl,
          pdf_url: uploaded!.browserDownloadUrl,
          file_size: uploaded!.fileSize,
          is_verified: true,
        };
      } else if (activeTab === 'past_question') {
        payload = isCompiledPq
          ? {
              recordType: 'past_question',
              is_compiled: true,
              paper_title: effectivePqTitle,
              academic_year: effectiveAcademicYear,
              semester: pqCompiledSemester || 'All',
              department: pqCompiledDepartment || 'Faculty of Pharmacy',
              level: pqCompiledLevel || undefined,
              file_url: uploaded!.browserDownloadUrl,
              pdf_storage_url: uploaded!.browserDownloadUrl,
              exam_type:
                examType === EXAM_TYPES[0] ? 'Compiled Past Questions' : examType,
              has_verified_solutions: hasVerifiedSolutions,
              file_size: uploaded!.fileSize,
              ...(mergedPageCount ? { total_pages: mergedPageCount } : {}),
            }
          : {
              recordType: 'past_question',
              is_compiled: false,
              course_code: activeCourseCode,
              course_title: effectivePqTitle,
              paper_title: pqPaperTitle.trim() || undefined,
              academic_year: effectiveAcademicYear,
              semester,
              department,
              level,
              file_url: uploaded!.browserDownloadUrl,
              pdf_storage_url: uploaded!.browserDownloadUrl,
              exam_type: examType,
              has_verified_solutions: hasVerifiedSolutions,
              file_size: uploaded!.fileSize,
              ...(mergedPageCount ? { total_pages: mergedPageCount } : {}),
            };
      } else if (activeTab === 'course') {
        payload = {
          recordType: 'course',
          course_code: activeCourseCode,
          course_title: courseTitle.trim() || activeCourseCode,
          department,
          level,
          semester,
          description: courseDescription.trim() || undefined,
          file_url: uploaded?.browserDownloadUrl,
          pdf_storage_url: uploaded?.browserDownloadUrl,
        };
      } else {
        payload = {
          recordType: 'tutorial',
          course_code: activeCourseCode,
          course_title: courseTitle.trim() || activeCourseCode,
          department,
          level,
          title: tutorialTitle.trim(),
          content_type: tutorialType,
          video_url: tutorialType === 'video' ? videoUrl.trim() : undefined,
          written_content:
            tutorialType === 'text' ? writtenContent.trim() : undefined,
          tutor_name: tutorName.trim() || 'PANS Academic Committee',
          duration:
            duration.trim() ||
            (tutorialType === 'video' ? '30:00' : '15 min read'),
        };
      }

      const saveRes = await fetch('/api/admin/records', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const saveJson = await saveRes.json();
      if (!saveRes.ok) {
        throw new Error(saveJson.error || 'Failed to save record in Supabase.');
      }

      setUploadProgress(100);
      const courseSlug = activeCourseCode.toLowerCase().replace(/\s+/g, '-');
      const createdId = saveJson?.result?.id;

      if (activeTab === 'slide') {
        setUploadSuccess({
          message: `Uploaded "${slideTitle.trim()}" to GitHub Releases and saved to ${activeCourseCode} in Supabase!`,
          previewUrl: createdId ? `/viewer/${createdId}` : undefined,
          courseUrl: `/courses/${courseSlug}`,
          downloadUrl: uploaded?.browserDownloadUrl,
        });
        setSlideTitle('');
        clearSelectedFiles();
      } else if (activeTab === 'past_question') {
        const displayLabel = isCompiledPq
          ? effectivePqTitle
          : `${activeCourseCode} (${effectiveAcademicYear}) Past Question`;
        setUploadSuccess({
          message: mergedPageCount && selectedFiles.length > 1
            ? `Combined ${selectedFiles.length} pages into 1 PDF (${mergedPageCount} pages) and uploaded ${displayLabel}!`
            : `Uploaded ${displayLabel} to GitHub Releases and saved in Supabase!`,
          previewUrl: createdId ? `/past-questions/${createdId}` : '/past-questions',
          courseUrl: isCompiledPq ? undefined : `/courses/${courseSlug}`,
          downloadUrl: uploaded?.browserDownloadUrl,
        });
        setPqPaperTitle('');
        clearSelectedFiles();
      } else if (activeTab === 'course') {
        setUploadSuccess({
          message: `Saved course ${activeCourseCode} — ${courseTitle.trim()} in Supabase!`,
          courseUrl: `/courses/${courseSlug}`,
          downloadUrl: uploaded?.browserDownloadUrl,
        });
        clearSelectedFiles();
      } else {
        setUploadSuccess({
          message: `Published tutorial "${tutorialTitle.trim()}" in Supabase!`,
          previewUrl: createdId ? `/tutorials/${createdId}` : '/tutorials',
        });
        setTutorialTitle('');
        setVideoUrl('');
        setWrittenContent('');
      }

      await loadRecords();
    } catch (err: any) {
      setUploadError(err?.message || 'Upload failed.');
    } finally {
      setUploading(false);
      setUploadStepText('');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#f8f9ff]">
      <Header />

      <main className="flex-1 pt-24 pb-20">
        <div className="max-w-6xl mx-auto px-6 sm:px-8 lg:px-8">
          {!session.checked ? (
            <div className="flex flex-col items-center justify-center py-28 text-slate-500">
              <Loader2 className="w-8 h-8 animate-spin text-[#7C3AED] mb-3" />
              <p className="text-sm font-medium">Checking admin session...</p>
            </div>
          ) : !session.authenticated ? (
            <div className="max-w-md mx-auto mt-10 bg-white rounded-3xl shadow-xl shadow-purple-950/5 border border-slate-200 overflow-hidden">
              <div className="bg-gradient-to-br from-[#03152D] via-[#131d47] to-[#4c1d95] p-7 text-white">
                <div className="w-12 h-12 rounded-2xl bg-white/10 backdrop-blur-xs border border-white/15 flex items-center justify-center mb-4">
                  <Lock className="w-6 h-6 text-[#C084FC]" />
                </div>
                <h1 className="font-['Montserrat',sans-serif] text-2xl font-bold tracking-tight">
                  PANS Courseware Admin
                </h1>
                <p className="text-xs sm:text-sm text-purple-200/90 mt-1.5 leading-relaxed">
                  Sign in to upload PDFs directly to GitHub Releases and save records to Supabase PostgreSQL.
                </p>
              </div>

              <form onSubmit={handleLogin} className="p-7 space-y-5">
                {!session.passwordConfigured && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed flex gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <div>
                      <strong>Setup needed:</strong> Add <code className="font-mono bg-amber-100 px-1 rounded">ADMIN_PASSWORD</code> to your <code className="font-mono bg-amber-100 px-1 rounded">.env.local</code> or Vercel Environment Variables.
                    </div>
                  </div>
                )}

                {authError && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                    <span>{authError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    Admin Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter admin password..."
                      required
                      autoFocus
                      className="w-full px-4 py-3 pr-11 rounded-xl border border-slate-200 focus:border-[#7C3AED] focus:ring-2 focus:ring-[#E9D5FF] text-sm text-[#0F172A] focus:outline-none transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={authSubmitting || !password.trim()}
                  className="w-full py-3 px-4 rounded-xl bg-[#7C3AED] hover:bg-[#6B21A8] disabled:opacity-50 text-white font-semibold text-sm shadow-sm hover:shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  {authSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>Unlock Uploader</span>
                    </>
                  )}
                </button>
              </form>
            </div>
          ) : (
            <div className="space-y-8">
              {/* Top Header & System Health */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 border-b border-slate-200">
                <div>
                  <h1 className="font-['Montserrat',sans-serif] text-2xl sm:text-3xl font-bold text-[#0F172A] tracking-tight">
                    Courseware Upload Studio
                  </h1>
                  <p className="text-sm text-slate-600 mt-1">
                    Drag and drop a PDF once — it uploads straight to your GitHub Release and saves the link in Supabase automatically.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    href="/api/system-status"
                    target="_blank"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                      session.supabaseConfigured
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span>Supabase DB: {session.supabaseConfigured ? 'Connected' : 'Setup Needed'}</span>
                  </Link>

                  <Link
                    href="/api/system-status"
                    target="_blank"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                      session.githubConfigured
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    <FolderGit2 className="w-3.5 h-3.5" />
                    <span>GitHub Releases: {session.githubConfigured ? 'Connected' : 'Setup Needed'}</span>
                  </Link>

                  <button
                    onClick={handleLogout}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold border border-slate-200 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>

              {(!session.supabaseConfigured || !session.githubConfigured) && (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-xs sm:text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <strong>Configuration incomplete:</strong>{' '}
                      {!session.supabaseConfigured &&
                        'Set SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY. '}
                      {!session.githubConfigured &&
                        'Set GITHUB_TOKEN, GITHUB_REPO_OWNER, GITHUB_REPO_NAME, and GITHUB_RELEASE_TAG.'}
                    </div>
                  </div>
                  <Link
                    href="/api/system-status"
                    target="_blank"
                    className="px-3 py-1.5 rounded-lg bg-amber-200/80 hover:bg-amber-200 text-amber-950 font-semibold text-xs shrink-0 self-start sm:self-auto"
                  >
                    View Diagnostics
                  </Link>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                {/* Left 7 Cols: One-Step Uploader Form */}
                <div className="lg:col-span-7 bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-slate-200 bg-slate-50/70 p-1.5 gap-1">
                    {[
                      { id: 'slide' as const, label: 'Lecture Slide', icon: UploadCloud },
                      { id: 'past_question' as const, label: 'Past Question', icon: FileText },
                      { id: 'course' as const, label: 'Course / Syllabus', icon: BookOpen },
                      { id: 'tutorial' as const, label: 'YouTube Tutorial', icon: Video },
                    ].map((tab) => {
                      const Icon = tab.icon;
                      const active = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setActiveTab(tab.id);
                            clearSelectedFiles();
                            setUploadError('');
                            setUploadSuccess(null);
                          }}
                          className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            active
                              ? 'bg-[#7C3AED] text-white shadow-xs'
                              : 'text-slate-600 hover:bg-white hover:text-[#6B21A8]'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{tab.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <form onSubmit={handleSubmit} className="p-6 sm:p-7 space-y-5">
                    {uploadError && (
                      <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <span>{uploadError}</span>
                      </div>
                    )}

                    {uploadSuccess && (
                      <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm space-y-2.5">
                        <div className="flex items-start gap-2.5 font-semibold">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          <span>{uploadSuccess.message}</span>
                        </div>
                        <div className="flex flex-wrap gap-2 pl-6">
                          {uploadSuccess.previewUrl && (
                            <Link
                              href={uploadSuccess.previewUrl}
                              target="_blank"
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                            >
                              <span>Open In-Browser Viewer</span>
                              <ExternalLink className="w-3 h-3" />
                            </Link>
                          )}
                          {uploadSuccess.courseUrl && (
                            <Link
                              href={uploadSuccess.courseUrl}
                              target="_blank"
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold transition-colors"
                            >
                              <span>View Course Page</span>
                              <ExternalLink className="w-3 h-3" />
                            </Link>
                          )}
                          {uploadSuccess.downloadUrl && (
                            <a
                              href={uploadSuccess.downloadUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold transition-colors"
                            >
                              <span>GitHub Asset Link</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Step 1: Course Selection (Optional for Past Questions compiled PDFs) */}
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                          {activeTab === 'past_question'
                            ? '1. Course Details (Optional)'
                            : '1. Course Details'}
                        </label>
                        {activeTab !== 'course' &&
                          !(activeTab === 'past_question' && skipPqCourseDetails) && (
                            <button
                              type="button"
                              onClick={() => setUseCustomCourse((prev) => !prev)}
                              className="text-xs font-semibold text-[#7C3AED] hover:text-[#6B21A8] cursor-pointer"
                            >
                              {useCustomCourse
                                ? 'Pick from existing courses'
                                : '+ Enter new course code'}
                            </button>
                          )}
                      </div>

                      {activeTab === 'past_question' && (
                        <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#FAF5FF] border border-[#E9D5FF] cursor-pointer select-none">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#6B21A8]">
                              Compiled PDF (Skip specific course details)
                            </p>
                            <p className="text-[11px] text-slate-600">
                              Enable this to upload compiled past questions covering multiple courses without picking a single course.
                            </p>
                          </div>
                          <input
                            type="checkbox"
                            checked={skipPqCourseDetails}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSkipPqCourseDetails(checked);
                              if (checked && examType === EXAM_TYPES[0]) {
                                setExamType('Compiled Past Questions');
                              }
                            }}
                            className="w-4 h-4 accent-[#7C3AED] rounded shrink-0"
                          />
                        </label>
                      )}

                      {activeTab === 'past_question' && skipPqCourseDetails ? (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <select
                            value={pqCompiledLevel}
                            onChange={(e) => setPqCompiledLevel(e.target.value)}
                            className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                          >
                            <option value="">Any Level (Optional)</option>
                            {LEVELS.map((l) => (
                              <option key={l} value={l}>
                                {l} Level
                              </option>
                            ))}
                          </select>

                          <select
                            value={pqCompiledSemester}
                            onChange={(e) => setPqCompiledSemester(e.target.value)}
                            className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                          >
                            <option value="All">All Semesters (Optional)</option>
                            {SEMESTERS.map((s) => (
                              <option key={s} value={s}>
                                {s} Semester
                              </option>
                            ))}
                          </select>

                          <select
                            value={pqCompiledDepartment}
                            onChange={(e) => setPqCompiledDepartment(e.target.value)}
                            className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                          >
                            <option value="">Faculty of Pharmacy (Default)</option>
                            {departmentOptions.map((d) => (
                              <option key={d} value={d}>
                                {d}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <>
                          {!useCustomCourse && activeTab !== 'course' ? (
                            <select
                              value={selectedCourseCode}
                              onChange={(e) => handleSelectCourse(e.target.value)}
                              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#E9D5FF]"
                            >
                              {courseOptions.map((c) => (
                                <option key={c.code} value={c.code}>
                                  {c.code} — {c.title} ({c.level}L)
                                </option>
                              ))}
                            </select>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                              <input
                                type="text"
                                value={customCourseCode}
                                onChange={(e) => handleCustomCodeChange(e.target.value)}
                                placeholder={
                                  activeTab === 'past_question'
                                    ? 'Course Code (optional)'
                                    : 'Course Code (e.g. PCG 501)'
                                }
                                required={activeTab !== 'past_question'}
                                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#E9D5FF]"
                              />
                              <input
                                type="text"
                                value={courseTitle}
                                onChange={(e) => setCourseTitle(e.target.value)}
                                placeholder={
                                  activeTab === 'past_question'
                                    ? 'Course Title (optional)'
                                    : 'Course Title (e.g. Phytochemistry & Drug Discovery)'
                                }
                                required={activeTab !== 'past_question'}
                                className="sm:col-span-2 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#E9D5FF]"
                              />
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <select
                              value={level}
                              onChange={(e) => setLevel(e.target.value)}
                              className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                            >
                              {LEVELS.map((l) => (
                                <option key={l} value={l}>
                                  {l} Level
                                </option>
                              ))}
                            </select>

                            <select
                              value={semester}
                              onChange={(e) => setSemester(e.target.value)}
                              className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                            >
                              {SEMESTERS.map((s) => (
                                <option key={s} value={s}>
                                  {s} Semester
                                </option>
                              ))}
                            </select>

                            <select
                              value={department}
                              onChange={(e) => setDepartment(e.target.value)}
                              className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                            >
                              {departmentOptions.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </select>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Step 2: Type-Specific Fields */}
                    {activeTab === 'slide' && (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                            2. Slide / Lecture Details
                          </label>
                          <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200">
                            <button
                              type="button"
                              onClick={() => switchSlideMode('single')}
                              className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                                slideUploadMode === 'single'
                                  ? 'bg-white text-[#6B21A8] shadow-2xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Single File
                            </button>
                            <button
                              type="button"
                              onClick={() => switchSlideMode('bulk')}
                              className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                                slideUploadMode === 'bulk'
                                  ? 'bg-[#7C3AED] text-white shadow-2xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Bulk Upload (All Slides)
                            </button>
                          </div>
                        </div>

                        {slideUploadMode === 'single' ? (
                          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                            <input
                              type="text"
                              value={slideTitle}
                              onChange={(e) => setSlideTitle(e.target.value)}
                              placeholder="Slide title (e.g. Lecture 3: Beta-Lactam Antibiotics SAR)"
                              required
                              className="sm:col-span-3 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#E9D5FF]"
                            />
                            <input
                              type="text"
                              value={academicYear}
                              onChange={(e) => setAcademicYear(e.target.value)}
                              placeholder="Session (e.g. 2025/2026)"
                              title="Academic Session"
                              className="sm:col-span-2 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                            />
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            <div className="px-3.5 py-2.5 rounded-xl bg-[#FAF5FF] border border-[#E9D5FF] text-xs text-[#6B21A8]">
                              <strong>Bulk Mode:</strong> Drop all slides/PDFs for{' '}
                              <span className="font-bold">
                                {(useCustomCourse ? customCourseCode : selectedCourseCode) || 'this course'}
                              </span>{' '}
                              below. Course title, level, semester, department &amp; session are applied automatically to every file, and each slide title is auto-filled from its filename.
                            </div>
                            <input
                              type="text"
                              value={academicYear}
                              onChange={(e) => setAcademicYear(e.target.value)}
                              placeholder="Academic Session for all files (e.g. 2025/2026)"
                              title="Academic Session"
                              className="w-full sm:max-w-xs px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {activeTab === 'past_question' && (
                      <div className="space-y-3">
                        <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                          2. Examination Paper Details
                        </label>
                        {skipPqCourseDetails && (
                          <input
                            type="text"
                            value={pqPaperTitle}
                            onChange={(e) => setPqPaperTitle(e.target.value)}
                            placeholder="Compilation Title (optional — auto-fills from PDF filename if blank)"
                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#E9D5FF]"
                          />
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            type="text"
                            value={academicYear}
                            onChange={(e) => setAcademicYear(e.target.value)}
                            placeholder="Academic Session (e.g. 2024/2025)"
                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                          />
                          <select
                            value={examType}
                            onChange={(e) => setExamType(e.target.value)}
                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                          >
                            {EXAM_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </div>
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={hasVerifiedSolutions}
                            onChange={(e) => setHasVerifiedSolutions(e.target.checked)}
                            className="w-4 h-4 accent-[#7C3AED] rounded"
                          />
                          <span>Verified Solutions</span>
                        </label>
                      </div>
                    )}

                    {activeTab === 'course' && (
                      <div className="space-y-3">
                        <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                          2. Course Description
                        </label>
                        <textarea
                          rows={3}
                          value={courseDescription}
                          onChange={(e) => setCourseDescription(e.target.value)}
                          placeholder="Brief course summary and key topics covered..."
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                        />
                      </div>
                    )}

                    {activeTab === 'tutorial' && (
                      <div className="space-y-3">
                        <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                          2. Tutorial Content (Unlisted YouTube URL or Written Notes)
                        </label>
                        <input
                          type="text"
                          value={tutorialTitle}
                          onChange={(e) => setTutorialTitle(e.target.value)}
                          placeholder="Tutorial Title (e.g. IV Bolus Pharmacokinetics Made Easy)"
                          required
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setTutorialType('video')}
                            className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                              tutorialType === 'video'
                                ? 'bg-[#F3E8FF] text-[#6B21A8] border-[#C084FC]'
                                : 'bg-white text-slate-600 border-slate-200'
                            }`}
                          >
                            Unlisted YouTube Video URL
                          </button>
                          <button
                            type="button"
                            onClick={() => setTutorialType('text')}
                            className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                              tutorialType === 'text'
                                ? 'bg-[#F3E8FF] text-[#6B21A8] border-[#C084FC]'
                                : 'bg-white text-slate-600 border-slate-200'
                            }`}
                          >
                            Written Study Guide
                          </button>
                        </div>

                        {tutorialType === 'video' ? (
                          <div className="space-y-1.5">
                            <input
                              type="url"
                              value={videoUrl}
                              onChange={(e) => setVideoUrl(e.target.value)}
                              placeholder="https://youtu.be/VIDEO_ID or https://www.youtube.com/watch?v=VIDEO_ID"
                              required
                              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                            />
                            <p className="text-[11px] text-slate-500">
                              Upload your video as <strong>Unlisted</strong> on YouTube and paste the URL here — saved directly to Supabase <code className="font-mono">video_url</code> with zero storage cost.
                            </p>
                          </div>
                        ) : (
                          <textarea
                            rows={5}
                            value={writtenContent}
                            onChange={(e) => setWrittenContent(e.target.value)}
                            placeholder="Write study guide notes in Markdown..."
                            required
                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] font-mono focus:outline-none focus:border-[#7C3AED]"
                          />
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            type="text"
                            value={tutorName}
                            onChange={(e) => setTutorName(e.target.value)}
                            placeholder="Tutor Name (e.g. Pharm. David Adeleke)"
                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                          />
                          <input
                            type="text"
                            value={duration}
                            onChange={(e) => setDuration(e.target.value)}
                            placeholder="Duration (e.g. 42:15 or 15 min read)"
                            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                          />
                        </div>
                      </div>
                    )}

                    {/* Step 3: Drag & Drop File Zone (Multi-Photo Auto-PDF on Past Questions / Bulk Slides) */}
                    {activeTab !== 'tutorial' && (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                            {activeTab === 'past_question'
                              ? '3. Upload Past Question PDF or Multiple Pictures'
                              : activeTab === 'slide' && slideUploadMode === 'bulk'
                                ? '3. Upload Multiple Slides / PDFs at Once'
                                : `3. Drag & Drop File (PDF, PPTX, DOCX, JPEG/PNG) ${activeTab === 'course' ? '(Optional Syllabus)' : ''}`}
                          </label>
                          {(activeTab === 'past_question' ||
                            (activeTab === 'slide' && slideUploadMode === 'bulk')) &&
                            selectedFiles.length > 0 && (
                              <button
                                type="button"
                                onClick={clearSelectedFiles}
                                className="text-xs font-semibold text-rose-600 hover:text-rose-700 transition-colors cursor-pointer"
                              >
                                Clear all
                              </button>
                            )}
                        </div>

                        <div
                          onDragOver={(e) => {
                            e.preventDefault();
                            setIsDragging(true);
                          }}
                          onDragLeave={() => setIsDragging(false)}
                          onDrop={handleDrop}
                          onClick={() => {
                            if (selectedFiles.length === 0) {
                              fileInputRef.current?.click();
                            }
                          }}
                          className={`relative rounded-2xl border-2 border-dashed p-5 sm:p-7 text-center transition-all ${
                            selectedFiles.length === 0 ? 'cursor-pointer' : ''
                          } ${
                            isDragging
                              ? 'border-[#7C3AED] bg-[#FAF5FF] scale-[1.01]'
                              : selectedFiles.length > 0
                                ? 'border-emerald-300 bg-emerald-50/40'
                                : 'border-slate-300 hover:border-[#7C3AED] hover:bg-[#FAF5FF]/50'
                          }`}
                        >
                          <input
                            ref={fileInputRef}
                            type="file"
                            multiple={
                              activeTab === 'past_question' ||
                              (activeTab === 'slide' && slideUploadMode === 'bulk')
                            }
                            accept={
                              activeTab === 'past_question'
                                ? '.pdf,.png,.jpg,.jpeg,.webp,.gif'
                                : '.pdf,.pptx,.pptm,.ppt,.docx,.doc,.png,.jpg,.jpeg,.webp,.gif'
                            }
                            onChange={(e) => {
                              const shouldAppend =
                                (activeTab === 'past_question' ||
                                  (activeTab === 'slide' && slideUploadMode === 'bulk')) &&
                                selectedFiles.length > 0;
                              handleFilesChosen(e.target.files, shouldAppend);
                            }}
                            className="hidden"
                          />

                          {selectedFiles.length > 0 ? (
                            <div className="space-y-3 text-left">
                              {activeTab === 'past_question' &&
                                (selectedFiles.length > 1 || isImageFile(selectedFiles[0])) && (
                                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F3E8FF] border border-[#E9D5FF] text-xs font-semibold text-[#6B21A8]">
                                    <span className="flex items-center gap-1.5">
                                      <Images className="w-4 h-4 shrink-0" />
                                      <span>
                                        {selectedFiles.length > 1
                                          ? `${selectedFiles.length} pages selected — will auto-merge into 1 PDF in this order`
                                          : '1 picture selected — will auto-convert to PDF for students'}
                                      </span>
                                    </span>
                                  </div>
                                )}

                              {activeTab === 'slide' && slideUploadMode === 'bulk' && (
                                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F3E8FF] border border-[#E9D5FF] text-xs font-semibold text-[#6B21A8]">
                                  <span>
                                    {selectedFiles.length} slide{selectedFiles.length === 1 ? '' : 's'} queued for{' '}
                                    <strong>
                                      {(useCustomCourse ? customCourseCode : selectedCourseCode) || 'this course'}
                                    </strong>{' '}
                                    — edit any title below if needed
                                  </span>
                                </div>
                              )}

                              <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
                                {selectedFiles.map((file, idx) => {
                                  const previewUrl = filePreviews[idx];
                                  const isBulkSlideItem =
                                    activeTab === 'slide' && slideUploadMode === 'bulk';
                                  return (
                                    <div
                                      key={`${file.name}-${file.size}-${idx}`}
                                      className="flex items-center justify-between gap-2.5 bg-white p-2.5 sm:p-3 rounded-xl border border-emerald-200 shadow-2xs"
                                    >
                                      <div className="flex items-center gap-3 min-w-0 flex-1">
                                        {((activeTab === 'past_question' && selectedFiles.length > 1) ||
                                          isBulkSlideItem) && (
                                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-bold text-slate-600 shrink-0">
                                            {activeTab === 'past_question' ? `P${idx + 1}` : `#${idx + 1}`}
                                          </span>
                                        )}
                                        {previewUrl ? (
                                          <img
                                            src={previewUrl}
                                            alt={file.name}
                                            className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                                          />
                                        ) : (
                                          <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                                            <FileText className="w-5 h-5" />
                                          </div>
                                        )}
                                        <div className="min-w-0 flex-1">
                                          {isBulkSlideItem ? (
                                            <div className="space-y-1">
                                              <input
                                                type="text"
                                                value={slideBatchTitles[idx] ?? ''}
                                                onClick={(e) => e.stopPropagation()}
                                                onChange={(e) =>
                                                  updateSlideBatchTitle(idx, e.target.value)
                                                }
                                                placeholder="Slide title"
                                                className="w-full px-2.5 py-1 rounded-lg border border-slate-200 text-xs sm:text-sm font-semibold text-[#0F172A] focus:outline-none focus:border-[#7C3AED]"
                                              />
                                              <p className="text-[11px] text-slate-500 truncate">
                                                {file.name} • {formatFileSize(file.size)}
                                              </p>
                                            </div>
                                          ) : (
                                            <>
                                              <p className="text-xs sm:text-sm font-bold text-[#0F172A] truncate">
                                                {file.name}
                                              </p>
                                              <p className="text-[11px] sm:text-xs text-slate-500">
                                                {formatFileSize(file.size)}
                                                {activeTab !== 'past_question'
                                                  ? ' • Ready to upload to GitHub Releases'
                                                  : ''}
                                              </p>
                                            </>
                                          )}
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-1 shrink-0">
                                        {((activeTab === 'past_question' && selectedFiles.length > 1) ||
                                          (isBulkSlideItem && selectedFiles.length > 1)) && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                moveSelectedFile(idx, -1);
                                              }}
                                              disabled={idx === 0}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#6B21A8] hover:bg-[#F3E8FF] disabled:opacity-30 transition-colors cursor-pointer"
                                              title="Move up"
                                              aria-label="Move up"
                                            >
                                              <ArrowUp className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                moveSelectedFile(idx, 1);
                                              }}
                                              disabled={idx === selectedFiles.length - 1}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#6B21A8] hover:bg-[#F3E8FF] disabled:opacity-30 transition-colors cursor-pointer"
                                              title="Move down"
                                              aria-label="Move down"
                                            >
                                              <ArrowDown className="w-3.5 h-3.5" />
                                            </button>
                                          </>
                                        )}
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            removeSelectedFile(idx);
                                          }}
                                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                          title="Remove file"
                                          aria-label="Remove file"
                                        >
                                          <X className="w-4 h-4" />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>

                              {(activeTab === 'past_question' ||
                                (activeTab === 'slide' && slideUploadMode === 'bulk')) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    fileInputRef.current?.click();
                                  }}
                                  className="w-full py-2 px-3 rounded-xl bg-white hover:bg-[#FAF5FF] border border-dashed border-[#C084FC] text-xs font-bold text-[#6B21A8] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>
                                    {activeTab === 'past_question'
                                      ? 'Add More Pages / Pictures'
                                      : 'Add More Slides / PDFs'}
                                  </span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <div className="w-12 h-12 rounded-2xl bg-[#F3E8FF] text-[#7C3AED] flex items-center justify-center mx-auto">
                                {activeTab === 'past_question' ? (
                                  <Images className="w-6 h-6" />
                                ) : (
                                  <UploadCloud className="w-6 h-6" />
                                )}
                              </div>
                              <p className="text-sm font-semibold text-[#0F172A]">
                                {activeTab === 'past_question' ? (
                                  <>
                                    Drop a PDF or select <strong>multiple pictures</strong>, or{' '}
                                    <span className="text-[#7C3AED] underline">browse files</span>
                                  </>
                                ) : activeTab === 'slide' && slideUploadMode === 'bulk' ? (
                                  <>
                                    Drop <strong>all slides / PDFs</strong> for this course at once, or{' '}
                                    <span className="text-[#7C3AED] underline">browse files</span>
                                  </>
                                ) : (
                                  <>
                                    Drag &amp; drop your file here, or{' '}
                                    <span className="text-[#7C3AED] underline">browse files</span>
                                  </>
                                )}
                              </p>
                              <p className="text-xs text-slate-500">
                                {activeTab === 'past_question'
                                  ? 'Select all photos of a past question at once (JPEG, PNG, WEBP) or a PDF — multiple photos automatically combine into 1 multi-page PDF'
                                  : activeTab === 'slide' && slideUploadMode === 'bulk'
                                    ? 'Select multiple PDF, PPTX, PPTM, PPT, DOCX, DOC, JPEG or PNG files — course details are applied automatically to every file'
                                    : 'Supports PDF, PPTX, PPTM, PPT, DOCX, DOC, JPEG, PNG & WEBP — uploads to GitHub Releases and saves in Supabase'}
                              </p>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Progress Bar */}
                    {uploading && (
                      <div className="space-y-2 p-4 rounded-xl bg-[#FAF5FF] border border-[#E9D5FF]">
                        <div className="flex items-center justify-between text-xs font-semibold text-[#6B21A8]">
                          <span className="flex items-center gap-1.5">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>{uploadStepText || 'Uploading...'}</span>
                          </span>
                          <span>{uploadProgress}%</span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-purple-200/70 overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-[#7C3AED] to-[#a855f7] transition-all duration-200"
                            style={{ width: `${uploadProgress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={uploading}
                      className="w-full py-3.5 px-5 rounded-xl bg-[#7C3AED] hover:bg-[#6B21A8] disabled:opacity-50 text-white font-bold text-sm shadow-sm hover:shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {uploading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Uploading &amp; Saving...</span>
                        </>
                      ) : (
                        <>
                          <UploadCloud className="w-4 h-4" />
                          <span>
                            {activeTab === 'slide' &&
                              (slideUploadMode === 'bulk' && selectedFiles.length > 0
                                ? `Upload All ${selectedFiles.length} Slide${selectedFiles.length === 1 ? '' : 's'} to GitHub Releases & Save in Supabase`
                                : 'Upload Slide to GitHub Releases & Save in Supabase')}
                            {activeTab === 'past_question' && 'Upload Past Question to GitHub Releases & Save in Supabase'}
                            {activeTab === 'course' && 'Save Course in Supabase'}
                            {activeTab === 'tutorial' && 'Save Tutorial in Supabase'}
                          </span>
                        </>
                      )}
                    </button>
                  </form>
                </div>

                {/* Right 5 Cols: Live Supabase Inventory */}
                <div className="lg:col-span-5 bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                    <div>
                      <h2 className="font-['Montserrat',sans-serif] text-sm font-bold text-[#0F172A]">
                        Live Supabase Library
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        {dbCourses.length} courses • {dbSlides.length} slides • {dbPastQuestions.length} past Qs • {dbTutorials.length} tutorials
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={loadRecords}
                      disabled={loadingRecords}
                      className="p-2 rounded-lg text-slate-500 hover:text-[#7C3AED] hover:bg-purple-50 transition-colors cursor-pointer"
                      title="Refresh records"
                    >
                      <RefreshCw className={`w-4 h-4 ${loadingRecords ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100 max-h-[580px] overflow-y-auto">
                    {loadingRecords && dbSlides.length === 0 && dbPastQuestions.length === 0 ? (
                      <div className="p-10 text-center text-slate-400 text-xs">
                        <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-[#7C3AED]" />
                        Loading Supabase records...
                      </div>
                    ) : dbSlides.length === 0 && dbPastQuestions.length === 0 && dbTutorials.length === 0 ? (
                      <div className="p-10 text-center space-y-2">
                        <p className="text-sm font-semibold text-slate-700">No live records loaded</p>
                        <p className="text-xs text-slate-500">
                          Drop your first PDF on the left to upload to GitHub Releases and save in Supabase.
                        </p>
                      </div>
                    ) : (
                      <>
                        {dbSlides.slice(0, 12).map((s) => (
                          <div
                            key={s.id}
                            className="p-4 flex items-start justify-between gap-3 hover:bg-slate-50/80 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 mb-1">
                                <span className="px-2 py-0.5 rounded-md bg-[#F3E8FF] text-[#6B21A8] text-[10px] font-bold">
                                  SLIDE • {s.course_code}
                                </span>
                                <span className="text-[10px] text-slate-400">{s.file_size}</span>
                              </div>
                              <p className="text-xs font-semibold text-[#0F172A] truncate">
                                {s.title}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Link
                                href={`/viewer/${s.id}`}
                                target="_blank"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-[#7C3AED] hover:bg-purple-50"
                                title="Preview PDF"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </Link>
                              <button
                                type="button"
                                onClick={() => handleDeleteRecord('slide', s.id, s.title)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                title="Delete slide"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}

                        {dbPastQuestions.slice(0, 10).map((pq) => (
                          <div
                            key={pq.id}
                            className="p-4 flex items-start justify-between gap-3 hover:bg-slate-50/80 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 mb-1">
                                <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 text-[10px] font-bold">
                                  PQ • {pq.course_code}
                                </span>
                                <span className="text-[10px] text-slate-400">{pq.academic_year}</span>
                              </div>
                              <p className="text-xs font-semibold text-[#0F172A] truncate">
                                {pq.course_title}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Link
                                href={`/past-questions/${pq.id}`}
                                target="_blank"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-[#7C3AED] hover:bg-purple-50"
                                title="Preview Past Question"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </Link>
                              <button
                                type="button"
                                onClick={() =>
                                  handleDeleteRecord(
                                    'past_question',
                                    pq.id,
                                    `${pq.course_code} (${pq.academic_year})`
                                  )
                                }
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                title="Delete past question"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}

                        {dbTutorials.slice(0, 8).map((tut) => (
                          <div
                            key={tut.id}
                            className="p-4 flex items-start justify-between gap-3 hover:bg-slate-50/80 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 mb-1">
                                <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 text-[10px] font-bold">
                                  {tut.content_type === 'video' ? 'YOUTUBE' : 'GUIDE'} • {tut.course_code}
                                </span>
                              </div>
                              <p className="text-xs font-semibold text-[#0F172A] truncate">
                                {tut.title}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Link
                                href={`/tutorials/${tut.id}`}
                                target="_blank"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-[#7C3AED] hover:bg-purple-50"
                                title="Open tutorial"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </Link>
                              <button
                                type="button"
                                onClick={() => handleDeleteRecord('tutorial', tut.id, tut.title)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                title="Delete tutorial"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
