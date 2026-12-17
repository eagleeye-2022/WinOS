import { NextResponse } from "next/server";
import { getThreads } from "@/features/notes/queries";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ boardId: string }> }
) {
  try {
    const { boardId } = await params;
    if (!boardId) {
      return NextResponse.json({ error: "Missing board ID" }, { status: 400 });
    }
    // ?as=<userId>: a manager reading the board as a member sees it (getThreads checks the role).
    const as = new URL(request.url).searchParams.get("as") || undefined;
    const threads = await getThreads(boardId, as);
    return NextResponse.json(threads);
  } catch (error) {
    console.error("[GET Board Threads API] Error:", error);
    return NextResponse.json({ error: "Failed to fetch threads" }, { status: 500 });
  }
}
