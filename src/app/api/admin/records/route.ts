import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/adminAuth";
import { supabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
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
  const codeNoSpaces = code.replace(/\s+/g, "");

  const { data: existing } = await supabaseAdmin
    .from("courses")
    .select("*")
    .or(`course_code.ilike.${code},course_code.ilike.${codeNoSpaces}`)
    .maybeSingle();

  if (existing) {
    if (params.fileUrl) {
      const updatePayload: Record<string, any> = {
        file_url: params.fileUrl,
        pdf_storage_url: params.fileUrl,
      };
      const { error: uErr } = await supabaseAdmin
        .from("courses")
        .update(updatePayload)
        .eq("id", existing.id);

      // Graceful fallback if migration 07 (`file_url`) hasn't been run yet
      if (uErr && uErr.message?.includes("file_url")) {
        await supabaseAdmin
          .from("courses")
          .update({ pdf_storage_url: params.fileUrl })
          .eq("id", existing.id);
      }
    }
    return existing;
  }

  const department = inferDepartment(code, params.department);
  const fullInsert: Record<string, any> = {
    course_code: code,
    course_title: params.courseTitle?.trim() || code,
    department,
    level: params.level || "400",
    semester: params.semester || "First",
    description: params.description || null,
    file_url: params.fileUrl || null,
    pdf_storage_url: params.fileUrl || null,
  };

  const { data: inserted, error } = await supabaseAdmin
    .from("courses")
    .insert(fullInsert)
    .select("*")
    .single();

  if (!error && inserted) return inserted;

  // Fallback if migration 07 columns (file_url/level/semester/description) aren't added yet
  const minimalInsert = {
    course_code: code,
    course_title: params.courseTitle?.trim() || code,
    department,
    pdf_storage_url: params.fileUrl || null,
  };
  const { data: fallbackRow, error: fbErr } = await supabaseAdmin
    .from("courses")
    .insert(minimalInsert)
    .select("*")
    .single();

  if (fbErr || !fallbackRow) {
    throw new Error(fbErr?.message || error?.message || "Failed to create course in Supabase.");
  }
  return fallbackRow;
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

    return NextResponse.json({
      courses: coursesRes.data || [],
      slides,
      pastQuestions,
      tutorials,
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
        file_url: fileUrl,
        pdf_url: fileUrl,
        total_pages: Number(body.total_pages) || 20,
        file_size: String(body.file_size || "2.0 MB"),
        is_verified: body.is_verified ?? true,
      };

      let { data, error } = await supabaseAdmin
        .from("course_slides")
        .insert(slidePayload)
        .select("*")
        .single();

      // Fallback if migration 07 `file_url` column isn't added yet
      if (error && error.message?.includes("file_url")) {
        const { file_url: _omit, ...legacyPayload } = slidePayload;
        const retry = await supabaseAdmin
          .from("course_slides")
          .insert(legacyPayload)
          .select("*")
          .single();
        data = retry.data;
        error = retry.error;
      }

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
      if (!body.course_code || !body.academic_year || !fileUrl) {
        return NextResponse.json(
          {
            error:
              "course_code, academic_year, and file_url are required for past questions.",
          },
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

      const pqPayload: Record<string, any> = {
        course_id: course.id,
        course_code: course.course_code,
        course_title: String(body.course_title || course.course_title).trim(),
        department: inferDepartment(course.course_code, body.department),
        academic_year: String(body.academic_year).trim(),
        semester: String(body.semester || "First"),
        file_url: fileUrl,
        pdf_storage_url: fileUrl,
        exam_type: String(body.exam_type || "First Semester Examination"),
        has_verified_solutions: body.has_verified_solutions ?? true,
        total_pages: Number(body.total_pages) || 8,
        file_size: String(body.file_size || "2.4 MB"),
        examiners: String(body.examiners || "Departmental Examination Board"),
      };

      let { data, error } = await supabaseAdmin
        .from("past_questions")
        .insert(pqPayload)
        .select("*")
        .single();

      // Graceful fallback if optional columns from migration 07 aren't present yet
      if (error && (error.message?.includes("column") || error.code === "PGRST204")) {
        const legacyPayload = {
          course_id: course.id,
          academic_year: String(body.academic_year).trim(),
          semester: String(body.semester || "First"),
          pdf_storage_url: fileUrl,
          exam_type: String(body.exam_type || "First Semester Examination"),
          has_verified_solutions: body.has_verified_solutions ?? true,
          total_pages: Number(body.total_pages) || 8,
          file_size: String(body.file_size || "2.4 MB"),
        };
        const retry = await supabaseAdmin
          .from("past_questions")
          .insert(legacyPayload)
          .select("*")
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error || !data) {
        throw new Error(error?.message || "Failed to insert past question in Supabase.");
      }

      return NextResponse.json({
        success: true,
        recordType: "past_question",
        result: { id: data.id, course_code: course.course_code },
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

      const { data, error } = await supabaseAdmin
        .from("tutorials")
        .insert({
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
        })
        .select("*")
        .single();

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
