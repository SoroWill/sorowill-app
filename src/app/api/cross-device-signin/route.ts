import { NextRequest, NextResponse } from "next/server";
import {
  approveDeviceLink,
  createDeviceLinkChallenge,
  type DeviceLinkChallenge,
} from "@/lib/crossDeviceSignIn";

const CHALLENGE_SECRET = process.env.SOROWILL_DEVICE_LINK_SECRET ?? "sorowill-dev-link-secret";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    action?: "challenge" | "approve";
    userId?: string;
    deviceFingerprint?: string;
    challenge?: DeviceLinkChallenge;
    deviceId?: string;
  };

  if (body.action === "approve" && body.challenge && body.deviceId) {
    try {
      const session = approveDeviceLink(body.challenge, body.deviceId, CHALLENGE_SECRET);
      return NextResponse.json({ session }, { status: 200 });
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Approval failed" },
        { status: 401 },
      );
    }
  }

  if (!body.userId || !body.deviceFingerprint) {
    return NextResponse.json({ error: "userId and deviceFingerprint are required" }, { status: 400 });
  }
  const challenge = createDeviceLinkChallenge(body.userId, body.deviceFingerprint, CHALLENGE_SECRET);
  return NextResponse.json({ challenge }, { status: 201 });
}
