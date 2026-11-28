"use client";

import { createElement, useState } from "react";
import Image, { type ImageProps } from "next/image";
import { isListingThumbnail } from "@/lib/listing-photo";

/** Keep uploaded photos visible when the image optimization service is unavailable. */
export function ResilientImage({
  src,
  thumbnailSrc,
  unoptimized = false,
  onError,
  ...props
}: ImageProps & { thumbnailSrc?: string | null }) {
  const source =
    typeof src === "string" ? src : "default" in src ? src.default.src : src.src;
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const [failedThumbnail, setFailedThumbnail] = useState<string | null>(null);
  const thumbnail =
    thumbnailSrc &&
    failedThumbnail !== thumbnailSrc &&
    isListingThumbnail(source, thumbnailSrc)
      ? thumbnailSrc
      : null;
  const useOriginal = unoptimized || failedSource === source;

  return createElement(Image, {
    ...props,
    src: thumbnail ?? src,
    unoptimized: Boolean(thumbnail) || useOriginal,
    onError: (event) => {
      if (thumbnail) {
        setFailedThumbnail(thumbnail);
        return;
      }
      // Retry the original once; a missing original must not cause a retry loop.
      if (!useOriginal) setFailedSource(source);
      onError?.(event);
    },
  });
}
