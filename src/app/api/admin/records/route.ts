import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/adminAuth";
import {
  supabaseAdmin,
  isSupabaseConfigured,
  getSupabaseConfigStatus,
} from "@/lib/supabase";
import { deleteGitHubReleaseAssetByUrl } from "@/lib/githubReleases";
import { inferDepartment } from "@/lib/pastQuestionsService";

export const dynamic = "force-dynamic";

function isValidYouTubeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return (
      host === "youtu.be" ||
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host.endsWith(".youtube-nocookie.com")
    );
  } catch {
    return false;
  }
}

/**
 * Inserts a row into a Supabase table, automatically stripping any optional column
 * if PostgREST reports PGRST204 ("Could not find the '<col>' column ... in the schema cache").
 */
async function insertWithSchemaFallback(
  table: string,
  payload: Record<string, any>
) {
  const working = { ...payload };
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .insert(working)
      .select("*")
      .single();

    if (!error && data) {
      return { data, error: null };
    }

    const msg = error?.message || "";
    const missingColMatch = msg.match(
      /Could not find the '([^']+)' column of/i
    );
    if (missingColMatch && missingColMatch[1] in working) {
      delete working[missingColMatch[1]];
      continue;
    }

    return { data: null, error };
  }
  return {
    data: null,
    error: { message: `Failed to insert into ${table} after schema retries.` },
  };
}

/**
 * Helper: Finds an existing course by course_code or creates one in Supabase.
 */
async function ensureCourseRow(params: {
  courseCode: string;
  courseTitle?: string;
  department?: string;
  level?: string;
  semester?: string;
  description?: string;
  fileUrl?: string;
}) {
  const code = params.courseCode.trim().toUpperCase();
  const codeKey = code.replace(/[^A-Z0-9]/g, "");

  // Fetch all courses and match safely (handles spacing variants like "PCH401" vs "PCH 401"
  // and avoids .maybeSingle() returning null when multiple spacing variants exist)
  const { data: allCourses } = await supabaseAdmin
    .from("courses")
    .select("*");

  const existing =
    (allCourses || []).find(
      (c: any) => String(c.course_code || "").trim().toUpperCase() === code
    ) ||
    (allCourses || []).find(
      (c: any) =>
        String(c.course_code || "")
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, "") === codeKey
    ) ||
    null;

  if (existing) {
    const codeLevelMatch = code.match(/([1-6])\d{2}/);
    const derivedLevel = codeLevelMatch ? `${codeLevelMatch[1]}00` : params.level;
    const updatePayload: Record<string, any> = {};
    if (params.fileUrl) {
      updatePayload.file_url = params.fileUrl;
      updatePayload.pdf_storage_url = params.fileUrl;
    }
    if (derivedLevel && existing.level !== derivedLevel) {
      updatePayload.level = derivedLevel;
    }
    if (Object.keys(updatePayload).length > 0) {
      const { error: uErr } = await supabaseAdmin
        .from("courses")
        .update(updatePayload)
        .eq("id", existing.id);

      // Graceful fallback if migration 07 columns aren't present
      if (uErr && params.fileUrl) {
        await supabaseAdmin
          .from("courses")
          .update({ pdf_storage_url: params.fileUrl })
          .eq("id", existing.id);
      }
    }
    return existing;
  }

  const department = inferDepartment(code, params.department);
  const codeLevelMatch = code.match(/([1-6])\d{2}/);
  const resolvedLevel =
    (codeLevelMatch ? `${codeLevelMatch[1]}00` : null) ||
    params.level ||
    "400";
  const fullInsert: Record<string, any> = {
    course_code: code,
    course_title: params.courseTitle?.trim() || code,
    department,
    level: resolvedLevel,
    semester: params.semester || "First",
    description: params.description || null,
    file_url: params.fileUrl || null,
    pdf_storage_url: params.fileUrl || null,
  };

  const { data: inserted, error } = await insertWithSchemaFallback(
    "courses",
    fullInsert
  );

  if (!error && inserted) return inserted;

  // If a race condition or spacing variant still hit uq_courses_course_code (23505), return the existing row
  const errMsg = error?.message || "";
  if (
    (error as any)?.code === "23505" ||
    errMsg.includes("uq_courses_course_code") ||
    errMsg.includes("duplicate key")
  ) {
    const { data: retryRow } = await supabaseAdmin
      .from("courses")
      .select("*")
      .ilike("course_code", code)
      .limit(1)
      .maybeSingle();
    if (retryRow) return retryRow;
  }

  throw new Error(errMsg || "Failed to create course in Supabase.");
}

/**
 * List current Supabase records for the /admin management dashboard
 */
export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isSupabaseConfigured) {
    return NextResponse.json({
      courses: [],
      slides: [],
      pastQuestions: [],
      tutorials: [],
      supabaseConfigured: false,
    });
  }

  try {
    const [coursesRes, slidesRes, pqsRes, tutorialsRes] = await Promise.all([
      supabaseAdmin
        .from("courses")
        .select("*")
        .order("course_code", { ascending: true }),
      supabaseAdmin
        .from("course_slides")
        .select("*, courses(course_code)")
        .order("created_at", { ascending: false })
        .limit(50),
      supabaseAdmin
        .from("past_questions")
        .select("*, courses(course_code, course_title)")
        .order("created_at", { ascending: false })
        .limit(50),
      supabaseAdmin
        .from("tutorials")
        .select("*, courses(course_code, course_title)")
        .order("created_at", { ascending: false })
        .limit(50),
    ]);

    const slides = (slidesRes.data || []).map((s: any) => ({
      ...s,
      course_code: s.courses?.course_code || s.course_code || "COURSE",
      file_url: s.file_url || s.pdf_url,
    }));

    const pastQuestions = (pqsRes.data || []).map((pq: any) => ({
      ...pq,
      course_code: pq.course_code || pq.courses?.course_code || "COURSE",
      course_title: pq.course_title || pq.courses?.course_title || "Examination Paper",
      file_url: pq.file_url || pq.pdf_storage_url,
    }));

    const tutorials = (tutorialsRes.data || []).map((t: any) => ({
      ...t,
      course_code: t.courses?.course_code || "COURSE",
    }));

    // Collect distinct, live department names directly from Supabase courses & past_questions
    const deptSet = new Set<string>();
    for (const c of coursesRes.data || []) {
      const d = String(c.department || "").trim();
      if (d) deptSet.add(d);
    }
    for (const pq of pqsRes.data || []) {
      const d = String(pq.department || "").trim();
      if (d) deptSet.add(d);
    }
    const departments = Array.from(deptSet).sort((a, b) => a.localeCompare(b));

    return NextResponse.json({
      courses: coursesRes.data || [],
      slides,
      pastQuestions,
      tutorials,
      departments,
      supabaseConfigured: true,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load records from Supabase." },
      { status: 500 }
    );
  }
}

/**
 * Save a Course, Slide, Past Question (with GitHub Releases file_url), or Tutorial (with YouTube video_url) in Supabase
 */
export async function POST(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isSupabaseConfigured) {
    return NextResponse.json(
      {
        error:
          "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY.",
      },
      { status: 503 }
    );
  }

  if (!getSupabaseConfigStatus().serviceKeyConfigured) {
    return NextResponse.json(
      {
        error:
          "SUPABASE_SERVICE_ROLE_KEY is missing in .env.local (or Vercel). Paste your Supabase Secret key (sb_secret_... or service_role) into SUPABASE_SERVICE_ROLE_KEY and restart the dev server so /admin can save records.",
      },
      { status: 503 }
    );
  }

  try {
    const body = await request.json();
    const recordType = String(body?.recordType || "slide");

    if (recordType === "slide") {
      const fileUrl = String(body.file_url || body.pdf_url || "").trim();
      if (!body.course_code || !body.title || !fileUrl) {
        return NextResponse.json(
          { error: "course_code, title, and file_url are required for slides." },
          { status: 400 }
        );
      }

      const course = await ensureCourseRow({
        courseCode: String(body.course_code),
        courseTitle: body.course_title ? String(body.course_title) : undefined,
        department: body.department ? String(body.department) : undefined,
        level: body.level ? String(body.level) : undefined,
        semester: body.semester ? String(body.semester) : undefined,
      });

      const slidePayload: Record<string, any> = {
        course_id: course.id,
        title: String(body.title).trim(),
        academic_session: String(body.academic_session || "2025/2026").trim(),
        file_url: fileUrl,
        pdf_url: fileUrl,
        file_size: String(body.file_size || "2.0 MB"),
      };

      const { data, error } = await insertWithSchemaFallback(
        "course_slides",
        slidePayload
      );

      if (error || !data) {
        throw new Error(error?.message || "Failed to insert slide in Supabase.");
      }

      return NextResponse.json({
        success: true,
        recordType: "slide",
        result: { id: data.id, course_code: course.course_code },
      });
    }

    if (recordType === "past_question") {
      const fileUrl = String(body.file_url || body.pdf_storage_url || "").trim();
      const academicYear = String(body.academic_year || "2025/2026").trim();

      if (!fileUrl) {
        return NextResponse.json(
          {
            error: "file_url is required for past questions.",
          },
          { status: 400 }
        );
      }

      const rawCourseCode = String(body.course_code || "").trim();
      const isCompiled = Boolean(body.is_compiled) || !rawCourseCode;
      const rawLevel = String(body.level || "").trim();
      const hasSpecificLevel = /^[1-6]00$/.test(rawLevel);
      const rawSemester = String(body.semester || "").trim();

      let pqPayload: Record<string, any>;
      let savedCourseCode: string;

      if (!isCompiled && rawCourseCode) {
        const course = await ensureCourseRow({
          courseCode: rawCourseCode,
          courseTitle: body.course_title ? String(body.course_title) : undefined,
          department: body.department ? String(body.department) : undefined,
          level: hasSpecificLevel ? rawLevel : undefined,
          semester: rawSemester || undefined,
        });

        savedCourseCode = course.course_code;
        pqPayload = {
          course_id: course.id,
          course_code: course.course_code,
          course_title: String(
            body.paper_title || body.course_title || course.course_title
          ).trim(),
          department: inferDepartment(course.course_code, body.department),
          academic_year: academicYear,
          semester: rawSemester || "First",
          file_url: fileUrl,
          pdf_storage_url: fileUrl,
          exam_type: String(body.exam_type || "First Semester Examination"),
          has_verified_solutions: body.has_verified_solutions ?? true,
          file_size: String(body.file_size || "2.4 MB"),
          ...(body.examiners ? { examiners: String(body.examiners).trim() } : { examiners: "" }),
          ...(typeof body.total_pages === "number" && body.total_pages > 0
            ? { total_pages: body.total_pages }
            : {}),
        };
      } else {
        // Compiled past question PDF without a specific course — do not create a dummy course row
        savedCourseCode = hasSpecificLevel ? `${rawLevel}L COMPILED` : "COMPILED PQ";
        const defaultTitle = [
          hasSpecificLevel ? `${rawLevel}L` : "",
          rawSemester && rawSemester !== "All" ? `${rawSemester} Semester` : "",
          "Compiled Past Questions",
        ]
          .filter(Boolean)
          .join(" ");

        pqPayload = {
          course_code: savedCourseCode,
          course_title: String(
            body.paper_title || body.course_title || defaultTitle
          ).trim(),
          department:
            String(body.department || "").trim() || "Faculty of Pharmacy",
          academic_year: academicYear,
          semester: rawSemester && rawSemester !== "All" ? rawSemester : "All",
          file_url: fileUrl,
          pdf_storage_url: fileUrl,
          exam_type: String(body.exam_type || "Compiled Past Questions"),
          has_verified_solutions: body.has_verified_solutions ?? true,
          file_size: String(body.file_size || "2.4 MB"),
          ...(body.examiners ? { examiners: String(body.examiners).trim() } : { examiners: "" }),
          ...(typeof body.total_pages === "number" && body.total_pages > 0
            ? { total_pages: body.total_pages }
            : {}),
        };
      }

      const { data, error } = await insertWithSchemaFallback(
        "past_questions",
        pqPayload
      );

      if (error || !data) {
        throw new Error(error?.message || "Failed to insert past question in Supabase.");
      }

      return NextResponse.json({
        success: true,
        recordType: "past_question",
        result: {
          id: data.id,
          course_code: savedCourseCode,
          is_compiled: isCompiled,
        },
      });
    }

    if (recordType === "course") {
      if (!body.course_code || !body.course_title) {
        return NextResponse.json(
          { error: "course_code and course_title are required." },
          { status: 400 }
        );
      }

      const fileUrl = body.file_url || body.pdf_storage_url || undefined;
      const course = await ensureCourseRow({
        courseCode: String(body.course_code),
        courseTitle: String(body.course_title),
        department: body.department ? String(body.department) : undefined,
        level: body.level ? String(body.level) : undefined,
        semester: body.semester ? String(body.semester) : undefined,
        description: body.description ? String(body.description) : undefined,
        fileUrl: fileUrl ? String(fileUrl) : undefined,
      });

      return NextResponse.json({
        success: true,
        recordType: "course",
        result: { id: course.id, course_code: course.course_code },
      });
    }

    if (recordType === "tutorial") {
      if (!body.course_code || !body.title || !body.content_type) {
        return NextResponse.json(
          { error: "course_code, title, and content_type are required." },
          { status: 400 }
        );
      }

      const contentType = body.content_type === "text" ? "text" : "video";
      const videoUrl = body.video_url ? String(body.video_url).trim() : null;

      if (contentType === "video") {
        if (!videoUrl || !isValidYouTubeUrl(videoUrl)) {
          return NextResponse.json(
            {
              error:
                "Please enter a valid Unlisted or Public YouTube URL (youtube.com or youtu.be). Video files are not uploaded directly.",
            },
            { status: 400 }
          );
        }
      }

      const course = await ensureCourseRow({
        courseCode: String(body.course_code),
        courseTitle: body.course_title ? String(body.course_title) : undefined,
        department: body.department ? String(body.department) : undefined,
        level: body.level ? String(body.level) : undefined,
      });

      const { data, error } = await insertWithSchemaFallback("tutorials", {
        course_id: course.id,
        title: String(body.title).trim(),
        content_type: contentType,
        video_url: contentType === "video" ? videoUrl : null,
        written_content:
          contentType === "text"
            ? String(body.written_content || "").trim()
            : null,
        tutor_name: String(body.tutor_name || "PANS Academic Committee").trim(),
        duration: String(
          body.duration || (contentType === "video" ? "30:00" : "15 min read")
        ).trim(),
        views: 0,
      });

      if (error || !data) {
        throw new Error(error?.message || "Failed to insert tutorial in Supabase.");
      }

      return NextResponse.json({
        success: true,
        recordType: "tutorial",
        result: { id: data.id, course_code: course.course_code },
      });
    }

    return NextResponse.json(
      { error: `Unsupported recordType: ${recordType}` },
      { status: 400 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to save record in Supabase." },
      { status: 500 }
    );
  }
}

/**
 * Delete a record from Supabase and clean up its GitHub Release asset if applicable
 */
export async function DELETE(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isSupabaseConfigured) {
    return NextResponse.json(
      { error: "Supabase is not configured." },
      { status: 503 }
    );
  }

  try {
    const body = await request.json();
    const recordType = String(body?.recordType || "");
    const id = String(body?.id || "");

    if (!recordType || !id) {
      return NextResponse.json(
        { error: "recordType and id are required." },
        { status: 400 }
      );
    }

    const tableMap: Record<string, string> = {
      slide: "course_slides",
      past_question: "past_questions",
      course: "courses",
      tutorial: "tutorials",
    };

    const tableName = tableMap[recordType];
    if (!tableName) {
      return NextResponse.json(
        { error: `Unsupported recordType: ${recordType}` },
        { status: 400 }
      );
    }

    // Look up existing row first so we can remove the GitHub Release PDF asset if present
    const { data: existing } = await supabaseAdmin
      .from(tableName)
      .select("*")
      .eq("id", id)
      .maybeSingle();

    const { error } = await supabaseAdmin.from(tableName).delete().eq("id", id);
    if (error) {
      throw new Error(error.message);
    }

    const assetUrl =
      existing?.file_url || existing?.pdf_url || existing?.pdf_storage_url;
    if (assetUrl) {
      await deleteGitHubReleaseAssetByUrl(assetUrl).catch(() => {});
    }

    return NextResponse.json({ success: true, deleted: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to delete record." },
      { status: 500 }
    );
  }
}
