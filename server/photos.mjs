import sharp from "sharp";

const prefix = "data:image/jpeg;base64,";
// Check decoded data, not just the declared MIME type or jpeg boundary markers.
// Limit dimensions before allocating the output buffer, including for thin images.
export async function validPhoto(photo, side = 1440) {
  if (typeof photo !== "string" || !photo.startsWith(prefix + "/9j/"))
    return false;
  const data = photo.slice(prefix.length);
  if (
    data.length < 24 ||
    data.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
  )
    return false;
  const bytes = Buffer.from(data, "base64");
  if (bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return false;
  try {
    const image = sharp(bytes, {
      limitInputPixels: side * side,
      failOn: "warning",
      unlimited: false,
    });
    const meta = await image.metadata();
    if (
      meta.format !== "jpeg" ||
      !meta.width ||
      !meta.height ||
      Math.max(meta.width, meta.height) > side
    )
      return false;
    await image.raw().toBuffer();
    return true;
  } catch {
    return false;
  }
}
