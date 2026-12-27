import { handleSummary } from "@/lib/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
  return handleSummary(request);
}
