import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildSync } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { fakeFigma } from './fake-figma.ts';
import { frame,label,projectFixture } from './expanded-fixture.ts';
import { tag } from '../src/demo.ts';
import { DATA_KEY } from '../src/model.ts';
import { designSignature } from '../src/export.ts';

const source=buildSync({entryPoints:[fileURLToPath(new URL('../src/code.ts',import.meta.url))],bundle:true,write:false,target:'es2017',define:{__html__:'"test"',__ICONS__:'{}'}}).outputFiles[0].text;
function plugin(){const f=fakeFigma();vm.runInNewContext(source,{figma:f.api,Uint8Array,console});return{...f,send:f.api.ui.onmessage as (m:unknown)=>Promise<void>};}
const cases=[['pop','popup'],['popup','popup'],['mdl','popup'],['modalpopup','popup'],['pgrp','popup-group'],['popupgroup','popup-group'],['pr','popup-ref'],['popupref','popup-ref']] as const;

for(const [prefix,kind] of cases)for(const assigned of [false,true])test(`${prefix}: standalone popup actions are unavailable ${assigned?'with saved metadata':'before recognition'}, including panel-sized frames`,async()=>{
  const p=plugin(),node=frame(null,prefix+'_AudioControls',0,0,1280,800);
  if(assigned){node.name='AudioControls';tag(node,{kind,key:'test.audio',objectId:101});}
  const before=designSignature(node);p.page.selection=[node as never];p.emit('selectionchange');
  const message=p.messages.filter(m=>m.type==='selection').at(-1)!;
  assert.equal(message.selectionKind,kind);assert.equal(message.canPrepare,false);assert.equal(message.canRecognize,false);
  assert.equal(message.scope,undefined,'a panel-sized popup must not become an export screen');
  assert.equal(designSignature(node),before,'selection must not save assignments');
  for(const type of ['prepare','recognize','check','export']){
    await p.send({type,profile:'tlp-pro-1025m'});
    assert.equal(p.messages.filter(m=>m.type==='error').length,['prepare','recognize','check','export'].indexOf(type)+1);
    assert.equal(designSignature(node),before,`${type} must not turn a popup into a page`);
  }
  assert.equal(p.messages.some(m=>m.type==='bundle'||m.type==='recognition'),false);
});

test('Selecting a popup inside an unsaved project keeps project export available and blocks screen-only actions',async()=>{
  const p=plugin(),root=projectFixture(),popup=root.children.find(n=>n.name==='modalpopup_Confirm')!;
  const before=designSignature(root);p.page.selection=[popup as never];p.emit('selectionchange');
  const message=p.messages.filter(m=>m.type==='selection').at(-1)!;
  assert.equal(message.canPrepare,false);assert.equal(message.canRecognize,false);
  assert.equal((message.scope as any)?.id,root.id);assert.equal((message.scope as any)?.kind,'project');
  assert.equal(designSignature(root),before);
  await p.send({type:'check',profile:'tlp-pro-1025m'});
  assert.deepEqual(p.messages.filter(m=>m.type==='error'),[]);
  assert.equal(JSON.parse(popup.getPluginData(DATA_KEY)).kind,'popup');
});

test('Returning to an ordinary screen re-enables preparation and recognition; saved assignment overrides prefix',async()=>{
  const p=plugin(),popup=frame(null,'popup_Audio',0,0,940,670),screen=frame(null,'screen_Main',0,0,1280,800);
  p.page.selection=[popup as never];p.emit('selectionchange');
  p.page.selection=[screen as never];p.emit('selectionchange');
  let message=p.messages.filter(m=>m.type==='selection').at(-1)!;
  assert.equal(message.canPrepare,true);assert.equal(message.canRecognize,true);
  await p.send({type:'prepare',profile:'tlp-pro-1025m'});
  assert.deepEqual(p.messages.filter(m=>m.type==='error'),[]);
  screen.name='popup_ExistingPage';p.emit('selectionchange');
  message=p.messages.filter(m=>m.type==='selection').at(-1)!;
  assert.equal(message.selectionKind,'page');assert.equal(message.canRecognize,true);assert.equal(message.canPrepare,false);
});

for(const mode of ['selected-frames','page'] as const)test(`Check uses the current screen instead of the ${mode} export scope`,async()=>{
  const p=plugin(),a=frame(null,'screen_A',0,0,1280,800),b=frame(null,'screen_B',1400,0,1280,800),bad=frame(b,'Unexpected',10,10,100,40);
  label(a,'text_Title','A',10,10,100,30);
  p.page.selection=[a,b] as never;p.emit('selectionchange');
  await p.send({type:'context',scopeMode:mode,profile:'tlp-pro-1025m'});
  const before=designSignature(b);
  p.page.selection=[a] as never;p.emit('selectionchange');
  await p.send({type:'check',scopeMode:mode,profile:'tlp-pro-1025m'});
  assert.deepEqual(p.messages.filter(m=>m.type==='error'||m.type==='recognition'),[]);
  assert.ok(p.messages.some(m=>m.type==='success'&&String(m.message).startsWith('Макет проверен')));
  assert.equal(designSignature(b),before,'unselected screen must not receive assignments');
  await p.send({type:'export',scopeMode:mode,profile:'tlp-pro-1025m'});
  if(mode==='page'){
    const report=p.messages.filter(m=>m.type==='recognition').at(-1) as any;
    assert.ok(report?.issues.some((i:any)=>i.nodeId===bad.id),'explicit page mode must export the entire page');
  }else{
    assert.deepEqual(p.messages.filter(m=>m.type==='error'||m.type==='recognition'),[]);
    const screen=(p.messages.filter(m=>m.type==='bundle').at(-1) as any).bundle.screen;
    assert.equal(screen.page.name,a.name);assert.equal(screen.pages,undefined);
    assert.equal(designSignature(b),before,'export must exclude the remembered unselected screen');
  }
});

test('Check of a selected screen inside a section does not expand to its siblings',async()=>{
  const p=plugin(),section=figma.createSection(),a=frame(section as never,'screen_A',0,0,1280,800),b=frame(section as never,'screen_B',1400,0,1280,800);
  label(a,'text_Title','A',10,10,100,30);
  frame(b,'Unexpected',10,10,100,40);p.page.selection=[a] as never;
  await p.send({type:'check',profile:'tlp-pro-1025m'});
  assert.deepEqual(p.messages.filter(m=>m.type==='error'||m.type==='recognition'),[]);
  assert.equal(b.getPluginData(DATA_KEY),'');
});

test('Check without a selection does not fall back to a saved project',async()=>{
  const p=plugin(),a=frame(null,'screen_A',0,0,1280,800),b=frame(null,'screen_B',1400,0,1280,800);
  p.page.selection=[a,b] as never;p.emit('selectionchange');p.page.selection=[];p.emit('selectionchange');
  await p.send({type:'check',scopeMode:'selected-frames',profile:'tlp-pro-1025m'});
  assert.match(String(p.messages.filter(m=>m.type==='error').at(-1)?.message),/Выберите экран/);
  assert.equal(a.getPluginData(DATA_KEY),'');assert.equal(b.getPluginData(DATA_KEY),'');
});

test('Check uses several live frames, excludes a cached third frame, and keeps that scope on report retry',async()=>{
  const p=plugin(),frames=['A','B','C'].map((name,i)=>frame(null,'screen_'+name,i*1400,0,1280,800));
  frames.forEach(n=>label(n,'text_Title',n.name,10,10,100,30));
  const wrong=frame(frames[1],'Unexpected',10,50,100,40),unselected=frame(frames[2],'Unselected',10,50,100,40);
  p.page.selection=frames as never;p.emit('selectionchange');
  p.page.selection=frames.slice(0,2) as never;
  await p.send({type:'check',scopeMode:'page',profile:'tlp-pro-1025m'});
  const report=p.messages.filter(m=>m.type==='recognition').at(-1) as any;
  assert.deepEqual(Array.from(report.issues,(i:any)=>i.nodeId),[wrong.id]);
  assert.ok(!report.rows.some((r:any)=>r.id===frames[2].id||r.id===unselected.id));
  await p.send({type:'select-issue',nodeId:wrong.id});p.emit('selectionchange');
  wrong.name='shape_Fixed';
  await p.send({type:'recognize',scopeMode:'page',profile:'tlp-pro-1025m',fromReport:true});
  const retry=p.messages.filter(m=>m.type==='recognition').at(-1) as any;
  assert.deepEqual(Array.from(retry.errors),[]);
  assert.ok(frames.slice(0,2).every(n=>retry.rows.some((r:any)=>r.id===n.id)));
  assert.ok(!retry.rows.some((r:any)=>r.id===frames[2].id));
  assert.deepEqual(p.messages.filter(m=>m.type==='error'),[]);
});

test('Checking a frame of the wrong size reports that frame instead of escalating to its section',async()=>{
  const p=plugin(),section=figma.createSection(),screen=frame(section as never,'screen_Wrong',0,0,1200,800);
  p.page.selection=[screen] as never;await p.send({type:'check',profile:'tlp-pro-1025m'});
  assert.equal(p.messages.filter(m=>m.type==='error').at(-1)?.code,'profile');
  assert.equal(section.getPluginData(DATA_KEY),'');
});
