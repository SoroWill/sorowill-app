import { NextRequest, NextResponse } from 'next/server';

const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL ?? "support@example.com";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
const ALLOWED_FILE_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "text/plain",
];

interface DedupEntry {
  promise: Promise<NextResponse>;
  timestamp: number;
}

const inFlight = new Map<string, DedupEntry>();

function getDedupKey(request: NextRequest, body: string): string {
  return `${request.method}:${request.nextUrl.pathname}:${body}`;
}

function validateFile(file: File): string | null {
  if (file.size > MAX_FILE_SIZE) {
    return `File "${file.name}" exceeds the 5 MB size limit.`;
  }
  if (file.type && !ALLOWED_FILE_TYPES.includes(file.type)) {
    return `File "${file.name}" has an unsupported type (${file.type}).`;
  }
  return null;
}

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  let name = "";
  let email = "";
  let message = "";
  let file: File | null = null;

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    name = asTrimmedString(formData.get("name"));
    email = asTrimmedString(formData.get("email"));
    message = asTrimmedString(formData.get("message"));

    const uploaded = formData.get("file");
    if (uploaded && typeof uploaded !== "string") {
      file = uploaded;
    }
  } else {
    let payload: ContactPayload;

    try {
      payload = (await request.json()) as ContactPayload;
    } catch {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    name = asTrimmedString(payload.name);
    email = asTrimmedString(payload.email);
    message = asTrimmedString(payload.message);
  }

export async function POST(request: NextRequest): Promise<NextResponse> {
  const body = await request.text();
  const now = Date.now();
  pruneExpired(now);

  if (file) {
    const fileError = validateFile(file);
    if (fileError) errors.file = fileError;
  }

  if (Object.keys(errors).length > 0) {
    return NextResponse.json({ errors }, { status: 400 });
  }

  if (existing && now - existing.timestamp <= DEDUP_WINDOW_MS) {
    const response = await existing.promise;
    return response.clone();
  }

  const promise = handleContact(request, body);
  inFlight.set(key, { promise, timestamp: now });

  try {
    const response = await promise;
    return response.clone();
  } finally {
    const entry = inFlight.get(key);
    if (entry && entry.promise === promise) {
      inFlight.delete(key);
    }
  } else {
    console.info("[contact] support message received", {
      to: SUPPORT_EMAIL,
      name,
      email,
      message,
      file: file ? { name: file.name, size: file.size, type: file.type } : null,
    });
  }
}
