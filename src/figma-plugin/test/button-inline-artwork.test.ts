import test from 'node:test';
import assert from 'node:assert/strict';
import {authorButtons} from './button-preparation-fixture.ts';
import {prepareButtons} from '../src/button-preparation.ts';
import {descendants} from '../src/button-artwork.ts';
import {recognize,applyRecognition} from '../src/recognize.ts';
import {capture,designSignature,exportFrame} from '../src/export.ts';
import {png} from './kit-fixture.ts';
import {setButtonTextMode} from '../src/button-native-text.ts';

import {muteFixture} from './button-inline-fixture.ts';

for(const side of ['left','right'] as const)test(`Mute ${side} icon stays in background; native text, ID, state and source layout survive export`,async()=>{
  const f=muteFixture(undefined,side),before=designSignature(f.root),initial=capture(f.root),element=initial.screen.elements[0];
  assert.equal(element.kind,'button');assert.equal(initial.screen.elements.length,1);
  assert.deepEqual(element.states!.map(s=>s.text),['Mute all audio','Mute all audio']);
  assert.deepEqual(element.rect,[16,415,288,52]);assert.equal(element.press,'Pressed');
  let rendered=0;
  f.setRenderHook(wrapper=>{
    rendered++;
    const state=wrapper.children[0],row=state.children[0],label=row.children.find(n=>n.type==='TEXT')!,icon=row.children.find(n=>n.name==='Mute icon')!;
    assert.equal(row.layoutMode,'HORIZONTAL');assert.equal(label.visible,true,'caption must retain its Auto Layout slot');assert.equal(label.opacity,0);
    assert.ok(icon.visible&&icon.opacity===1);assert.equal(icon.y,0);
    assert.equal(icon.x,side==='left'?0:120);assert.equal(row.x,73);assert.equal(row.y,16);
    assert.equal(wrapper.children.length,1,'icon stays inside the original cloned background');
    return png(288,52);
  });
  await exportFrame(f.root);assert.equal(rendered,2);assert.equal(designSignature(f.root),before);
  assert.deepEqual(capture(f.root).screen.elements.map(e=>[e.objectId,e.controlId]),[[element.objectId,element.controlId]]);
  f.setRenderHook(()=>{throw new Error('raster failure');});
  await assert.rejects(()=>exportFrame(f.root),/raster failure/);assert.equal(designSignature(f.root),before);
  assert.ok(f.page.children.every(n=>n.getPluginData('exui-export-temp')!=='1'));
});

test('Imagebutton retains complete Auto Layout artwork without native caption or icon movement',async()=>{
  const f=muteFixture();f.button.name='imagebutton_MuteAll';const initial=capture(f.root);
  assert.ok(initial.screen.elements[0].states!.every(s=>s.text===''));
  assert.ok(initial.images.every(i=>!i.artwork?.omitTextId));
  f.setRenderHook(wrapper=>{const row=wrapper.children[0].children[0];assert.ok(row.children.every(n=>n.visible&&n.opacity===1));assert.equal(wrapper.children.length,1);return png(288,52);});
  await exportFrame(f.root);
});

test('An icon above the caption and a distant edge decoration retain their authored positions',async()=>{
  const f=authorButtons();prepareButtons(f.root);applyRecognition(recognize(f.root,'tlp-pro-1025m'));
  const before=designSignature(f.root);await exportFrame(f.root);assert.equal(designSignature(f.root),before);
  const mute=muteFixture();
  for(const state of mute.button.children){const row=state.children[0] as FrameNode;row.children.find(n=>n.name==='Mute icon')!.remove();const edge=figma.createRectangle();edge.name='Edge';edge.resize(10,20);edge.x=270;edge.y=16;state.appendChild(edge);}
  mute.setRenderHook(wrapper=>{const edge=wrapper.children[0].children.find(n=>n.name==='Edge')!;assert.deepEqual([edge.x,edge.y],[270,16]);return png(288,52);});
  await exportFrame(mute.root);
});

test('Nested icon group stays inside the background with its internal pieces together',async()=>{
  const f=muteFixture();
  for(const state of f.button.children){const row=state.children[0] as FrameNode,icon=row.children.find(n=>n.name==='Mute icon')!;const group=figma.group([icon],row);group.name='Mute glyph';}
  f.setRenderHook(wrapper=>{const row=wrapper.children[0].children[0],group=row.children.find(n=>n.name==='Mute glyph')!;assert.equal(group.opacity,1);assert.equal(group.children.length,1);assert.equal(wrapper.children.length,1);return png(288,52);});
  await exportFrame(f.root);
});

for(const mode of ['design','auto','middle-center','bottom-center'] as const)test(`Wide caption frame does not block recognition or export (${mode})`,async()=>{
  const f=muteFixture();
  for(const state of f.button.children){state.children[0].x=0;const label=descendants(state).find(n=>n.type==='TEXT')!;label.resize(250,20);label.x=32;}
  assert.deepEqual(recognize(f.root,'tlp-pro-300m-portrait').errors,[]);
  setButtonTextMode(f.root,{},mode);
  const before=designSignature(f.root),initial=capture(f.root).screen.elements[0];
  f.setRenderHook(wrapper=>{const row=wrapper.children[0].children[0],icon=row.children.find(n=>n.name==='Mute icon')!,label=row.children.find(n=>n.type==='TEXT')!;assert.equal(icon.opacity,1);assert.equal(icon.x,0);assert.equal(label.opacity,0);assert.equal(wrapper.children.length,1);return png(288,52);});
  const bundle=await exportFrame(f.root),button=bundle.screen.elements[0];
  assert.equal(bundle.screen.elements.length,1);assert.deepEqual(button.states!.map(s=>s.text),['Mute all audio','Mute all audio']);
  assert.deepEqual([button.objectId,button.controlId],[initial.objectId,initial.controlId]);assert.equal(designSignature(f.root),before);
});
