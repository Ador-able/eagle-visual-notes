import Cropper from "cropperjs";
import "cropperjs/dist/cropper.css";
import { $ } from "./shared";
import type { ImageEdit } from "./image-edit";

export class ImageCrop {
  private cropper?: Cropper;
  private layer = $("crop-layer");
  private tools = $("crop-tools");
  private width = $<HTMLInputElement>("crop-width");
  private height = $<HTMLInputElement>("crop-height");

  constructor() {
    for (const [key, field] of [["width", this.width], ["height", this.height]] as const) {
      field.onchange = () => {
        const value = field.valueAsNumber;
        if (value >= 1) this.cropper?.setData({ [key]: Math.round(value) });
        this.syncFields();
      };
    }
  }

  open(source: HTMLImageElement, edit: ImageEdit) {
    this.close();
    const img = new Image();
    img.src = source.src;
    img.alt = source.alt;
    this.layer.replaceChildren(img);
    this.layer.hidden = this.tools.hidden = false;
    this.cropper = new Cropper(img, {
      viewMode: 1, background: false, zoomable: false, movable: false, toggleDragModeOnDblclick: false,
      checkOrientation: false, checkCrossOrigin: false, minContainerWidth: 0, minContainerHeight: 0,
      ready: () => {
        this.cropper?.rotateTo(edit.degrees);
        this.cropper?.scaleX(edit.mirrored ? -1 : 1);
        this.syncFields();
      },
      crop: () => this.syncFields(),
    });
  }
  get active() { return !!this.cropper; }
  selection() {
    const { x, y, width, height } = this.cropper!.getData(true);
    return { x, y, width, height };
  }
  private syncFields() {
    if (!this.cropper) return;
    const { width, height } = this.selection();
    this.width.value = String(width);
    this.height.value = String(height);
  }
  close() {
    this.cropper?.destroy();
    this.cropper = undefined;
    this.layer.replaceChildren();
    this.layer.hidden = this.tools.hidden = true;
  }
}
