import { Buffer } from "node:buffer";
import { NextResponse } from "next/server";
import { validateOptimizedPhotoFile } from "@/lib/image-upload";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { requireGroupAccess } from "@/server/groupAccess";
import { GROUP_PHOTO_BUCKET, uploadListingPhoto } from "@/server/listing-photo-upload";

type PhotoPayload = {
  groupId: string;
  imageUrl: string;
  isPrimary?: boolean;
};

export async function POST(request: Request) {
  const isMultipart = request.headers.get("content-type")?.startsWith("multipart/form-data");
  const form = isMultipart ? await request.formData().catch(() => null) : null;
  const payload: PhotoPayload | null = isMultipart
    ? null
    : await request.json().catch(() => null);
  const groupId = form ? form.get("groupId") : payload?.groupId;
  const isPrimary = form ? form.get("isPrimary") === "true" : payload?.isPrimary === true;
  const file = form?.get("file");
  const validPhoto = isMultipart
    ? file instanceof File && file.size > 0
    : typeof payload?.imageUrl === "string" && payload.imageUrl.length > 0;
  if (typeof groupId !== "string" || !groupId || !validPhoto) {
    return NextResponse.json(
      { error: "Group ID and photo are required." },
      { status: 400 },
    );
  }

  const { error: accessError } = await requireGroupAccess(groupId);
  if (accessError === "UNAUTHORIZED") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (accessError === "FORBIDDEN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const adminSupabase = getSupabaseAdminClient();
  const validationError = file instanceof File ? validateOptimizedPhotoFile(file) : null;
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const upload = file instanceof File
    ? await uploadListingPhoto(
        adminSupabase,
        GROUP_PHOTO_BUCKET,
        groupId,
        Buffer.from(await file.arrayBuffer()),
        file.type,
      )
    : null;
  if (upload && !upload.photo) {
    return NextResponse.json({ error: upload.error }, { status: 400 });
  }

  const { data: insertedPhoto, error: insertError } = await adminSupabase
    .from("group_photos")
    .insert({
      group_id: groupId,
      ...(upload?.photo ?? { image_url: payload?.imageUrl }),
      is_primary: isPrimary,
    })
    .select("id,image_url,is_primary")
    .single();

  if (insertError) {
    await upload?.remove?.();
    const message =
      insertError.message ??
      "Failed to store group photo. Please try again.";
    const status = message.includes("row-level security") ? 403 : 500;
    return NextResponse.json({ error: message }, { status });
  }

  if (isPrimary && insertedPhoto) {
    await adminSupabase
      .from("group_photos")
      .update({ is_primary: false })
      .eq("group_id", groupId)
      .neq("id", insertedPhoto.id);
  }

  return NextResponse.json({
    ok: true,
    photo: insertedPhoto ?? null,
  });
}
