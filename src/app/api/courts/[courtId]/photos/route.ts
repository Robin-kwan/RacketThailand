import { Buffer } from "node:buffer";
import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { validateOptimizedPhotoFile } from "@/lib/image-upload";
import { requireCourtAccess } from "@/server/courtAccess";
import { COURT_PHOTO_BUCKET, uploadListingPhoto } from "@/server/listing-photo-upload";

type RouteParams = { courtId: string };

async function resolveParams(params: Promise<RouteParams>) {
  return params;
}

export async function POST(
  request: Request,
  options: { params: Promise<RouteParams> },
) {
  const resolved = await resolveParams(options.params);
  const { error } = await requireCourtAccess(resolved.courtId);

  if (error === "UNAUTHORIZED") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (error === "FORBIDDEN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const formData = await request.formData();
  const file = formData.get("file");
  const isPrimary = formData.get("isPrimary") === "true";

  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { error: "Court photo is required." },
      { status: 400 },
    );
  }
  const validationError = validateOptimizedPhotoFile(file);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const adminClient = getSupabaseAdminClient();
  const upload = await uploadListingPhoto(
    adminClient,
    COURT_PHOTO_BUCKET,
    resolved.courtId,
    Buffer.from(await file.arrayBuffer()),
    file.type,
  );
  if (!upload.photo) {
    return NextResponse.json(
      { error: upload.error },
      { status: 400 },
    );
  }

  const { data: inserted, error: insertError } = await adminClient
    .from("court_photos")
    .insert({
      court_id: resolved.courtId,
      ...upload.photo,
      is_primary: isPrimary,
    })
    .select("id,image_url,is_primary")
    .single();

  if (insertError) {
    await upload.remove();
    return NextResponse.json(
      { error: insertError.message },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true, photo: inserted });
}
