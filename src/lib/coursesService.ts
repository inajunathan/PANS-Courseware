import { supabase, isSupabaseConfigured } from "./supabase";
import { coursesData } from "@/data/coursesData";
import {
  Course,
  LectureUnit,
  AcademicLevel,
  Semester,
  Specialization,
} from "@/types";

export interface DbCourseSlide {
  id: string;
  course_id: string;
  unit_number?: number;
  title: string;
  lecturer?: string;
  file_url?: string;
  pdf_url?: string;
  total_pages?: number;
  file_size?: string;
  is_verified?: boolean;
  created_at?: string;
}

function normalizeCodeKey(code: string): string {
  return (code || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function extractLevelFromCode(code: string): AcademicLevel | null {
  const match = (code || "").match(/([1-6])\d{2}/);
  if (match) {
    return `${match[1]}00` as AcademicLevel;
  }
  return null;
}

function formatDate(val?: string | number): string {
  if (!val) return "Recent";
  try {
    return new Date(val).toLocaleDateString();
  } catch {
    return "Recent";
  }
}

/**
 * Normalizes any Supabase course row to the standard Course object.
 * Reads `file_url` (GitHub Releases browser_download_url) first, falling back to `pdf_storage_url`/`pdf_url`.
 */
export function normalizeDbCourse(
  row: any,
  slides: LectureUnit[] = [],
  localFallback?: Course
): Course {
  const code = (
    row.course_code ||
    row.code ||
    row.courseCode ||
    localFallback?.code ||
    "PCH 401"
  ).trim();
  const title = (
    row.course_title ||
    row.title ||
    row.courseTitle ||
    row.name ||
    localFallback?.title ||
    code
  ).trim();
  const department = (
    row.department ||
    row.dept ||
    localFallback?.department ||
    "Faculty of Pharmacy"
  ).trim();
  const codeDerivedLevel = extractLevelFromCode(code);
  const rawDbLevel = row.level
    ? (String(row.level).replace(/L$/i, "") as AcademicLevel)
    : null;
  // Prefer the level embedded in the course code (e.g. PCG 501 -> 500, CHM 101 -> 100)
  // over a stale default '400' column value
  const level: AcademicLevel =
    codeDerivedLevel || rawDbLevel || localFallback?.level || "400";
  const semester: Semester = (row.semester ||
    localFallback?.semester ||
    "First") as Semester;
  const units = Number(
    row.units || row.credit_units || row.creditUnits || localFallback?.units || 3
  );
  const specialization = (row.specialization ||
    department ||
    localFallback?.specialization ||
    "Core Professional") as Specialization;
  const description =
    row.description ||
    localFallback?.description ||
    `Curriculum materials, official lecture slides, and examination archive for ${code} - ${title}.`;
  const leadLecturer =
    row.lead_lecturer || row.lecturer || localFallback?.leadLecturer || "";
  const fileUrl =
    row.file_url ||
    row.pdf_storage_url ||
    row.pdf_url ||
    row.pdfUrl ||
    localFallback?.pdf_storage_url;

  const combinedUnits =
    slides.length > 0
      ? [...slides]
      : localFallback?.lectureUnits
        ? [...localFallback.lectureUnits]
        : [];

  if (fileUrl && !combinedUnits.some((u) => u.pdfUrl === fileUrl)) {
    combinedUnits.unshift({
      id: `${code.toLowerCase().replace(/[^a-z0-9]/g, "-")}-syllabus-pdf`,
      unitNumber: 1,
      title: `${code}: Official Course Material & Lecture Slides`,
      lecturer: "",
      totalPages: 24,
      fileSize: "9.5 MB",
      pdfUrl: fileUrl,
      session: row.academic_session || row.academic_year || row.session || "2025/2026",
      dateUploaded: formatDate(row.created_at),
      isVerified: true,
    });
  }

  const pdfCount =
    combinedUnits.length > 0
      ? combinedUnits.length
      : fileUrl
        ? 1
        : localFallback?.pdfCount || 0;

  return {
    id: localFallback ? localFallback.id : code.toLowerCase().replace(/\s+/g, "-"),
    code,
    title,
    level,
    semester,
    units,
    specialization,
    description,
    leadLecturer,
    department,
    pdfCount,
    pqCount: localFallback?.pqCount ?? 0,
    tutorialCount: localFallback?.tutorialCount ?? 0,
    pdfUrl: fileUrl,
    pdf_storage_url: fileUrl,
    academicYear:
      row.academic_session ||
      row.academic_year ||
      row.session ||
      combinedUnits[0]?.session ||
      localFallback?.academicYear ||
      "2025/2026",
    lectureUnits: combinedUnits,
  };
}

export interface FetchCoursesResult {
  courses: Course[];
  fromDatabase: boolean;
  permissionDenied?: boolean;
  error?: string;
  count?: number;
}

function mapSlideRow(s: any, fallbackUrl?: string): LectureUnit {
  return {
    id: String(s.id),
    unitNumber: s.unit_number || s.unitNumber || 0,
    title: s.title || "Course Lecture Material",
    lecturer: s.lecturer || "",
    totalPages: s.total_pages || s.totalPages || 20,
    fileSize: s.file_size || s.fileSize || "2.0 MB",
    pdfUrl: s.file_url || s.pdf_url || s.pdfUrl || fallbackUrl,
    session: s.academic_session || s.academic_year || s.session || "2025/2026",
    dateUploaded: formatDate(s.created_at),
    isVerified: s.is_verified ?? true,
  };
}

/**
 * Fetches all courses from Supabase PostgreSQL, merging with course_slides
 * and graceful fallback to local catalog data.
 */
export async function fetchCoursesWithStatus(): Promise<FetchCoursesResult> {
  let isPermissionDenied = false;
  let lastError = "";

  if (isSupabaseConfigured) {
    try {
      const { data: dbCourses, error } = await supabase
        .from("courses")
        .select("*");

      if (error) {
        if (
          error.code === "42501" ||
          (error.message || "").toLowerCase().includes("permission denied")
        ) {
          isPermissionDenied = true;
        }
        lastError = error.message;
      } else if (dbCourses && dbCourses.length > 0) {
        const slidesByCourse = new Map<string, LectureUnit[]>();
        try {
          const { data: slides, error: sErr } = await supabase
            .from("course_slides")
            .select("*");

          if (!sErr && slides && slides.length > 0) {
            for (const s of slides) {
              const cid = String(
                s.course_id || s.courseId || s.course_code || ""
              )
                .toLowerCase()
                .trim();
              if (!slidesByCourse.has(cid)) slidesByCourse.set(cid, []);
              slidesByCourse.get(cid)!.push(mapSlideRow(s));
            }
          }
        } catch {
          // Optional slides query
        }

        const courseMap = new Map<string, Course>();
        for (const local of coursesData) {
          courseMap.set(normalizeCodeKey(local.code), { ...local });
        }

        for (const dbCourse of dbCourses) {
          const code = dbCourse.course_code || dbCourse.code || "";
          const key = normalizeCodeKey(code);
          const existing = courseMap.get(key);
          const courseSlides =
            slidesByCourse.get(String(dbCourse.id).toLowerCase()) ||
            slidesByCourse.get(key) ||
            [];
          courseSlides.sort(
            (a, b) => (a.unitNumber || 0) - (b.unitNumber || 0)
          );

          courseMap.set(key, normalizeDbCourse(dbCourse, courseSlides, existing));
        }

        return {
          courses: Array.from(courseMap.values()),
          fromDatabase: true,
          count: dbCourses.length,
        };
      }
    } catch (err: any) {
      lastError = err?.message || "Supabase fetch error";
    }
  }

  // Client-side fetch to /api/courses
  if (typeof window !== "undefined") {
    try {
      const res = await fetch("/api/courses");
      if (res.ok) {
        const json = await res.json();
        if (json.courses && json.courses.length > 0 && json.fromDatabase) {
          return {
            courses: json.courses,
            fromDatabase: true,
            count: json.count || json.courses.length,
          };
        }
        if (json.permissionDenied) {
          isPermissionDenied = true;
          lastError = json.error || "Permission denied for table courses";
        }
      }
    } catch {
      // Fallback below
    }
  }

  return {
    courses: coursesData,
    fromDatabase: false,
    permissionDenied: isPermissionDenied,
    error: lastError || undefined,
  };
}

export async function fetchAllCourses(): Promise<Course[]> {
  const result = await fetchCoursesWithStatus();
  return result.courses;
}

export async function fetchCourseByCode(
  courseCode: string
): Promise<Course | null> {
  const rawCode = (courseCode || "").toLowerCase().trim();
  const normalizedKey = normalizeCodeKey(rawCode);

  const local = coursesData.find(
    (c) =>
      c.id.toLowerCase() === rawCode ||
      normalizeCodeKey(c.code) === normalizedKey ||
      c.code.toLowerCase().replace(/\s+/g, "-") === rawCode
  );

  if (!isSupabaseConfigured) {
    return local || null;
  }

  try {
    const cleanCode = local ? local.code : courseCode.replace(/-/g, " ");
    const codeNoSpaces = cleanCode.replace(/\s+/g, "");

    const { data: dbCourse, error } = await supabase
      .from("courses")
      .select("*")
      .or(
        `course_code.ilike.%${cleanCode}%,course_code.ilike.%${codeNoSpaces}%`
      )
      .maybeSingle();

    if (!error && dbCourse) {
      let slides: LectureUnit[] = [];
      try {
        const { data: slidesData, error: sErr } = await supabase
          .from("course_slides")
          .select("*")
          .eq("course_id", dbCourse.id)
          .order("created_at", { ascending: true });

        if (!sErr && slidesData) {
          slides = slidesData.map((s: any) =>
            mapSlideRow(s, dbCourse.file_url || dbCourse.pdf_storage_url)
          );
        }
      } catch {
        // Optional slides query
      }

      return normalizeDbCourse(dbCourse, slides, local);
    }
  } catch (err) {
    console.warn("Supabase fetchCourseByCode error, using local fallback:", err);
  }

  return local || null;
}

export interface UnitWithCourse {
  unit: LectureUnit;
  course: Course;
}

export async function fetchLectureUnitById(
  unitId: string
): Promise<UnitWithCourse | null> {
  const cleanId = (unitId || "").toLowerCase().trim();

  if (isSupabaseConfigured) {
    try {
      const { data: slideRow, error } = await supabase
        .from("course_slides")
        .select("*")
        .eq("id", unitId)
        .maybeSingle();

      if (!error && slideRow) {
        let parentCourse: Course | null = null;
        if (slideRow.course_id) {
          const { data: courseRow } = await supabase
            .from("courses")
            .select("*")
            .eq("id", slideRow.course_id)
            .maybeSingle();
          if (courseRow) {
            parentCourse = normalizeDbCourse(courseRow, []);
          }
        }

        const courseCode = parentCourse?.code || "PCH 401";
        const fallbackCourse: Course = parentCourse || {
          id: courseCode.toLowerCase().replace(/\s+/g, "-"),
          code: courseCode,
          title: courseCode,
          level: extractLevelFromCode(courseCode) || "400",
          semester: "First",
          units: 3,
          specialization: "Core Professional",
          description: `Verified course syllabus for ${courseCode}.`,
          leadLecturer: "",
          department: "Faculty of Pharmacy",
          pdfCount: 1,
          pqCount: 0,
          tutorialCount: 0,
          pdf_storage_url: slideRow.file_url || slideRow.pdf_url,
          lectureUnits: [],
        };

        const unit = mapSlideRow(slideRow, fallbackCourse.pdf_storage_url);
        return { unit, course: fallbackCourse };
      }

      const { data: courseById } = await supabase
        .from("courses")
        .select("*")
        .eq("id", unitId)
        .maybeSingle();

      const courseByIdUrl = courseById?.file_url || courseById?.pdf_storage_url;
      if (courseById && courseByIdUrl) {
        const parentCourse = normalizeDbCourse(courseById, []);
        const unit: LectureUnit = {
          id: unitId,
          unitNumber: 0,
          title: `${parentCourse.code}: Official Course Material & Lecture Slides`,
          lecturer: "",
          totalPages: 24,
          fileSize: "9.5 MB",
          pdfUrl: courseByIdUrl,
          session: courseById.academic_session || "2025/2026",
          dateUploaded: formatDate(courseById.created_at),
          isVerified: true,
        };
        return { unit, course: parentCourse };
      }

      const possibleCourseCode = cleanId
        .replace(/-syllabus-pdf$/, "")
        .replace(/-/g, " ");
      const possibleCodeNoSpaces = possibleCourseCode.replace(/\s+/g, "");
      const { data: courseRow } = await supabase
        .from("courses")
        .select("*")
        .or(
          `course_code.ilike.%${possibleCourseCode}%,course_code.ilike.%${possibleCodeNoSpaces}%`
        )
        .maybeSingle();

      const courseRowUrl = courseRow?.file_url || courseRow?.pdf_storage_url;
      if (courseRow && courseRowUrl) {
        const parentCourse = normalizeDbCourse(courseRow, []);
        const unit: LectureUnit = {
          id: cleanId,
          unitNumber: 0,
          title: `${parentCourse.code}: Official Course Material & Lecture Slides`,
          lecturer: "",
          totalPages: 24,
          fileSize: "9.5 MB",
          pdfUrl: courseRowUrl,
          session: courseRow.academic_session || "2025/2026",
          dateUploaded: formatDate(courseRow.created_at),
          isVerified: true,
        };
        return { unit, course: parentCourse };
      }
    } catch (err) {
      console.warn(
        "Supabase fetchLectureUnitById error, checking local fallback:",
        err
      );
    }
  }

  for (const c of coursesData) {
    const found = c.lectureUnits.find(
      (u) => u.id.toLowerCase() === cleanId || String(u.unitNumber) === cleanId
    );
    if (found) {
      return { unit: found, course: c };
    }
  }

  return null;
}
