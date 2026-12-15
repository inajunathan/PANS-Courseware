/**
 * PANS Courseware — Upload Past Question PDF to GitHub Releases & Save in Supabase
 */
import fs from "fs";
import path from "path";
import {
  loadEnv,
  parseArgs,
  getSupabaseScriptClient,
  uploadFileToGitHubRelease,
} from "./_github_supabase_helper.mjs";

loadEnv();

async function uploadPastQuestion() {
  const args = parseArgs();

  const rawFile = args.file;
  if (!rawFile) {
    console.error('Error: specify --file="pq.pdf" --code="PCH 401" --year="2024/2025"');
    process.exit(1);
  }

  const filePath = path.isAbsolute(rawFile)
    ? rawFile
    : path.resolve(process.cwd(), rawFile);
  if (!fs.existsSync(filePath)) {
    console.error(`Error: File not found at ${filePath}`);
    process.exit(1);
  }

  const courseCode = (args.code || "PCH 401").trim().toUpperCase();
  const courseTitle = (args.title || `${courseCode} Examination Paper`).trim();
  const academicYear = (args.year || "2024/2025").trim();
  const semester = (args.semester || "First").trim();
  const examType = (args.examType || "First Semester Examination").trim();
  const totalPages = parseInt(args.pages || "8", 10) || 8;

  console.log(`\n1/2 Uploading ${path.basename(filePath)} to GitHub Releases...`);
  const uploaded = await uploadFileToGitHubRelease({
    filePath,
    courseCode,
    title: `${academicYear}-${examType}`,
    category: "past-questions",
  });
  const fileSizeStr = `${(uploaded.sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  console.log(`Uploaded to GitHub Releases: ${uploaded.browserDownloadUrl}`);

  console.log("2/2 Saving past question record in Supabase PostgreSQL...");
  const supabase = getSupabaseScriptClient();

  let { data: courseRow } = await supabase
    .from("courses")
    .select("id")
    .ilike("course_code", courseCode)
    .maybeSingle();

  if (!courseRow) {
    const { data: newCourse, error: cErr } = await supabase
      .from("courses")
      .insert({
        course_code: courseCode,
        course_title: courseTitle,
        department: "Faculty of Pharmacy",
      })
      .select("id")
      .single();
    if (cErr) throw new Error(cErr.message);
    courseRow = newCourse;
  }

  let { data, error } = await supabase
    .from("past_questions")
    .insert({
      course_id: courseRow.id,
      course_code: courseCode,
      course_title: courseTitle,
      academic_year: academicYear,
      semester,
      file_url: uploaded.browserDownloadUrl,
      pdf_storage_url: uploaded.browserDownloadUrl,
      exam_type: examType,
      has_verified_solutions: args.verified !== "false",
      total_pages: totalPages,
      file_size: fileSizeStr,
    })
    .select("id")
    .single();

  if (error && (error.message?.includes("column") || error.code === "PGRST204")) {
    const retry = await supabase
      .from("past_questions")
      .insert({
        course_id: courseRow.id,
        academic_year: academicYear,
        semester,
        pdf_storage_url: uploaded.browserDownloadUrl,
        exam_type: examType,
        has_verified_solutions: args.verified !== "false",
        total_pages: totalPages,
        file_size: fileSizeStr,
      })
      .select("id")
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw new Error(error.message);
  console.log(`\nSUCCESS! Past Question saved (ID: ${data.id})`);
}

uploadPastQuestion().catch((err) => {
  console.error("Upload failed:", err.message);
  process.exit(1);
});
