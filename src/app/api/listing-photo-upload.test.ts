import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as uploadCourtPhoto } from "./courts/[courtId]/photos/route";
import { POST as uploadGroupPhoto } from "./groups/photos/route";

const mock = vi.hoisted(() => ({
  access: vi.fn(),
  from: vi.fn(),
  storageFrom: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  single: vi.fn(),
}));

vi.mock("@/server/courtAccess", () => ({ requireCourtAccess: mock.access }));
vi.mock("@/server/groupAccess", () => ({ requireGroupAccess: mock.access }));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    from: mock.from,
    storage: { from: mock.storageFrom },
  }),
}));

const listingId = "00000000-0000-4000-8000-000000000001";
let photo: Uint8Array<ArrayBuffer>;

beforeAll(async () => {
  photo = Uint8Array.from(
    await sharp({
      create: { width: 1400, height: 700, channels: 3, background: "#35634d" },
    }).png().toBuffer(),
  );
});

beforeEach(() => {
  vi.resetAllMocks();
  mock.access.mockResolvedValue({ error: null });
  mock.from.mockReturnValue({ insert: mock.insert, update: mock.update });
  mock.insert.mockReturnValue({ select: () => ({ single: mock.single }) });
  mock.single.mockResolvedValue({ data: { id: "photo-1" }, error: null });
  mock.upload.mockResolvedValue({ error: null });
  mock.remove.mockResolvedValue({ error: null });
  mock.storageFrom.mockImplementation((bucket: string) => ({
    upload: mock.upload,
    remove: mock.remove,
    getPublicUrl: (key: string) => ({
      data: { publicUrl: `https://project.supabase.co/storage/v1/object/public/${bucket}/${key}` },
    }),
  }));
});

function imageRequest() {
  const body = new FormData();
  body.set("groupId", listingId);
  body.set("file", new File([photo], "court.png", { type: "image/png" }));
  return new Request("http://localhost/photo", { method: "POST", body });
}

describe.each([
  {
    listing: "court",
    bucket: "court-images",
    post: (request: Request) => uploadCourtPhoto(request, {
      params: Promise.resolve({ courtId: listingId }),
    }),
  },
  { listing: "group", bucket: "group-images", post: uploadGroupPhoto },
])("$listing photo upload", ({ listing, bucket, post }) => {
  it("stores an original and a capped WebP thumbnail", async () => {
    expect((await post(imageRequest())).status).toBe(200);
    expect(mock.access).toHaveBeenCalledExactlyOnceWith(listingId);
    expect(mock.storageFrom).toHaveBeenCalledExactlyOnceWith(bucket);
    expect(mock.from).toHaveBeenCalledWith(`${listing}_photos`);

    const [[originalPath, original], [thumbnailPath, thumbnail, options]] =
      mock.upload.mock.calls;
    expect(original).toEqual(Buffer.from(photo));
    expect(thumbnailPath).toBe(originalPath.replace(".png", ".thumbnail.webp"));
    expect(options.contentType).toBe("image/webp");
    expect(thumbnail.length).toBeLessThanOrEqual(80 * 1024);
    expect(await sharp(thumbnail).metadata()).toMatchObject({
      format: "webp", width: 768, height: 384,
    });
    expect(mock.insert.mock.calls[0][0]).toMatchObject({
      image_url: expect.stringContaining(originalPath),
      thumbnail_url: expect.stringContaining(thumbnailPath),
    });
  });

  it("still saves the original when thumbnail storage fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mock.upload
        .mockResolvedValueOnce({ error: null })
        .mockResolvedValueOnce({ error: { message: "Storage unavailable" } });
      expect((await post(imageRequest())).status).toBe(200);
      expect(mock.insert.mock.calls[0][0]).toMatchObject({ thumbnail_url: null });
    } finally {
      warn.mockRestore();
    }
  });

  it("cleans up both objects when the photo row fails to save", async () => {
    mock.single.mockResolvedValue({ data: null, error: { message: "Insert failed" } });
    expect((await post(imageRequest())).status).toBe(500);
    expect(mock.remove).toHaveBeenCalledExactlyOnceWith(mock.upload.mock.calls.map(([key]) => key));
  });

  it("does not upload when the caller lacks listing access", async () => {
    mock.access.mockResolvedValue({ error: "FORBIDDEN" });
    expect((await post(imageRequest())).status).toBe(403);
    expect(mock.upload).not.toHaveBeenCalled();
    expect(mock.insert).not.toHaveBeenCalled();
  });
});

it("keeps accepting existing JSON group photo requests", async () => {
  const imageUrl = "https://project.supabase.co/storage/v1/object/public/group-images/legacy.jpg";
  const response = await uploadGroupPhoto(new Request("http://localhost/photo", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ groupId: listingId, imageUrl }),
  }));

  expect(response.status).toBe(200);
  expect(mock.upload).not.toHaveBeenCalled();
  expect(mock.insert.mock.calls[0][0]).toMatchObject({ image_url: imageUrl });
});
