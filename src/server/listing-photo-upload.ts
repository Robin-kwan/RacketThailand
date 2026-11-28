import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";

export const COURT_PHOTO_BUCKET =
  process.env.NEXT_PUBLIC_SUPABASE_COURT_BUCKET || "court-images";
export const GROUP_PHOTO_BUCKET =
  process.env.NEXT_PUBLIC_SUPABASE_GROUP_BUCKET || "group-images";

const photoExtensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const thumbnailMaxBytes = 80 * 1024;

export async function createListingThumbnail(buffer: Buffer, maximumBytes = thumbnailMaxBytes) {
  const image = sharp(buffer, { limitInputPixels: 32_000_000 }).rotate();
  for (const [size, quality] of [[768, 70], [576, 60], [384, 48]]) {
    const thumbnail = await image.clone()
      .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
      .webp({ quality })
      .toBuffer();
    if (thumbnail.byteLength <= Math.min(maximumBytes, thumbnailMaxBytes)) return thumbnail;
  }
  return null;
}

export async function uploadListingPhoto(
  supabase: SupabaseClient,
  bucket: string,
  listingId: string,
  buffer: Buffer,
  contentType: string,
) {
  const key = `${listingId}/${randomUUID()}`;
  const originalPath = `${key}.${photoExtensions[contentType] ?? "jpg"}`;
  const storage = supabase.storage.from(bucket);
  const { error } = await storage.upload(originalPath, buffer, {
    contentType,
    cacheControl: "2678400",
  });
  if (error) return { error: error.message, photo: null };

  const paths = [originalPath];
  let thumbnailUrl: string | null = null;
  try {
    const thumbnail = await createListingThumbnail(buffer);
    if (thumbnail) {
      const thumbnailPath = `${key}.thumbnail.webp`;
      const { error: thumbnailError } = await storage.upload(thumbnailPath, thumbnail, {
        contentType: "image/webp",
        cacheControl: "2678400",
      });
      if (thumbnailError) {
        console.warn("Listing thumbnail upload failed", thumbnailError.message);
      } else {
        paths.push(thumbnailPath);
        thumbnailUrl = storage.getPublicUrl(thumbnailPath).data.publicUrl;
      }
    }
  } catch (error) {
    // Saving the original still works when a thumbnail cannot be generated.
    console.warn("Listing thumbnail generation failed", error);
  }

  return {
    error: null,
    photo: {
      image_url: storage.getPublicUrl(originalPath).data.publicUrl,
      thumbnail_url: thumbnailUrl,
    },
    remove: () => storage.remove(paths),
  };
}
