import {
  handleCreateExpense,
  handleListExpenses,
} from "@/lib/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
  return handleListExpenses(request);
}

export function POST(request: Request): Promise<Response> {
  return handleCreateExpense(request);
}
