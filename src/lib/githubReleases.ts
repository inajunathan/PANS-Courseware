/**
 * GitHub Releases PDF Storage Utility (Server-Only)
 *
 * Uses a public GitHub repository + Release tag as free, unlimited-bandwidth storage
 * for course PDFs, lecture slides, and past question papers.
 *
 * Required Environment Variables:
 *   GITHUB_TOKEN        - Scoped Personal Access Token (public_repo or Contents: Read & Write)
 *   GITHUB_REPO_OWNER   - GitHub username or organization name
 *   GITHUB_REPO_NAME    - Public repository name (e.g. pans-courseware-files)
 *   GITHUB_RELEASE_TAG  - Release tag name (e.g. courseware-files-v1)
 */

const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_UPLOADS_BASE = "https://uploads.github.com";

export interface GitHubReleaseConfig {
  token: string;
  owner: string;
  repo: string;
  tag: string;
}

export function getGitHubReleaseEnv(): GitHubReleaseConfig {
  return {
    token: (process.env.GITHUB_TOKEN || "").trim(),
    owner: (process.env.GITHUB_REPO_OWNER || "").trim(),
    repo: (process.env.GITHUB_REPO_NAME || "").trim(),
    tag: (process.env.GITHUB_RELEASE_TAG || "courseware-files-v1").trim(),
  };
}

export function isGitHubReleasesConfigured(): boolean {
  const env = getGitHubReleaseEnv();
  return Boolean(
    env.token &&
      env.owner &&
      env.repo &&
      env.tag &&
      !env.token.includes("your-github") &&
      !env.owner.includes("your-github") &&
      !env.repo.includes("your-repo")
  );
}

export function getGitHubReleasesConfigStatus() {
  const env = getGitHubReleaseEnv();
  return {
    isConfigured: isGitHubReleasesConfigured(),
    tokenConfigured: Boolean(env.token && !env.token.includes("your-github")),
    owner: env.owner || null,
    repo: env.repo || null,
    releaseTag: env.tag || null,
  };
}

function githubHeaders(token: string, extra: Record<string, string> = {}) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "PANS-Courseware-Hub/2.0",
    ...extra,
  };
}

/**
 * Sanitizes filenames to prevent duplicate asset collisions and invalid characters on GitHub Releases.
 * Format: <timestamp>-<course-code>-<slugified-name>.<ext>
 */
export function sanitizeGitHubAssetFilename(params: {
  courseCode?: string;
  title?: string;
  originalFilename: string;
  category?: string;
}): string {
  const dotIdx = params.originalFilename.lastIndexOf(".");
  const rawBase =
    dotIdx > 0
      ? params.originalFilename.slice(0, dotIdx)
      : params.originalFilename;
  const rawExt =
    dotIdx > 0
      ? params.originalFilename
          .slice(dotIdx)
          .toLowerCase()
          .replace(/[^a-z0-9.]/g, "")
      : ".pdf";
  const ext = rawExt && rawExt.startsWith(".") ? rawExt : ".pdf";

  const slugify = (text: string, maxLen: number) =>
    (text || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, maxLen);

  const timestamp = Date.now();
  const courseSlug = slugify(params.courseCode || "course", 16) || "course";
  const categorySlug = params.category ? slugify(params.category, 14) : "";
  const titleSlug = slugify(params.title || rawBase, 42) || "document";

  const parts = [String(timestamp), courseSlug];
  if (categorySlug) parts.push(categorySlug);
  parts.push(titleSlug);

  return `${parts.join("-")}${ext}`;
}

/**
 * Resolves the GitHub Release ID for GITHUB_RELEASE_TAG.
 * Automatically creates the release if the tag does not exist yet.
 */
export async function getOrCreateGitHubRelease(): Promise<{
  id: number;
  tag_name: string;
  html_url: string;
}> {
  const env = getGitHubReleaseEnv();
  if (!isGitHubReleasesConfigured()) {
    throw new Error(
      "GitHub Releases storage is not configured. Set GITHUB_TOKEN, GITHUB_REPO_OWNER, GITHUB_REPO_NAME, and GITHUB_RELEASE_TAG."
    );
  }

  const tagUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases/tags/${encodeURIComponent(env.tag)}`;

  const getRes = await fetch(tagUrl, {
    method: "GET",
    headers: githubHeaders(env.token),
    cache: "no-store",
  });

  if (getRes.ok) {
    const release = await getRes.json();
    return {
      id: release.id,
      tag_name: release.tag_name,
      html_url: release.html_url,
    };
  }

  if (getRes.status === 404) {
    // Auto-create the release for the designated tag
    const createUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases`;
    const createRes = await fetch(createUrl, {
      method: "POST",
      headers: githubHeaders(env.token, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        tag_name: env.tag,
        name: `PANS Courseware Files (${env.tag})`,
        body: "Automated storage release for PANS Courseware PDFs, lecture slides, and past examination questions.",
        draft: false,
        prerelease: false,
      }),
    });

    if (!createRes.ok) {
      const errText = await createRes.text();
      throw new Error(
        `GitHub Release "${env.tag}" not found and could not be auto-created (HTTP ${createRes.status}): ${errText}`
      );
    }

    const created = await createRes.json();
    return {
      id: created.id,
      tag_name: created.tag_name,
      html_url: created.html_url,
    };
  }

  const errBody = await getRes.text();
  throw new Error(
    `Failed to look up GitHub Release "${env.tag}" (HTTP ${getRes.status}): ${errBody}`
  );
}

export interface GitHubUploadResult {
  assetId: number;
  assetName: string;
  browserDownloadUrl: string;
  sizeBytes: number;
  releaseId: number;
  releaseTag: string;
}

/**
 * Uploads a PDF (or slide/document) directly to the configured GitHub Release via:
 * https://uploads.github.com/repos/{owner}/{repo}/releases/{release_id}/assets?name={filename}
 */
export async function uploadPdfToGitHubRelease(params: {
  fileBuffer: Buffer | Uint8Array;
  originalFilename: string;
  contentType?: string;
  courseCode?: string;
  title?: string;
  category?: string;
}): Promise<GitHubUploadResult> {
  const env = getGitHubReleaseEnv();
  const release = await getOrCreateGitHubRelease();

  const assetName = sanitizeGitHubAssetFilename({
    courseCode: params.courseCode,
    title: params.title,
    originalFilename: params.originalFilename,
    category: params.category,
  });

  const uploadUrl = `${GITHUB_UPLOADS_BASE}/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases/${release.id}/assets?name=${encodeURIComponent(assetName)}`;

  const bodyBytes = Uint8Array.from(params.fileBuffer);
  const contentType = params.contentType || "application/pdf";
  const bodyBlob = new Blob([bodyBytes], { type: contentType });

  const uploadRes = await fetch(uploadUrl, {
    method: "POST",
    headers: githubHeaders(env.token, {
      "Content-Type": contentType,
      "Content-Length": String(bodyBytes.byteLength),
    }),
    body: bodyBlob,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(
      `GitHub Release asset upload failed (HTTP ${uploadRes.status}): ${errText}`
    );
  }

  const asset = await uploadRes.json();
  return {
    assetId: asset.id,
    assetName: asset.name,
    browserDownloadUrl: asset.browser_download_url,
    sizeBytes: asset.size ?? bodyBytes.byteLength,
    releaseId: release.id,
    releaseTag: release.tag_name,
  };
}

/**
 * Attempts to delete a GitHub Release asset matching a given browser_download_url
 */
export async function deleteGitHubReleaseAssetByUrl(
  fileUrl?: string | null
): Promise<boolean> {
  if (!fileUrl || !isGitHubReleasesConfigured()) return false;
  const env = getGitHubReleaseEnv();

  // Only delete assets belonging to our configured GitHub repo
  const expectedPrefix = `https://github.com/${env.owner}/${env.repo}/releases/download/`;
  if (!fileUrl.toLowerCase().startsWith(expectedPrefix.toLowerCase())) {
    return false;
  }

  try {
    const assetName = decodeURIComponent(fileUrl.split("/").pop() || "");
    if (!assetName) return false;

    const release = await getOrCreateGitHubRelease();
    const listUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases/${release.id}/assets?per_page=100`;
    const listRes = await fetch(listUrl, {
      headers: githubHeaders(env.token),
      cache: "no-store",
    });

    if (!listRes.ok) return false;
    const assets: Array<{ id: number; name: string }> = await listRes.json();
    const match = assets.find((a) => a.name === assetName);
    if (!match) return false;

    const delUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases/assets/${match.id}`;
    const delRes = await fetch(delUrl, {
      method: "DELETE",
      headers: githubHeaders(env.token),
    });
    return delRes.ok;
  } catch {
    return false;
  }
}

/**
 * Verifies connectivity to the GitHub repository & release tag
 */
export async function testGitHubReleaseConnection(): Promise<{
  ok: boolean;
  repo?: string;
  tag?: string;
  assetCount?: number;
  error?: string;
}> {
  if (!isGitHubReleasesConfigured()) {
    return {
      ok: false,
      error: "GitHub Releases environment variables are not configured.",
    };
  }

  const env = getGitHubReleaseEnv();
  try {
    const tagUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases/tags/${encodeURIComponent(env.tag)}`;
    const res = await fetch(tagUrl, {
      headers: githubHeaders(env.token),
      cache: "no-store",
    });

    if (!res.ok) {
      return {
        ok: false,
        repo: `${env.owner}/${env.repo}`,
        tag: env.tag,
        error:
          res.status === 404
            ? `Release tag "${env.tag}" not found yet (it will be auto-created on first upload, or create it on GitHub).`
            : `GitHub API returned HTTP ${res.status}`,
      };
    }

    const release = await res.json();
    return {
      ok: true,
      repo: `${env.owner}/${env.repo}`,
      tag: release.tag_name,
      assetCount: Array.isArray(release.assets) ? release.assets.length : 0,
    };
  } catch (err: any) {
    return {
      ok: false,
      repo: `${env.owner}/${env.repo}`,
      tag: env.tag,
      error: err?.message || "Failed to reach GitHub Releases API",
    };
  }
}
