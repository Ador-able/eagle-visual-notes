import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = await mkdtemp(path.join(os.tmpdir(), 'eagle-image-tools-'));
const library = path.join(root, '图片编辑.library');
await mkdir(library);
const items = Object.fromEntries(['png','jpg'].map(ext => [ext, { id: ext, name: ext, ext, width:120, height:80, star:4, filePath:path.join(root,'图.'+ext), thumbnailPath:path.join(root,'图.'+ext), tags:['测试'], folders:['F1'], annotation:'# 共同分析\n\n<!-- eagle-note-group:{"version":1,"id":"group","items":["png","jpg"]} -->' }]));
items.png.palettes = ['181719', '716962', 'A18370', '505758', '83888A', 'AFB1AE'].map((hex, i) => ({
  color: hex.match(/../g).map(pair => parseInt(pair, 16)), ratio: [35, 22, 18, 12, 8, 5][i]
}));
await writeFile(path.join(root, 'state.json'), JSON.stringify({ library, selected:['png'], folders:['F1'], theme:'DARK', libraries:{[library]:items} }));
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const require = createRequire(import.meta.url);
const app = await electron.launch({ executablePath: require('electron'), args:['scripts/fixtures/main.cjs',root], env });
const control = (name,...args) => app.evaluate((_,[n,a]) => global.fixture[n](...a), [name,args]);
const capture = (name, clip) => control('capture', path.resolve('artifacts/verification', name), clip);
try {
  const raster = await app.evaluate(({nativeImage}) => {
    const buffer=Buffer.alloc(120*80*4,255);
    for(let y=0;y<80;y++) for(let x=0;x<120;x++){
      const i=(y*120+x)*4;
      buffer[i]=0; buffer[i+1]=y<40?0:255; buffer[i+2]=x<60?255:0;
    }
    const image=nativeImage.createFromBitmap(buffer,{width:120,height:80});
    return { png:image.toPNG().toString('base64'), jpg:image.toJPEG(95).toString('base64') };
  });
  for (const ext of ['png','jpg']) await writeFile(items[ext].filePath, Buffer.from(raster[ext],'base64'));
  const original=await readFile(items.png.filePath);
  await control('run');
  const page=await app.firstWindow();
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('#image[src]');
  const toolbar = page.locator('.media-toolbar');
  const toolsButton = page.locator('#media-options-toggle');
  const divider = page.locator('#divider');
  await mkdir('artifacts/verification', {recursive:true});
  await control('bounds', {width:938, height:560});
  await page.waitForFunction(() => innerWidth === 938);
  const toolbarBox = await toolbar.boundingBox();
  console.log('窄栏尺寸', toolbarBox.width, toolbarBox.height);
  assert.equal(toolbarBox.height, 46);
  const row = await toolbar.locator('button:visible, #zoom').evaluateAll(controls =>
    controls.map(control => {const r=control.getBoundingClientRect(); return r.top+r.height/2;}));
  assert(Math.max(...row)-Math.min(...row) < 2, '色带、导航和五个图片按钮应在同一行');
  await capture('media-toolbar-compact.png', {
    x: Math.floor(toolbarBox.x), y: Math.floor(toolbarBox.y),
    width: Math.ceil(toolbarBox.x + toolbarBox.width) - Math.floor(toolbarBox.x), height: toolbarBox.height
  });

  await control('bounds', {width:760,height:480});
  await page.waitForFunction(() => innerWidth === 760);
  const handle = await divider.boundingBox();
  await page.mouse.move(handle.x+4, handle.y+48);
  await page.mouse.down(); await page.mouse.move(48, handle.y+48); await page.mouse.up();
  await toolsButton.waitFor();
  assert.equal(await divider.getAttribute('aria-valuenow'), '25');
  const min = await toolbar.boundingBox();
  assert.equal(min.height, 46);
  assert(await page.locator('#actual').isVisible() && await page.locator('#fit').isVisible());
  assert(await toolbar.evaluate(el => el.scrollWidth <= el.clientWidth));
  await toolsButton.click();
  const pop = await page.locator('#media-options').boundingBox();
  assert(pop.x >= min.x && pop.x+pop.width <= min.x+min.width);
  await page.mouse.move(0,0);
  await capture('media-toolbar-min.png', {
    x: Math.floor(min.x), y: Math.floor(min.y),
    width: Math.ceil(min.x + min.width) - Math.floor(min.x), height: Math.ceil(pop.y + pop.height + 8) - Math.floor(min.y)
  });
  await page.locator('.palette-swatch').last().click();
  await page.locator('#color-panel').waitFor();
  await page.keyboard.press('Escape');
  assert(await page.locator('#color-panel').isHidden() && await page.locator('#media-options').isVisible());
  await page.keyboard.press('Escape');
  assert.equal(await toolsButton.getAttribute('aria-expanded'), 'false');
  await toolsButton.click(); await page.locator('#crop').click();
  await page.waitForSelector('.cropper-face');
  assert(await toolsButton.isHidden());
  assert(await toolbar.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press('Escape');
  assert(await toolsButton.evaluate(button => document.activeElement === button));
  await toolsButton.click();
  await control('bounds', {width:1280,height:850});
  await divider.press('Home');
  await toolsButton.waitFor({state:'hidden'});
  assert(await page.locator('#rotate').isVisible() && await page.locator('.palette-swatch').last().isVisible());
  await page.locator('#rotate').click();
  const turned=() => document.querySelector('#image').style.transform.includes('270deg');
  await page.waitForFunction(turned);
  const box=await page.locator('#image').boundingBox();
  assert.equal(Math.round(box.width),80);
  assert.deepEqual(await readFile(items.png.filePath),original);
  await page.locator('#flip').click({modifiers:['Shift']});
  await page.waitForFunction(()=>document.querySelector('#image').style.transform.includes('scaleX(-1)'));
  await page.locator('#crop').click();
  const cropSource=page.locator('#crop-layer > img');
  await page.waitForFunction(()=>document.querySelector('#crop-layer > img')?.cropper?.getData().width > 0);
  const reference=await cropSource.evaluate(img => {
    const canvas=img.cropper.getCroppedCanvas();
    return { w:canvas.width, h:canvas.height, pixel:[...canvas.getContext('2d').getImageData(5,5,1,1).data] };
  });
  await page.locator('#crop-copy').click();
  await page.locator('#crop-tools').waitFor({state:'hidden'});
  const copyPixel=await page.evaluate(async url=>{
    const img=new Image(); img.src=url; await img.decode();
    const c=document.createElement('canvas'); const ctx=c.getContext('2d'); ctx.drawImage(img,0,0);
    return { w:img.naturalWidth,h:img.naturalHeight,pixel:[...ctx.getImageData(5,5,1,1).data] };
  },new URL('裁剪副本.png',await page.locator('#image').getAttribute('src')).href);
  assert.deepEqual(copyPixel,reference);
  await page.locator('#flip').click({modifiers:['Shift']});
  await page.waitForFunction(()=>document.querySelector('#image').style.transform.includes('scaleX(1)'));
  await page.locator('#rotate').click({modifiers:['Shift']});
  await page.waitForFunction(()=>document.querySelector('#image').style.transform.includes('rotate(0deg)'));
  await page.locator('#flip').click();
  await page.waitForFunction(()=>document.querySelector('#image').style.transform.includes('scaleX(-1)'));
  await page.locator('#group-members [data-item="jpg"]').click();
  await page.waitForFunction(()=>document.querySelector('#image').alt==='jpg');
  await control('rotationMode','write');
  const jpeg=await readFile(items.jpg.filePath);
  await page.locator('#rotate').click();
  await page.waitForFunction(()=>document.querySelector('#image').naturalWidth===80);
  const saved=await readFile(items.jpg.filePath);
  // JPEG 扫描数据从 SOS 标记开始，方向修改应保持压缩数据逐字节一致。
  const sos=Buffer.from([255,218]);
  assert.deepEqual(saved.subarray(saved.indexOf(sos)),jpeg.subarray(jpeg.indexOf(sos)));
  assert.equal(require('piexifjs').load(saved.toString('latin1'))['0th'][274],8);
  await page.locator('#rotate').evaluate(button=>{
    const urls = new Set([document.querySelector('#image').src]);
    const observer = new MutationObserver(()=>{
      const src = document.querySelector('#image')?.src;
      if (src) urls.add(src);
      if (urls.size === 3) { observer.disconnect(); button.dataset.twice = 'true'; }
    });
    observer.observe(document.querySelector('.image-frame'), { childList:true, subtree:true });
    button.click(); button.click();
  });
  await page.locator('#rotate[data-twice]').waitFor();
  assert.equal(require('piexifjs').load((await readFile(items.jpg.filePath)).toString('latin1'))['0th'][274],6);
  await page.locator('#group-members [data-item="png"]').click();
  await page.waitForFunction(()=>document.querySelector('#image').alt==='png');
  const firstPixel=()=>page.locator('#image').evaluate(img=>{
    const c=document.createElement('canvas'); const ctx=c.getContext('2d'); ctx.drawImage(img,0,0);
    return Array.from(ctx.getImageData(0,0,1,1).data);
  });
  const red=await firstPixel();
  const beforeFlip = await page.locator('#image').getAttribute('src');
  await page.locator('#flip').click();
  await page.waitForFunction(prior=>document.querySelector('#image').src!==prior.src && !document.querySelector('#image').hidden, {src:beforeFlip});
  assert.notDeepEqual(await firstPixel(),red);
  const flipped=await readFile(items.png.filePath);
  await page.locator('#crop').click();
  await page.waitForSelector('.cropper-crop-box');
  await page.locator('#crop-width').fill('40'); await page.keyboard.press('Tab');
  await page.locator('#crop-height').fill('30'); await page.keyboard.press('Tab');
  const cropBox=await page.locator('.cropper-face').boundingBox();
  await page.mouse.move(cropBox.x+cropBox.width/2,cropBox.y+cropBox.height/2);
  await page.mouse.down(); await page.mouse.move(cropBox.x+cropBox.width/2+10,cropBox.y+cropBox.height/2+5,{steps:3}); await page.mouse.up();
  await capture('image-tools-crop.png');
  await page.locator('#crop-save').click();
  assert.deepEqual(await readFile(items.png.filePath),flipped);
  await page.locator('#crop-copy').click();
  await page.locator('#crop-tools').waitFor({state:'hidden'});
  const state=async()=>JSON.parse(await readFile(path.join(root,'state.json'),'utf8')).libraries[library];
  assert.deepEqual(await readFile(items.png.filePath),flipped);
  assert.equal((await state())['裁剪副本'].star,4);
  assert.equal((await state())['裁剪副本'].width,40); assert.equal((await state())['裁剪副本'].height,30);
  await page.locator('#crop').click(); await page.waitForSelector('.cropper-face');
  await page.locator('#crop-width').fill('50'); await page.keyboard.press('Tab');
  await control('dialog',{response:1}); await page.locator('#crop-save').click();
  await page.waitForFunction(()=>document.querySelector('#image').naturalWidth===50);
  assert.equal((await state()).png.annotation,items.png.annotation);
  await capture('image-tools.png');
  await page.locator('#crop').click();
  await page.waitForSelector('.cropper-face');
  await page.keyboard.press('Escape');
  await page.locator('#crop-tools').waitFor({state:'hidden'});
  // 打开后原图在外部被替换，原有选区不得覆盖新内容。
  await writeFile(items.png.filePath, original);
  await page.locator('#rotate').click();
  await page.waitForFunction(()=>document.querySelector('#error-text').textContent.includes('原图已变化'));
  assert.deepEqual(await readFile(items.png.filePath),original);
  assert.deepEqual(errors,[]);
  console.log('通过：组内切图、预览旋转和翻转、JPEG 无损方向、PNG 像素写回、裁剪框拖动、取消覆盖、另存副本和覆盖原图。');
} catch (error) {
  const page = app.windows()[0];
  if (page) console.error(await page.locator('#error-text').textContent());
  throw error;
} finally { await app.close(); }
