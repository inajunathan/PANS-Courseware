import { NextRequest, NextResponse } from "next/server";
import { fetchYouTubeViewCounts } from "@/lib/youtubeStats";

export async function GET(request: NextRequest) {
  const idsParam = request.nextUrl.searchParams.get("ids") || "";
  const ids = idsParam
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  if (ids.length === 0) {
    return NextResponse.json({ views: {} });
  }

  const views = await fetchYouTubeViewCounts(ids);

  return NextResponse.json(
    { views },
    {
      headers: {
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=1800",
      },
    }
  );
}
