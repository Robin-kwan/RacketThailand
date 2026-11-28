export type ListingPhoto = {
  image_url: string | null;
  is_primary: boolean | null;
  thumbnail_url?: string | null;
};

export function pickListingPhoto(photos?: ListingPhoto[] | null) {
  return photos?.find((photo) => photo.is_primary && photo.image_url) ?? photos?.[0];
}

export function isListingThumbnail(source: string, thumbnail: string) {
  const storageUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!storageUrl) return false;

  try {
    const original = new URL(source);
    const variant = new URL(thumbnail);
    const photoExtension = /\.(jpe?g|png|webp)$/i;
    return (
      original.origin === new URL(storageUrl).origin &&
      variant.origin === original.origin &&
      !variant.search &&
      !variant.hash &&
      original.pathname.startsWith("/storage/v1/object/public/") &&
      photoExtension.test(original.pathname) &&
      variant.pathname === original.pathname.replace(photoExtension, ".thumbnail.webp")
    );
  } catch {
    return false;
  }
}

export function listingPhotoUrls(photo?: {
  image_url?: string | null;
  thumbnail_url?: string | null;
} | null) {
  const original = photo?.image_url;
  if (!original) return [];
  const thumbnail = photo?.thumbnail_url;
  return thumbnail && isListingThumbnail(original, thumbnail)
    ? [original, thumbnail]
    : [original];
}
