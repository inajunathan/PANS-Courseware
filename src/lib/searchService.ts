import Fuse from "fuse.js";
import { coursesData } from "@/data/coursesData";
import { pastQuestionsData } from "@/data/pastQuestionsData";
import { tutorialsData } from "@/data/tutorialsData";
import { inferDepartment } from "./pastQuestionsService";
import { Course } from "@/types";
import { isSupabaseConfigured, supabase } from "./supabase";

export type SearchRecordType = "course" | "past_question" | "tutorial";

export interface UnifiedSearchRecord {
  objectID: string;
  type: SearchRecordType;
  title: string;
  code: string;
  subtitle: string;
  description: string;
  level: string;
  semester?: string;
  department: string;
  academicYear?: string;
  specialization?: string;
  url: string;
  badge: string;
  badgeColor: "purple" | "blue" | "emerald" | "amber";
  metadata: {
    units?: number;
    pdfCount?: number;
    pqCount?: number;
    tutorialCount?: number;
    hasVerifiedSolutions?: boolean;
    duration?: string;
    views?: number;
    tutor?: string;
    fileSize?: string;
    totalPages?: number;
  };
  keywords: string[];
}

export interface SearchFilters {
  type?: SearchRecordType | "all";
  level?: string;
  semester?: string;
  department?: string;
  academicYear?: string;
  onlyVerified?: boolean;
}

export interface SearchFacetCounts {
  all: number;
  courses: number;
  pastQuestions: number;
  tutorials: number;
}

export interface SearchResponse {
  hits: UnifiedSearchRecord[];
  totalHits: number;
  facets: SearchFacetCounts;
  source: "supabase_fts" | "fuse_js";
  executionTimeMs: number;
}

function buildLocalSearchIndex(): UnifiedSearchRecord[] {
  const records: UnifiedSearchRecord[] = [];

  for (const c of coursesData) {
    const lectureKeywords = c.lectureUnits.map((u) => u.title).join(" ");
    records.push({
      objectID: `course-${c.id}`,
      type: "course",
      title: c.title,
      code: c.code,
      subtitle: `${c.code} • ${c.level}L • ${c.semester} Semester`,
      description: c.description,
      level: c.level,
      semester: c.semester,
      department: c.department,
      specialization: c.specialization,
      url: `/courses/${c.id}`,
      badge: `${c.level}L`,
      badgeColor: "purple",
      metadata: {
        pdfCount: c.pdfCount,
        pqCount: c.pqCount,
        tutorialCount: c.tutorialCount,
      },
      keywords: [
        c.code.toLowerCase(),
        c.code.toLowerCase().replace(/\s+/g, ""),
        c.title.toLowerCase(),
        c.department.toLowerCase(),
        c.specialization.toLowerCase(),
        lectureKeywords.toLowerCase(),
        `${c.level}l`,
        `${c.level} level`,
      ],
    });
  }

  for (const pq of pastQuestionsData) {
    records.push({
      objectID: `pq-${pq.id}`,
      type: "past_question",
      title: `${pq.courseCode} ${pq.examType}`,
      code: pq.courseCode,
      subtitle: `${pq.courseTitle} • ${pq.session}`,
      description: `Official past examination paper by ${pq.examiners}. Includes ${pq.totalPages} pages (${pq.fileSize}).`,
      level: pq.level,
      semester: pq.semester,
      department: pq.department || inferDepartment(pq.courseCode),
      academicYear: pq.session.replace(" Session", "").trim(),
      url: `/past-questions/${pq.id}`,
      badge: `${pq.level}L Exam Paper`,
      badgeColor: "blue",
      metadata: {
        hasVerifiedSolutions: pq.hasVerifiedSolutions,
        fileSize: pq.fileSize,
        totalPages: pq.totalPages,
      },
      keywords: [
        pq.courseCode.toLowerCase(),
        pq.courseCode.toLowerCase().replace(/\s+/g, ""),
        pq.courseTitle.toLowerCase(),
        pq.session.toLowerCase(),
        pq.examType.toLowerCase(),
        pq.examiners.toLowerCase(),
        `${pq.level}l`,
        "past question",
        "past question paper",
        "exam",
      ],
    });
  }

  for (const tut of tutorialsData) {
    records.push({
      objectID: `tut-${tut.id}`,
      type: "tutorial",
      title: tut.title,
      code: tut.courseCode,
      subtitle: `${tut.courseCode} • ${tut.category} • ${tut.tutor}`,
      description: `Comprehensive video tutorial and revision guide presented by ${tut.tutor} (${tut.tutorRole}). Duration: ${tut.duration}.`,
      level: tut.level,
      department: tut.category,
      specialization: tut.category,
      url: `/tutorials`,
      badge: tut.duration,
      badgeColor: "amber",
      metadata: {
        duration: tut.duration,
        views: tut.views,
        tutor: tut.tutor,
      },
      keywords: [
        tut.title.toLowerCase(),
        tut.courseCode.toLowerCase(),
        tut.courseCode.toLowerCase().replace(/\s+/g, ""),
        tut.category.toLowerCase(),
        tut.tutor.toLowerCase(),
        `${tut.level}l`,
        "tutorial",
        "video lecture",
        "masterclass",
      ],
    });
  }

  return records;
}

let cachedIndex: UnifiedSearchRecord[] | null = null;
let cachedFuse: Fuse<UnifiedSearchRecord> | null = null;
let liveMetadataHydrated = false;

function rebuildFuseInstance(records: UnifiedSearchRecord[]): Fuse<UnifiedSearchRecord> {
  return new Fuse(records, {
    includeScore: true,
    threshold: 0.35,
    ignoreLocation: true,
    minMatchCharLength: 2,
    keys: [
      { name: "code", weight: 3.0 },
      { name: "title", weight: 2.5 },
      { name: "department", weight: 1.5 },
      { name: "specialization", weight: 1.2 },
      { name: "subtitle", weight: 1.2 },
      { name: "description", weight: 0.9 },
      { name: "keywords", weight: 1.4 },
      { name: "academicYear", weight: 1.0 },
      { name: "level", weight: 0.8 },
    ],
  });
}

export function getLocalSearchIndex(): UnifiedSearchRecord[] {
  if (!cachedIndex) {
    cachedIndex = buildLocalSearchIndex();
    cachedFuse = rebuildFuseInstance(cachedIndex);
  }
  return cachedIndex;
}

function getFuseInstance(): Fuse<UnifiedSearchRecord> {
  if (!cachedFuse) {
    cachedFuse = rebuildFuseInstance(getLocalSearchIndex());
  }
  return cachedFuse;
}

/**
 * Dynamically enriches the Fuse.js search index with live courses retrieved from Supabase
 */
export function updateSearchIndexWithCourses(liveCourses: Course[]): void {
  if (!liveCourses || liveCourses.length === 0) return;
  const current = getLocalSearchIndex();
  const otherRecords = current.filter((r) => r.type !== "course");

  const newCourseRecords: UnifiedSearchRecord[] = liveCourses.map((c) => {
    const lectureKeywords = (c.lectureUnits || []).map((u) => u.title).join(" ");
    return {
      objectID: `course-${c.id}`,
      type: "course",
      title: c.title,
      code: c.code,
      subtitle: `${c.code} • ${c.level}L • ${c.semester} Semester`,
      description: c.description,
      level: c.level,
      semester: c.semester,
      department: c.department,
      specialization: c.specialization,
      url: `/courses/${c.code.toLowerCase().replace(/\s+/g, "-")}`,
      badge: `${c.level}L`,
      badgeColor: "purple",
      metadata: {
        pdfCount: c.pdfCount,
        pqCount: c.pqCount,
        tutorialCount: c.tutorialCount,
      },
      keywords: [
        c.code.toLowerCase(),
        c.code.toLowerCase().replace(/\s+/g, ""),
        c.title.toLowerCase(),
        c.department.toLowerCase(),
        c.specialization?.toLowerCase() || "",
        lectureKeywords.toLowerCase(),
        `${c.level}l`,
        `${c.level} level`,
      ],
    };
  });

  cachedIndex = [...newCourseRecords, ...otherRecords];
  cachedFuse = rebuildFuseInstance(cachedIndex);
}

/**
 * Lazily hydrates lightweight Supabase metadata into Fuse.js once per browser session
 */
async function ensureLiveMetadataHydrated(): Promise<void> {
  if (liveMetadataHydrated || !isSupabaseConfigured) return;
  liveMetadataHydrated = true;

  try {
    const [coursesRes, pqRes, tutRes] = await Promise.all([
      supabase
        .from("courses")
        .select("id, course_code, course_title, department, level, semester, description"),
      supabase
        .from("past_questions")
        .select(
          "id, course_code, course_title, department, academic_year, semester, exam_type, has_verified_solutions, total_pages, file_size, examiners, courses(course_code, course_title, department)"
        ),
      supabase
        .from("tutorials")
        .select(
          "id, title, content_type, tutor_name, duration, views, courses(course_code, course_title, department)"
        ),
    ]);

    const current = getLocalSearchIndex();
    const recordMap = new Map<string, UnifiedSearchRecord>();
    for (const r of current) recordMap.set(r.objectID, r);

    if (!coursesRes.error && coursesRes.data?.length) {
      for (const c of coursesRes.data as any[]) {
        const code = String(c.course_code || "").trim();
        if (!code) continue;
        const levelMatch = code.match(/([1-6])\d{2}/);
        const level = String(c.level || (levelMatch ? `${levelMatch[1]}00` : "400")).replace(/L$/i, "");
        const slug = code.toLowerCase().replace(/\s+/g, "-");
        const id = `course-${slug}`;
        recordMap.set(id, {
          objectID: id,
          type: "course",
          title: c.course_title || code,
          code,
          subtitle: `${code} • ${level}L • ${c.semester || "First"} Semester`,
          description:
            c.description ||
            `Curriculum materials, lecture slides, and exam archive for ${code}.`,
          level,
          semester: c.semester || "First",
          department: c.department || inferDepartment(code),
          specialization: c.department || inferDepartment(code),
          url: `/courses/${slug}`,
          badge: `${level}L`,
          badgeColor: "purple",
          metadata: {},
          keywords: [
            code.toLowerCase(),
            code.toLowerCase().replace(/\s+/g, ""),
            String(c.course_title || "").toLowerCase(),
            String(c.department || "").toLowerCase(),
            `${level}l`,
          ],
        });
      }
    }

    if (!pqRes.error && pqRes.data?.length) {
      for (const pq of pqRes.data as any[]) {
        const code = String(pq.course_code || pq.courses?.course_code || "PCH 401").trim();
        const title = String(pq.course_title || pq.courses?.course_title || code).trim();
        const levelMatch = code.match(/([1-6])\d{2}/);
        const level = levelMatch ? `${levelMatch[1]}00` : "400";
        const id = `pq-${pq.id}`;
        recordMap.set(id, {
          objectID: id,
          type: "past_question",
          title: `${code} ${pq.exam_type || "Examination Paper"}`,
          code,
          subtitle: `${title} • ${pq.academic_year || ""}`,
          description: `Official past examination paper by ${pq.examiners || "Departmental Examination Board"}.`,
          level,
          semester: pq.semester || "First",
          department: pq.department || pq.courses?.department || inferDepartment(code),
          academicYear: pq.academic_year || "",
          url: `/past-questions/${pq.id}`,
          badge: `${level}L Exam Paper`,
          badgeColor: "blue",
          metadata: {
            hasVerifiedSolutions: Boolean(pq.has_verified_solutions),
            fileSize: pq.file_size,
            totalPages: pq.total_pages,
          },
          keywords: [
            code.toLowerCase(),
            code.toLowerCase().replace(/\s+/g, ""),
            title.toLowerCase(),
            String(pq.academic_year || "").toLowerCase(),
            "past question exam",
          ],
        });
      }
    }

    if (!tutRes.error && tutRes.data?.length) {
      for (const tut of tutRes.data as any[]) {
        const code = String(tut.courses?.course_code || "PCH 401").trim();
        const dept = String(tut.courses?.department || inferDepartment(code));
        const levelMatch = code.match(/([1-6])\d{2}/);
        const level = levelMatch ? `${levelMatch[1]}00` : "400";
        const id = `tut-${tut.id}`;
        recordMap.set(id, {
          objectID: id,
          type: "tutorial",
          title: tut.title,
          code,
          subtitle: `${code} • ${dept} • ${tut.tutor_name || "PANS Tutor"}`,
          description: `Academic ${tut.content_type === "video" ? "YouTube video tutorial" : "written study guide"} by ${tut.tutor_name || "PANS Academic Committee"}.`,
          level,
          department: dept,
          specialization: dept,
          url: `/tutorials/${tut.id}`,
          badge: tut.duration || (tut.content_type === "video" ? "Video" : "Guide"),
          badgeColor: "amber",
          metadata: {
            duration: tut.duration,
            views: tut.views,
            tutor: tut.tutor_name,
          },
          keywords: [
            String(tut.title || "").toLowerCase(),
            code.toLowerCase(),
            code.toLowerCase().replace(/\s+/g, ""),
            dept.toLowerCase(),
            "tutorial video",
          ],
        });
      }
    }

    cachedIndex = Array.from(recordMap.values());
    cachedFuse = rebuildFuseInstance(cachedIndex);
  } catch {
    // Keep existing local index on error
  }
}

function applyFiltersAndFacets(
  candidates: UnifiedSearchRecord[],
  filters: SearchFilters,
  source: "supabase_fts" | "fuse_js",
  startTime: number
): SearchResponse {
  const matchesNonTypeFilters = (record: UnifiedSearchRecord) => {
    if (
      filters.level &&
      filters.level !== "all" &&
      record.level !== filters.level
    ) {
      return false;
    }
    if (
      filters.semester &&
      filters.semester !== "all" &&
      record.semester &&
      record.semester.toLowerCase() !== filters.semester.toLowerCase()
    ) {
      return false;
    }
    if (filters.department && filters.department !== "all") {
      const target = filters.department.toLowerCase();
      const match =
        record.department.toLowerCase().includes(target) ||
        (record.specialization &&
          record.specialization.toLowerCase().includes(target)) ||
        (target.includes("social") &&
          (record.department.toLowerCase().includes("social") ||
            (record.specialization &&
              record.specialization.toLowerCase().includes("social"))));
      if (!match) return false;
    }
    if (
      filters.academicYear &&
      filters.academicYear !== "all" &&
      record.academicYear !== filters.academicYear
    ) {
      return false;
    }
    if (filters.onlyVerified && !record.metadata.hasVerifiedSolutions) {
      return false;
    }
    return true;
  };

  const nonTypeFiltered = candidates.filter(matchesNonTypeFilters);

  const countCourses = nonTypeFiltered.filter((r) => r.type === "course").length;
  const countPastQuestions = nonTypeFiltered.filter(
    (r) => r.type === "past_question"
  ).length;
  const countTutorials = nonTypeFiltered.filter(
    (r) => r.type === "tutorial"
  ).length;

  const hits =
    filters.type && filters.type !== "all"
      ? nonTypeFiltered.filter((r) => r.type === filters.type)
      : nonTypeFiltered;

  const endTime =
    typeof performance !== "undefined" ? performance.now() : Date.now();

  return {
    hits,
    totalHits: hits.length,
    facets: {
      all: countCourses + countPastQuestions + countTutorials,
      courses: countCourses,
      pastQuestions: countPastQuestions,
      tutorials: countTutorials,
    },
    source,
    executionTimeMs: Math.round((endTime - startTime) * 100) / 100,
  };
}

/**
 * Unified Instant Search Function (Free — Powered by Fuse.js over live Supabase metadata, zero Algolia)
 */
export async function searchCourseware(
  query: string,
  filters: SearchFilters = {}
): Promise<SearchResponse> {
  const startTime =
    typeof performance !== "undefined" ? performance.now() : Date.now();

  await ensureLiveMetadataHydrated();

  const cleanQuery = query.trim();
  const allRecords = getLocalSearchIndex();

  if (!cleanQuery) {
    return applyFiltersAndFacets(allRecords, filters, "fuse_js", startTime);
  }

  // Exact/prefix code matches first (e.g. "PCH 401" or "pch401"), followed by Fuse.js fuzzy matches
  const qNoSpace = cleanQuery.toLowerCase().replace(/\s+/g, "");
  const exactMatches: UnifiedSearchRecord[] = [];
  const exactIds = new Set<string>();

  for (const rec of allRecords) {
    const codeNoSpace = rec.code.toLowerCase().replace(/\s+/g, "");
    if (codeNoSpace === qNoSpace || codeNoSpace.startsWith(qNoSpace)) {
      exactMatches.push(rec);
      exactIds.add(rec.objectID);
    }
  }

  const fuseResults = getFuseInstance()
    .search(cleanQuery)
    .map((r) => r.item)
    .filter((item) => !exactIds.has(item.objectID));

  return applyFiltersAndFacets(
    [...exactMatches, ...fuseResults],
    filters,
    "fuse_js",
    startTime
  );
}
