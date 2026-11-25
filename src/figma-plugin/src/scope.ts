import { PROFILES, fail, readMetadata, type Profile, type Metadata } from './model.ts';
import { byName, pageScreens, type ProjectNode, type ProjectOptions } from './project.ts';
import { popupNameSuffix } from './popup-name.ts';
import { KIT_POPUP_GROUP_KEY } from './kit-contract.ts';

export type ScopeMode = 'selection' | 'selected-frames' | 'page';
export const PAGE_SETTINGS_KEY='exui-page-settings';
export interface ScopeContext {
  root: ProjectNode;
  options: ProjectOptions;
  profile: Profile;
  scope: { id: string; name: string; kind: string; profile: Profile };
  canRecognize: boolean;
  hint: string;
}
const stored = (node: BaseNode) => readMetadata(node, { allowCopied: true });
// Popup prefixes already identify the container before assignments are saved.
// A saved assignment takes precedence, just as it does during recognition.
export function selectionKind(node:BaseNode):Metadata['kind']|undefined {
  return stored(node)?.kind ?? (/^(pop|popup|mdl|modalpopup)_/i.test(node.name)?'popup':/^(pgrp|popupgroup)_/i.test(node.name)?'popup-group':/^(pr|popupref)_/i.test(node.name)?'popup-ref':undefined);
}
export function selected(): SceneNode {
  const selection = figma.currentPage.selection;
  if (selection.length !== 1) fail('selection', 'Выберите одну секцию, Frame экрана или его элемент.');
  return selection[0];
}

export function pageOf(node:BaseNode):PageNode|null {
  let parent:BaseNode|null=node;while(parent&&parent.type!=='PAGE')parent=parent.parent;
  return parent?.type==='PAGE'?parent:null;
}
function screenOf(node:SceneNode,nearest=false):ProjectNode {
  let current:BaseNode|null=node,found:FrameNode|undefined;
  while(current&&current.type!=='PAGE') {
    if(nearest&&found)return found;
    const metadata=stored(current);
    if(metadata?.kind==='project'&&(current.type==='FRAME'||current.type==='SECTION'))return current;
    if(metadata?.kind==='page'&&current.type==='FRAME')found=current;
    if(!metadata&&current.type==='SECTION')return current;
    if(!metadata&&current.type==='FRAME'&&(/^(prj|project)_/i.test(current.name)))return current;
    if(!selectionKind(current)&&current.type==='FRAME'&&!/^(button|btn|feedbackbutton|fbtn|imagebutton|ibtn|slider|sld)_/i.test(current.name)){const candidate=current;if(Object.values(PROFILES).some(p=>candidate.width===p.width&&candidate.height===p.height))found=candidate;}
    current=current.parent;
  }
  if(found)return found;
  return fail('screen-unprepared','У выбранного макета ещё нет назначения Extron. Выберите секцию проекта или внешний Frame и профиль, затем нажмите «Распознать по именам» и сохраните назначения. Для ручной подготовки экрана используйте «Подготовить выбранный экран» и «Назначение выбранного элемента».');
}

// Include saved connections and first-time name matches from the same project.
// Ambiguous name matches stay in scope so recognition can request a choice.
function withLinkedPopups(root:PageNode,members:readonly FrameNode[]):FrameNode[] {
  const boundary=(node:BaseNode):BaseNode=>{
    let p=node.parent;
    while(p&&p.type!=='PAGE'){
      if(p.type==='SECTION'||p.type==='FRAME'&&(/^(prj|project)_/i.test(p.name)||stored(p)?.kind==='project'))return p;
      p=p.parent;
    }
    return p??root;
  };
  const references:{node:SceneNode;metadata:Metadata|null;owner:BaseNode}[]=[];
  for(const screen of members){
    if(selectionKind(screen)==='popup'||selectionKind(screen)==='popup-group')continue;
    for(const node of screen.children){const metadata=stored(node);if(metadata?.kind==='popup-ref'&&(metadata.popup||metadata.group)||!metadata&&selectionKind(node)==='popup-ref'&&!node.getPluginData(KIT_POPUP_GROUP_KEY))references.push({node,metadata,owner:boundary(screen)});}
  }
  if(!references.length)return [...members];
  const candidates:FrameNode[]=[];
  function visit(nodes:readonly SceneNode[]):void {
    for(const node of nodes){
      if(node.type==='SECTION'){visit(node.children);continue;}
      if(node.type!=='FRAME')continue;
      if(selectionKind(node)==='popup'||selectionKind(node)==='popup-group')candidates.push(node);
      else if(stored(node)?.kind==='project'||/^(prj|project)_/i.test(node.name))visit(node.children);
    }
  }
  visit(root.children);
  const result=[...members],included=new Set(members.map(n=>n.id));
  for(const {node:ref,metadata:m,owner} of references){
    const matches=candidates.filter(n=>{
      const target=stored(n);
      if(boundary(n)!==owner)return false;
      if(m)return target?.kind===(m.popup?'popup':'popup-group')&&target.key===(m.popup??m.group);
      const suffix=popupNameSuffix(ref.name);
      return suffix!==undefined&&popupNameSuffix(n.name)===suffix&&(selectionKind(n)==='popup-group'||selectionKind(n)==='popup'&&!target?.group&&!(target?.modal??/^(mdl|modalpopup)_/i.test(n.name)));
    });
    if(m&&matches.length>1)fail('popup-ref',`${ref.name}: найдены несколько целей ${m.popup??m.group}. Укажите уникальную связь popup.`,ref);
    for(const target of matches)if(!included.has(target.id)){included.add(target.id);result.push(target);}
  }
  return result;
}

export class ExportScope {
  mode: ScopeMode = 'selection';
  profile: Profile = 'tlp-pro-1025m';
  private selectedProject: { page: PageNode; nodes: readonly FrameNode[] } | undefined;
  constructor(){this.restore();}
  private restore():void {
    this.mode='selection';this.profile='tlp-pro-1025m';this.selectedProject=undefined;
    try {
      const page=figma.currentPage,raw=page.getPluginData(PAGE_SETTINGS_KEY);if(!raw)return;
      const saved=JSON.parse(raw);
      if(saved?.schema!=='exui-page-settings/1'||saved.pageId!==page.id||!Object.prototype.hasOwnProperty.call(PROFILES,saved.profile)||!['selection','selected-frames','page'].includes(saved.mode)||!Array.isArray(saved.members)||saved.members.some((id:unknown)=>typeof id!=='string'))return;
      this.profile=saved.profile;this.mode=saved.mode;
      const children=new Map<string,FrameNode>(),wanted=new Set<string>(saved.members);
      function visit(node:SceneNode){if(!wanted.size)return;if(node.type==='FRAME'&&wanted.delete(node.id))children.set(node.id,node);if(wanted.size&&'children' in node)for(const child of node.children){visit(child);if(!wanted.size)break;}}
      if(wanted.size)for(const child of page.children){visit(child);if(!wanted.size)break;}
      const nodes=Array.from(new Set<string>(saved.members)).map(id=>children.get(id)).filter((n):n is FrameNode=>!!n);
      if(nodes.length)this.selectedProject={page,nodes};
      else if(this.mode==='selected-frames')this.mode='selection';
    }catch{ /* Corrupt UI preferences must not erase layer assignments or block export. */ }
  }
  persist(profile:Profile=this.profile):void {
    const page=figma.currentPage;
    const members=this.selectedProject?.page.id===page.id?this.selectedProject.nodes.filter(n=>!n.removed&&pageOf(n)?.id===page.id).map(n=>n.id):[];
    const value=JSON.stringify({schema:'exui-page-settings/1',pageId:page.id,mode:this.mode,profile,members});
    if(page.getPluginData(PAGE_SETTINGS_KEY)!==value)page.setPluginData(PAGE_SETTINGS_KEY,value);
    this.profile=profile;
  }
  private rememberFrames():void {
    const selection=figma.currentPage.selection;
    // Selecting a page to edit its properties must retain the rest of the project.
    if(selection.length===1&&this.selectedProject?.page.id===figma.currentPage.id)return;
    if(!selection.length||selection.some(n=>n.type!=='FRAME'||['button','state','graphic','image','slider','shape','line','level','popup-ref'].includes(stored(n)?.kind??'')||/^(button|btn|feedbackbutton|fbtn|imagebutton|ibtn)_/i.test(n.name)))return;
    const ids=new Set(selection.map(n=>n.id));
    for(const node of selection){let p=node.parent;while(p&&p.type!=='PAGE'){if(ids.has(p.id))fail('selection','Выберите сами экраны, без их родительских фреймов.');p=p.parent;}}
    this.selectedProject={page:figma.currentPage,nodes:selection as readonly FrameNode[]};
  }
  private batchRoot():{root:PageNode;options:ProjectOptions} {
    const root=figma.currentPage;
    const nodes=this.mode==='page'?pageScreens(root,this.profile):this.selectedProject?.page.id===root.id?this.selectedProject.nodes:[];
    if(!nodes.length)fail('selection',this.mode==='page'?'На открытой странице нет screen_ / scr_ выбранного размера панели.':'Выделите фреймы Main и Audio Control на холсте.');
    if(nodes.some(n=>n.removed||pageOf(n)?.id!==root.id))fail('selection','Выбранные экраны удалены или перемещены. Выделите их заново.');
    return {root,options:{members:withLinkedPopups(root,nodes),projectName:figma.root.name}};
  }
  reset(): void { this.restore(); }
  useProject(root:ProjectNode,options:ProjectOptions):void {
    if(root.type==='PAGE'){
      const nodes=options.members??[];
      if(nodes.some(n=>n.type!=='FRAME'))fail('selection','В проекте ожидаются Frame экранов и popup.');
      this.selectedProject={page:root,nodes:nodes as readonly FrameNode[]};this.mode='selected-frames';
    }else this.mode='selection';
  }
  refreshSelection(): void {
    const selection = figma.currentPage.selection;
    if (this.mode === 'selection' && selection.length > 1 && selection.every(n => n.type === 'FRAME'&&!['button','state','graphic','image','slider','shape','line','level','popup-ref'].includes(selectionKind(n)??'')&&!/^(button|btn|feedbackbutton|fbtn|imagebutton|ibtn)_/i.test(n.name))) this.mode = 'selected-frames';
    if (this.mode === 'selected-frames') this.rememberFrames();
  }
  get canRecognize(): boolean {
    const node = figma.currentPage.selection.length === 1 ? figma.currentPage.selection[0] : undefined;
    const kind = node ? selectionKind(node) : undefined;
    return this.mode !== 'selection' || !!node && ['FRAME', 'SECTION'].includes(node.type) && (!kind || ['page', 'project'].includes(kind));
  }
  get canPrepare(): boolean {
    const node = figma.currentPage.selection.length === 1 ? figma.currentPage.selection[0] : undefined;
    return !!node && node.type==='FRAME' && !selectionKind(node);
  }
  resolveExport(): ScopeContext {
    if(this.mode==='page')return this.resolve();
    const selection=figma.currentPage.selection;
    // Retain the project for editing a control's properties, but an explicit
    // selection of screens determines what is downloaded, even after restart.
    const containers=selection.length>0&&selection.every(node=>{
      if(node.type==='SECTION')return selection.length===1;
      if(node.type!=='FRAME')return false;
      const kind=selectionKind(node);
      return !['button','state','graphic','image','slider','shape','line','level','popup-ref',...(selection.length===1?['popup','popup-group']:[])].includes(kind??'')&&!/^(button|btn|feedbackbutton|fbtn|imagebutton|ibtn|slider|sld)_/i.test(node.name);
    });
    return containers?this.resolveCheck():this.resolve();
  }
  resolveCheck(): ScopeContext {
    const selection=figma.currentPage.selection;
    if(!selection.length)fail('selection','Выберите экран или проект, который нужно проверить.');
    if(selection.length===1){
      const node=selection[0];
      const kind=selectionKind(node),control=['button','state','graphic','image','slider','shape','line','level','popup','popup-group','popup-ref'].includes(kind??'')||/^(button|btn|feedbackbutton|fbtn|imagebutton|ibtn|slider|sld)_/i.test(node.name);
      const root=node.type==='FRAME'&&!control?node:screenOf(node,true),metadata=stored(root),profile=metadata?.profile??this.profile;
      // A screen's popup references must retain their actual targets. Otherwise
      // checking would save an empty reference and prevent later name discovery.
      if(root.type==='FRAME'&&metadata?.kind!=='project'&&!/^(prj|project)_/i.test(root.name)){
        const members=withLinkedPopups(figma.currentPage,[root]);
        if(members.length>1)return {root:figma.currentPage,options:{members,projectName:figma.root.name,fallbackStartId:root.id},profile,scope:{id:root.id,name:root.name,kind:'project',profile},canRecognize:true,hint:''};
      }
      return {root,options:{},profile,scope:{id:root.id,name:root.name,kind:metadata?.kind??(root.type==='SECTION'||/^(prj|project)_/i.test(root.name)?'project':'page'),profile},canRecognize:true,hint:''};
    }
    if(selection.some(n=>n.type!=='FRAME'||['button','state','graphic','image','slider','shape','line','level','popup-ref'].includes(selectionKind(n)??'')||/^(button|btn|feedbackbutton|fbtn|imagebutton|ibtn)_/i.test(n.name)))
      fail('selection','Для проверки выберите фреймы экранов или один экран / проект.');
    const ids=new Set(selection.map(n=>n.id));
    for(const node of selection){let parent=node.parent;while(parent&&parent.type!=='PAGE'){if(ids.has(parent.id))fail('selection','Выберите сами экраны, без их родительских фреймов.');parent=parent.parent;}}
    const root=figma.currentPage,profile=this.profile;
    const firstPage=selection.find(n=>!['popup','popup-group'].includes(selectionKind(n)??''));
    return {root,options:{members:withLinkedPopups(root,selection as readonly FrameNode[]),projectName:figma.root.name,fallbackStartId:firstPage?.id},profile,scope:{id:root.id,name:selection.map(n=>n.name).join(', '),kind:'project',profile},canRecognize:true,hint:''};
  }
  resolveButtons(): Pick<ScopeContext, 'root' | 'options' | 'scope'> {
    // Styling follows the live selection, never the saved export project or
    // automatically linked popups. Resolving it must not change export settings.
    const selection=figma.currentPage.selection;
    const isButton=(node:SceneNode)=>stored(node)?.kind==='button'||/^(button|btn|feedbackbutton|fbtn|imagebutton|ibtn)_/i.test(node.name);
    const isTarget=(node:SceneNode)=>node.type==='FRAME'||node.type==='SECTION'||(node.type==='GROUP'||node.type==='INSTANCE')&&isButton(node);
    if(!selection.length)fail('selection','Выберите один или несколько фреймов для оформления кнопок.');
    let members:readonly SceneNode[]=selection;
    if(selection.length===1&&!isTarget(selection[0])){
      // Selecting artwork retains the nearest screen/popup as the local scope,
      // without escalating to a containing project or Section.
      let node:BaseNode|null=selection[0].parent;
      while(node&&node.type!=='PAGE'){
        const kind=selectionKind(node),candidate=node;
        if(node.type==='SECTION'||node.type==='FRAME'&&(
          ['page','popup','popup-group','project'].includes(kind??'')||/^(scr|screen|prj|project)_/i.test(node.name)||
          !kind&&candidate.type==='FRAME'&&Object.values(PROFILES).some(p=>candidate.width===p.width&&candidate.height===p.height)
        ))break;
        node=node.parent;
      }
      if(!node||node.type==='PAGE')fail('selection','Выберите один или несколько фреймов для оформления кнопок.');
      members=[node as SceneNode];
    }else if(selection.some(node=>!isTarget(node)))fail('selection','Выберите фреймы или группы кнопок без посторонних слоёв.');
    const ids=new Set(members.map(node=>node.id));
    members=members.filter(node=>{let parent=node.parent;while(parent&&parent.type!=='PAGE'){if(ids.has(parent.id))return false;parent=parent.parent;}return true;});
    if(members.length===1){
      const node=members[0],metadata=stored(node);
      const kind=selectionKind(node)??(isButton(node)?'button':node.type==='SECTION'||/^(prj|project)_/i.test(node.name)?'project':'page');
      return {
        root:node.type==='FRAME'||node.type==='SECTION'?node:figma.currentPage,
        options:isButton(node)?{members:[node]}:{},
        scope:{id:node.id,name:node.name,kind,profile:metadata?.profile??this.profile},
      };
    }
    return {root:figma.currentPage,options:{members},scope:{id:JSON.stringify(members.map(node=>node.id).sort()),name:byName(members).map(node=>node.name).join(', '),kind:'frames',profile:this.profile}};
  }
  resolve(forRecognition = false): ScopeContext {
    if(forRecognition&&!this.canRecognize)fail('selection','Для распознавания выберите секцию проекта или внешний Frame экрана. Popup, группы и места popup распознаются в составе проекта.');
    if (this.mode === 'selected-frames') this.rememberFrames();
    const resolved: {root: SceneNode | PageNode; options: ProjectOptions} = this.mode === 'selection'
      ? { root: forRecognition ? selected() : screenOf(selected()), options: {} }
      : this.batchRoot();
    const { root, options } = resolved;
    if (root.type !== 'FRAME' && root.type !== 'SECTION' && root.type !== 'PAGE') fail('selection', 'Выберите секцию проекта или внешний Frame экрана / project_Name.');
    const metadata = stored(root);
    const profile = this.mode === 'selection' ? metadata?.profile ?? this.profile : this.profile;
    return {
      root, options, profile,
      scope: {
        id: root.id, name: metadata?.projectName ?? root.name,
        kind: metadata?.kind ?? (root.type === 'SECTION' || root.type === 'PAGE' || /^(prj|project)_/i.test(root.name) ? 'project' : 'page'),
        profile,
      },
      canRecognize: this.canRecognize,
      hint: '',
    };
  }
}
