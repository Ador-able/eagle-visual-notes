import Panzoom, { type PanzoomObject } from "@panzoom/panzoom";
import { $, isVideo, nativeImageExtensions } from "./shared";
import { fileURL } from "./files";
import { inspectImage, readRotationMode, transform, writeImageEdit, type ImageEdit } from "./image-edit";
import { ImageCrop } from "./image-crop";

export class MediaView {
  private panzoom: PanzoomObject | null = null;
  private fitMode = true;
  private edge = false;
  private orientation: ImageEdit = { degrees: 0, mirrored: false };
  private crop = new ImageCrop();
  private item?: EagleItem;
  private library = "";
  private mtime = 0;
  private generation = 0;
  private width = 0;
  private height = 0;
  private video: HTMLVideoElement | null = null;
  constructor(
    private stage: HTMLElement,
    private img: HTMLImageElement,
    private label: HTMLElement,
    private message: HTMLElement,
    private openMedia: HTMLButtonElement,
  ) {
    stage.addEventListener(
      "wheel",
      (event) => {
        if (!event.ctrlKey || !this.panzoom || this.crop.active) return;
        event.preventDefault();
        this.fitMode = false;
        this.panzoom.zoomWithWheel(event);
      },
      { passive: false },
    );
    stage.addEventListener("dblclick", () => { if (!this.crop.active) this.fit(); });
    new ResizeObserver(() => {
      if (this.fitMode) this.fit();
    }).observe(stage);
  }
  clear(message = "") {
    this.generation++;
    this.item = undefined;
    this.crop.close();
    $("media-options-toggle").setAttribute("aria-expanded", "false");
    $("image-tools").hidden = true;
    this.edge = false;
    this.orientation = { degrees: 0, mirrored: false };
    this.panzoom?.destroy();
    this.panzoom = null;
    this.img.hidden = true;
    this.img.removeAttribute("src");
    if (this.video) {
      // 解除文件引用，切换素材后不继续解码或播放声音。
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.load();
      this.video.remove();
      this.video = null;
    }
    this.openMedia.hidden = true;
    this.message.textContent = message;
    this.label.textContent = "";
  }
  async prepare(item: EagleItem): Promise<() => void> {
    const generation = ++this.generation;
    const library = eagle.library.path;
    if (isVideo(item)) {
      // 视频在采用当前选择后加载，不让解码等待阻塞笔记或下一次选图。
      return () => {
        if (generation !== this.generation) return;
        this.clear("正在加载视频…");
        const video = document.createElement("video");
        this.video = video;
        video.id = "video";
        video.controls = true;
        video.preload = "metadata";
        video.playsInline = true;
        video.setAttribute("aria-label", item.name);
        video.addEventListener("loadeddata", () => {
          if (this.video === video) this.message.textContent = "";
        });
        video.addEventListener("error", () => {
          if (this.video !== video) return;
          video.pause();
          video.hidden = true;
          this.message.textContent = "视频无法在工作台播放，请检查文件或使用系统播放器。";
          this.openMedia.hidden = false;
        });
        this.stage.prepend(video);
        video.src = fileURL(item.filePath);
      };
    }
    let preview = !nativeImageExtensions.has(item.ext.toLowerCase());
    const nextImage = new Image();
    nextImage.id = "image";
    nextImage.draggable = false;
    nextImage.alt = item.name;
    const ext = item.ext.toLowerCase();
    const editable = !preview && ["jpg", "jpeg", "png", "webp", "bmp", "avif"].includes(ext);
    const info = editable ? await inspectImage(item.filePath, ext).catch(() => null) : null;
    nextImage.src = fileURL(preview ? item.thumbnailPath : item.filePath) + (info ? "?v=" + info.mtime : "");
    let failed = false;
    try {
      await nextImage.decode();
    } catch {
      try {
        if (preview || !item.thumbnailPath) throw new Error("没有可用的预览图");
        preview = true;
        nextImage.src = fileURL(item.thumbnailPath);
        await nextImage.decode();
      } catch {
        failed = true;
      }
    }
    // 新图解码完成后才替换，图片和笔记由调用方在同一帧更新。
    return () => {
      if (generation !== this.generation) return;
      if (failed) {
        this.clear("图片暂时无法读取，请检查素材库磁盘连接。");
        return;
      }
      this.clear();
      this.width = nextImage.naturalWidth;
      this.height = nextImage.naturalHeight;
      this.fitMode = true;
      const scale = this.fitScale();
      nextImage.style.width = `${this.width}px`;
      nextImage.style.height = `${this.height}px`;
      this.item = item;
      this.library = library;
      this.mtime = info?.mtime || 0;
      $("image-tools").hidden = false;
      for (const id of ["flip", "rotate", "crop"]) {
        const button = $<HTMLButtonElement>(id);
        button.hidden = !editable || (id === "crop" && ext === "bmp");
        button.disabled = preview || !info || info.animated || (ext === "avif" && id !== "flip");
      }
      const surface = document.createElement("div");
      surface.id = "image-surface";
      surface.append(nextImage);
      surface.addEventListener("panzoomchange", () => this.updateLabel());
      this.img.parentElement!.replaceWith(surface);
      this.img = nextImage;
      this.layoutImage();
      surface.style.transform = `scale(${scale})`;
      this.message.textContent = preview ? "当前格式显示 Eagle 预览图" : "";
      this.panzoom = Panzoom(surface, {
        startScale: scale,
        minScale: 0.005,
        maxScale: 32,
        animate: false,
        cursor: "grab",
        // 图片外层只提供坐标，裁切由预览区域负责。
        overflow: "visible",
      });
      this.updateLabel();
    };
  }
  pause() {
    this.video?.pause();
  }
  private layoutImage() {
    const { degrees, mirrored } = this.orientation;
    const swapped = degrees % 180 !== 0;
    this.width = swapped ? this.img.naturalHeight : this.img.naturalWidth;
    this.height = swapped ? this.img.naturalWidth : this.img.naturalHeight;
    const surface = this.img.parentElement!;
    surface.style.width = this.width + "px";
    surface.style.height = this.height + "px";
    this.img.style.transform = `translate(-50%, -50%) rotate(${degrees}deg) scaleX(${mirrored ? -1 : 1})`;
  }
  async orient(op: "rotate" | "flip", reverse: boolean) {
    if (!this.item) return;
    const edit = transform(this.orientation, op, reverse);
    if (await readRotationMode() === "write") return this.persist(edit, false);
    this.orientation = edit;
    this.layoutImage();
    if (this.fitMode) this.fit();
  }
  startCrop() {
    if (!this.item) return;
    $("media-options-toggle").setAttribute("aria-expanded", "false");
    this.crop.open(this.img, this.orientation);
    $("image-tools").hidden = true;
    $("crop-width").focus();
  }
  cancelCrop() {
    this.crop.close();
    $("image-tools").hidden = !this.item;
    ($("crop").getClientRects().length ? $("crop") : $("media-options-toggle")).focus();
  }
  async saveCrop(copy: boolean) {
    if (!this.crop.active) return;
    const edit = { ...this.orientation, crop: this.crop.selection() };
    if (!copy) {
      const dialog = await eagle.dialog.showMessageBox({ type: "question", message: "确认图片覆盖", detail: "操作后无法复原，确定覆盖原图吗？", buttons: ["取消", "保存修改"], cancelId: 0, defaultId: 1 });
      if (dialog.response !== 1) return;
    }
    const result = await this.persist(edit, copy);
    this.cancelCrop();
    return result;
  }
  private async persist(edit: ImageEdit, copy: boolean) {
    const item = this.item!;
    await writeImageEdit(item, this.library, edit, copy, this.mtime);
    if (copy || this.library !== eagle.library.path) return;
    const updated = await eagle.item.getById(item.id);
    if (!updated || this.item !== item || this.library !== eagle.library.path) return;
    const commit = await this.prepare(updated);
    commit();
    return updated;
  }
  private fitScale() {
    return Math.max(
      0.005,
      Math.min(
        (this.stage.clientWidth - (this.edge ? 0 : 48)) / this.width,
        (this.stage.clientHeight - (this.edge ? 0 : 48)) / this.height,
        this.edge ? 32 : 1,
      ),
    );
  }
  toggleFit() {
    this.edge = !this.fitMode || !this.edge;
    this.fit();
  }
  fit() {
    if (!this.panzoom) return;
    this.fitMode = true;
    this.panzoom.zoom(this.fitScale(), { animate: false });
    this.panzoom.pan(0, 0, { animate: false });
    this.updateLabel();
  }
  actual() {
    this.fitMode = false;
    this.panzoom?.zoom(1, { animate: false });
    this.panzoom?.pan(0, 0, { animate: false });
  }
  private updateLabel() {
    $("fit").setAttribute("aria-pressed", String(this.fitMode && this.edge));
    this.label.textContent = this.panzoom
      ? `${Math.round(this.panzoom.getScale() * 100)}%`
      : "";
  }
}
