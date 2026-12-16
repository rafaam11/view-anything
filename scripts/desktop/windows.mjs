import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { modelFile, scultaFixture, verifyExports } from './sculta.mjs';
import { isolated, fixtures, until, delay, run, repo } from './common.mjs';
const root = isolated(), evidence = path.join(root,'evidence'); fs.mkdirSync(evidence,{recursive:true});
const ps = (action, extra=[], options={}) => run('powershell.exe',['-NoProfile','-File',path.join(repo,'scripts/desktop/windows.ps1'),'-Action',action,'-Root',root,...extra],options);
const files = fixtures(root), original = fs.readFileSync(files.txt), hwpxOriginal = fs.readFileSync(files.hwpx), config = JSON.parse(fs.readFileSync(path.join(root,'config-0.0.1.json'),'utf8'));
const pkg = version => path.join(root,'packages',version,fs.readdirSync(path.join(root,'packages',version)).find(n=>n.endsWith('.exe')));
const target = pkg('0.0.2'), signature = fs.readFileSync(target+'.sig','utf8').trim();
const exe = path.join(root,'installed app','view-anything.exe');
const binaryMatches = version => createHash('sha256').update(fs.readFileSync(exe)).digest('hex')===fs.readFileSync(path.join(root,'packages',version,'binary.sha256'),'utf8');
let mode='offline', downloads=0, browser;
const errors=[], results=[];
const server=http.createServer((req,res)=>{
  if(mode==='offline'){res.writeHead(503);res.end();return;}
  if(req.url==='/latest.json'){
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({version:'0.0.2',notes:'isolated desktop fixture',pub_date:new Date().toISOString(),platforms:{'windows-x86_64':{url:'http://127.0.0.1:18761/update.exe',signature:mode==='bad-signature'?'invalid signature':signature}}}));
  }else if(req.url==='/update.exe'){downloads++;res.setHeader('Content-Length',fs.statSync(target).size);fs.createReadStream(target).pipe(res);}else{res.writeHead(404);res.end();}
});
const env={...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=9239',WEBVIEW2_USER_DATA_FOLDER:path.join(root,'webview')};
const watch=p=>{p.on('pageerror',e=>errors.push(e.message));return p;};
const state=(p,name)=>p.waitForFunction(name=>document.querySelector('.va-update')?.dataset.state===name,name,{timeout:60000});
const countFiles=dir=>fs.readdirSync(dir,{recursive:true}).filter(n=>fs.statSync(path.join(dir,n)).isFile()).length;
try {
  await new Promise(resolve=>server.listen(18761,'127.0.0.1',resolve));
  ps('snapshot');ps('install',['-Installer',pkg('0.0.1')]);ps('associations');results.push('silent NSIS install and registry associations');
  ps('executables');ps('run-script');results.push('install repairs 0.16 script associations, offers scripts only as a right-click verb, and a double-clicked .bat runs');
  assert(binaryMatches('0.0.1'));
  spawn(exe,[],{env,windowsHide:true,stdio:'ignore'});
  browser=await until(()=>chromium.connectOverCDP('http://127.0.0.1:9239',{timeout:3000}),'WebView CDP');
  const context=await until(()=>browser.contexts().find(c=>c.pages().length>0),'initial WebView page');
  const first=watch(context.pages()[0]);await first.waitForFunction(()=>window.__TAURI__?.core);
  assert.equal(await first.evaluate(()=>window.__TAURI__.app.getVersion()),'0.0.1');await state(first,'error');
  // Real native updater must reject a damaged signature before reaching install-ready.
  mode='bad-signature';await first.keyboard.press('Control+Shift+u');await until(()=>downloads>0,'signed payload download');await state(first,'error');results.push('HTTP failure and invalid update signature rejected');
  mode='valid';await first.keyboard.press('Control+Shift+u');await state(first,'downloaded');
  const pages={};
  for(const ext of ['txt','png','pdf','pcd','docx','hwpx']){
    const a=config.bundle.fileAssociations.find(a=>a.ext.includes(ext));const opened=context.waitForEvent('page');ps('open',['-File',files[ext],'-Class',a.name]);const p=watch(await opened);pages[ext]=p;
    await p.locator(({txt:'.text-source',png:'.image-area img',pdf:'.pdf-root canvas',pcd:'.va3d canvas',docx:'.docx-pages section.docx',hwpx:'.hwp-page svg'})[ext]).first().waitFor();
    if(ext==='txt')assert.equal(await p.getByLabel('텍스트 내용').inputValue(),'원문 보존\nsecond line\n');
    if(ext==='png')await p.waitForFunction(()=>document.querySelector('.image-area img')?.naturalWidth===160);
    if(ext==='pdf'||ext==='docx')await p.getByText('needle desktop test',{exact:true}).waitFor();
    // The engine's transparent text layer; its first run is "needle desktop test " (the sentence splits at the font change),
    // with a span for each word and each space, so the layer as a whole holds the sentence.
    if(ext==='hwpx')await p.locator('.hwp-text',{hasText:'needle desktop test'}).first().waitFor();
    if(ext==='pcd')await p.waitForFunction(()=>document.querySelector('.va3d-status')?.textContent.includes('점 8'));
    await p.screenshot({path:path.join(evidence,`installed-${ext}.png`)});
  }
  results.push('ShellExecuteEx registered Open With for spaced/Korean TXT, PNG, PDF, PCD, DOCX and HWPX');
  {
    const fixture=scultaFixture(), file=modelFile(fixture,'bracket');
    const association=config.bundle.fileAssociations.find(a=>a.ext.includes('sculta'));
    const opened=context.waitForEvent('page');
    ps('open',['-File',file,'-Class',association.name]);
    const p=watch(await opened);
    const width=mm=>p.locator('.va3d-status').filter({hasText:mm+'.0 ×'}).waitFor();
    await width(120);
    assert((await p.locator('.sculta-status').getAttribute('title')).replaceAll('\\','/').endsWith('/engines/sculta/0.4.7/sculta.exe'));
    await p.locator('.va3d-menu-title').first().click();
    await p.locator('.va3d-menu-item').filter({hasText:'Sculta CLI 지정…'}).click();
    ps('chooser',['-File',fixture.cli]);
    await p.waitForFunction(cli=>document.querySelector('.sculta-status').title.includes(cli),fixture.cli);
    await p.locator('.sculta-bar button').click();
    const editor=p.locator('.sculta textarea'), edited=fixture.source.replace('120,','150,');
    await editor.fill(edited);await width(150);await editor.press('Control+s');
    await until(()=>fs.readFileSync(file,'utf8')===edited,'Sculta Ctrl+S');
    await p.screenshot({path:path.join(evidence,'sculta-edit.png')});
    await verifyExports(file,async ext=>{
      await p.waitForFunction(()=>!document.querySelector('.sculta textarea').readOnly);
      await p.locator('.va3d-menu-title').first().click();
      await p.locator('.va3d-menu-item').filter({hasText:ext+'로 내보내기…'}).click();
      await p.waitForFunction(()=>document.querySelector('.sculta textarea').readOnly);
      ps('chooser');
    });
    fs.writeFileSync(file,fixture.source);
    await width(120);
    results.push('Sculta Open With, automatic install, native CLI selection, edit/save, native GLB/STL/STEP exports and external reload');
  }
  // HWP edit mode: keys typed into the studio frame, Ctrl+S over the file with one backup, 편집 끝내기, and the text in a reopened window.
  // The fixture goes back as it was however the block ends.
  try{
    const p=pages.hwpx,frame='iframe[title="한글 편집"]',f=p.frameLocator(frame),input=f.getByLabel('문서 편집 입력',{exact:true});
    await p.getByRole('button',{name:'편집',exact:true}).click();const studio=await (await p.locator(frame).elementHandle()).contentFrame();
    await studio.waitForFunction(()=>window.rhwpStudio?.host?.sourceFormat()==='hwpx'&&document.querySelector('#scroll-content canvas.document-page-canvas')!==null,null,{timeout:60000});
    // The key "0"x16 has no folder, so the command returns the backup root.
    const backups=await p.evaluate(()=>window.__TAURI__.core.invoke('hwp_backup_dir',{key:'0'.repeat(16)})),before=countFiles(backups);
    const dirty=()=>studio.waitForFunction(()=>window.rhwpStudio.host.isDirty(),null,{timeout:3000}).then(()=>true,()=>false);
    await input.focus();await p.keyboard.type('VAEDIT');
    // Not dirty: the caret was not in the body. Click the first page once and type again.
    if(!await dirty()){await f.locator('#scroll-content canvas.document-page-canvas').first().click({force:true});await input.focus();await p.keyboard.type('VAEDIT');assert(await dirty(),'Typed keys did not reach the HWP document');}
    await p.keyboard.press('Control+s');
    // Content losses turn the save into 다른 이름으로 저장 (a native dialog): fail with the app dialog's text instead of clicking through.
    const asked=p.locator('dialog[open]').first();await p.getByText('저장했습니다',{exact:true}).or(asked).first().waitFor({timeout:60000});
    if(await asked.isVisible()){await p.screenshot({path:path.join(evidence,'installed-hwp-save-dialog.png')});throw Error(`HWP save asked: ${await asked.textContent()}`);}
    assert.notDeepEqual(fs.readFileSync(files.hwpx),hwpxOriginal);assert.equal(countFiles(backups),before+1);
    await f.locator('.menu-item[data-menu="file"] .menu-title').dispatchEvent('mousedown');await f.locator('.md-item[data-cmd="ext:va-finish"]').click();
    await p.locator(frame).waitFor({state:'detached'});await p.locator('.hwp-text',{hasText:'VAEDIT'}).first().waitFor();
    const a=config.bundle.fileAssociations.find(a=>a.ext.includes('hwpx')),opened=context.waitForEvent('page');ps('open',['-File',files.hwpx,'-Class',a.name]);const reopened=watch(await opened);
    await reopened.locator('.hwp-text',{hasText:'VAEDIT'}).first().waitFor();await reopened.screenshot({path:path.join(evidence,'installed-hwp-reopen.png')});
    results.push(`HWPX edit mode: keys typed in the studio frame, Ctrl+S saved over the file with one backup (${before} to ${before+1}), 편집 끝내기 and a reopened window show the text`);
  }finally{fs.writeFileSync(files.hwpx,hwpxOriginal);}
  const text=pages.txt;await text.getByRole('button',{name:'편집',exact:true}).click();await text.getByLabel('텍스트 내용').fill('unsaved update test\n');
  await first.getByRole('button',{name:'재시작',exact:true}).click();const dialog=first.locator('.va-update-dialog');await dialog.waitFor();await dialog.getByText('저장하지 않은 변경과 진행 중인 작업은 사라집니다. 저장하려면 취소하세요.',{exact:true}).waitFor();
  assert.equal(await text.locator('#app').getAttribute('inert'),'');
  await first.keyboard.press('Control+s');
  await text.keyboard.press('Control+s');await delay(200);assert.deepEqual(fs.readFileSync(files.txt),original);
  await text.evaluate(()=>window.dispatchEvent(new CustomEvent('va:open')));await dialog.getByRole('button',{name:'취소',exact:true}).click();await text.waitForFunction(()=>!document.getElementById('app').hasAttribute('inert'));
  assert.equal(await text.getByLabel('텍스트 내용').inputValue(),'unsaved update test\n');await text.keyboard.press('Control+s');await text.getByText('저장했습니다',{exact:true}).waitFor();const saved=fs.readFileSync(files.txt);assert.deepEqual(saved,Buffer.from('\ufeffunsaved update test\r\n'));
  results.push('multiwindow dirty warning, Ctrl+S/custom open blocked while frozen, cancel restores edits and saving');
  ps('change-associations');
  await first.screenshot({path:path.join(evidence,'before-update.png')});
  await first.getByRole('button',{name:'재시작',exact:true}).click();await first.locator('.va-update-dialog').getByRole('button',{name:'재시작',exact:true}).click();
  await until(()=>!browser.isConnected(),'old app exit',60000);await browser.close().catch(()=>{});browser=null;
  await until(()=>binaryMatches('0.0.2'),'updated installed binary hash',120000);
  await until(()=>String(ps('probe',[],{stdio:'pipe'})).trim().length>0,'installer automatically starts updated app',60000);
  // RunAsUser may launch through Explorer without inheriting WebView2 test arguments.
  // Reopen the updated binary with instrumentation after proving automatic startup.
  ps('stop');spawn(exe,[],{env,windowsHide:true,stdio:'ignore'});
  await until(async()=>{
    const b=await chromium.connectOverCDP('http://127.0.0.1:9239',{timeout:2000});
    try{const p=b.contexts()[0].pages()[0];const v=await p.evaluate(()=>window.__TAURI__.app.getVersion());if(v!=='0.0.2'){await b.close();return false;}browser=b;return true;}catch(e){await b.close();throw e;}
  },'updated app relaunches as 0.0.2',120000);
  const updated=watch(browser.contexts()[0].pages()[0]);await updated.screenshot({path:path.join(evidence,'after-update.png')});assert.deepEqual(fs.readFileSync(files.txt),saved);ps('associations');ps('executables');ps('run-script');
  results.push('real signed NSIS update, installed binary hash, automatic startup, instrumented relaunch version; saved source and associations retained');
  await browser.close();browser=null;ps('uninstall');results.push('uninstall restores seeded previous handler, preserves subsequently chosen handler, migrates legacy backup and removes binary/classes/backups');
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify({ok:true,results,errors,limits:['Open With class invocation is tested; Windows UserChoice default-app UI is not changed.']},null,2));console.log(results.join('\nPASS '));
}catch(error){
  if(browser)for(const [i,p] of browser.contexts()[0].pages().entries())await p.screenshot({path:path.join(evidence,`failure-${i}.png`)}).catch(()=>{});
  fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify({ok:false,results,errors,error:String(error.stack??error)},null,2));throw error;
}finally{await browser?.close().catch(()=>{});ps('stop');server.close();}
