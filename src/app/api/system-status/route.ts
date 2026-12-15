import { NextResponse } from "next/server";
import {
  supabaseAdmin,
  isSupabaseConfigured,
  getSupabaseConfigStatus,
} from "@/lib/supabase";
import {
  getGitHubReleasesConfigStatus,
  testGitHubReleaseConnection,
} from "@/lib/githubReleases";
import { isAdminPasswordConfigured } from "@/lib/adminAuth";

export const dynamic = "force-dynamic";

export async function GET() {
  const supabaseConfig = getSupabaseConfigStatus();
  const githubConfig = getGitHubReleasesConfigStatus();

  const report: Record<string, any> = {
    timestamp: new Date().toISOString(),
    stack: "Supabase PostgreSQL + GitHub Releases + Fuse.js/FTS + YouTube Tutorials",
    supabase: {
      ...supabaseConfig,
      connected: false,
      counts: {
        courses: 0,
        slides: 0,
        pastQuestions: 0,
        tutorials: 0,
      },
    },
    githubReleases: {
      ...githubConfig,
      connected: false,
    },
    admin: {
      passwordConfigured: isAdminPasswordConfigured(),
    },
    recommendations: [] as string[],
  };

  if (!isSupabaseConfigured) {
    report.recommendations.push(
      "Add NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY to .env.local or Vercel Environment Variables."
    );
  } else {
    try {
      const [courses, slides, pqs, tutorials] = await Promise.all([
        supabaseAdmin.from("courses").select("id", { count: "exact" }),
        supabaseAdmin.from("course_slides").select("id", { count: "exact" }),
        supabaseAdmin.from("past_questions").select("id", { count: "exact" }),
        supabaseAdmin.from("tutorials").select("id", { count: "exact" }),
      ]);

      if (courses.error) {
        report.supabase.error = courses.error.message;
        report.recommendations.push(
          `Supabase query error: ${courses.error.message}. Run migration 07 in Supabase SQL Editor.`
        );
      } else {
        report.supabase.connected = true;
        report.supabase.counts = {
          courses: courses.count ?? courses.data?.length ?? 0,
          slides: slides.count ?? slides.data?.length ?? 0,
          pastQuestions: pqs.count ?? pqs.data?.length ?? 0,
          tutorials: tutorials.count ?? tutorials.data?.length ?? 0,
        };
      }
    } catch (err: any) {
      report.supabase.error = err?.message || "Failed to connect to Supabase";
    }
  }

  if (!githubConfig.isConfigured) {
    report.recommendations.push(
      "Set GITHUB_TOKEN, GITHUB_REPO_OWNER, GITHUB_REPO_NAME, and GITHUB_RELEASE_TAG to enable PDF uploads to GitHub Releases."
    );
  } else {
    const ghCheck = await testGitHubReleaseConnection();
    report.githubReleases.connected = ghCheck.ok;
    report.githubReleases.assetCount = ghCheck.assetCount;
    if (!ghCheck.ok) {
      report.githubReleases.error = ghCheck.error;
      report.recommendations.push(`GitHub Releases notice: ${ghCheck.error}`);
    }
  }

  if (!isAdminPasswordConfigured()) {
    report.recommendations.push(
      "Set ADMIN_PASSWORD in .env.local or Vercel Environment Variables to unlock /admin."
    );
  }

  return NextResponse.json(report, { status: 200 });
}
