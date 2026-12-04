import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = await mkdtemp(path.join(tmpdir(), 'eagle-close-'));
const library = path.join(root, '关闭验收.library');
await mkdir(library);
await copyFile('scripts/fixtures/composition.svg', path.join(root, '图.svg'));
const ids = ['A', 'B', 'C'];
const body = '# 保存失败的组分析\n\n正文与图片关联需要保留。';
const annotation = body + `\n\n<!-- eagle-note-group:${JSON.stringify({ version: 1, id: 'close-group', items: ids })} -->`;
const initial = { library, selected: ['A'], folders: [], theme: 'DARK', libraries: { [library]: Object.fromEntries(ids.map(id => [id, { id, name: id, annotation, ext: 'svg', filePath: path.join(root, '图.svg'), thumbnailPath: path.join(root, '图.svg'), width: 1400, height: 1000, isDeleted: false }])) } };
await writeFile(path.join(root, 'state.json'), JSON.stringify(initial));
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ executablePath: require('electron'), args: ['scripts/fixtures/main.cjs', root], env });
const control = (method, ...args) => app.evaluate((_, [method, args]) => global.fixture[method](...args), [method, args]);
const items = async () => JSON.parse(await readFile(path.join(root, 'state.json'), 'utf8')).libraries[library];
const results = [], errors = [], closingMs = [];
const pass = message => { results.push(message); console.log(`通过：${message}`); };
const until = async (fn, label, timeout = 6000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await fn()) return; await new Promise(resolve => setTimeout(resolve, 40)); }
  throw new Error(`等待失败：${label}`);
};
let page;
async function open() {
  await control('run'); page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('#source-mode').waitFor();
}
async function edit(text) {
  await page.locator('#source-mode').click();
  await page.locator('.cm-content').focus(); await page.keyboard.press('Control+End');
  await page.keyboard.insertText(text);
}
async function close(native = false) {
  const start = Date.now();
  if (native) await control('close'); else await page.locator('#window-close').click();
  await until(() => page.isClosed(), '窗口退出', 2000);
  closingMs.push(Date.now() - start);
}
async function recovered(text) {
  await open();
  await page.waitForFunction(() => document.getElementById('error-text').textContent.includes('已恢复本地草稿'));
  assert.match(await page.locator('.cm-content').innerText(), new RegExp(text));
  assert.equal(await page.locator('#group-members button[data-item]').count(), 3);
}
async function retry() {
  await page.locator('#retry').click();
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '已保存');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('visual-notes-draft:')).length), 0);
}
try {
  await app.evaluate(({ app }) => app.whenReady());
  await open(); await page.locator('#reading h1').waitFor();
  await control('apiAvailable', false);
  await edit('连接失败后的修改');
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '尚未保存');
  const showCount = await control('showCount');
  await control('hide');
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(await control('showCount'), showCount, '保存失败不能重新弹出已隐藏窗口');
  await edit('关闭前最后输入');
  await close();
  assert.equal((await items()).A.annotation, annotation);
  await control('select', ['C']);
  await recovered('连接失败后的修改关闭前最后输入');
  assert.equal((await items()).C.annotation, annotation, '恢复草稿不自动覆盖注释');
  await mkdir('artifacts/verification', { recursive: true });
  await control('capture', path.resolve('artifacts/verification/close-draft-restored.png'));
  await control('apiAvailable', true); await retry();
  const saved = await items();
  for (const id of ids) assert.match(saved[id].annotation, /连接失败后的修改关闭前最后输入/);
  assert.equal(saved.A.annotation, saved.C.annotation);
  pass('连接失败后按钮立即关闭，隐藏不重新弹出，从其他组成员重开恢复最后输入，重试写回整组');

  await control('failure', { id: 'B', message: '成员写入失败' });
  await edit('部分同步的新稿');
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '尚未保存');
  assert.match((await items()).A.annotation, /部分同步的新稿/);
  assert.doesNotMatch((await items()).B.annotation, /部分同步的新稿/);
  await close(true); await recovered('部分同步的新稿');
  await control('failure', ''); await retry();
  assert.equal((await items()).A.annotation, (await items()).B.annotation);
  pass('部分成员保存失败时系统关闭不受阻，重开恢复完整草稿并补齐成员');

  await control('failure', '等待手动重试');
  await edit('请求不返回时的修改');
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '尚未保存');
  await control('failure', ''); await control('hangSave', true);
  await page.locator('#retry').click();
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '正在保存…');
  assert.equal(await page.locator('.cm-content').getAttribute('contenteditable'), 'true');
  await edit('等待期间仍可编辑');
  // 导航操作也在等待同一个未返回的保存请求。
  await page.locator('#more-menu summary').click(); await page.locator('#backup').click();
  await close(true);
  await control('hangSave', false); await control('select', ['B']);
  await recovered('请求不返回时的修改等待期间仍可编辑'); await retry();
  pass('保存请求不返回且其他操作等待时，仍可继续输入和系统关闭，不等待十五秒超时');

  await edit('草稿存储失败时也能关闭');
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('模拟本地存储不可写'); }; eagle.window.getBounds = () => Promise.reject(new Error('模拟窗口状态读取失败')); });
  await close();
  pass('本地草稿写入及窗口状态异常均不阻止关闭');

  await control('pauseSelection', 0); await open();
  await until(() => control('selectionPaused'), '选择读取挂起');
  await close(); await control('resumeSelection');
  pass('初始化等待宿主接口时关闭按钮仍可直接退出');
  assert.deepEqual(errors, []);
  await writeFile('artifacts/verification/close-results.json', JSON.stringify({ results, closingMs, fixtureRoot: root, errors }, null, 2));
} finally {
  console.log(`验收数据：${root}`);
  await control('shutdown'); await app.close();
}
