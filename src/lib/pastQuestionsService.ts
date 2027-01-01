import { supabase, isSupabaseConfigured } from "./supabase";
import { pastQuestionsData } from "@/data/pastQuestionsData";

export interface DbPastQuestion {
  id: string;
  course_code: string;
  course_title: string;
  academic_year: string;
  department: string;
  file_url?: string;
  pdf_storage_url: string;
  exam_type?: string;
  semester?: string;
  has_verified_solutions?: boolean;
  total_pages?: number;
  file_size?: string;
  examiners?: string;
  download_count?: number;
  created_at?: string;
}

export interface PastQuestionFilterOptions {
  courseCode?: string;
  academicYear?: string;
  department?: string;
  semester?: string;
  searchQuery?: string;
  onlyVerified?: boolean;
}

export function inferDepartment(
  courseCode: string,
  explicitDept?: string
): string {
  if (explicitDept && explicitDept !== "College of Pharmacy") return explicitDept;
  const prefix = (courseCode || "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 3);
  switch (prefix) {
    case "PCH":
      return "Department of Pharmaceutical Chemistry";
    case "PCO":
    case "PHA":
      return "Department of Pharmacology & Toxicology";
    case "PCT":
      return "Department of Pharmaceutics & Pharmaceutical Technology";
    case "PCG":
      return "Department of Pharmacognosy";
    case "PCP":
    case "PCL":
      return "Department of Clinical Pharmacy";
    case "PMB":
      return "Pharmaceutical Microbiology and Biotechnology";
    case "SAP":
    case "PSA":
      return "Department of Social & Administrative Pharmacy";
    case "CHM":
      return "Department of Chemistry";
    case "MTH":
      return "Department of Mathematics";
    case "BIO":
      return "Department of Biological Sciences";
    case "PHY":
      return "Department of Physics";
    default:
      return "Department of Pharmacy";
  }
}

function normalizeLocalPq(pq: (typeof pastQuestionsData)[0]): DbPastQuestion {
  return {
    id: pq.id,
    course_code: pq.courseCode,
    course_title: pq.courseTitle,
    academic_year: pq.session.replace(" Session", "").trim(),
    department: pq.department || inferDepartment(pq.courseCode),
    file_url: "/sample-past-question.pdf",
    pdf_storage_url: "/sample-past-question.pdf",
    exam_type: pq.examType,
    semester: pq.semester,
    has_verified_solutions: pq.hasVerifiedSolutions,
    total_pages: pq.totalPages,
    file_size: pq.fileSize,
    examiners: pq.examiners,
    download_count: pq.downloadCount,
    created_at: new Date().toISOString(),
  };
}

/**
 * Normalizes a Supabase past_questions row to DbPastQuestion.
 * Prefers `file_url` (GitHub Releases browser_download_url), falling back to `pdf_storage_url`.
 */
export function normalizeDbPastQuestion(row: any): DbPastQuestion {
  const courseCode = (
    row.course_code ||
    row.courses?.course_code ||
    row.code ||
    row.courseCode ||
    "PCH 401"
  ).trim();
  const courseTitle = (
    row.course_title ||
    row.courses?.course_title ||
    row.title ||
    row.courseTitle ||
    `${courseCode} Examination Paper`
  ).trim();
  const department = (
    row.department ||
    row.courses?.department ||
    row.dept ||
    inferDepartment(courseCode)
  ).trim();
  const academicYear = (
    row.academic_year ||
    row.academicYear ||
    row.year ||
    row.session ||
    "2024/2025"
  ).trim();
  const resolvedUrl =
    row.file_url ||
    row.pdf_storage_url ||
    row.pdf_url ||
    row.url ||
    "/sample-past-question.pdf";

  return {
    id: String(row.id),
    course_code: courseCode,
    course_title: courseTitle,
    academic_year: academicYear,
    department,
    file_url: resolvedUrl,
    pdf_storage_url: resolvedUrl,
    exam_type: row.exam_type || row.examType || "Examination Paper",
    semester: row.semester || "First",
    has_verified_solutions: row.has_verified_solutions ?? true,
    total_pages: row.total_pages || row.totalPages || 8,
    file_size: row.file_size || row.fileSize || "2.4 MB",
    examiners:
      row.examiners &&
      String(row.examiners).trim().toLowerCase() !== "departmental examination board"
        ? String(row.examiners).trim()
        : "",
    download_count: row.download_count || row.downloadCount || 0,
    created_at: row.created_at || new Date().toISOString(),
  };
}

export async function fetchPastQuestions(
  filters: PastQuestionFilterOptions = {}
): Promise<{ data: DbPastQuestion[]; fromDatabase: boolean }> {
  const hasActiveFilter = Boolean(
    (filters.courseCode && filters.courseCode !== "all") ||
      (filters.academicYear && filters.academicYear !== "all") ||
      (filters.department && filters.department !== "all") ||
      (filters.semester && filters.semester !== "all") ||
      filters.searchQuery?.trim() ||
      filters.onlyVerified
  );

  if (isSupabaseConfigured) {
    try {
      let query = supabase
        .from("past_questions")
        .select("*, courses(course_code, course_title, department)");

      if (filters.academicYear && filters.academicYear !== "all") {
        query = query.eq("academic_year", filters.academicYear);
      }

      if (filters.semester && filters.semester !== "all") {
        query = query.eq("semester", filters.semester);
      }

      if (filters.onlyVerified) {
        query = query.eq("has_verified_solutions", true);
      }

      const { data, error } = await query;

      if (!error && data) {
        let normalized = data.map(normalizeDbPastQuestion);

        if (filters.courseCode && filters.courseCode !== "all") {
          const q = filters.courseCode.toLowerCase().replace(/\s+/g, "");
          normalized = normalized.filter((p) =>
            p.course_code.toLowerCase().replace(/\s+/g, "").includes(q)
          );
        }

        if (filters.department && filters.department !== "all") {
          const d = filters.department.toLowerCase();
          normalized = normalized.filter((p) => {
            const pDept = p.department.toLowerCase();
            if (d.includes("social")) {
              return pDept.includes("social") || pDept.includes("administrative");
            }
            return pDept.includes(d);
          });
        }

        if (filters.searchQuery?.trim()) {
          const q = filters.searchQuery.toLowerCase().trim();
          normalized = normalized.filter(
            (p) =>
              p.course_code.toLowerCase().includes(q) ||
              p.course_title.toLowerCase().includes(q) ||
              p.department.toLowerCase().includes(q) ||
              p.academic_year.toLowerCase().includes(q)
          );
        }

        if (normalized.length > 0 || hasActiveFilter) {
          return { data: normalized, fromDatabase: true };
        }
      }
    } catch (err) {
      console.warn(
        "Supabase past_questions fetch error, using local fallback:",
        err
      );
    }
  }

  // Client-side API fallback
  if (typeof window !== "undefined") {
    try {
      const res = await fetch("/api/past-questions");
      if (res.ok) {
        const json = await res.json();
        if (json.fromDatabase && Array.isArray(json.data)) {
          let list: DbPastQuestion[] = json.data;

          if (filters.courseCode && filters.courseCode !== "all") {
            const q = filters.courseCode.toLowerCase().replace(/\s+/g, "");
            list = list.filter((p) =>
              p.course_code.toLowerCase().replace(/\s+/g, "").includes(q)
            );
          }
          if (filters.academicYear && filters.academicYear !== "all") {
            list = list.filter((p) => p.academic_year === filters.academicYear);
          }
          if (filters.department && filters.department !== "all") {
            const d = filters.department.toLowerCase();
            list = list.filter((p) => {
              const pDept = p.department.toLowerCase();
              if (d.includes("social")) {
                return (
                  pDept.includes("social") || pDept.includes("administrative")
                );
              }
              return pDept.includes(d);
            });
          }
          if (filters.semester && filters.semester !== "all") {
            list = list.filter((p) => p.semester === filters.semester);
          }
          if (filters.onlyVerified) {
            list = list.filter((p) => p.has_verified_solutions);
          }
          if (filters.searchQuery?.trim()) {
            const q = filters.searchQuery.toLowerCase().trim();
            list = list.filter(
              (p) =>
                p.course_code.toLowerCase().includes(q) ||
                p.course_title.toLowerCase().includes(q) ||
                p.department.toLowerCase().includes(q) ||
                p.academic_year.toLowerCase().includes(q)
            );
          }

          return { data: list, fromDatabase: true };
        }
      }
    } catch {
      // Fallback below
    }
  }

  let fallback = pastQuestionsData.map(normalizeLocalPq);

  if (filters.courseCode && filters.courseCode !== "all") {
    const q = filters.courseCode.toLowerCase().replace(/\s+/g, "");
    fallback = fallback.filter((p) =>
      p.course_code.toLowerCase().replace(/\s+/g, "").includes(q)
    );
  }
  if (filters.academicYear && filters.academicYear !== "all") {
    fallback = fallback.filter((p) => p.academic_year === filters.academicYear);
  }
  if (filters.department && filters.department !== "all") {
    const d = filters.department.toLowerCase();
    fallback = fallback.filter((p) => {
      const pDept = p.department.toLowerCase();
      if (d.includes("social")) {
        return pDept.includes("social") || pDept.includes("administrative");
      }
      return pDept.includes(d);
    });
  }
  if (filters.semester && filters.semester !== "all") {
    fallback = fallback.filter((p) => p.semester === filters.semester);
  }
  if (filters.onlyVerified) {
    fallback = fallback.filter((p) => p.has_verified_solutions);
  }
  if (filters.searchQuery?.trim()) {
    const q = filters.searchQuery.toLowerCase();
    fallback = fallback.filter(
      (p) =>
        p.course_code.toLowerCase().includes(q) ||
        p.course_title.toLowerCase().includes(q) ||
        p.academic_year.toLowerCase().includes(q) ||
        p.department.toLowerCase().includes(q)
    );
  }

  return { data: fallback, fromDatabase: false };
}

export async function fetchPastQuestionsByCourse(
  courseCode: string
): Promise<DbPastQuestion[]> {
  const res = await fetchPastQuestions({ courseCode });
  return res.data;
}

export async function fetchPastQuestionById(
  id: string
): Promise<DbPastQuestion | null> {
  const cleanId = (id || "").trim();

  if (isSupabaseConfigured) {
    try {
      const { data, error } = await supabase
        .from("past_questions")
        .select("*, courses(course_code, course_title, department)")
        .eq("id", cleanId)
        .maybeSingle();

      if (!error && data) {
        return normalizeDbPastQuestion(data);
      }
    } catch (err) {
      console.warn("Supabase fetchPastQuestionById error:", err);
    }
  }

  const local = pastQuestionsData.find(
    (p, idx) => p.id === cleanId || String(idx + 1) === cleanId
  );
  if (local) {
    return normalizeLocalPq(local);
  }

  return null;
}
