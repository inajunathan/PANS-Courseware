import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import { searchCourseware } from "@/lib/searchService";
import { inferDepartment } from "@/lib/pastQuestionsService";

export const dynamic = "force-dynamic";

/**
 * Free Search API:
 * Uses Supabase PostgreSQL Full-Text Search (tsvector + GIN index from migration 07),
 * falling back seamlessly to Fuse.js fuzzy search if FTS columns aren't migrated yet.
 */
export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const sp = request.nextUrl.searchParams;
  const query = (sp.get("q") || "").trim();
  const type = (sp.get("type") || "all") as
    | "all"
    | "course"
    | "pdf"
    | "past_question"
    | "tutorial";
  const level = sp.get("level") || "all";
  const semester = sp.get("semester") || "all";
  const department = sp.get("department") || "all";
  const academicYear = sp.get("academicYear") || "all";
  const onlyVerified = sp.get("onlyVerified") === "true";

  if (isSupabaseConfigured && query.length > 0) {
    try {
      const [coursesRes, slidesRes, pqRes, tutRes] = await Promise.all([
        supabaseAdmin
          .from("courses")
          .select("id, course_code, course_title, department, level, semester, description")
          .textSearch("search_vector", query, {
            type: "websearch",
            config: "english",
          })
          .limit(30),
        supabaseAdmin
          .from("course_slides")
          .select("id, title, file_url, pdf_url, file_size, courses(course_code, course_title, department, level, semester)")
          .ilike("title", `%${query}%`)
          .limit(30),
        supabaseAdmin
          .from("past_questions")
          .select(
            "id, course_code, course_title, department, academic_year, semester, exam_type, has_verified_solutions, total_pages, file_size, examiners, courses(course_code, course_title, department)"
          )
          .textSearch("search_vector", query, {
            type: "websearch",
            config: "english",
          })
          .limit(30),
        supabaseAdmin
          .from("tutorials")
          .select(
            "id, title, content_type, tutor_name, duration, views, courses(course_code, course_title, department)"
          )
          .textSearch("search_vector", query, {
            type: "websearch",
            config: "english",
          })
          .limit(30),
      ]);

      // Only use Postgres FTS result if search_vector exists (no column error)
      const hasFtsSchema = !coursesRes.error;
      if (hasFtsSchema) {
        const hits: any[] = [];

        for (const c of (coursesRes.data || []) as any[]) {
          const code = String(c.course_code || "").trim();
          const lvlMatch = code.match(/([1-6])\d{2}/);
          const lvl = String(c.level || (lvlMatch ? `${lvlMatch[1]}00` : "400")).replace(/L$/i, "");
          hits.push({
            objectID: `course-${c.id}`,
            type: "course",
            title: c.course_title || code,
            code,
            subtitle: `${code} • ${lvl}L • ${c.semester || "First"} Semester`,
            description:
              c.description ||
              `Curriculum materials and lecture slides for ${code}.`,
            level: lvl,
            semester: c.semester || "First",
            department: c.department || inferDepartment(code),
            url: `/courses/${code.toLowerCase().replace(/\s+/g, "-")}`,
            badge: `${lvl}L`,
            badgeColor: "purple",
            metadata: {},
            keywords: [],
          });
        }

        for (const s of (slidesRes.data || []) as any[]) {
          const code = String(s.courses?.course_code || "COURSE").trim();
          const courseTitle = String(s.courses?.course_title || code).trim();
          const dept = String(s.courses?.department || inferDepartment(code));
          const lvlMatch = code.match(/([1-6])\d{2}/);
          const lvl = lvlMatch
            ? `${lvlMatch[1]}00`
            : String(s.courses?.level || "400").replace(/L$/i, "");
          const fileUrl = String(s.file_url || s.pdf_url || "").toLowerCase();
          const badge = fileUrl.endsWith(".pptm")
            ? "PPTM"
            : fileUrl.endsWith(".pptx") || fileUrl.endsWith(".ppt")
              ? "PPTX"
              : fileUrl.endsWith(".docx") || fileUrl.endsWith(".doc")
                ? "DOCX"
                : "PDF";
          hits.push({
            objectID: `pdf-${s.id}`,
            type: "pdf",
            title: s.title,
            code,
            subtitle: `${code} • ${courseTitle}${s.file_size ? ` • ${s.file_size}` : ""}`,
            description: `${badge} lecture material for ${code} (${lvl}L ${dept}).`,
            level: lvl,
            semester: s.courses?.semester || "First",
            department: dept,
            url: `/viewer/${s.id}`,
            badge,
            badgeColor: "emerald",
            metadata: { fileSize: s.file_size },
            keywords: [],
          });
        }

        for (const pq of (pqRes.data || []) as any[]) {
          const code = String(pq.course_code || pq.courses?.course_code || "PCH 401").trim();
          const title = String(pq.course_title || pq.courses?.course_title || code).trim();
          const lvlMatch = code.match(/([1-6])\d{2}/);
          const lvl = lvlMatch ? `${lvlMatch[1]}00` : "400";
          hits.push({
            objectID: `pq-${pq.id}`,
            type: "past_question",
            title: `${code} ${pq.exam_type || "Examination Paper"}`,
            code,
            subtitle: `${title} • ${pq.academic_year || ""}`,
            description:
              pq.examiners &&
              String(pq.examiners).trim().toLowerCase() !==
                "departmental examination board"
                ? `Past examination paper • ${pq.examiners}.`
                : `Past examination paper (${pq.academic_year || ""}).`,
            level: lvl,
            semester: pq.semester || "First",
            department: pq.department || pq.courses?.department || inferDepartment(code),
            academicYear: pq.academic_year || "",
            url: `/past-questions/${pq.id}`,
            badge: `${lvl}L Exam Paper`,
            badgeColor: "blue",
            metadata: {
              hasVerifiedSolutions: Boolean(pq.has_verified_solutions),
              fileSize: pq.file_size,
              totalPages: pq.total_pages,
            },
            keywords: [],
          });
        }

        for (const tut of (tutRes.data || []) as any[]) {
          const code = String(tut.courses?.course_code || "PCH 401").trim();
          const dept = String(tut.courses?.department || inferDepartment(code));
          const lvlMatch = code.match(/([1-6])\d{2}/);
          const lvl = lvlMatch ? `${lvlMatch[1]}00` : "400";
          hits.push({
            objectID: `tut-${tut.id}`,
            type: "tutorial",
            title: tut.title,
            code,
            subtitle: `${code} • ${dept} • ${tut.tutor_name || "PANS Tutor"}`,
            description: `Academic ${tut.content_type === "video" ? "YouTube video tutorial" : "written study guide"}.`,
            level: lvl,
            department: dept,
            url: `/tutorials/${tut.id}`,
            badge: tut.duration || (tut.content_type === "video" ? "Video" : "Guide"),
            badgeColor: "amber",
            metadata: {
              duration: tut.duration,
              views: tut.views,
              tutor: tut.tutor_name,
            },
            keywords: [],
          });
        }

        if (hits.length > 0) {
          const filtered = hits.filter((r) => {
            if (level !== "all" && r.level !== level) return false;
            if (semester !== "all" && r.semester && r.semester.toLowerCase() !== semester.toLowerCase()) return false;
            if (department !== "all" && !r.department.toLowerCase().includes(department.toLowerCase())) return false;
            if (academicYear !== "all" && r.academicYear !== academicYear) return false;
            if (onlyVerified && !r.metadata?.hasVerifiedSolutions) return false;
            return true;
          });

          const facets = {
            all: filtered.length,
            courses: filtered.filter((r) => r.type === "course").length,
            pdfs: filtered.filter((r) => r.type === "pdf").length,
            pastQuestions: filtered.filter((r) => r.type === "past_question").length,
            tutorials: filtered.filter((r) => r.type === "tutorial").length,
          };

          const finalHits =
            type !== "all" ? filtered.filter((r) => r.type === type) : filtered;

          return NextResponse.json({
            hits: finalHits,
            totalHits: finalHits.length,
            facets,
            source: "supabase_fts",
            executionTimeMs: Date.now() - startTime,
          });
        }
      }
    } catch {
      // Fallback to Fuse.js search below
    }
  }

  const fuseResult = await searchCourseware(query, {
    type,
    level,
    semester,
    department,
    academicYear,
    onlyVerified,
  });

  return NextResponse.json(fuseResult);
}
