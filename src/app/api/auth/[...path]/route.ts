import { NextResponse } from "next/server";
import { getNeonAuth, isNeonAuthConfigured } from "../../../../lib/auth/server";

type RouteContext = { params: Promise<{ path: string[] }> };

async function handle(
  method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH",
  request: Request,
  context: RouteContext,
) {
  if (!isNeonAuthConfigured()) {
    return NextResponse.json(
      { error: "Neon Auth is not configured" },
      { status: 503 },
    );
  }
  const handler = getNeonAuth().handler();
  return handler[method](request, context);
}

export const GET = (req: Request, ctx: RouteContext) => handle("GET", req, ctx);
export const POST = (req: Request, ctx: RouteContext) => handle("POST", req, ctx);
export const PUT = (req: Request, ctx: RouteContext) => handle("PUT", req, ctx);
export const DELETE = (req: Request, ctx: RouteContext) =>
  handle("DELETE", req, ctx);
export const PATCH = (req: Request, ctx: RouteContext) =>
  handle("PATCH", req, ctx);
