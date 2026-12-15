/**
 * PANS Courseware — Upload Course Syllabus PDF to GitHub Releases & Upsert in Supabase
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

async function uploadCoursePdf() {
  const args = parseArgs();

  const rawFile = args.file;
  if (!rawFile) {
    console.error('Error: specify --file="syllabus.pdf" --code="PCH 401" --title="Course Title"');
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
  const courseTitle = (args.title || courseCode).trim();
  const department = (args.department || "Faculty of Pharmacy").trim();

  console.log(`\n1/2 Uploading ${path.basename(filePath)} to GitHub Releases...`);
  const uploaded = await uploadFileToGitHubRelease({
    filePath,
    courseCode,
    title: "syllabus",
    category: "courses",
  });
  console.log(`Uploaded to GitHub Releases: ${uploaded.browserDownloadUrl}`);

  console.log("2/2 Upserting course record in Supabase PostgreSQL...");
  const supabase = getSupabaseScriptClient();

  let { data, error } = await supabase
    .from("courses")
    .upsert(
      {
        course_code: courseCode,
        course_title: courseTitle,
        department,
        file_url: uploaded.browserDownloadUrl,
        pdf_storage_url: uploaded.browserDownloadUrl,
      },
      { onConflict: "course_code" }
    )
    .select("id, course_code")
    .single();

  if (error && error.message?.includes("file_url")) {
    const retry = await supabase
      .from("courses")
      .upsert(
        {
          course_code: courseCode,
          course_title: courseTitle,
          department,
          pdf_storage_url: uploaded.browserDownloadUrl,
        },
        { onConflict: "course_code" }
      )
      .select("id, course_code")
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw new Error(error.message);
  console.log(`\nSUCCESS! Course saved (${data.course_code}, ID: ${data.id})`);
}

uploadCoursePdf().catch((err) => {
  console.error("Upload failed:", err.message);
  process.exit(1);
});
