import { NextRequest, NextResponse } from "next/server";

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
const DEDUP_WINDOW_MS = 5000;

interface ContactPayload {
  name?: unknown;
  email?: unknown;
  message?: unknown;
}

interface DedupEntry {
  promise: Promise<NextResponse>;
  timestamp: number;
}

const inFlight = new Map<string, DedupEntry>();

function getDedupKey(request: NextRequest, body: string): string {
  return `${request.method}:${request.nextUrl.pathname}:${body}`;
}

function pruneExpired(now: number): void {
  for (const [key, entry] of inFlight) {
    if (now - entry.timestamp > DEDUP_WINDOW_MS) {
      inFlight.delete(key);
    }
  }
}

function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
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

async function handleContact(contentType: string, body: string | FormData): Promise<NextResponse> {
  let name = "";
  let email = "";
  let message = "";
  let file: File | null = null;

  if (contentType.includes("multipart/form-data")) {
    const formData = body as FormData;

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
      payload = JSON.parse(body as string) as ContactPayload;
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

  const errors: Record<string, string> = {};
  if (!name) errors.name = "Name is required.";
  if (!email) {
    errors.email = "Email is required.";
  } else if (!EMAIL_PATTERN.test(email)) {
    errors.email = "Please enter a valid email address.";
  }
  if (!message) errors.message = "Message is required.";

  if (file) {
    const fileError = validateFile(file);
    if (fileError) errors.file = fileError;
  }

  if (Object.keys(errors).length > 0) {
    return NextResponse.json({ errors }, { status: 400 });
  }

  // Deliver the submission to the support inbox. When a mail provider is
  // configured (e.g. RESEND_API_KEY), forward the message there; otherwise
  // log it so the submission is not silently lost.
  const apiKey = process.env.RESEND_API_KEY;

  if (apiKey) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: process.env.SUPPORT_FROM_EMAIL ?? "onboarding@resend.dev",
          to: SUPPORT_EMAIL,
          reply_to: email,
          subject: `Contact form submission from ${name}`,
          text: `Name: ${name}\nEmail: ${email}\n\n${message}`,
        }),
      });

      if (!response.ok) {
        return NextResponse.json(
          { error: "Unable to send your message. Please try again later." },
          { status: 502 }
        );
      }
    } catch {
      return NextResponse.json(
        { error: "Unable to send your message. Please try again later." },
        { status: 502 }
      );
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

  return NextResponse.json({ ok: true });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const contentType = request.headers.get("content-type") ?? "";
  const now = Date.now();
  pruneExpired(now);

  // Multipart bodies (file uploads) can only be read once and can't be
  // meaningfully deduped by raw body text, so dedup only applies to JSON
  // submissions.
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
    return handleContact(contentType, formData);
  }

  const body = await request.text();
  const key = getDedupKey(request, body);
  const existing = inFlight.get(key);

  if (existing && now - existing.timestamp <= DEDUP_WINDOW_MS) {
    const response = await existing.promise;
    return response.clone() as NextResponse;
  }

  const promise = handleContact(contentType, body);
  inFlight.set(key, { promise, timestamp: now });

  try {
    const response = await promise;
    return response.clone() as NextResponse;
  } finally {
    const entry = inFlight.get(key);
    if (entry && entry.promise === promise) {
      inFlight.delete(key);
    }
  }
}
