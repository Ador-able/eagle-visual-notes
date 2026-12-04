const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const writeFileAtomic = require('write-file-atomic');
const { createServer } = require('node:http');

// 验收夹具只替代 Eagle 边界，页面、编辑器、文件写入与打包产物均使用真实实现。
const root = process.argv.at(-1);
// 托管验收环境使用软件渲染，并避开不兼容的图形沙箱。
if (process.env.CI) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}
app.setPath('userData', path.join(root, 'user-data'));
let state = JSON.parse(fs.readFileSync(path.join(root, 'state.json'), 'utf8'));
let workbench;
const manifest = JSON.parse(fs.readFileSync(path.resolve('dist/manifest.json'), 'utf8'));
let failure = '';
let readFailure = '';
let delay = 0;
let selectionPause;
let reloaded;
let apiPort;
let saveCount = 0;
let hangSave = false;
let showCount = 0;
const dialogs = [];
const persist = () => writeFileAtomic.sync(path.join(root, 'state.json'), JSON.stringify(state, null, 2));
const snapshot = () => ({ library: state.library, selected: state.selected, theme: state.theme, apiPort });

async function save(args) {
  saveCount++;
  if (typeof failure === 'string' && failure) throw new Error(failure);
  if (failure && failure.id === args.id) throw new Error(failure.message);
  if (delay) await new Promise(resolve => setTimeout(resolve, delay));
  const item = state.libraries[state.library][args.id];
  if (!item) throw new Error('素材不存在');
  if (args.star !== undefined) item.star = args.star;
  item.annotation = args.annotation;
  persist();
  return item;
}
// 真实 HTTP 边界使用随机本地端口，验收不访问个人 Eagle 素材库。
const api = createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/api/application/info') {
      res.end(JSON.stringify({ data: { preferences: { habits: { imageRotateMode: state.rotationMode || 'preview' } } } }));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/api/item/update') throw new Error('未知接口');
    let text = '';
    // 模拟宿主逐块解码，分片边界可以落在 UTF-8 字符中间。
    for await (const chunk of req)
      for (let offset = 0; offset < chunk.length; offset += 17)
        text += chunk.subarray(offset, offset + 17).toString('utf8');
    if (hangSave) return;
    const data = await save(JSON.parse(text));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'success', data }));
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', data: error.message }));
  }
});
const apiReady = new Promise(resolve => api.listen(0, '127.0.0.1', () => {
  apiPort = api.address().port;
  resolve();
}));

function send(event, value) {
  if (workbench && !workbench.isDestroyed()) workbench.webContents.send('fixture-event', event, value);
}
ipcMain.handle('fixture-call', async (event, method, args) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (method === 'replaceFile' || method === 'addFromPath') {
    const items = state.libraries[state.library];
    const id = args.id || '裁剪副本';
    const filePath = args.id ? items[id].filePath : path.join(root, id + path.extname(args.file));
    fs.copyFileSync(args.file, filePath);
    const size = require('electron').nativeImage.createFromPath(filePath).getSize();
    items[id] = { annotation: '', ...items[id], ...args.options, id, filePath, thumbnailPath: filePath, ext: path.extname(filePath).slice(1), ...size };
    persist();
    return args.id ? true : id;
  }
  if (method === 'selected') {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    const selected = state.selected.map(id => state.libraries[state.library][id]).filter(Boolean);
    if (selectionPause && selectionPause.skip-- === 0) {
      selectionPause.waiting = true;
      await new Promise(resolve => { selectionPause.resume = resolve; });
    }
    return selected;
  }
  if (method === 'get') {
    if (readFailure) throw new Error(readFailure);
    let items = Object.values(state.libraries[state.library]);
    if (args?.ids) items = items.filter(item => args.ids.includes(item.id));
    if (args?.folders?.length) items = items.filter(item => item.folders.some(id => args.folders.includes(id)));
    return items;
  }
  if (method === 'byId') return state.libraries[state.library][args];
  if (method === 'save') {
    // Eagle 插件保存入口对超长注释不会结束 Promise。
    if (args.annotation.length > 10000) return new Promise(() => {});
    return save(args);
  }
  if (method === 'select') { state.selected = args; persist(); send('snapshot', snapshot()); return true; }
  if (method === 'folders') return state.folders.map(id => ({ id }));
  if (method === 'snapshot') return snapshot();
  if (method === 'window') {
    const [name, value] = args;
    if (name === 'show') {
      showCount++;
      win.webContents.send('fixture-event', 'show');
      reloaded?.();
      reloaded = undefined;
      return;
    }
    if (name === 'hide') { win.webContents.send('fixture-event', 'hide'); return; }
    return win[name](value);
  }
  if (method === 'displays') return [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];
  if (method === 'dialog') return dialogs.shift() || { canceled: true, filePaths: [], response: 0 };
  if (method === 'external') { state.lastExternal = args; persist(); return; }
  if (method === 'openPath') { state.lastOpenPath = args; persist(); return; }
  throw new Error(`未知夹具调用：${method}`);
});
function makeWindow(file, size) {
  const win = new BrowserWindow({ ...size, show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false, preload: path.join(__dirname, 'preload.cjs') } });
  win.loadFile(path.resolve('dist', file));
  return win;
}
function openWorkbench() {
  if (workbench && !workbench.isDestroyed()) {
    workbench.webContents.send('fixture-event', 'run');
    return;
  }
  workbench = makeWindow('workbench.html', { ...manifest.main, width: 1280, height: 850 });
}
app.whenReady().then(() => {
  global.fixture = {
    saveCount: () => saveCount,
    rotationMode(value) { state.rotationMode = value; },
    hangSave(value) { hangSave = value; },
    async apiAvailable(value) {
      if (value) await new Promise(resolve => api.listen(apiPort, '127.0.0.1', resolve));
      else await new Promise(resolve => api.close(resolve));
    },
    select(ids) { state.selected = ids; persist(); send('snapshot', snapshot()); },
    library(library, ids) { state.library = library; state.selected = ids; persist(); send('snapshot', snapshot()); send('library', library); },
    annotation(id, text) { state.libraries[state.library][id].annotation = text; persist(); },
    items(items) { Object.assign(state.libraries[state.library], items); persist(); },
    failure(value) { failure = value; },
    readFailure(value) { readFailure = value; },
    delay(value) { delay = value; },
    // 固定选择读取的返回时序，复现分析请求与轮询交错。
    pauseSelection(skip) { selectionPause = { skip, waiting: false }; },
    selectionPaused() { return !!selectionPause?.waiting; },
    resumeSelection() { const pause = selectionPause; selectionPause = undefined; pause?.resume?.(); },
    dialog(value) { dialogs.push(value); },
    theme(value) { state.theme = value; send('snapshot', snapshot()); send('theme', value); },
    // 工作台恢复窗口尺寸并显示后，才继续验收后续交互。
    reload() { return new Promise(resolve => { reloaded = resolve; workbench.reload(); }); },
    hide() { workbench.webContents.send('fixture-event', 'hide'); },
    close() { workbench.close(); },
    showCount() { return showCount; },
    async run() { await apiReady; openWorkbench(); },
    bounds(bounds) { workbench.setBounds(bounds); },
    async capture(file, clip) {
      const contents = workbench.webContents;
      contents.incrementCapturerCount({ width: 0, height: 0 }, true, true);
      try {
        // 隐藏的验收窗口需要完成绘制，再从合成器获取当前画面。
        await contents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        await new Promise(resolve => setTimeout(resolve, 100));
        const image = clip ? await contents.capturePage(clip) : await contents.capturePage();
        fs.writeFileSync(file, image.toPNG());
      }
      finally { contents.decrementCapturerCount(true, true); }
    },
    restart() { workbench.destroy(); openWorkbench(); },
    shutdown() { if (!workbench.isDestroyed()) workbench.destroy(); },
    crash() { workbench.webContents.forcefullyCrashRenderer(); },
    state() { return state; }
  };
});
// 工作台关闭后，验收进程仍需模拟 Eagle 接收下一次运行请求。
app.on('window-all-closed', () => {});
