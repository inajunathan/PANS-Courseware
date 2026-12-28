import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/adminAuth";
import {
  isGitHubReleasesConfigured,
  uploadPdfToGitHubRelease,
} from "@/lib/githubReleases";

export const dynamic = "force-dynamic";

const EXTENSION_MIME_MAP: Record<string, string> = {
  ".pdf": "application/pdf",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".pptm": "application/vnd.ms-powerpoint.presentation.macroEnabled.12",
  ".ppt": "application/vnd.ms-powerpoint",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const ALLOWED_MIME_TYPES = new Set(Object.values(EXTENSION_MIME_MAP));

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot).toLowerCase() : "";
}

/**
 * Protected Server-Side Upload API Route
 * Uploads PDF, PPTX, PPT, DOCX, DOC, JPEG, PNG, WEBP, and GIF files directly to the designated GitHub Release via:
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
        { error: "Missing file in multipart form data." },
        { status: 400 }
      );
    }

    const originalFilename =
      "name" in file && typeof (file as File).name === "string"
        ? (file as File).name
        : "document.pdf";
    const ext = getExtension(originalFilename);
    const inferredMime = EXTENSION_MIME_MAP[ext];
    const browserMime = (file.type || "").trim().toLowerCase();

    // Accept if EITHER the file extension OR the browser MIME type is supported
    // (Windows browsers often send empty or application/octet-stream for .pptx/.docx)
    if (!inferredMime && !ALLOWED_MIME_TYPES.has(browserMime)) {
      return NextResponse.json(
        {
          error: `Unsupported file type (${ext || browserMime || "unknown"}). Allowed formats: PDF, PPTX, PPTM, PPT, DOCX, DOC, JPEG, PNG, WEBP, GIF.`,
        },
        { status: 400 }
      );
    }

    const resolvedContentType =
      inferredMime ||
      (ALLOWED_MIME_TYPES.has(browserMime) ? browserMime : "application/pdf");

    const courseCode = String(formData.get("courseCode") || "COURSE").trim();
    const title = String(formData.get("title") || "").trim();
    const category = String(formData.get("category") || "slides").trim();

    const arrayBuffer = await file.arrayBuffer();
    const fileBuffer = Buffer.from(arrayBuffer);

    const uploaded = await uploadPdfToGitHubRelease({
      fileBuffer,
      originalFilename,
      contentType: resolvedContentType,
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
          err?.message || "Failed to upload file asset to GitHub Releases.",
      },
      { status: 500 }
    );
  }
}
