declare module "piexifjs" {
  type Exif = { "0th": Record<number, number | string> };
  const api: { load(data: string): Exif; dump(exif: Exif): string; insert(exif: string, data: string): string };
  export default api;
}
