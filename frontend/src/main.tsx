import { Popup } from './Popup';
import React, {useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {Home,Compass,ShoppingBasket,Bell,Search,Heart,History,ChevronRight,ArrowRight,ArrowUp,ArrowLeft,X,Leaf,Camera,LogOut,Check,Upload,MessageCircle,Info,RefreshCw,ClipboardList} from 'lucide-react';
import {demoProducts,categories,categoryImages,images,Product} from './data';
import {availability,validateImages,canApprove} from './domain.mjs';
import {config,isDemo as initialDemo,getCatalog,request,allPages} from './api';
import {Connection} from './Connection';
import {LiveScan} from './LiveScan';
import {CategoryManager} from './CategoryManager';
import {LocationManager} from './LocationManager';
import {displayStockCount,stockUnits} from './units';
import {InventoryUpdates,useInventoryUpdates} from './InventoryUpdates';
import {formatActivityTime} from './activityTime';
const pages=['home','browse','chat','inventory'] as const;
const inventoryTabsById = {
  scan: 'Scan',
  recent: 'Recent scans',
  stock: 'Current inventory',
  categories: 'Categories',
  locations: 'Locations',
} as const;
const inventorySections = Object.keys(inventoryTabsById) as (keyof typeof inventoryTabsById)[];
type Page=(typeof pages)[number];
type InventoryTab=(typeof inventorySections)[number];

function readNavigation<T extends string>(key:string, options:readonly T[], fallback:T):T {
 try {
  const stored=sessionStorage.getItem(key);
  return options.find(option=>option===stored)??fallback;
 } catch {
  return fallback;
 }
}
type ScanItem = {name:string;quantity:number;reviewed:boolean;excluded:boolean;expirationDate?:string};
const read = (key:string):string[] => {try{const value=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(value)?value.filter((v:unknown)=>typeof v==='string'):[]}catch{return []}};
const save = (key:string,value:string[]) => {try{localStorage.setItem(key,JSON.stringify(value))}catch{}};
const STAFF_SESSION_KEY='cupboard-staff-session';
function readStaffSession():{token:string;apiBaseUrl:string}|null {
 try {
  const value=JSON.parse(sessionStorage.getItem(STAFF_SESSION_KEY)??'null');
  return typeof value?.token==='string'&&value.token.trim()&&
   typeof value.apiBaseUrl==='string'&&value.apiBaseUrl.trim()?value:null;
 } catch {
  return null;
 }
}
function clearStaffSession(){
 try{sessionStorage.removeItem(STAFF_SESSION_KEY)}catch{}
}
const restoredSession=readStaffSession();
if(restoredSession)config.apiBaseUrl=restoredSession.apiBaseUrl;
const PROFILE_PHOTO_KEY='cupboard-profile-photo';
const PROFILE_NAME_KEY='cupboard-profile-name';
const PRODUCT_IMAGES_KEY='cupboard-product-images';
type ProductEditDraft={name:string;category:string;quantity:string;unit:string;serving:string;calories:string;protein:string;carbs:string;fat:string;sodium:string};
function readProductImages():Record<string,string>{try{const value=JSON.parse(localStorage.getItem(PRODUCT_IMAGES_KEY)||'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{}}catch{return {}}}
function productEditDraft(product:Product,isDemo:boolean):ProductEditDraft{return {name:product.name,category:isDemo?product.category:String(product.categoryId??''),quantity:String(product.quantity),unit:product.unit||'each',serving:['Not recorded','Serving size not recorded'].includes(product.serving)?'':product.serving,calories:product.nutrition?.calories==null?'':String(product.nutrition.calories),protein:product.nutrition?.protein==null?'':String(product.nutrition.protein),carbs:product.nutrition?.carbs==null?'':String(product.nutrition.carbs),fat:product.nutrition?.fat==null?'':String(product.nutrition.fat),sodium:product.nutrition?.sodium==null?'':String(product.nutrition.sodium)}}
function resizeProfilePhoto(file:File):Promise<string>{return new Promise((resolve,reject)=>{const url=URL.createObjectURL(file);const image=new Image();image.onload=()=>{try{if(image.naturalWidth>10000||image.naturalHeight>10000)throw new Error('Photo dimensions are too large.');const scale=Math.min(1,512/Math.max(image.naturalWidth,image.naturalHeight));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));const context=canvas.getContext('2d');if(!context)throw new Error('Image processing is unavailable.');context.drawImage(image,0,0,canvas.width,canvas.height);resolve(canvas.toDataURL('image/jpeg',0.82))}catch(error){reject(error)}finally{URL.revokeObjectURL(url)}};image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('This photo could not be opened.'))};image.src=url})}
const nav = [
 {id:'home',label:'Home',icon:Home},
 {id:'browse',label:'Explore',icon:Compass},
 {id:'chat',label:'FoodGenie',icon:MessageCircle},
 {id:'inventory',label:'Inventory',icon:ClipboardList},
] as const;
const imageFallback=(e:React.SyntheticEvent<HTMLImageElement>)=>{e.currentTarget.onerror=null;e.currentTarget.src='/food-placeholder.svg'};
function App(){
 const [isDemo,setIsDemo]=useState(initialDemo&&!restoredSession);
 const inventoryUpdates=useInventoryUpdates(isDemo?'demo':config.apiBaseUrl);
 const updatesDialog=useRef<HTMLDialogElement>(null);
 const profileDialog=useRef<HTMLDialogElement>(null);
 const hasUnreadUpdates=inventoryUpdates.updates.some(update=>update.unread);
 const catalogRevision=useRef(0);
 const foregroundRefreshes=useRef(0);
 const refreshCatalog=async()=>{
  const revision=++catalogRevision.current;
  foregroundRefreshes.current++;
  setLoading(true);
  setError('');
  try{
   const rows=await getCatalog(token);
   if(revision!==catalogRevision.current)return;
   setProducts(rows);
   inventoryUpdates.observe(rows);
   setDetail(current=>current?rows.find(product=>product.id===current.id)??current:null);
  }catch(error){
   if(revision===catalogRevision.current)setError((error as Error).message);
   throw error;
  }finally{
   foregroundRefreshes.current--;
   if(revision===catalogRevision.current)setLoading(false);
  }
 };
 const handleScanApproved=()=>{
  inventoryTabContent.current?.scrollTo(0,0);
  setInventoryTab('scan');
  setToast('Scan approved. Ready for the next scan.');
  return refreshCatalog();
 };
 const connected=(nextToken:string,rows:Product[])=>{
  try {
   sessionStorage.setItem(STAFF_SESSION_KEY,JSON.stringify({token:nextToken,apiBaseUrl:config.apiBaseUrl}));
  } catch {}
  inventoryUpdates.observe(rows,config.apiBaseUrl);
  setToken(nextToken);setProducts(rows);setIsDemo(false);setEntered(true);setPage('home');setError('');setMessages([{role:'assistant',text:'The backend is connected for inventory and scanning. This repository does not include a chat service.'}])};
 const [entered,setEntered]=useState(isDemo||!!restoredSession); const [page,setPage]=useState<Page>(()=>readNavigation('cupboard-page',pages,'home'));
 const [inventoryTab,setInventoryTab]=useState<InventoryTab>(()=>readNavigation('cupboard-inventory-tab',inventorySections,'scan')); const [products,setProducts]=useState<Product[]>(isDemo?demoProducts:[]); const [loading,setLoading]=useState(false); const [error,setError]=useState(''); const [token,setToken]=useState(restoredSession?.token??'');
 const [staffTokenInput,setStaffTokenInput]=useState('');
 const [profilePhoto,setProfilePhoto]=useState(()=>{try{return localStorage.getItem(PROFILE_PHOTO_KEY)||''}catch{return ''}}); const [profilePhotoError,setProfilePhotoError]=useState(''); const profilePhotoInput=useRef<HTMLInputElement>(null); const [profileName,setProfileName]=useState(()=>{try{return localStorage.getItem(PROFILE_NAME_KEY)||''}catch{return ''}});
 const [confirmProductDelete,setConfirmProductDelete]=useState(false);
 const [productCategories,setProductCategories]=useState<{id:number;name:string}[]|null>(null);
 const [productCategoriesFailed,setProductCategoriesFailed]=useState(false);
 const [categoryRevision,setCategoryRevision]=useState(0);
 const exploreResults=useRef<HTMLDivElement>(null);
 const [query,setQuery]=useState(''); const [inventoryQuery,setInventoryQuery]=useState(''); const [selection,setSelection]=useState<{category:string}|'favorites'|'history'|null>(null);
 const category=typeof selection==='object'?selection?.category:undefined;
 const filter=typeof selection==='string'?selection:'all'; const [favorites,setFavorites]=useState<string[]>(()=>read('cupboard-favorites')); const [history,setHistory]=useState<string[]>(()=>read('cupboard-history')); const [detail,setDetail]=useState<Product|null>(null); const [editingInventory,setEditingInventory]=useState(false); const [editDraft,setEditDraft]=useState<ProductEditDraft|null>(null); const [editImage,setEditImage]=useState(''); const [editError,setEditError]=useState(''); const [savingEdit,setSavingEdit]=useState(false); const [imageOverrides,setImageOverrides]=useState<Record<string,string>>(readProductImages); const productImageInput=useRef<HTMLInputElement>(null); const editDialog=useRef<HTMLDialogElement>(null); const dialog=useRef<HTMLDialogElement>(null); const [toast,setToast]=useState('');
 const [messages,setMessages]=useState<{role:string;text:string}[]>([{role:'assistant',text:isDemo?'Hi, I’m FoodGenie. 👋\nI can help you explore the sample cupboard and find a little meal inspiration. What sounds good?':'The chat interface is ready. A chatbot API is not documented in the current backend.'}]); const [draft,setDraft]=useState(''); const chatMessages=useRef<HTMLDivElement>(null); const inventoryTabs=useRef<HTMLDivElement>(null);
 const inventoryTabContent=useRef<HTMLDivElement>(null);
 const [files,setFiles]=useState<File[]>([]); const [area,setArea]=useState(''); const [scanError,setScanError]=useState(''); const [scan,setScan]=useState<ScanItem[]|null>(null); const [approved,setApproved]=useState(false);
 useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),3500);return()=>clearTimeout(timer)},[toast]);
 useEffect(()=>{save('cupboard-favorites',favorites)},[favorites]); useEffect(()=>{save('cupboard-history',history)},[history]);
 useEffect(()=>{if(detail&&!editingInventory)dialog.current?.showModal();else dialog.current?.close()},[detail,editingInventory]);
 useEffect(()=>{
  const editor=editDialog.current;
  if(!editor)return;
  if(detail&&editingInventory){
   if(!editor.open){
    editor.showModal();
    editor.querySelector<HTMLButtonElement>('button.close')?.focus({preventScroll:true});
   }
  }else editor.close();
 },[detail,editingInventory]);
 useEffect(()=>{
  if(page==='browse'&&exploreResults.current)exploreResults.current.scrollTop=0;
 },[page,selection,query]);
 useEffect(()=>{
  const list=chatMessages.current;
  if(list)list.scrollTop=list.scrollHeight;
 },[messages,page]);
 useEffect(()=>{
  try {
   sessionStorage.setItem('cupboard-page',page);
   sessionStorage.setItem('cupboard-inventory-tab',inventoryTab);
  } catch {}
  inventoryTabContent.current?.scrollTo(0,0);
 },[page,inventoryTab]);
 useEffect(()=>{
  const tabs=inventoryTabs.current;
  if(!tabs)return;
  const scrollTabs=(event:WheelEvent)=>{
   if(event.ctrlKey||!event.deltaY||event.deltaX)return;
   const maxLeft=tabs.scrollWidth-tabs.clientWidth;
   const nextLeft=Math.max(0,Math.min(maxLeft,tabs.scrollLeft+event.deltaY));
   if(nextLeft===tabs.scrollLeft)return;
   event.preventDefault();
   tabs.scrollLeft=nextLeft;
  };
  tabs.addEventListener('wheel',scrollTabs,{passive:false});
  return ()=>tabs.removeEventListener('wheel',scrollTabs);
 },[page]);
 useEffect(()=>{
  if(isDemo&&entered)inventoryUpdates.observe(products);
 },[isDemo,entered,products]);
 useEffect(()=>{
  if(isDemo||!entered)return;
  const controller=new AbortController();
  let inFlight=false;
  async function pollInventory(initial=false){
   if(controller.signal.aborted||inFlight||foregroundRefreshes.current>0)return;
   if(!initial&&document.visibilityState==='hidden')return;
   inFlight=true;
   const revision=++catalogRevision.current;
   if(initial){setLoading(true);setError('')}
   try{
    const rows=await getCatalog(token,controller.signal);
    if(controller.signal.aborted||revision!==catalogRevision.current)return;
    setProducts(rows);
    inventoryUpdates.observe(rows);
    setError('');
   }catch(error){
    if(controller.signal.aborted||revision!==catalogRevision.current)return;
    const failure=error as Error&{status?:number};
    if(failure.status===401||failure.status===403){
     clearStaffSession();
     setToken('');
     setProducts([]);
     setEntered(false);
     setError(failure.message);
    }else if(initial)setError(failure.message);
   }finally{
    inFlight=false;
    if(initial&&!controller.signal.aborted&&revision===catalogRevision.current)setLoading(false);
   }
  }
  void pollInventory(true);
  const refreshVisibleInventory=()=>{void pollInventory()};
  const interval=window.setInterval(refreshVisibleInventory,15000);
  document.addEventListener('visibilitychange',refreshVisibleInventory);
  return ()=>{
   controller.abort();
   catalogRevision.current++;
   window.clearInterval(interval);
   document.removeEventListener('visibilitychange',refreshVisibleInventory);
  };
 },[entered,token,isDemo]);

 async function enterCupboard(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(isDemo){setEntered(true);return}
  const staffToken=staffTokenInput.trim();
  if(!staffToken||loading)return;
  setLoading(true);
  setError('');
  try{
   connected(staffToken,await getCatalog(staffToken));
   setStaffTokenInput('');
  }catch(error){
   setError((error as Error).message);
  }finally{
   setLoading(false);
  }
 }
 const status=(p:Product)=>availability(p,Date.now(),config.staleAfterHours);
 const productImage=(p:Product)=>imageOverrides[p.id]||p.image;
 useEffect(()=>{
  if(!editingInventory||isDemo)return;
  const controller=new AbortController();
  allPages('/categories',token,controller.signal)
   .then(rows=>{if(!controller.signal.aborted)setProductCategories(rows)})
   .catch(()=>{if(!controller.signal.aborted)setProductCategoriesFailed(true)});
  return ()=>controller.abort();
 },[editingInventory,isDemo,token]);
 const productCategoryOptions=isDemo
  ? categories.map(name=>({value:name,label:name}))
  : (productCategories??[]).map(row=>({value:String(row.id),label:row.name}));
 const editInventoryProduct=(p:Product)=>{setDetail(p);setEditingInventory(true);setEditDraft(productEditDraft(p,isDemo));setConfirmProductDelete(false);setProductCategories(null);setProductCategoriesFailed(false);setEditImage(productImage(p));setEditError('')};
 const updateProductImage=(file?:File)=>{if(!file)return;if(!['image/jpeg','image/png','image/webp','image/heic','image/heif'].includes(file.type)){setEditError('Choose a JPEG, PNG, WebP, or HEIC image.');return}if(file.size>8*1024*1024){setEditError('Choose an image smaller than 8 MiB.');return}resizeProfilePhoto(file).then(setEditImage).catch(e=>setEditError((e as Error).message))};
 const originalDraft=detail&&editDraft?productEditDraft(detail,isDemo):null;
 const nutritionKeys=['calories','protein','carbs','fat','sodium'] as const;
 const readNutritionValue=(value:string)=>value.trim()===''?null:Number(value);
 const nameChanged=!!(editDraft&&originalDraft&&editDraft.name.trim()!==originalDraft.name.trim());
 const categoryChanged=!!(editDraft&&originalDraft&&editDraft.category!==originalDraft.category);
 const nutritionChanged=!!(editDraft&&originalDraft&&(
  editDraft.serving.trim()!==originalDraft.serving.trim()||
  nutritionKeys.some(key=>readNutritionValue(editDraft[key])!==readNutritionValue(originalDraft[key]))
 ));
 const imageChanged=!!(detail&&(editImage||detail.image)!==productImage(detail));
 const quantity=editDraft?.quantity.trim()?Number(editDraft.quantity):NaN;
 const quantityValid=Number.isInteger(quantity)&&quantity>=0&&quantity<=2147483647;
 const quantityChanged=!!detail&&quantityValid&&quantity!==detail.quantity;
 const unitChanged=!!(editDraft&&originalDraft&&editDraft.unit!==originalDraft.unit);
 const canSaveProduct=!confirmProductDelete&&!!editDraft?.name.trim()&&quantityValid&&
  (nameChanged||categoryChanged||nutritionChanged||quantityChanged||unitChanged||imageChanged);

 const saveInventoryProduct=async(event:React.FormEvent)=>{
  event.preventDefault();
  if(!detail||!editDraft||!canSaveProduct||savingEdit)return;
  const values=nutritionKeys.map(key=>readNutritionValue(editDraft[key]));
  if(values.some(value=>value!==null&&(!Number.isFinite(value)||value<0||value>1000000))){
   setEditError('Nutrition values must be between 0 and 1,000,000.');
   return;
  }
  const [calories,protein,carbs,fat,sodium]=values;
  const serving=editDraft.serving.trim();
  const nutritionValues={
   ...(serving?{servingSize:serving}:{}),
   ...(calories!==null?{calories}:{}),
   ...(fat!==null?{totalFatGrams:fat}:{}),
   ...(sodium!==null?{sodiumMilligrams:sodium}:{}),
   ...(carbs!==null?{totalCarbohydrateGrams:carbs}:{}),
   ...(protein!==null?{proteinGrams:protein}:{}),
  };
  const nutrition=Object.keys(nutritionValues).length?nutritionValues:null;
  setSavingEdit(true);
  setEditError('');
  try{
   if(isDemo){
    const updated={
     ...detail,
     name:editDraft.name.trim(),
     category:editDraft.category,
     quantity,
     unit:editDraft.unit,
     ...(nutritionChanged?{
      serving:serving||'Not recorded',
      nutrition:nutrition?{calories,protein,carbs,fat,sodium}:null,
     }:{}),
    };
    setProducts(rows=>rows.map(row=>row.id===detail.id?updated:row));
   }else if(nameChanged||categoryChanged||nutritionChanged||quantityChanged||unitChanged){
    await request(`/products/${encodeURIComponent(detail.id)}`,token,undefined,{
     method:'PATCH',
     body:{
      ...(nameChanged?{name:editDraft.name.trim()}:{}),
      ...(categoryChanged?{categoryId:Number(editDraft.category)}:{}),
      ...(nutritionChanged?{nutrition}:{}),
      ...(quantityChanged||unitChanged?{stock:{
       quantity,
       expectedQuantity:detail.quantity,
       expectedUnit:detail.unit||'each',
       ...(unitChanged?{unit:editDraft.unit}:{}),
      }}:{}),
     },
    });
    await refreshCatalog();
   }
   if(imageChanged){
    const next={...imageOverrides};
    if(editImage)next[detail.id]=editImage;
    else delete next[detail.id];
    localStorage.setItem(PRODUCT_IMAGES_KEY,JSON.stringify(next));
    setImageOverrides(next);
   }
   setDetail(null);
   setEditingInventory(false);
   setToast(isDemo?'Demo product updated.':'Product updated.');
  }catch(error){
   setEditError((error as Error).message);
  }finally{
   setSavingEdit(false);
  }
 };
 const deleteInventoryProduct=async()=>{
  if(!detail||!confirmProductDelete||savingEdit)return;
  setSavingEdit(true);
  setEditError('');
  try{
   if(!isDemo)await request(`/products/${encodeURIComponent(detail.id)}`,token,undefined,{method:'DELETE'});
   setProducts(rows=>rows.filter(product=>product.id!==detail.id));
   setDetail(null);
   setEditingInventory(false);
   setConfirmProductDelete(false);
   setToast('Product removed from inventory.');
   if(!isDemo)void refreshCatalog().catch(()=>{});
  }catch(error){
   setEditError((error as Error).message);
  }finally{
   setSavingEdit(false);
  }
 };
 const go=(p:Page)=>{setPage(p);setSelection(null);setQuery('');window.scrollTo(0,0)};
 const open=(p:Product)=>{setDetail(p);setHistory(h=>[p.id,...h.filter(id=>id!==p.id)].slice(0,30))};
 const favorite=(id:string)=>setFavorites(v=>v.includes(id)?v.filter(x=>x!==id):[...v,id]);
 const uploadProfilePhoto=async(e:React.ChangeEvent<HTMLInputElement>)=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(!file)return;if(!['image/jpeg','image/png','image/webp','image/heic','image/heif'].includes(file.type)){setProfilePhotoError('Choose a JPEG, PNG, WebP, or HEIC photo.');return}if(file.size>8*1024*1024){setProfilePhotoError('Choose a photo smaller than 8 MiB.');return}try{const data=await resizeProfilePhoto(file);localStorage.setItem(PROFILE_PHOTO_KEY,data);setProfilePhoto(data);setProfilePhotoError('')}catch{setProfilePhotoError('The photo could not be resized or saved on this device.')}};
 const removeProfilePhoto=()=>{try{localStorage.removeItem(PROFILE_PHOTO_KEY);setProfilePhoto('');setProfilePhotoError('')}catch{setProfilePhotoError('The saved photo could not be removed.')}};
 const shownCategories=isDemo?categories:[...new Set(products.map(p=>p.category))];
 const nutrient=(n:number|null,unit='')=>n===null?'—':`${n}${unit}`;
 const homeDefault=page==='home'&&!query&&filter==='all'&&category===undefined;
 const displayedProducts = React.useMemo(() => {
  if (page !== 'home' && page !== 'browse') return [];
  if (homeDefault) {
   return products.filter(product => Number.isFinite(Date.parse(product.updatedAt ?? '')))
    .sort((a,b) => Date.parse(b.updatedAt!) - Date.parse(a.updatedAt!)).slice(0,6);
  }
  const search = query.toLowerCase();
  const selectedIds = filter === 'all' ? null : new Set(filter === 'favorites' ? favorites : history);
  return products.filter(product => product.name.toLowerCase().includes(search)
   && (category === undefined || product.category === category)
   && (!selectedIds || selectedIds.has(product.id)));
 }, [page, homeDefault, products, query, filter, favorites, history, category]);

 const inventoryProducts = React.useMemo(() => {
  if (page !== 'inventory' || inventoryTab !== 'stock') return [];
  const search = inventoryQuery.trim().toLowerCase();
  return products.filter(product => `${product.name} ${product.category}`.toLowerCase().includes(search))
   .sort((a, b) => {
    const dateOrder = (Date.parse(b.createdAt ?? '') || 0) - (Date.parse(a.createdAt ?? '') || 0);
    return dateOrder || (Number(b.id) - Number(a.id) || 0);
   });
 }, [page, inventoryTab, inventoryQuery, products]);
 const chat=(text:string)=>{if(!text.trim())return;setDraft('');const current=products.filter(p=>status(p).current);let answer='';if(!isDemo) answer='The current backend does not document a chatbot endpoint. Connect a chat service before using live meal suggestions.';else if(/protein|calorie|macro|meal|breakfast|lunch|eat/i.test(text))answer='Sample meal idea: oats with sliced apple. Both are available in this demo.\n\nUsing the illustrative values: ½ cup oats + 1 medium apple = 245 calories and 5.5 g protein. This may not meet your goal.\n\nThis is a fixed demo example, not a personalized AI calculation. Live suggestions must use verified backend nutrition.';else answer=`In the sample cupboard, you can find: ${current.map(p=>p.name.toLowerCase()).join(', ')}.\n\nThese are demo items. Live shelf availability will appear after the backend is connected.`;setMessages(v=>[...v,{role:'user',text:text.trim()},{role:'assistant',text:answer}])};
 const card=(p:Product)=><article className="card" key={p.id}><button className="card-open" onClick={()=>open(p)}><img onError={imageFallback} src={productImage(p)} alt={p.name} loading="lazy"/><div className="card-content"><span className="subtle">Student Cupboard · {p.category}</span><h3>{p.name}</h3>{!isDemo&&<p className="subtle stock-count">{displayStockCount(p.quantity,p.unit)} in inventory</p>}<div className="card-bottom"><span>Free</span><span className={`status ${status(p).current?'':'unknown'}`}>{status(p).label}</span></div></div></button><button className={`favorite ${favorites.includes(p.id)?'saved':''}`} aria-label={`${favorites.includes(p.id)?'Remove':'Save'} ${p.name} ${favorites.includes(p.id)?'from':'to'} favorites`} aria-pressed={favorites.includes(p.id)} onClick={()=>favorite(p.id)}><Heart/></button></article>;
 const brand=<div className="brand"><span className="brand-mark"><ShoppingBasket/></span><span>student cupboard<small>FRESNO STATE</small></span></div>;
 if(!entered)return <div className="auth"><div className="auth-art"><img onError={imageFallback} src={images.hero} alt="Fresh produce at a food market"/><div><span className="eyebrow" style={{color:'#e8eedf'}}>A LITTLE SUPPORT. A LOT OF POSSIBILITY.</span><h2>Good food.<br/>One less thing<br/>to worry about.</h2><p>Your campus cupboard, a little closer.</p></div></div><main className="auth-main"><div className="auth-inner">{brand}<h1>Welcome to your cupboard</h1><p>Find pantry favorites and a little inspiration for your next meal.</p><form onSubmit={enterCupboard}>{!isDemo&&<label className="field">Staff access token<input type="password" autoComplete="off" value={staffTokenInput} onChange={e=>setStaffTokenInput(e.target.value)} disabled={loading} required placeholder="Enter your staff access token"/></label>}{error&&<p className="error" role="alert">{error}</p>}<button className="primary" disabled={loading}>{isDemo?'Explore the demo':loading?'Signing in…':'Continue with staff access'}<ArrowRight size={16}/></button></form><details className="auth-connection">
  <summary>{isDemo?'Connect to staff inventory':'Use a different backend'}</summary>
  <Connection onConnect={connected}/>
 </details><div className="divider">student access</div><button className="secondary" disabled>Campus sign-in · coming soon</button><p className="auth-note">{isDemo?'You’re viewing a demo. No account is created and no personal information is collected.':'Student sign-in and Google / Apple authentication are not available in the documented backend. Staff access is remembered in this browser tab.'}</p></div></main></div>;
 return <><div className={page==='chat'?'shell shell-chat':page==='inventory'?'shell shell-inventory':'shell'}><aside className="sidebar">{brand}<nav className="nav" aria-label="Main navigation">{nav.map(n=><button key={n.id} className={page===n.id?'active':''} onClick={()=>go(n.id)}><n.icon/>{n.label}</button>)}</nav><div className="sidebar-foot"><Leaf size={20}/><strong>A little food. A lot of care.</strong>For our Fresno State community.</div></aside><main className={page==='browse'?'workspace workspace-explore':'workspace'}><header className="topbar"><div><span className="eyebrow">THE AMENDOLA FAMILY STUDENT CUPBOARD</span><h1>{({home:'Good food starts here.',browse:'Find your next favorite.',chat:'Meet your meal companion.',inventory:'Inventory and shelf scans.'})[page]}</h1></div><div className="top-actions">{isDemo&&<span className="demo-tag">Demo mode</span>}<button type="button" className="icon-button updates-bell" aria-label={hasUnreadUpdates?'View unread updates':'View updates'} aria-haspopup="dialog" aria-controls="inventory-updates-dialog" onClick={()=>{
  const popup=updatesDialog.current;
  if(popup&&!popup.open)popup.showModal();
 }}>
  <Bell/>
  {hasUnreadUpdates&&<span className="updates-badge" aria-hidden="true"/>}
 </button><button className="avatar" aria-label="Open profile" aria-haspopup="dialog" aria-controls="profile-dialog" onClick={()=>profileDialog.current?.showModal()}>{profilePhoto?<img src={profilePhoto} alt=""/>:'SC'}</button></div></header>
 {(page==='home'||page==='browse')&&<><label className="search"><Search/><input aria-label="Search pantry items" placeholder="Search the cupboard" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button aria-label="Clear search" onClick={()=>setQuery('')}><X size={17}/></button>}</label><div className="toolbar"><span className="subtle">A pantry for every Bulldog.</span></div>
 {homeDefault&&<section className="hero"><div className="hero-copy"><span className="eyebrow">YOUR CAMPUS. YOUR CUPBOARD.</span><h2>A full plate.<br/>A fresh start.</h2><p>Find everyday essentials and fresh inspiration. Here for you, always free.</p><button className="text-link" onClick={()=>go('browse')}>Explore the cupboard<span className="hero-cta-arrow" aria-hidden="true"><ArrowRight/></span></button></div><img onError={imageFallback} src={images.hero} alt="A colorful selection of fresh market produce"/></section>}
 {page==='browse'&&<><div className="section-heading"><h2>Browse by category</h2><button onClick={()=>setSelection(null)}>View all<ChevronRight/></button></div><div className="categories"><button className={`category category-action ${filter==='favorites'?'selected':''}`} aria-pressed={filter==='favorites'} onClick={()=>setSelection(selection==='favorites'?null:'favorites')}><span className="category-action-icon"><Heart/></span>Favorites</button><button className={`category category-action ${filter==='history'?'selected':''}`} aria-pressed={filter==='history'} onClick={()=>setSelection(selection==='history'?null:'history')}><span className="category-action-icon"><History/></span>Recents</button>{shownCategories.map(c=><button className={`category ${category===c?'selected':''}`} key={c} aria-pressed={category===c} onClick={()=>{setSelection(category===c?null:{category:c});setQuery('')}}>{categoryImages[c]?<img onError={imageFallback} src={categoryImages[c]} alt=""/>:<span className="category-action-icon"><ShoppingBasket/></span>}{c}</button>)}</div></>}
 <div className="section-heading"><h2>{filter==='favorites'?'Your favorites':filter==='history'?'Recents':query?'Search results':category!==undefined?category:page==='home'?'Recently updated':'All pantry items'}</h2>{page==='browse'&&<span className="subtle">{displayedProducts.length} items{isDemo?' · sample inventory':''}</span>}{!isDemo&&<button className="text-link" disabled={loading} onClick={()=>refreshCatalog().catch(()=>{})}><RefreshCw size={15}/>Refresh inventory</button>}</div>{loading?<div className="empty" role="status">Loading the cupboard…</div>:error?<div className="error" role="alert">{error}</div>:displayedProducts.length?<div
   ref={page==='browse'?exploreResults:undefined}
   className={page==='browse'?'cards inventory-scroll explore-grid':'cards home-grid'}
   role={page==='browse'?'region':undefined}
   aria-label={page==='browse'?(category?`${category} products`:'Explore results'):undefined}
   tabIndex={page==='browse'?0:undefined}
  >{displayedProducts.map(card)}</div>:<div className="empty"><ShoppingBasket/><p>{filter==='favorites'?'Your favorites will feel right at home here. Tap the heart on an item to save it.':filter==='history'?'Open an item to start your browsing history.':homeDefault?'No inventory updates are available yet.':'No items found. Try a different search or category.'}</p><button className="text-link" style={{margin:'auto'}} onClick={()=>{setQuery('');setSelection(null)}}>Browse all items<ArrowRight/></button></div>}
 <p className="subtle" style={{lineHeight:1.7,marginTop:18}}>{isDemo?'Preview only. Inventory and nutrition shown here are illustrative.':'Availability reflects the last recorded update and can change before your visit.'}</p></>}
 {page==='chat'&&<section className="chat-layout"><div className="chat-header"><span className="brand-mark"><Leaf/></span><div><strong>FoodGenie</strong><small>{isDemo?'Your cupboard companion · demo conversation':'Chat integration pending'}</small></div><button className="chip" onClick={()=>{setMessages(messages.slice(0,1));setToast('Conversation cleared')}}>New chat</button></div><div className="chat-messages" ref={chatMessages} role="log" aria-live="polite"><p className="chat-date">{isDemo?'SAMPLE CONVERSATION · NO AI SERVICE CONNECTED':'STUDENT CUPBOARD'}</p>{messages.map((m,i)=><div className={`bubble ${m.role}`} key={i}>{m.text}</div>)}</div><div className="suggestions">{['What’s available?','A quick breakfast idea','Can I get 50 g of protein?'].map(s=><button key={s} onClick={()=>chat(s)}>{s}</button>)}</div><form className="composer" onSubmit={e=>{e.preventDefault();chat(draft)}}><input aria-label="Message FoodGenie" placeholder="Ask about food or a meal idea…" value={draft} onChange={e=>setDraft(e.target.value)} maxLength={2000}/><button aria-label="Send message" disabled={!draft.trim()}><ArrowUp size={19}/></button></form></section>}

 {page==='inventory'&&<div className="inventory-tabs" ref={inventoryTabs} role="group" aria-label="Inventory sections">
   {inventorySections.map(tab => <button key={tab} type="button"
     className={`inventory-tab ${inventoryTab===tab?'active':''}`}
     aria-pressed={inventoryTab===tab} onClick={()=>setInventoryTab(tab)}>
     {inventoryTabsById[tab]}
   </button>)}
 </div>}
 <div ref={inventoryTabContent} className="inventory-tab-content" data-tab={inventoryTab} hidden={page!=='inventory'} role="region" aria-label="Inventory tab content" tabIndex={0}>
 {page==='inventory'&&inventoryTab==='stock'&&<section className="panel inventory-overview"><div className="inventory-heading"><div><h2>Current inventory</h2><p>{isDemo?'Sample quantities for preview only.':'Live stock totals from the backend.'}</p></div>{!isDemo&&<button className="secondary" disabled={loading} onClick={()=>refreshCatalog().catch(()=>{})}><RefreshCw size={16}/>Refresh</button>}</div><label className="search inventory-search"><Search/><input aria-label="Search current inventory" placeholder="Search by product or category" value={inventoryQuery} onChange={e=>setInventoryQuery(e.target.value)}/>{inventoryQuery&&<button aria-label="Clear inventory search" onClick={()=>setInventoryQuery('')}><X size={17}/></button>}</label>{error&&!isDemo&&<p className="error" role="alert">{error}</p>}{loading?<p role="status">Refreshing inventory…</p>:inventoryProducts.length?<div className="inventory-list inventory-scroll" role="region" aria-label="Inventory products" tabIndex={0}>{inventoryProducts.map(product=><button type="button" className="inventory-row" key={product.id} onClick={()=>editInventoryProduct(product)} aria-label={`Edit ${product.name}`}><div className="inventory-product"><img src={productImage(product)} alt="" onError={imageFallback}/><span><strong>{product.name}</strong><small>{product.category}</small></span></div><span>{displayStockCount(product.quantity,product.unit)}</span></button>)}</div>:<p className="subtle">No inventory items match that search.</p>}</section>}
 {page==='inventory'&&inventoryTab==='locations'&&(isDemo
   ? <section className="panel inventory-overview"><h2>Locations</h2><p>Connect a staff account to view and move stock by location.</p></section>
   : <LocationManager key={token} token={token} onMoved={()=>{void refreshCatalog().catch(()=>{});}}/>)}
 {page==='inventory'&&inventoryTab==='categories'&&(isDemo
   ? <section className="panel"><h2>Categories</h2><p>Connect a staff account to manage inventory categories.</p></section>
   : <CategoryManager token={token} onChanged={()=>{
       setCategoryRevision(revision=>revision+1);
       void refreshCatalog().catch(()=>{});
     }}/>)}
 {!isDemo&&<div className="live-scan-tab" hidden={page!=='inventory'||(inventoryTab!=='scan'&&inventoryTab!=='recent')}><LiveScan key={`${config.apiBaseUrl}:${token}`} token={token} products={products} onApproved={handleScanApproved} categoryRevision={categoryRevision} visible={page==='inventory'&&(inventoryTab==='scan'||inventoryTab==='recent')} tab={inventoryTab==='recent'?'recent':'scan'}/></div>}
 {page==='inventory'&&isDemo&&inventoryTab==='scan'&&<div className="panel inventory-scan-panel"><Camera/><h2>Update a shelf, one photo at a time.</h2><p>Upload photos of one storage area, review the detected items, and approve the results. Inventory changes only after staff approval.</p><div className="notice"><Info/><p>Demo workflow: photos stay in this browser. Sample detections are not AI analysis and never change real inventory.</p></div><label className="field">Storage area<input placeholder="e.g. pantry-shelf-a" value={area} onChange={e=>{setArea(e.target.value);setScan(null);setApproved(false)}} disabled={!!scan}/></label><div className="upload"><Upload/><label className="field">Choose 1–5 shelf photos<input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={!!scan} onChange={e=>{const next=Array.from(e.target.files||[]);setScanError(validateImages(next));setFiles(next);setScan(null);setApproved(false)}}/></label><p>JPEG, PNG, or WebP · 8 MiB per photo<br/>24 MiB total</p>{files.map((f,i)=><p key={i}>{f.name} · {(f.size/1024/1024).toFixed(1)} MiB</p>)}</div>{scanError&&<p className="error" role="alert">{scanError}</p>}{!scan&&<button className="primary" style={{marginTop:20}} disabled={!isDemo||!area.trim()||!!validateImages(files)} onClick={()=>{setScan([{name:'Fresh apples',quantity:8,reviewed:false,excluded:false},{name:'Whole wheat bread',quantity:3,reviewed:false,excluded:false}]);setApproved(false)}}>Preview sample scan<ArrowRight size={16}/></button>}{scan&&<><h2>{approved?'Demo review completed':'Review every detected item'}</h2><p>{approved?'No inventory was changed. The live backend will reconcile approved counts for this area, including first-scan baseline quantities.':'These are sample detections. Confirm each item to complete the review.'}</p>{scan.map((item,i)=><div className="notice" key={i} style={{alignItems:'flex-start'}}><div style={{flex:1}}><strong>{item.name}</strong><label className="field" style={{margin:'10px 0'}}>Count<input type="number" min="0" step="1" value={item.quantity} disabled={approved||item.excluded} onChange={e=>setScan(scan.map((s,j)=>j===i?{...s,quantity:Number(e.target.value),reviewed:false}:s))}/></label><label className="field" style={{margin:'10px 0'}}>Expiration date (optional)<input type="date" value={item.expirationDate??''} disabled={approved} onChange={e=>setScan(scan.map((s,j)=>j===i?{...s,expirationDate:e.target.value,reviewed:false}:s))}/></label></div><button className="chip" disabled={approved||item.excluded} onClick={()=>setScan(scan.map((s,j)=>j===i?{...s,reviewed:!s.reviewed}:s))}>{item.reviewed?<Check size={15}/>:null}{item.reviewed?'Reviewed':'Confirm'}</button></div>)}<div style={{display:'flex',gap:10,marginTop:20}}><button className="primary" disabled={!canApprove(scan)||approved} onClick={()=>{setApproved(true);setToast('Demo review complete. No inventory changed.')}}>{approved?'Demo completed':'Complete demo review'}</button><button className="secondary" onClick={()=>{setScan(null);setFiles([]);setApproved(false)}}>Start over</button></div></>}</div>}
 {page==='inventory'&&isDemo&&inventoryTab==='recent'&&<section className="panel inventory-overview"><div className="inventory-heading"><div><h2>Recent scans</h2><p>Recent scan history appears here when the live backend is connected.</p></div></div></section>}
 </div>
 </main></div><nav className="bottom-nav" aria-label="Mobile navigation">{nav.map(n=><button key={n.id} className={page===n.id?'active':''} onClick={()=>go(n.id)} aria-current={page===n.id?'page':undefined}><n.icon/>{n.label}</button>)}</nav>
 <Popup id="profile-dialog" className="inventory-dialog" ref={profileDialog} aria-labelledby="profile-title">
 <div className="detail-body profile-panel">
  <div className="inventory-dialog-heading">
   <h2 id="profile-title">Profile</h2>
   <button type="button" className="close" aria-label="Close profile" autoFocus onClick={()=>profileDialog.current?.close()}><X size={18}/></button>
  </div>
  <div className="profile-photo-panel"><div className="avatar profile-photo" role="img" aria-label={profilePhoto?'Profile picture':'Profile initials'}>{profilePhoto?<img src={profilePhoto} alt=""/>:(profileName.trim().slice(0,2).toUpperCase()||'SC')}</div><div className="profile-photo-actions"><input ref={profilePhotoInput} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden onChange={uploadProfilePhoto}/><div className="profile-photo-buttons"><button type="button" className="profile-photo-action" onClick={()=>profilePhotoInput.current?.click()}><Upload size={20}/><span>{profilePhoto?'Change picture':'Add picture'}</span></button><button type="button" className="profile-photo-action" disabled={!profilePhoto} onClick={removeProfilePhoto}><X size={20}/><span>Remove picture</span></button></div>{profilePhotoError&&<p className="error" role="alert">{profilePhotoError}</p>}</div></div>
  <label className="field">Your name<input type="text" autoComplete="name" maxLength={80} value={profileName} placeholder="Enter your name" onChange={e=>{const value=e.target.value;setProfileName(value);try{localStorage.setItem(PROFILE_NAME_KEY,value)}catch{}}}/></label>
  <p className="subtle">Your name and profile picture are saved on this device.</p>
  <div className="profile-actions"><button className="secondary" onClick={()=>{setFavorites([]);setHistory([]);setToast('Saved browsing cleared')}}>Clear saved browsing</button><button className="primary" onClick={()=>{profileDialog.current?.close();clearStaffSession();setToken('');setStaffTokenInput('');setError('');setLoading(false);setEntered(false);setProducts(isDemo?demoProducts:[]);setPage('home');setDetail(null)}}><LogOut size={16}/>{isDemo?'View welcome screen':'Sign out'}</button></div>
 </div>
 </Popup>
 <Popup id="inventory-updates-dialog" className="inventory-dialog updates-dialog" ref={updatesDialog} aria-labelledby="updates-heading">
  <InventoryUpdates
   updates={inventoryUpdates.updates}
   markAllRead={inventoryUpdates.markAllRead}
   onClose={()=>updatesDialog.current?.close()}
   onSelect={productId=>{
    updatesDialog.current?.close();
    const product=products.find(row=>row.id===productId);
    if(product)open(product);
    else setToast('This product is no longer in the inventory.');
   }}
  />
 </Popup>
 <Popup className="inventory-dialog inventory-editor-dialog" ref={editDialog} onCancel={event=>{if(savingEdit){event.preventDefault();return}setDetail(null);setEditingInventory(false)}} onClose={()=>{if(editingInventory){setDetail(null);setEditingInventory(false)}}} aria-labelledby="inventory-edit-title">{detail&&editDraft&&editingInventory&&<form className="detail-body inventory-editor" onSubmit={saveInventoryProduct}><button type="button" className="close" onClick={()=>{setDetail(null);setEditingInventory(false)}} disabled={savingEdit} aria-label="Close product editor"><X size={18}/></button><h2 id="inventory-edit-title">{confirmProductDelete?'Delete product?':'Edit product'}</h2>
  {confirmProductDelete?<>
   <p><strong>{detail.name}</strong> will be removed from active inventory. Past scans and stock history will be kept.</p>
   {editError&&<p className="error" role="alert">{editError}</p>}
   <div className="inventory-editor-actions">
    <button type="button" className="secondary" disabled={savingEdit} onClick={()=>{setConfirmProductDelete(false);setEditError('')}}>Back to product</button>
    <button type="button" className="secondary inventory-delete-button" disabled={savingEdit} onClick={deleteInventoryProduct}>{savingEdit?'Deleting…':'Confirm delete'}</button>
   </div>
  </>:<>
  <div className="inventory-editor-photo"><div className="inventory-image-preview"><img src={editImage||'/food-placeholder.svg'} alt={`Preview of ${editDraft.name||'product'}`}/></div><input ref={productImageInput} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden onChange={e=>{updateProductImage(e.currentTarget.files?.[0]);e.currentTarget.value=''}}/><div className="inventory-image-actions"><button type="button" className="secondary" onClick={()=>productImageInput.current?.click()}><Upload size={16}/>Change image</button><button type="button" className="text-link" onClick={()=>setEditImage('')}>Remove image</button></div></div>
  <div className="inventory-product-fields"><label className="field">Product name<input maxLength={200} required value={editDraft.name} onChange={e=>setEditDraft({...editDraft,name:e.target.value})}/></label>
  <label className="field">Category
   <select value={editDraft.category} disabled={savingEdit||!productCategoryOptions.length} onChange={event=>setEditDraft({...editDraft,category:event.target.value})}>
    {!productCategoryOptions.some(option=>option.value===editDraft.category)&&<option value={editDraft.category} disabled>{detail.category}</option>}
    {productCategoryOptions.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
   </select>
  </label>
  <label className="field">Quantity
   <input type="number" min="0" max="2147483647" step="1" required value={editDraft.quantity} disabled={savingEdit} onChange={event=>setEditDraft({...editDraft,quantity:event.target.value})}/>
  </label>
  <label className="field">Unit
   <select value={editDraft.unit} disabled={savingEdit} onChange={event=>setEditDraft({...editDraft,unit:event.target.value})}>
    {detail.unit&&!stockUnits.some(option=>option.value===detail.unit)&&<option value={detail.unit}>{detail.unit}</option>}
    {stockUnits.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
   </select>
  </label>
  </div>
  {unitChanged&&<p className="subtle">Changing the unit updates the label. Counts, including previously scanned counts, are not converted.</p>}
  {!isDemo&&productCategories===null&&<p className="subtle" role="status">
   {productCategoriesFailed?'Categories could not be loaded. Reopen the editor to try again.':'Loading categories…'}
  </p>}
  <h3>Nutrition information</h3><div className="nutrition-edit-grid"><label className="field">Serving size<input maxLength={100} placeholder="e.g. 1 cup" value={editDraft.serving} onChange={e=>setEditDraft({...editDraft,serving:e.target.value})}/></label>{([['Calories','calories'],['Protein (g)','protein'],['Carbohydrates (g)','carbs'],['Total fat (g)','fat'],['Sodium (mg)','sodium']] as const).map(([label,key])=><label className="field" key={key}>{label}<input type="number" min="0" max="1000000" step="any" value={editDraft[key]} onChange={e=>setEditDraft({...editDraft,[key]:e.target.value})}/></label>)}</div>{editError&&<p className="error" role="alert">{editError}</p>}<p className="subtle">Product images are saved on this device.</p>
  <div className="inventory-editor-actions">
   <button className="primary" type="submit" disabled={savingEdit||!canSaveProduct}>{savingEdit?'Saving…':'Save changes'}</button>
   <button className="secondary inventory-delete-button" type="button" disabled={savingEdit} onClick={()=>{setConfirmProductDelete(true);setEditError('')}}>Delete product</button>
  </div></>}</form>}</Popup><Popup className="product-details-dialog" ref={dialog} onCancel={()=>setDetail(null)}
  onClose={()=>{if(!editingInventory)setDetail(null)}} aria-labelledby="detail-title">
  {detail&&!editingInventory&&<div className="detail-body product-details">
   <button type="button" className="close" onClick={()=>setDetail(null)} aria-label="Close item details"><X size={18}/></button>
   <div className="product-details-heading">
    <img onError={imageFallback} src={productImage(detail)} alt=""/>
    <div>
     <span className="eyebrow">{detail.category}</span>
     <h2 id="detail-title">{detail.name}</h2>
     <span className={`status ${status(detail).current?'':'unknown'}`}>{status(detail).label}</span>
    </div>
   </div>
   <div className="product-details-stock">
    {!isDemo&&<span>Recorded stock: {displayStockCount(detail.quantity,detail.unit)}</span>}
    {detail.updatedAt&&<span>Updated <time dateTime={detail.updatedAt}>{formatActivityTime(new Date(detail.updatedAt))}</time></span>}
   </div>
   {detail.description&&detail.description!=='No description recorded.'&&(detail.description.length>145
    ? <details className="product-description"><summary>Product description</summary><p>{detail.description}</p></details>
    : <p className="product-description">{detail.description}</p>)}
   <div>
    <h3>Nutrition facts</h3>
    {detail.nutrition
     ? <>
      <p className="subtle">{detail.serving==='Serving size not recorded'?detail.serving:`Per ${detail.serving}`}{isDemo?' · sample values':''}</p>
      <div className="nutrition">
       {[
        ['Calories',nutrient(detail.nutrition.calories)],
        ['Protein',nutrient(detail.nutrition.protein,'g')],
        ['Carbs',nutrient(detail.nutrition.carbs,'g')],
        ['Fat',nutrient(detail.nutrition.fat,'g')],
       ].map(([label,value])=><div key={label}><strong>{value}</strong><small>{label}</small></div>)}
      </div>
     </>
     : <p className="subtle">Nutrition information has not been recorded.</p>}
   </div>
   <button type="button" className="primary" onClick={()=>favorite(detail.id)} aria-pressed={favorites.includes(detail.id)}>
    {favorites.includes(detail.id)?'Saved to favorites':'Save to favorites'}
   </button>
   {!isDemo&&<p className="subtle">Check packaging for current nutrition and allergens.</p>}
  </div>}
 </Popup>{toast&&<div role="status" id="toast" style={{display:'block'}}>{toast}</div>}</>;
}
createRoot(document.getElementById('app')!).render(<App/>);
