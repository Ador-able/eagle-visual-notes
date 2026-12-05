const nativeImageExtensions = new Set("jpg jpeg png webp gif bmp avif svg".split(" "));
const imageExtensions = new Set([
  ...nativeImageExtensions,
  ..."tif tiff heic heif psd ai eps raw cr2 cr3 nef arw dng raf orf rw2 jxl".split(" "),
]);
const videoExtensions = new Set("mp4 m4v mov webm mkv avi wmv flv mpg mpeg ts mts m2ts 3gp ogv".split(" "));

export function supportsNativeImage(extension: string) {
  return nativeImageExtensions.has(extension);
}

export function isVideo(item: EagleItem) {
  return videoExtensions.has(item.ext.toLowerCase());
}

export function isMedia(item: EagleItem) {
  return !item.isDeleted && (imageExtensions.has(item.ext.toLowerCase()) || isVideo(item));
}
