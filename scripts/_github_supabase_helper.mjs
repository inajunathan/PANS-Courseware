/**
 * Shared Node.js helper for CLI scripts (GitHub Releases PDF upload + Supabase PostgreSQL)
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function loadEnv() {
  const dirs = [
    path.resolve(__dirname, ".."),
    path.resolve(__dirname, "../.."),
    process.cwd(),
  ];
  for (const dir of dirs) {
    for (const file of [".env.local", ".env"]) {
      const fullPath = path.join(dir, file);
      if (fs.existsSync(fullPath)) {
        const content = fs.readFileSync(fullPath, "utf8");
        for (const line of content.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          const eqIdx = trimmed.indexOf("=");
          if (eqIdx !== -1) {
            const key = trimmed.slice(0, eqIdx).trim();
            const val = trimmed
              .slice(eqIdx + 1)
              .trim()
              .replace(/^["']|["']$/g, "");
            if (!process.env[key]) {
              process.env[key] = val;
            }
          }
        }
      }
    }
  }
}

export function parseArgs() {
  const args = {};
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx !== -1) {
        const key = arg.slice(2, eqIdx).trim();
        const val = arg
          .slice(eqIdx + 1)
          .trim()
          .replace(/^["']|["']$/g, "");
        args[key] = val;
      } else {
        args[arg.slice(2).trim()] = true;
      }
    }
  }
  return args;
}

export function getSupabaseScriptClient() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ""
  ).trim();
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ""
  ).trim();

  if (!url || !key) {
    throw new Error(
      "Missing Supabase env vars. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local."
    );
  }

  return createClient(url, key, { auth: { persistSession: false } });
}

export function sanitizeReleaseFilename({
  courseCode,
  title,
  originalFilename,
  category,
}) {
  const dotIdx = originalFilename.lastIndexOf(".");
  const rawBase =
    dotIdx > 0 ? originalFilename.slice(0, dotIdx) : originalFilename;
  const rawExt =
    dotIdx > 0
      ? originalFilename
          .slice(dotIdx)
          .toLowerCase()
          .replace(/[^a-z0-9.]/g, "")
      : ".pdf";
  const ext = rawExt && rawExt.startsWith(".") ? rawExt : ".pdf";

  const slug = (t, max) =>
    (t || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, max);

  const parts = [String(Date.now()), slug(courseCode || "course", 16) || "course"];
  if (category) parts.push(slug(category, 14));
  parts.push(slug(title || rawBase, 42) || "document");
  return `${parts.join("-")}${ext}`;
}

export async function uploadFileToGitHubRelease({
  filePath,
  courseCode,
  title,
  category,
}) {
  const token = (process.env.GITHUB_TOKEN || "").trim();
  const owner = (process.env.GITHUB_REPO_OWNER || "").trim();
  const repo = (process.env.GITHUB_REPO_NAME || "").trim();
  const tag = (process.env.GITHUB_RELEASE_TAG || "courseware-files-v1").trim();

  if (!token || !owner || !repo) {
    throw new Error(
      "Missing GitHub Releases env vars. Set GITHUB_TOKEN, GITHUB_REPO_OWNER, GITHUB_REPO_NAME, and GITHUB_RELEASE_TAG in .env.local."
    );
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "PANS-Courseware-CLI/2.0",
  };

  // Resolve or auto-create release
  const tagUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/tags/${encodeURIComponent(tag)}`;
  let relRes = await fetch(tagUrl, { headers });
  if (relRes.status === 404) {
    relRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases`,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          tag_name: tag,
          name: `PANS Courseware Files (${tag})`,
          body: "Automated storage release for PANS Courseware PDFs and past questions.",
        }),
      }
    );
  }

  if (!relRes.ok) {
    throw new Error(
      `Failed to resolve GitHub Release "${tag}" (HTTP ${relRes.status}): ${await relRes.text()}`
    );
  }

  const release = await relRes.json();
  const buffer = fs.readFileSync(filePath);
  const assetName = sanitizeReleaseFilename({
    courseCode,
    title,
    originalFilename: path.basename(filePath),
    category,
  });

  const uploadUrl = `https://uploads.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/${release.id}/assets?name=${encodeURIComponent(assetName)}`;
  const uploadRes = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/pdf",
      "Content-Length": String(buffer.length),
    },
    body: buffer,
  });

  if (!uploadRes.ok) {
    throw new Error(
      `GitHub Release upload failed (HTTP ${uploadRes.status}): ${await uploadRes.text()}`
    );
  }

  const asset = await uploadRes.json();
  return {
    assetName: asset.name,
    browserDownloadUrl: asset.browser_download_url,
    sizeBytes: asset.size ?? buffer.length,
  };
}
