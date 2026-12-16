import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { isolated, fixtures, until, delay, run } from './common.mjs';
import { modelFile, scultaFixture, verifyExports } from './sculta.mjs';
const root=isolated(),evidence=path.join(root,'evidence');fs.mkdirSync(evidence,{recursive:true});
const files=fixtures(root),original=fs.readFileSync(files.txt),hwpxOriginal=fs.readFileSync(files.hwpx),packages=path.join(root,'packages/0.0.2'),entries=fs.readdirSync(packages),deb=path.join(packages,entries.find(n=>n.endsWith('.deb'))),appimage=path.join(packages,entries.find(n=>n.endsWith('.AppImage')));
const name=run('dpkg-deb',['--field',deb,'Package'],{stdio:'pipe'}).trim(),results=[],errors=[],hwp={};
let session,driver,wm;
const request=async(method,route,body)=>{
  const response=await fetch('http://127.0.0.1:4444'+route,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
  const json=await response.json();if(!response.ok||json.value?.error)throw Error(JSON.stringify(json));return json.value;
};
const cmd=(route,body)=>request('POST',`/session/${session}`+route,body);
const js=(script,...args)=>cmd('/execute/sync',{script,args});
const wait=expression=>until(()=>js(`return ${expression}`),expression);
const click=label=>js('const scope=document.querySelector("dialog[open]")??document;const b=[...scope.querySelectorAll("button")].find(b=>(b.getAttribute("aria-label")??b.textContent)===arguments[0]);if(!b)throw Error("Button not found: "+arguments[0]);b.click();return true;',label);
const key=(key,extras={})=>js('const k=arguments[0],code=/^[a-z]$/i.test(k)?"Key"+k.toUpperCase():/^[0-9]$/.test(k)?"Digit"+k:k;const e=new KeyboardEvent("keydown",{key:k,code,bubbles:true,cancelable:true,...arguments[1]});(document.activeElement??window).dispatchEvent(e);return true;',key,extras);
// WebKitWebDriver screenshots can stall on a modal/accelerated WebView. Capture
// the actual isolated X11 desktop, including GTK dialogs, without that RPC.
const screenshot=async label=>{run('scrot',['-o',path.join(evidence,label+'.png')]);};
async function acceptSave(label,title){
  await delay(1500);await screenshot(`${label}-native-save`);
  const chooser=run('xdotool',['getactivewindow'],{stdio:'pipe'}).trim();
  assert(run('xdotool',['getwindowname',chooser],{stdio:'pipe'}).includes(title),'Native '+title+' save window must be active');
  run('xdotool',['windowfocus','--sync',chooser]);
  // Keep the real chooser's default source folder and filename. Click its
  // bottom-right Save button instead of treating Ctrl+L as a filename editor.
  const geometry=Object.fromEntries(run('xdotool',['getwindowgeometry','--shell',chooser],{stdio:'pipe'}).trim().split('\n').map(line=>line.split('=')));
  run('xdotool',['mousemove','--window',chooser,String(Number(geometry.WIDTH)-50),String(Number(geometry.HEIGHT)-28),'click','1']);
}
async function start(binary,file){
  // AppImage's extraction launcher can outlive a WebDriver session. Give every
  // file its own owned process group, including WebKitWebDriver and the launcher.
  driver=spawn('tauri-driver',[],{detached:true,stdio:['ignore',fs.openSync(path.join(evidence,'driver.log'),'a'),fs.openSync(path.join(evidence,'driver-errors.log'),'a')]});
  await until(()=>request('GET','/status'),'tauri-driver startup');
  const s=await request('POST','/session',{capabilities:{alwaysMatch:{'tauri:options':{application:binary,args:[file]}}}});session=s.sessionId;
  await cmd('/timeouts',{script:60000});await wait('window.__TAURI__?.core != null');
  await js('window.__desktopErrors=[];window.addEventListener("error",e=>window.__desktopErrors.push(e.message));');
}
async function stop(){
  if(session){await request('DELETE',`/session/${session}`).catch(()=>{});session=null;}
  if(driver){const owned=driver;driver=null;const exited=new Promise(resolve=>owned.once('exit',resolve));try{process.kill(-owned.pid,'SIGTERM');}catch{}if(owned.exitCode===null&&owned.signalCode===null)await exited;await delay(200);}
}
async function collect(){errors.push(...await js('return window.__desktopErrors??[]'));}
// HWP edit mode: the studio is a same-origin frame. Page JS reaches it through the frame element;
// typing and browser keys go through WebDriver's frame context.
const FRAME='iframe[title="한글 편집"]',INPUT='textarea[aria-label="문서 편집 입력"]',ELEMENT='element-6066-11e4-a52e-4f735466cecf';
const studio=(body,...args)=>js(`const fr=document.querySelector('${FRAME}'),w=fr?.contentWindow,d=fr?.contentDocument;${body}`,...args);
const studioReady=()=>until(()=>studio('return w?.rhwpStudio?.host?.sourceFormat()==="hwpx"&&d.querySelector("#scroll-content canvas.document-page-canvas")!=null'),'HWP edit mode');
const studioDirty=()=>until(()=>studio('return w.rhwpStudio.host.isDirty()'),'HWP document dirty',3000).then(()=>true,()=>false);
const hwpText=text=>`[...document.querySelectorAll(".hwp-text")].some(l=>l.textContent.includes(${JSON.stringify(text)}))`;
// keys.ts listens on the frame's window: an event from the frame's own constructor on its focused element.
const frameKey=(key,code,init)=>studio('(d.activeElement??d).dispatchEvent(new w.KeyboardEvent("keydown",{key:arguments[0],code:arguments[1],bubbles:true,cancelable:true,...arguments[2]}));return true;',key,code,init);
// WebDriver key values (private-use code points).
const [SHIFT,CONTROL,ESCAPE,F10]=[0xE008,0xE009,0xE00C,0xE03A].map(c=>String.fromCharCode(c));
const press=(...chord)=>cmd('/actions',{actions:[{type:'key',id:'keyboard',actions:[...chord.map(value=>({type:'keyDown',value})),...chord.toReversed().map(value=>({type:'keyUp',value}))]}]});
async function inStudio(work){const frame=await cmd('/element',{using:'css selector',value:FRAME});await cmd('/frame',{id:frame});try{return await work();}finally{await cmd('/frame/parent',{});}}
// Element send keys first; WebKitWebDriver may refuse the off-screen input sink, and then the focused input gets /actions keys.
const typeInStudio=text=>inStudio(async()=>{
  const input=(await cmd('/element',{using:'css selector',value:INPUT}))[ELEMENT];
  try{await cmd(`/element/${input}/value`,{text});return 'element send keys';}
  catch(error){await js(`document.querySelector('${INPUT}').focus();`);await cmd('/actions',{actions:[{type:'key',id:'keyboard',actions:[...text].flatMap(value=>[{type:'keyDown',value},{type:'keyUp',value}])}]});return `focus + actions (send keys: ${String(error.message).slice(0,160)})`;}
});
const clickFirstPage=()=>inStudio(async()=>{const page=await cmd('/element',{using:'css selector',value:'#scroll-content canvas.document-page-canvas'});await cmd(`/element/${page[ELEMENT]}/click`,{});});
const invoke=(command,args)=>cmd('/execute/async',{script:'const done=arguments[2];window.__TAURI__.core.invoke(arguments[0],arguments[1]).then(value=>done({value}),error=>done({error:String(error)}));',args:[command,args]}).then(r=>{if(r.error)throw Error(r.error);return r.value;});
const countFiles=dir=>fs.readdirSync(dir,{recursive:true}).filter(n=>fs.statSync(path.join(dir,n)).isFile()).length;
try{
  wm=spawn('openbox',[],{stdio:'ignore'});await delay(500);
  run('sudo',['dpkg','-i',deb]);const installed=run('dpkg',['-L',name],{stdio:'pipe'}).split('\n').find(p=>p.startsWith('/usr/bin/')&&fs.existsSync(p)&&fs.statSync(p).isFile());assert(installed);
  const fixture=scultaFixture();
  const originalPath=process.env.PATH;
  for(const [format,binary] of [['deb',installed],['appimage',appimage]]){
    if(format==='appimage')fs.chmodSync(binary,0o755);await start(binary,files.txt);await wait('document.querySelector(".text-source")?.value.includes("원문 보존")');
    await click('편집');await wait('document.querySelector(".text-source")?.readOnly === false');
    await js('const e=document.querySelector(".text-source");e.value="Linux edited\\nsecond line\\n";e.dispatchEvent(new Event("input",{bubbles:true}));');await key('s',{ctrlKey:true});await wait('document.querySelector(".va-toast:not([hidden])")?.textContent==="저장했습니다"');
    assert.deepEqual(fs.readFileSync(files.txt),Buffer.from('\ufeffLinux edited\r\nsecond line\r\n'));fs.writeFileSync(files.txt,original);
    await key(',',{ctrlKey:true});await wait('document.querySelector(".va-settings[open]") != null');assert.deepEqual(await js('return [...document.querySelectorAll(".va-settings legend")].map(e=>e.textContent)'),['일반','텍스트','현재 파일']);await screenshot(`${format}-text-settings`);await click('닫기');await collect();await stop();results.push(`${format}: actual WebKit text editing, safe BOM/CRLF save and contextual settings`);
    await start(binary,files.png);await wait('document.querySelector(".image-area img")?.naturalWidth > 0');const width=await js('return document.querySelector(".image-area img").naturalWidth'),height=await js('return document.querySelector(".image-area img").naturalHeight');
    // A real pointer click on the picture floats the controls in without moving it; a second one takes them away.
    const controls=on=>wait(`(()=>{const s=getComputedStyle(document.querySelector(".image-controls"));return s.visibility===${on?'"visible"':'"hidden"'}&&s.opacity===${on?'"1"':'"0"'}})()`);
    const imageBox=()=>js('const b=document.querySelector(".image-area img").getBoundingClientRect();return [b.x,b.y,b.width,b.height];');
    const clickImage=async()=>{const area=await cmd('/element',{using:'css selector',value:'.image-area'});await cmd(`/element/${area[ELEMENT]}/click`,{});};
    await controls(false);const box=await imageBox();await clickImage();await controls(true);assert.deepEqual(await imageBox(),box);await screenshot(`${format}-image-controls`);await clickImage();await controls(false);
    await click('이미지 편집');await click('오른쪽으로 회전');assert.equal(await js('return document.querySelector(".image-area canvas").width'),height);await key('z',{ctrlKey:true});assert.equal(await js('return document.querySelector(".image-area img").hidden'),false);await key('y',{ctrlKey:true});await click('이미지 복사');await wait('document.querySelector(".va-toast:not([hidden])")?.textContent.includes("복사했습니다")');
    const clipboard=run('xclip',['-selection','clipboard','-target','image/png','-out'],{stdio:'pipe',encoding:null,timeout:15000});assert.equal(clipboard.readUInt32BE(16),height);assert.equal(clipboard.readUInt32BE(20),width);
    await screenshot(`${format}-image`);await key('z',{ctrlKey:true});await collect();await stop();results.push(`${format}: image rotate/undo/redo and real X11 clipboard PNG dimensions`);
    await start(binary,files.pdf);await wait('document.querySelector(".pdf-root canvas")?.width > 0');await key('f',{ctrlKey:true});await js('const s=document.querySelector("input[type=search]");s.value="needle";s.dispatchEvent(new Event("input",{bubbles:true}));');await click('다음 결과');await wait('document.querySelector("mark") != null');await screenshot(`${format}-pdf-search`);await collect();await stop();results.push(`${format}: PDF rendering and search highlight`);
    await start(binary,files.docx);await wait('document.querySelector(".docx-pages section.docx")?.textContent.includes("needle desktop test")');await screenshot(`${format}-docx`);await collect();await stop();results.push(`${format}: DOCX page rendering`);
    // The HWP engine is a wasm module worker: the gate for WebKitGTK's module workers and wasm.
    await start(binary,files.hwpx);await wait('document.querySelector(".hwp-page svg") != null && [...document.querySelectorAll(".hwp-text")].some(l=>l.textContent.includes("needle desktop test"))');await screenshot(`${format}-hwpx`);await collect();await stop();results.push(`${format}: HWPX page rendering in the engine worker`);
    // HWP edit mode (spec 10). The fixture goes back as it was however a step ends.
    try{
    // a: typing, dispatched Ctrl+S with one backup, 편집 끝내기, and the saved text after a restart.
    await start(binary,files.hwpx);await wait(hwpText('needle desktop test'));await click('편집');await studioReady();
    const record=hwp[format]={handshake:await studio(`return {top:location.origin,frame:w.location.origin,input:d.querySelector('${INPUT}')!=null,host:w.rhwpStudio?.host!=null}`)};
    // The key "0"x16 has no folder, so the command returns the backup root (shared by the deb and AppImage runs).
    const backups=await invoke('hwp_backup_dir',{key:'0'.repeat(16)}),before=countFiles(backups);
    record.typing=await typeInStudio('VAEDIT');
    // Not dirty: the caret was not in the body. Click the first page once and type again.
    if(!await studioDirty()){await clickFirstPage();record.typing+=`; after a page click: ${await typeInStudio('VAEDIT')}`;assert(await studioDirty(),'Typed keys did not reach the HWP document');}
    await frameKey('s','KeyS',{ctrlKey:true});
    // Content losses turn the save into 다른 이름으로 저장 (a native dialog): fail with the app dialog's text instead of clicking through.
    if(await until(()=>js('return document.querySelector("dialog[open]")?"dialog":document.querySelector(".va-toast:not([hidden])")?.textContent==="저장했습니다"?"saved":null'),'HWP save toast or app dialog')==='dialog'){await screenshot(`${format}-hwp-save-dialog`);throw Error(`HWP save asked: ${await js('return document.querySelector("dialog[open]").textContent')}`);}
    assert.notDeepEqual(fs.readFileSync(files.hwpx),hwpxOriginal);assert.equal(countFiles(backups),before+1);
    await studio('d.querySelector(\'.menu-item[data-menu="file"] .menu-title\').dispatchEvent(new w.MouseEvent("mousedown",{bubbles:true,cancelable:true}));d.querySelector(\'.md-item[data-cmd="ext:va-finish"]\').click();return true;');
    await wait(`document.querySelector('${FRAME}')==null&&${hwpText('VAEDIT')}`);await collect();await stop();
    await start(binary,files.hwpx);await wait(hwpText('VAEDIT'));await screenshot(`${format}-hwp-reopen`);await collect();await stop();fs.writeFileSync(files.hwpx,hwpxOriginal);
    results.push(`${format}: HWPX edit mode in the studio frame (typing: ${record.typing}), dispatched Ctrl+S saved with one backup (${before} to ${before+1}), 편집 끝내기, saved text after a restart`);
    // b: WebKitGTK shows no print dialog for the studio frame (run 47818250970), so on Linux the studio has no print (spec 6):
    // no 인쇄 item in its file menu, and a dispatched Ctrl+P opens nothing.
    await start(binary,files.hwpx);await wait(hwpText('needle desktop test'));await click('편집');await studioReady();
    const fileMenu='d.querySelector(\'.menu-item[data-menu="file"] .menu-title\').dispatchEvent(new w.MouseEvent("mousedown",{bubbles:true,cancelable:true}));';
    const fileItems=await studio(`${fileMenu}return [...d.querySelectorAll('.menu-item[data-menu="file"] .md-item[data-cmd]')].map(i=>i.dataset.cmd);`);
    await screenshot(`${format}-hwp-file-menu`);await studio(`${fileMenu}return true;`);
    assert(fileItems.includes('ext:va-finish'),`The studio file menu has no 편집 끝내기: ${fileItems.join()}`);
    assert(!fileItems.includes('ext:va-print'),'The studio file menu still has ext:va-print on Linux');
    await frameKey('p','KeyP',{ctrlKey:true});await delay(1000);
    assert(await studio('return d.querySelector(".modal-overlay")==null'),'Ctrl+P opened a studio dialog on Linux');
    record.print='hidden on Linux';
    results.push(`${format}: no print in the studio on Linux: no ext:va-print in the file menu, and Ctrl+P opens nothing`);
    // c: WebKitGTK browser keys on the focused studio input: record whether a window opens or the page moves. Ctrl+Shift+R right-aligns, which leaves an edit for d.
    const handles=async()=>(await request('GET',`/session/${session}/window/handles`)).length,url=()=>request('GET',`/session/${session}/url`);
    record.browserKeys=[{key:'before',handles:await handles(),url:await url()}];
    for(const [label,chord] of [['Ctrl+N',[CONTROL,'n']],['Ctrl+Shift+R',[CONTROL,SHIFT,'r']],['Ctrl+P',[CONTROL,'p']],['F10',[F10]]]){
      await inStudio(async()=>{await js(`document.querySelector('${INPUT}').focus();`);await press(...chord);});await delay(500);
      const modal=await studio('return d.querySelector(".modal-overlay")!=null');record.browserKeys.push({key:label,handles:await handles(),url:await url(),modal});
      if(modal)await inStudio(()=>press(ESCAPE));
    }
    await until(()=>studio('return d.querySelector(".modal-overlay")==null'),'studio modals closed',10000);
    results.push(`${format}: WebKitGTK browser keys in the studio input recorded`);
    // d: the idle autosave leaves a draft; after a restart, once the window's beat has expired, the read view offers it and 버리기 drops it.
    record.draftTyping=await typeInStudio('DRAFT');if(!await studioDirty()){await clickFirstPage();record.draftTyping+=`; after a page click: ${await typeInStudio('DRAFT')}`;assert(await studioDirty(),'Typed keys did not reach the HWP document');}await delay(12000);
    await until(()=>js('return Object.keys(localStorage).some(k=>k.startsWith("va.hwp.drafts.v1:"))'),'HWP draft recorded',30000);await delay(2000);
    await collect();await stop();await delay(16000);
    const draft='[...document.querySelectorAll(".va-banner[data-kind=warning]")].find(b=>b.textContent.startsWith("저장하지 않은 편집 내용이 있습니다("))';
    await start(binary,files.hwpx);await wait(`${draft}!=null`);await screenshot(`${format}-hwp-draft`);
    await js(`[...${draft}.querySelectorAll("button")].find(b=>b.textContent==="버리기").click();return true;`);await wait('document.querySelector("dialog[open]") != null');await click('버리기');
    await wait(`${draft}==null`);await collect();await stop();
    results.push(`${format}: an HWP draft survives a restart as a read-view banner, and 버리기 drops it`);
    }finally{fs.writeFileSync(files.hwpx,hwpxOriginal);}
    const model=modelFile(fixture,format),edited=fixture.source.replace('120,','150,');
    if(format==='deb')process.env.PATH=fixture.dir+path.delimiter+originalPath;
    await start(binary,model);
    process.env.PATH=originalPath;
    const modelWidth=mm=>wait(`document.querySelector(".va3d-status")?.textContent.includes("${mm}.0 ×")`);
    await modelWidth(120);
    if(format==='appimage'){
      await wait('document.querySelector(".sculta-status").title.includes("/engines/sculta/0.4.7/sculta")');
      await click('파일');await click('Sculta CLI 지정…');
      await until(()=>run('xdotool',['getactivewindow','getwindowname'],{stdio:'pipe'}).trim()==='sculta','GTK CLI picker');
      run('xdotool',['key','ctrl+l']);await delay(300);
      run('xdotool',['type','--delay','15',fixture.cli]);await delay(500);
      run('xdotool',['key','Return']);
      await wait(`document.querySelector(".sculta-status").title.includes(${JSON.stringify(fixture.cli)})`);
    }else{
      assert((await js('return document.querySelector(".sculta-status").title')).includes(fixture.cli));
    }
    await click('코드 편집');
    await wait('document.querySelector(".sculta textarea")?.readOnly===false');
    await js('const e=document.querySelector(".sculta textarea");e.value=arguments[0];e.dispatchEvent(new Event("input",{bubbles:true}));',edited);
    await modelWidth(150);await key('s',{ctrlKey:true});
    await until(()=>fs.readFileSync(model,'utf8')===edited,'Sculta Ctrl+S');
    await screenshot(`${format}-sculta-edit`);
    await verifyExports(model,async ext=>{
      await wait('document.querySelector(".sculta textarea")?.readOnly===false');
      await click('파일');await click(ext+'로 내보내기…');
      await acceptSave(format+'-sculta-'+ext,ext);
    });
    fs.writeFileSync(model,fixture.source);await modelWidth(120);await collect();await stop();
    results.push(`${format}: Sculta ${format==='deb'?'PATH discovery':'native CLI selection'}, edit/save, native GLB/STL/STEP exports and external reload`);
    await start(binary,files.pcd);await wait('document.querySelector(".va3d-status")?.textContent.includes("점 8")');await screenshot(`${format}-cloud`);await collect();await stop();results.push(`${format}: native PCD load and GPU canvas`);
    await start(binary,files.stl);await wait('document.querySelector(".va3d-status")?.textContent.includes("삼각형")');await screenshot(`${format}-mesh`);await collect();
    // Export through the real GTK file chooser in this isolated Xvfb desktop.
    const out=files.stl.replace(/\.stl$/,'.html');fs.rmSync(out,{force:true});await key('E',{ctrlKey:true,shiftKey:true});
    await acceptSave(format,'HTML');
    await until(()=>fs.existsSync(out),'native GTK export save',60000);
    await cmd('/url',{url:pathToFileURL(out).href});await wait('document.querySelector(".va3d-status")?.textContent.includes("전체")');await key('1');await delay(100);await screenshot(`${format}-offline-html`);results.push(`${format}: native save dialog and exported HTML canvas`);await stop();
  }
  run('sudo',['dpkg','--remove',name]);assert(!fs.existsSync(installed));results.push('deb uninstall removes installed binary');assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify({ok:true,results,errors,hwp,environment:{platform:process.platform,display:process.env.DISPLAY,renderer:'WebKitGTK on Xvfb, Mesa software'},limits:['Web content controls use WebDriver JS events; GTK save/clipboard use real native paths.','No physical desktop/Wayland or default-app chooser interaction.']},null,2));console.log(results.join('\nPASS '));
}catch(error){await screenshot('failure').catch(()=>{});fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify({ok:false,results,errors,hwp,error:String(error.stack??error)},null,2));throw error;
}finally{await stop();wm?.kill();}
