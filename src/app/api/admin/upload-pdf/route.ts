import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/adminAuth";
import {
  isGitHubReleasesConfigured,
  uploadPdfToGitHubRelease,
} from "@/lib/githubReleases";

export const dynamic = "force-dynamic";

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

/**
 * Protected Server-Side Upload API Route
 * Uploads PDFs / lecture slides directly to the designated GitHub Release via
 * https://uploads.github.com/repos/{owner}/{repo}/releases/{release_id}/assets?name={filename}
 */
export async function POST(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isGitHubReleasesConfigured()) {
    return NextResponse.json(
      {
        error:
          "GitHub Releases storage is not configured. Set GITHUB_TOKEN, GITHUB_REPO_OWNER, GITHUB_REPO_NAME, and GITHUB_RELEASE_TAG in your environment variables.",
      },
      { status: 503 }
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!file || !(file instanceof Blob)) {
      return NextResponse.json(
        { error: "Missing PDF file in multipart form data." },
        { status: 400 }
      );
    }

    const originalFilename =
      "name" in file && typeof (file as File).name === "string"
        ? (file as File).name
        : "document.pdf";
    const contentType = file.type || "application/pdf";

    if (
      contentType &&
      !ALLOWED_MIME_TYPES.has(contentType) &&
      !originalFilename.toLowerCase().endsWith(".pdf")
    ) {
      return NextResponse.json(
        {
          error: `Unsupported file type (${contentType}). Upload PDF, PPTX, DOCX, or image files.`,
        },
        { status: 400 }
      );
    }

    const courseCode = String(formData.get("courseCode") || "COURSE").trim();
    const title = String(formData.get("title") || "").trim();
    const category = String(formData.get("category") || "slides").trim();

    const arrayBuffer = await file.arrayBuffer();
    const fileBuffer = Buffer.from(arrayBuffer);

    const uploaded = await uploadPdfToGitHubRelease({
      fileBuffer,
      originalFilename,
      contentType,
      courseCode,
      title,
      category,
    });

    const sizeMb = (uploaded.sizeBytes / (1024 * 1024)).toFixed(1);
    const fileSize =
      uploaded.sizeBytes < 1024 * 1024
        ? `${Math.max(1, Math.round(uploaded.sizeBytes / 1024))} KB`
        : `${sizeMb} MB`;

    return NextResponse.json({
      success: true,
      assetId: uploaded.assetId,
      assetName: uploaded.assetName,
      browserDownloadUrl: uploaded.browserDownloadUrl,
      fileUrl: uploaded.browserDownloadUrl,
      releaseTag: uploaded.releaseTag,
      fileSize,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        error:
          err?.message || "Failed to upload PDF asset to GitHub Releases.",
      },
      { status: 500 }
    );
  }
}
