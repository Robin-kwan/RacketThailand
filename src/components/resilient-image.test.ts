import { getImageProps, type ImageProps } from "next/image";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  failedSource: null as string | null,
  failedThumbnail: null as string | null,
  calls: 0,
  setFailedSource: vi.fn<(value: string) => void>(),
  setFailedThumbnail: vi.fn<(value: string) => void>(),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: () => state.calls++ % 2 === 0
    ? [state.failedSource, state.setFailedSource]
    : [state.failedThumbnail, state.setFailedThumbnail],
}));

import { ResilientImage } from "./resilient-image";

const src = "https://example.com/poster.jpg";
const storageOrigin = "https://project.supabase.co";
const listingPhoto = `${storageOrigin}/storage/v1/object/public/court-images/court/photo.jpg`;
const thumbnailSrc = listingPhoto.replace(".jpg", ".thumbnail.webp");
const error = {} as Parameters<NonNullable<ImageProps["onError"]>>[0];

describe("ResilientImage", () => {
  beforeEach(() => {
    state.failedSource = null;
    state.failedThumbnail = null;
    state.calls = 0;
    state.setFailedSource.mockReset();
    state.setFailedThumbnail.mockReset();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", storageOrigin);
  });

  afterEach(() => vi.unstubAllEnvs());

  it("keeps optimization, layout, and load callbacks on the first attempt", () => {
    const onLoad = vi.fn();
    const image = ResilientImage({ src, alt: "Poster", fill: true, sizes: "100vw", onLoad });
    expect(image.props).toMatchObject({ src, alt: "Poster", fill: true, sizes: "100vw", unoptimized: false, onLoad });
    image.props.onError?.(error);
    expect(state.setFailedSource).toHaveBeenCalledExactlyOnceWith(src);
  });

  it("retries the original without looping when the original also fails", () => {
    state.failedSource = src;
    const onError = vi.fn();
    const image = ResilientImage({ src, alt: "Poster", fill: true, onError });
    expect(image.props.unoptimized).toBe(true);
    const rendered = getImageProps(image.props).props;
    expect(rendered.src).toBe(src);
    expect(rendered.srcSet).toBeUndefined();
    image.props.onError?.(error);
    expect(state.setFailedSource).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(error);
  });

  it("does not carry failure over to a different lightbox image", () => {
    state.failedSource = src;
    expect(ResilientImage({ src: "https://example.com/other.jpg", alt: "Other" }).props.unoptimized).toBe(false);
  });

  it("preserves explicit unoptimized images without retrying", () => {
    const image = ResilientImage({ src, alt: "QR", unoptimized: true });
    image.props.onError?.(error);
    expect(image.props.unoptimized).toBe(true);
    expect(state.setFailedSource).not.toHaveBeenCalled();
  });

  it("serves the stored thumbnail directly on the first request", () => {
    const image = ResilientImage({ src: listingPhoto, thumbnailSrc, alt: "Listing", fill: true });
    const rendered = getImageProps(image.props).props;
    expect(rendered.src).toBe(thumbnailSrc);
    expect(rendered.srcSet).toBeUndefined();
    image.props.onError?.(error);
    expect(state.setFailedThumbnail).toHaveBeenCalledExactlyOnceWith(thumbnailSrc);
  });

  it("falls back to optimizing the original if the thumbnail fails", () => {
    state.failedThumbnail = thumbnailSrc;
    const image = ResilientImage({ src: listingPhoto, thumbnailSrc, alt: "Listing" });
    expect(image.props).toMatchObject({ src: listingPhoto, unoptimized: false });
  });

  it.each(["jpeg", "JPG"])("serves backfilled thumbnails for legacy .%s originals", (extension) => {
    const image = ResilientImage({
      src: listingPhoto.replace(".jpg", `.${extension}`),
      thumbnailSrc,
      alt: "Listing",
      fill: true,
    });
    expect(getImageProps(image.props).props.src).toBe(thumbnailSrc);
  });

  it("does not load a thumbnail from another host or for a different original", () => {
    for (const invalidThumbnail of [
      thumbnailSrc.replace(storageOrigin, "https://example.com"),
      thumbnailSrc.replace("photo.thumbnail", "other.thumbnail"),
    ]) {
      const image = ResilientImage({
        src: listingPhoto,
        thumbnailSrc: invalidThumbnail,
        alt: "Listing",
      });
      expect(image.props).toMatchObject({ src: listingPhoto, unoptimized: false });
    }
  });

  it("recognizes static imports when falling back", () => {
    state.failedSource = "/static/poster.jpg";
    const image = ResilientImage({ src: { src: state.failedSource, width: 853, height: 1280 }, alt: "Poster" });
    expect(image.props.unoptimized).toBe(true);
  });
});
