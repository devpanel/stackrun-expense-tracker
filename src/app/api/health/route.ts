import { handleHealth } from "@/lib/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Response {
  return handleHealth();
}
