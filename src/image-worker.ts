import { ImageMagick, initializeImageMagick, MagickFormat, MagickGeometry } from "@imagemagick/magick-wasm";
import type { ImageEdit } from "./image-edit";
import piexif from "piexifjs";

interface Input { bytes: Uint8Array; ext: string; wasm?: Uint8Array; edit: ImageEdit }
async function encode({ bytes, ext, wasm, edit }: Input): Promise<Uint8Array> {
  if (/^jpe?g$/i.test(ext) && !edit.crop) {
    // JPEG 只改 EXIF 方向，保留压缩图像数据。
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 32768) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
    const binary = chunks.join("");
    const exif = piexif.load(binary);
    let direction = Number(exif["0th"][274]) || 1;
    const flip = [0, 2, 1, 4, 3, 6, 5, 8, 7];
    const clockwise = [0, 6, 7, 8, 5, 2, 3, 4, 1];
    if (direction < 1 || direction > 8) throw new Error("JPEG 的 EXIF 方向无效。");
    if (edit.mirrored) direction = flip[direction];
    for (let angle = 0; angle < edit.degrees; angle += 90) direction = clockwise[direction];
    exif["0th"][274] = direction;
    return Uint8Array.from(piexif.insert(piexif.dump(exif), binary), c => c.charCodeAt(0));
  }
  await initializeImageMagick(wasm!);
  return ImageMagick.readCollection(bytes, frames => {
    if (frames.length !== 1) throw new Error("动态图像不支持此编辑。");
    const image = frames[0];
    image.autoOrient();
    if (edit.mirrored) image.flop();
    if (edit.degrees) image.rotate(edit.degrees);
    image.resetPage();
    if (edit.crop) {
      const { x, y, width, height } = edit.crop;
      if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > image.width || y + height > image.height)
        throw new Error("裁剪范围超出图像边界。");
      image.crop(new MagickGeometry(x, y, width, height));
      image.resetPage();
    }
    const formats: Record<string, MagickFormat> = { "jpg": MagickFormat.Jpeg, "jpeg": MagickFormat.Jpeg, "png": MagickFormat.Png, "webp": MagickFormat.WebP, "bmp": MagickFormat.Bmp, "avif": MagickFormat.Avif };
    image.quality = 100;
    return image.write(formats[ext], data => Uint8Array.from(data));
  });
}
self.onmessage = async ({ data }: MessageEvent<Input>) => {
  try {
    const bytes = await encode(data);
    self.postMessage({ bytes }, { transfer: [bytes.buffer] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
