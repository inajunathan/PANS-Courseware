/**
 * PANS Courseware — Upload Lecture Slide PDF to GitHub Releases & Save in Supabase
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

async function uploadSlide() {
  const args = parseArgs();

  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(`
Usage:
  npm run upload:slide -- --file="path/to/slide.pdf" --code="PCH 401" --title="Lecture 1"
`);
    process.exit(0);
  }

  const rawFile = args.file;
  if (!rawFile) {
    console.error('Error: specify --file="path/to/file.pdf"');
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
  const title = (
    args.title || path.basename(filePath, path.extname(filePath))
  ).trim();
  const totalPages = parseInt(args.pages || "20", 10) || 20;

  console.log(`\n1/2 Uploading ${path.basename(filePath)} to GitHub Releases...`);
  const uploaded = await uploadFileToGitHubRelease({
    filePath,
    courseCode,
    title,
    category: "slides",
  });
  const fileSizeStr = `${(uploaded.sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  console.log(`Uploaded to GitHub Releases: ${uploaded.browserDownloadUrl}`);

  console.log("2/2 Saving slide record in Supabase PostgreSQL...");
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
        course_title: courseCode,
        department: "Faculty of Pharmacy",
      })
      .select("id")
      .single();
    if (cErr) throw new Error(cErr.message);
    courseRow = newCourse;
  }

  let { data: slideData, error: sErr } = await supabase
    .from("course_slides")
    .insert({
      course_id: courseRow.id,
      title,
      file_url: uploaded.browserDownloadUrl,
      pdf_url: uploaded.browserDownloadUrl,
      total_pages: totalPages,
      file_size: fileSizeStr,
      is_verified: true,
    })
    .select("id")
    .single();

  if (sErr && sErr.message?.includes("file_url")) {
    const retry = await supabase
      .from("course_slides")
      .insert({
        course_id: courseRow.id,
        title,
        pdf_url: uploaded.browserDownloadUrl,
        total_pages: totalPages,
        file_size: fileSizeStr,
        is_verified: true,
      })
      .select("id")
      .single();
    slideData = retry.data;
    sErr = retry.error;
  }

  if (sErr) throw new Error(sErr.message);
  console.log(`\nSUCCESS! Slide saved (ID: ${slideData.id})`);
}

uploadSlide().catch((err) => {
  console.error("Upload failed:", err.message);
  process.exit(1);
});
