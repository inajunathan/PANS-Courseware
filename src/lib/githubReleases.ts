import https from "https";
import dns from "dns";

/**
 * GitHub Releases File Storage Utility (Server-Only)
 *
 * Uses Node's native `https.request` with IPv4 (`family: 4`), resilient DNS fallback
 * (OS DNS -> Cloudflare 1.1.1.1 / Google 8.8.8.8 + 5-min IP cache), generous timeouts,
 * and automatic retries so uploads survive flaky ISP DNS (`EAI_AGAIN`) and timeouts.
 *
 * Required Environment Variables:
 *   GITHUB_TOKEN        - Scoped Personal Access Token (public_repo or Contents: Read & Write)
 *   GITHUB_REPO_OWNER   - GitHub username or organization name
 *   GITHUB_REPO_NAME    - Public repository name (e.g. Pans-Courseware-Files)
 *   GITHUB_RELEASE_TAG  - Release tag name (e.g. PANS-Courseware-Files-v1)
 */

const GITHUB_API_HOST = "api.github.com";
const GITHUB_UPLOADS_HOST = "uploads.github.com";

export interface GitHubReleaseConfig {
  token: string;
  owner: string;
  repo: string;
  tag: string;
}

interface HttpResponse {
  status: number;
  body: string;
}

// In-memory cache of resolved release metadata so repeated uploads skip extra GET roundtrips
const releaseCache = new Map<
  string,
  { id: number; tag_name: string; html_url: string; expiresAt: number }
>();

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

// In-memory DNS cache (5 min) + fallback resolver using Cloudflare & Google DNS
// Prevents transient ISP DNS lookup failures (`EAI_AGAIN`) on Windows hotspots
const dnsCache = new Map<string, { address: string; expiresAt: number }>();
const fallbackResolver = new dns.Resolver();
try {
  fallbackResolver.setServers(["1.1.1.1", "8.8.8.8", "1.0.0.1", "8.8.4.4"]);
} catch {
  // Ignore if custom DNS servers cannot be configured in restricted environments
}

function resilientIpv4Lookup(
  hostname: string,
  options: dns.LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | dns.LookupAddress[],
    family?: number
  ) => void
) {
  const reply = (ip: string) => {
    if (options?.all) {
      callback(null, [{ address: ip, family: 4 }]);
    } else {
      callback(null, ip, 4);
    }
  };

  const cached = dnsCache.get(hostname);
  if (cached && cached.expiresAt > Date.now()) {
    reply(cached.address);
    return;
  }

  dns.lookup(hostname, { family: 4 }, (osErr, osAddr) => {
    if (!osErr && osAddr) {
      dnsCache.set(hostname, { address: osAddr, expiresAt: Date.now() + 5 * 60 * 1000 });
      reply(osAddr);
      return;
    }

    // Fallback to public DNS (1.1.1.1 / 8.8.8.8) if OS/ISP DNS fails with EAI_AGAIN
    fallbackResolver.resolve4(hostname, (fbErr, addresses) => {
      if (!fbErr && addresses && addresses.length > 0) {
        const ip = addresses[0];
        dnsCache.set(hostname, { address: ip, expiresAt: Date.now() + 5 * 60 * 1000 });
        reply(ip);
        return;
      }
      callback(osErr || fbErr, "");
    });
  });
}

/**
 * Reliable IPv4 HTTPS request helper with resilient DNS, generous timeout + automatic retries
 */
function httpsRequestOnce(options: {
  hostname: string;
  path: string;
  method: "GET" | "POST" | "DELETE";
  headers: Record<string, string>;
  body?: Buffer | string;
  timeoutMs?: number;
}): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: options.hostname,
        port: 443,
        path: options.path,
        method: options.method,
        headers: options.headers,
        family: 4, // Avoid Windows IPv6 Happy Eyeballs stalls
        lookup: resilientIpv4Lookup as any,
        timeout: options.timeoutMs ?? 60000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Request to ${options.hostname} timed out`));
    });

    req.on("error", (err) => {
      reject(err);
    });

    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

async function httpsRequestWithRetry(
  options: {
    hostname: string;
    path: string;
    method: "GET" | "POST" | "DELETE";
    headers: Record<string, string>;
    body?: Buffer | string;
    timeoutMs?: number;
  },
  maxAttempts = 3
): Promise<HttpResponse> {
  let lastError: any;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await httpsRequestOnce(options);
      // Retry on transient GitHub 502/503/504 gateway blips
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
        continue;
      }
      return res;
    } catch (err: any) {
      lastError = err;
      // Invalidate cached DNS IP on connection failure before retrying
      dnsCache.delete(options.hostname);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1200 * attempt));
      }
    }
  }
  const code = lastError?.code ? ` (${lastError.code})` : "";
  throw new Error(
    `Network error reaching ${options.hostname}${code}: ${lastError?.message || "Connection failed"}`
  );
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
 * Resolves the GitHub Release ID for GITHUB_RELEASE_TAG (cached for 10 minutes).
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

  const cacheKey = `${env.owner}/${env.repo}@${env.tag}`;
  const cached = releaseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { id: cached.id, tag_name: cached.tag_name, html_url: cached.html_url };
  }

  const tagPath = `/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases/tags/${encodeURIComponent(env.tag)}`;
  const getRes = await httpsRequestWithRetry({
    hostname: GITHUB_API_HOST,
    path: tagPath,
    method: "GET",
    headers: githubHeaders(env.token),
    timeoutMs: 30000,
  });

  if (getRes.status >= 200 && getRes.status < 300) {
    const release = JSON.parse(getRes.body);
    const info = {
      id: release.id,
      tag_name: release.tag_name,
      html_url: release.html_url,
    };
    releaseCache.set(cacheKey, { ...info, expiresAt: Date.now() + 10 * 60 * 1000 });
    return info;
  }

  if (getRes.status === 404) {
    const createPath = `/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases`;
    const bodyStr = JSON.stringify({
      tag_name: env.tag,
      name: `PANS Courseware Files (${env.tag})`,
      body: "Automated storage release for PANS Courseware PDFs, slides, images, and past examination questions.",
      draft: false,
      prerelease: false,
    });

    const createRes = await httpsRequestWithRetry({
      hostname: GITHUB_API_HOST,
      path: createPath,
      method: "POST",
      headers: githubHeaders(env.token, {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(bodyStr)),
      }),
      body: bodyStr,
      timeoutMs: 30000,
    });

    if (createRes.status < 200 || createRes.status >= 300) {
      throw new Error(
        `GitHub Release "${env.tag}" not found and could not be auto-created (HTTP ${createRes.status}): ${createRes.body}`
      );
    }

    const created = JSON.parse(createRes.body);
    const info = {
      id: created.id,
      tag_name: created.tag_name,
      html_url: created.html_url,
    };
    releaseCache.set(cacheKey, { ...info, expiresAt: Date.now() + 10 * 60 * 1000 });
    return info;
  }

  throw new Error(
    `Failed to look up GitHub Release "${env.tag}" (HTTP ${getRes.status}): ${getRes.body}`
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
 * Uploads any supported file (PDF, PPTX, DOCX, JPEG, PNG, WEBP) directly to the designated GitHub Release via:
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

  const buffer = Buffer.isBuffer(params.fileBuffer)
    ? params.fileBuffer
    : Buffer.from(params.fileBuffer);
  const contentType = params.contentType || "application/octet-stream";

  const uploadPath = `/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases/${release.id}/assets?name=${encodeURIComponent(assetName)}`;

  const uploadRes = await httpsRequestWithRetry(
    {
      hostname: GITHUB_UPLOADS_HOST,
      path: uploadPath,
      method: "POST",
      headers: githubHeaders(env.token, {
        "Content-Type": contentType,
        "Content-Length": String(buffer.length),
      }),
      body: buffer,
      timeoutMs: 120000, // 2 minutes for larger slide decks / PDFs
    },
    4
  );

  if (uploadRes.status < 200 || uploadRes.status >= 300) {
    throw new Error(
      `GitHub Release asset upload failed (HTTP ${uploadRes.status}): ${uploadRes.body}`
    );
  }

  const asset = JSON.parse(uploadRes.body);
  return {
    assetId: asset.id,
    assetName: asset.name,
    browserDownloadUrl: asset.browser_download_url,
    sizeBytes: asset.size ?? buffer.length,
    releaseId: release.id,
    releaseTag: release.tag_name,
  };
}

/**
 * Deletes a GitHub Release asset matching a given browser_download_url
 */
export async function deleteGitHubReleaseAssetByUrl(
  fileUrl?: string | null
): Promise<boolean> {
  if (!fileUrl || !isGitHubReleasesConfigured()) return false;
  const env = getGitHubReleaseEnv();

  const expectedPrefix = `https://github.com/${env.owner}/${env.repo}/releases/download/`;
  if (!fileUrl.toLowerCase().startsWith(expectedPrefix.toLowerCase())) {
    return false;
  }

  try {
    const assetName = decodeURIComponent(fileUrl.split("/").pop() || "");
    if (!assetName) return false;

    const release = await getOrCreateGitHubRelease();
    const listPath = `/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases/${release.id}/assets?per_page=100`;
    const listRes = await httpsRequestWithRetry({
      hostname: GITHUB_API_HOST,
      path: listPath,
      method: "GET",
      headers: githubHeaders(env.token),
      timeoutMs: 30000,
    });

    if (listRes.status < 200 || listRes.status >= 300) return false;
    const assets: Array<{ id: number; name: string }> = JSON.parse(listRes.body);
    const match = assets.find((a) => a.name === assetName);
    if (!match) return false;

    const delPath = `/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases/assets/${match.id}`;
    const delRes = await httpsRequestWithRetry({
      hostname: GITHUB_API_HOST,
      path: delPath,
      method: "DELETE",
      headers: githubHeaders(env.token),
      timeoutMs: 30000,
    });
    return delRes.status >= 200 && delRes.status < 300;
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
    const tagPath = `/repos/${encodeURIComponent(env.owner)}/${encodeURIComponent(env.repo)}/releases/tags/${encodeURIComponent(env.tag)}`;
    const res = await httpsRequestWithRetry(
      {
        hostname: GITHUB_API_HOST,
        path: tagPath,
        method: "GET",
        headers: githubHeaders(env.token),
        timeoutMs: 25000,
      },
      2
    );

    if (res.status < 200 || res.status >= 300) {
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

    const release = JSON.parse(res.body);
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
