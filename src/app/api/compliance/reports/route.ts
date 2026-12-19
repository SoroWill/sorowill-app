import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const encoder = new TextEncoder();

function sseEvent(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function* generateReportChunks(
  reportType: string,
  range: { from?: string; to?: string }
): AsyncGenerator<Record<string, unknown>> {
  const total = 100;
  const chunkSize = 10;

  for (let offset = 0; offset < total; offset += chunkSize) {
    const rows = Array.from({ length: Math.min(chunkSize, total - offset) }, (_, i) => ({
      id: offset + i + 1,
      reportType,
      from: range.from ?? null,
      to: range.to ?? null,
      value: Math.round(Math.random() * 1000) / 10,
    }));

    yield {
      offset,
      total,
      rows,
    };
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const reportType = searchParams.get("type") ?? "summary";
  const from = searchParams.get("from") ?? undefined;
  const to = searchParams.get("to") ?? undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        controller.enqueue(
          sseEvent("start", { reportType, from: from ?? null, to: to ?? null })
        );

        for await (const chunk of generateReportChunks(reportType, { from, to })) {
          controller.enqueue(sseEvent("chunk", chunk));
        }

        controller.enqueue(sseEvent("done", { reportType }));
        controller.close();
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown streaming error";
        try {
          controller.enqueue(sseEvent("error", { message }));
        } catch {
          // Controller may already be closed if the client disconnected.
        }
        controller.close();
      }
    },
    cancel() {
      // Client disconnected; generator loop will stop on next iteration.
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
