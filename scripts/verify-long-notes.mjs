import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = await mkdtemp(path.join(tmpdir(), 'eagle-long-notes-'));
const library = path.join(root, '长笔记.library');
await mkdir(library);
await copyFile('scripts/fixtures/composition.svg', path.join(root, '图.svg'));
const section = '## 人物动作与光线\n\n人物与环境通过光线连接。**构图中心**位于画面的三分之一，前景、主体和背景保持层次，观察明暗变化与色彩关系。文字用于比较主体和背景之间的空间联系。\n\n- 光线从侧面进入，形成柔和的明暗边界。\n- 手部动作与视线形成连续的引导。\n\n> 观察整体关系，再分析局部细节。\n\n';
const body = '# 视觉分析 📷\n\n' + section.repeat(80);
const ids = Array.from({ length: 13 }, (_, i) => `N${i}`);
const footer = `\n\n<!-- eagle-note-group:${JSON.stringify({ version: 1, id: 'long-notes', items: ids })} -->`;
const makeItem = (id, annotation) => ({ id, name: id, annotation, ext: 'svg', filePath: path.join(root, '图.svg'), thumbnailPath: path.join(root, '图.svg'), width: 1400, height: 1000, folders: [], tags: ['保留标签'], isDeleted: false });
const initial = { library, selected: ['N0'], folders: [], theme: 'DARK', libraries: { [library]: Object.fromEntries([...ids.map(id => [id, makeItem(id, body + footer)]), ['SINGLE', makeItem('SINGLE', '单图正文')]]) } };
await writeFile(path.join(root, 'state.json'), JSON.stringify(initial));
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ executablePath: require('electron'), args: ['scripts/fixtures/main.cjs', root], env });
const control = (method, ...args) => app.evaluate((_, [method, args]) => global.fixture[method](...args), [method, args]);
const items = async () => JSON.parse(await readFile(path.join(root, 'state.json'), 'utf8')).libraries[library];
const until = async (fn, label, timeout = 12000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await fn()) return; await new Promise(resolve => setTimeout(resolve, 80)); }
  throw new Error(`等待失败：${label}`);
};
const results = [], errors = [];
const pass = text => { results.push(text); console.log(`通过：${text}`); };
let page;
try {
  await app.evaluate(({ app }) => app.whenReady()); await control('run');
  page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message));
  await page.locator('#reading h1').waitFor();
  assert.equal(await page.locator('.ProseMirror').innerText(), '');
  assert.equal(await page.locator('.cm-line').count(), 1);
  assert.equal(await page.locator('.cm-placeholder').count(), 1);
  pass('长文只读模式不提前解析隐藏编辑器');

  await page.locator('#rich-mode').click();
  const rich = page.locator('.ProseMirror');
  await rich.focus(); await page.keyboard.press('Control+End');
  const before = await control('saveCount');
  const start = Date.now();
  await page.keyboard.type('abcdefghijklmnopqrstuvwxyz1234', { delay: 10 });
  const typingMs = Date.now() - start;
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '已保存');
  const writes = await control('saveCount') - before;
  assert.equal(writes, ids.length, '一次连续输入只写每张组图一次');
  const saved = await items();
  for (const id of ids) {
    assert.equal(saved[id].annotation, saved.N0.annotation);
    assert.match(saved[id].annotation, /abcdefghijklmnopqrstuvwxyz1234/);
    assert.deepEqual(saved[id].tags, ['保留标签']);
  }
  pass(`超过一万字的 13 图笔记连续输入 30 字符，仅保存 ${writes} 次，磁盘正文一致`);

  await page.keyboard.type('x'.repeat(120), { delay: 30 });
  assert(await control('saveCount') > before + writes, '连续输入过程中也定期保存');
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '已保存');
  const interactionWrites = await control('saveCount');
  pass('持续输入不必等到停笔，期间定期保存最新正文');

  const paragraph = rich.locator('p').first();
  await paragraph.scrollIntoViewIfNeeded();
  const rect = await paragraph.boundingBox();
  await page.mouse.move(rect.x + 4, rect.y + 8); await page.mouse.down();
  await page.mouse.move(rect.x + 260, rect.y + 8, { steps: 20 }); await page.mouse.up();
  const selection = await page.evaluate(() => getSelection().toString());
  assert(selection.length > 5, '鼠标拖选得到文字');
  await page.waitForTimeout(900);
  assert.equal(await page.evaluate(() => getSelection().toString()), selection);
  const scrollBefore = await page.locator('#rich-editor').evaluate(el => el.scrollTop);
  await page.mouse.move(rect.x + 160, rect.y + 12); await page.mouse.wheel(0, 600);
  await until(async () => await page.locator('#rich-editor').evaluate(el => el.scrollTop) > scrollBefore + 100, '滚轮滚动长文');
  assert.equal(await control('saveCount'), interactionWrites, '拖选和滚动不触发保存');
  pass('长文鼠标拖选与滚轮滚动正常，轮询不清除选区，操作不触发保存');

  await rich.focus(); await page.keyboard.press('Control+End');
  await page.keyboard.insertText('模式切换前最后输入');
  await page.locator('#source-mode').click();
  await page.keyboard.press('Control+End');
  assert.match(await page.locator('.cm-content').innerText(), /模式切换前最后输入/);
  await page.keyboard.insertText('源码追加');
  await control('select', ['SINGLE']);
  await page.waitForFunction(() => document.getElementById('window-title').textContent === 'SINGLE');
  for (const id of ids) assert.match((await items())[id].annotation, /源码追加/);
  pass('防抖等待中切换模式和素材，最后输入完整写回整组');

  const source = page.locator('.cm-content');
  await source.focus(); await page.keyboard.press('Control+End');
  await control('apiAvailable', false);
  await page.keyboard.insertText('接口停用时的正文');
  await until(async () => await page.locator('#save-state').innerText() === '尚未保存', '接口连接失败');
  assert.match(await page.locator('#error-text').innerText(), /无法连接 Eagle 注释保存接口/);
  assert.equal((await items()).SINGLE.annotation, '单图正文');
  const disconnectedExport = path.join(root, '接口停用时的正文.md');
  await control('dialog', { canceled: false, filePath: disconnectedExport });
  await page.locator('#more-menu summary').click(); await page.locator('#export-note').click();
  await until(async () => { try { return (await readFile(disconnectedExport, 'utf8')) === '单图正文接口停用时的正文'; } catch { return false; } }, '接口断开后导出');
  await control('apiAvailable', true); await page.locator('#retry').click();
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '已保存');
  const savedBeforeTimeout = (await items()).SINGLE.annotation;
  assert.equal(savedBeforeTimeout, '单图正文接口停用时的正文');
  pass('本地接口未启动时保留完整正文并可导出，服务恢复后重试写入成功');

  await source.focus(); await page.keyboard.press('Control+End');
  await control('hangSave', true);
  await page.keyboard.insertText('超时仍保留');
  await until(async () => await page.locator('#save-state').innerText() === '尚未保存', '保存请求超时', 18000);
  assert.match(await page.locator('#error-text').innerText(), /超时/);
  assert.equal((await items()).SINGLE.annotation, savedBeforeTimeout);
  assert.match(await source.innerText(), /超时仍保留/);
  const exported = path.join(root, '未保存笔记.md');
  await control('dialog', { canceled: false, filePath: exported });
  await page.locator('#more-menu summary').click(); await page.locator('#export-note').click();
  await until(async () => { try { return (await readFile(exported, 'utf8')).includes('超时仍保留'); } catch { return false; } }, '超时后导出');
  await control('hangSave', false); await page.locator('#retry').click();
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '已保存');
  assert.match((await items()).SINGLE.annotation, /超时仍保留/);
  pass('HTTP 无响应时结束等待、保留正文、允许导出，重试后写入成功');

  const longBody = body.repeat(8);
  await source.focus(); await page.keyboard.press('Control+a');
  await source.evaluate((element, text) => {
    const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', text);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, longBody);
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '已保存');
  assert.equal((await items()).SINGLE.annotation, longBody);
  assert(await page.locator('.cm-line').count() < longBody.split('\n').length / 2, '源码编辑器只布局可见行');
  // 固定关闭时尚未同步的状态，避免自动保存先于关窗完成。
  await control('hangSave', true);
  await page.keyboard.press('Control+End'); await page.keyboard.insertText('关闭前最后输入');
  await page.locator('#window-close').click();
  await until(() => page.isClosed(), '立即关闭');
  assert.equal((await items()).SINGLE.annotation, longBody);
  await control('hangSave', false);
  await control('run');
  page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => document.getElementById('error-text').textContent.includes('已恢复本地草稿'));
  await page.locator('.cm-content').focus();
  await page.keyboard.press('Control+End');
  assert.match(await page.locator('.cm-content').innerText(), /关闭前最后输入/);
  await page.locator('#retry').click();
  await page.waitForFunction(() => document.getElementById('save-state').textContent === '已保存');
  assert.equal((await items()).SINGLE.annotation, longBody + '关闭前最后输入');
  pass('约九万字源码保持按视口渲染，立即关闭后重开恢复最后输入，重试完整写入');
  assert.deepEqual(errors, []);
  await writeFile('artifacts/verification/long-notes-results.json', JSON.stringify({ results, chars: body.length, typingMs, writes, selection, fixtureRoot: root, errors }, null, 2));
} finally {
  console.log(`验收数据：${root}`);
  await control('shutdown'); await app.close();
}
