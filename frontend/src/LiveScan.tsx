import { Popup } from './Popup';
import React,{useEffect,useRef,useState} from 'react';
import {Camera,ChevronRight,ClipboardList,RefreshCw,Search,X} from 'lucide-react';
import {allPages,request,getScan,uploadScan,reviewItem,decideScan,ScanRecord,ReviewItem} from './api';
import {validateImages} from './domain.mjs';
import type {Product} from './data';
import {stockUnits,standardStockUnit} from './units';
import {formatActivityTime} from './activityTime';
function createIdempotencyKey(){
 if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
 if(typeof crypto.getRandomValues!=='function')throw new Error('This browser cannot create a secure upload ID. Open FoodGenie in an up-to-date browser and try again.');
 const bytes=crypto.getRandomValues(new Uint8Array(16));
 bytes[6]=(bytes[6]&0x0f)|0x40;bytes[8]=(bytes[8]&0x3f)|0x80;
 const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
 return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
function useScanReview() {
 const [scan,setScan]=useState<ScanRecord|null>(null);
 const [dirty,setDirty]=useState<string[]>([]);
 const [error,setError]=useState('');
 const [uncertain,setUncertain]=useState(false);
 return {scan,setScan,dirty,setDirty,error,setError,uncertain,setUncertain};
}

export function LiveScan({token,products,onApproved,tab,categoryRevision,visible}:{token:string;products:Product[];onApproved:()=>Promise<void>;tab:'scan'|'recent';categoryRevision:number;visible:boolean}){
 const [files,setFiles]=useState<File[]>([]),[area,setArea]=useState('');
 const captureReview=useScanReview();
 const historyReview=useScanReview();
 const {scan,setScan,dirty,setDirty,error,setError,uncertain,setUncertain}=tab==='scan'?captureReview:historyReview;
 const [recent,setRecent]=useState<ScanRecord[]>([]),[more,setMore]=useState(false),[page,setPage]=useState(1);
 const [historyQuery,setHistoryQuery]=useState('');
 const [openRecentScanId,setOpenRecentScanId]=useState<string|null>(null);
 useEffect(()=>{
  if(!visible||tab!=='recent')setOpenRecentScanId(null);
 },[visible,tab]);
 const [mobileReview,setMobileReview]=useState(()=>window.matchMedia('(max-width:700px)').matches);
 const [reviewIndex,setReviewIndex]=useState(0);
 useEffect(()=>{
  const media=window.matchMedia('(max-width:700px)');
  const update=()=>setMobileReview(media.matches);
  media.addEventListener('change',update);
  return ()=>media.removeEventListener('change',update);
 },[]);
 const recentScanDialog=useRef<HTMLDialogElement>(null);
 const recentScanOpen=visible&&tab==='recent'&&scan!==null&&scan.id===openRecentScanId;
 useEffect(()=>{
  const dialog=recentScanDialog.current;
  if(!dialog)return;
  if(recentScanOpen&&!dialog.open){
   dialog.showModal();
   dialog.querySelector<HTMLButtonElement>('button.close')?.focus({preventScroll:true});
  }else if(!recentScanOpen&&dialog.open)dialog.close();
 },[recentScanOpen]);

 const [searchHistory,setSearchHistory]=useState<ScanRecord[]|null>(null);
 const [historySearchError,setHistorySearchError]=useState('');
 const searchingHistory=historyQuery.trim()!=='';
 const [categories,setCategories]=useState<{id:number;name:string}[]>([]),[busy,setBusy]=useState(false);
 const [cameraOn,setCameraOn]=useState(false),[cameraError,setCameraError]=useState('');
 const key=useRef<string|null>(null),lock=useRef(false),photoInput=useRef<HTMLInputElement|null>(null),video=useRef<HTMLVideoElement|null>(null),canvas=useRef<HTMLCanvasElement|null>(null),stream=useRef<MediaStream|null>(null);
 const history=async(p=1)=>{const r=await request(`/inventory/scans?page=${p}&limit=20`,token);setRecent(r.data);setMore(r.pagination.hasMore);setPage(p)};
 useEffect(()=>{history().catch(e=>historyReview.setError(e.message))},[token]);
 useEffect(()=>{
  if(!searchingHistory)return;
  const controller=new AbortController();
  setSearchHistory(null);
  setHistorySearchError('');
  allPages('/inventory/scans',token,controller.signal)
   .then(rows=>{if(!controller.signal.aborted)setSearchHistory(rows)})
   .catch(e=>{if(!controller.signal.aborted)setHistorySearchError(e.message)});
  return ()=>controller.abort();
 },[token,searchingHistory,recent]);
 useEffect(()=>{
  const controller=new AbortController();
  allPages('/categories',token,controller.signal)
   .then(rows=>{if(!controller.signal.aborted)setCategories(rows)})
   .catch(e=>{if(!controller.signal.aborted){captureReview.setError(e.message);historyReview.setError(e.message)}});
  return ()=>controller.abort();
 },[token,categoryRevision]);
 useEffect(()=>{if(cameraOn&&video.current&&stream.current)video.current.srcObject=stream.current},[cameraOn,visible,tab]);
 useEffect(()=>()=>{stream.current?.getTracks().forEach(track=>track.stop())},[]);
 const stopCamera=()=>{stream.current?.getTracks().forEach(track=>track.stop());stream.current=null;setCameraOn(false)};
 const openCamera=async()=>{setCameraError('');if(!navigator.mediaDevices?.getUserMedia){setCameraError('Live camera preview needs a secure HTTPS page. Use “Take a photo” to open your device camera instead.');return}try{stream.current=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});setCameraOn(true)}catch{setCameraError('Camera access was blocked or unavailable. Allow camera permission, or use “Take a photo” instead.')}};
 const addPhotos=(incoming:File[])=>{if(!incoming.length)return;const next=[...files,...incoming];const problem=validateImages(next);if(problem){setError(problem);return}setError('');setFiles(next);key.current=null};
 const capturePhoto=()=>{const currentVideo=video.current,currentCanvas=canvas.current;if(!currentVideo||!currentCanvas||!currentVideo.videoWidth){setCameraError('The camera is not ready yet. Try again in a moment.');return}currentCanvas.width=currentVideo.videoWidth;currentCanvas.height=currentVideo.videoHeight;currentCanvas.getContext('2d')?.drawImage(currentVideo,0,0);currentCanvas.toBlob(blob=>{if(!blob){setCameraError('Could not capture that photo. Try again.');return}addPhotos([new File([blob],`shelf-${Date.now()}.jpg`,{type:'image/jpeg'})])},'image/jpeg',0.9)};
 const clearPhotos=()=>{setFiles([]);key.current=null;if(photoInput.current)photoInput.current.value='';captureReview.setError('')};
 const startNewScan=()=>{
  captureReview.setScan(null);
  setArea('');
  captureReview.setDirty([]);
  captureReview.setUncertain(false);
  setCameraError('');
  stopCamera();
  clearPhotos();
 };
 const run=async(action:()=>Promise<void>,write=false)=>{if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await action()}catch(e){const failure=e as Error&{code?:string;status?:number};if(failure.code==='IDEMPOTENCY_CONFLICT'){key.current=null;setFiles([]);if(photoInput.current)photoInput.current.value='';setUncertain(false);setError('These photos were already used for a scan, or this upload ID was reused with different photos or area. Check Recent scans for the earlier result, then choose a new set of photos to start another scan.');void history().catch(()=>{});}else if(failure.code==='AREA_BASELINE_REQUIRED'){setError(failure.message.replace(' or provide initialAreaQuantity',''));setUncertain(false);}else if(failure.code==='AI_QUOTA_EXCEEDED'){setError(failure.message);setUncertain(false);}else if(failure.code==='AI_RATE_LIMIT'||failure.status===429){key.current=null;setUncertain(false);setError(`${failure.message} You can change the photos now; wait before trying again.`);void history().catch(()=>{});}else{setError(`${failure.message}${write?' Refresh the scan or check recent scans before trying again.':''}`);if(write)setUncertain(true)}}finally{lock.current=false;setBusy(false)}};
 const accept=(s:ScanRecord)=>{setScan(s);setDirty([]);setUncertain(false)};
 const edit=(id:string,patch:Partial<ReviewItem>)=>{if(!scan)return;setScan({...scan,items:scan.items.map(i=>i.id===id?{...i,...patch,confirmed:false}:i)});setDirty(d=>[...new Set([...d,id])])};
 const productFor=(item:ReviewItem)=>products.find(p=>p.id===String(item.productId));
 const pending=scan?.status==='pending_review';
 const unitMismatches=scan?.items.filter(i=>!i.excluded&&!i.isNewProduct&&!!productFor(i)?.unit&&i.unit!==productFor(i)?.unit).map(i=>`${i.productName||'Item'}: use “${productFor(i)?.unit}”`)??[];
 const ready=!!scan&&pending&&scan.items.length>0&&dirty.length===0&&scan.items.every(i=>i.excluded||i.confirmed)&&!uncertain&&unitMismatches.length===0;
 const displayStatus=(status:string)=>status.replaceAll('_',' ');
 const query=historyQuery.trim().toLowerCase();
 const visibleScans=searchingHistory
  ? (searchHistory??[]).filter(entry=>entry.area.toLowerCase().includes(query)||displayStatus(entry.status).includes(query))
  : recent;

 const recentControls=<>
  <div className="inventory-heading">
   <div><h2>Recent scans</h2><p>Find and review scans by storage location or status.</p></div>
   <button type="button" className="secondary" disabled={busy} onClick={()=>run(()=>history(page))}>Refresh</button>
  </div>
  <div className="search inventory-search">
   <Search aria-hidden="true"/>
   <input aria-label="Search recent scans" placeholder="Search by location or status" value={historyQuery} onChange={event=>setHistoryQuery(event.target.value)}/>
   {historyQuery&&<button type="button" aria-label="Clear scan search" onClick={()=>setHistoryQuery('')}><X size={17}/></button>}
  </div>
 </>;
 const recentResults=<>
  {searchingHistory&&historySearchError
   ? <p className="error" role="alert">{historySearchError}</p>
   : searchingHistory&&searchHistory===null
    ? <p role="status">Searching scans…</p>
    : visibleScans.length===0
     ? <p>{searchingHistory?'No scans match that search.':'No scans recorded.'}</p>
     : <div className="inventory-list">
      {visibleScans.map(entry=><button
       type="button"
       className="inventory-row scan-history-row"
       key={entry.id}
       disabled={busy}
       aria-haspopup="dialog"
       onClick={()=>{
        setReviewIndex(0);
        setScan(null);
        setOpenRecentScanId(entry.id);
        void run(async()=>accept(await getScan(entry.id,token)));
       }}
      >
       <div className="inventory-product">
        <span className="inventory-row-icon"><ClipboardList size={20} aria-hidden="true"/></span>
        <span className="inventory-row-text">
         <strong>{entry.area}</strong>
         <small className="scan-history-meta">
          <span>{displayStatus(entry.status)}</span>
          <span aria-hidden="true">·</span>
          <time dateTime={entry.createdAt}>{formatActivityTime(new Date(entry.createdAt))}</time>
         </small>
        </span>
       </div>
       <span className="inventory-row-arrow" aria-hidden="true"><ChevronRight/></span>
      </button>)}
     </div>}
  {!searchingHistory&&(page>1||more)&&<div className="scan-history-pagination">
   <button type="button" className="secondary" disabled={busy||page===1} onClick={()=>run(()=>history(page-1))}>Previous</button>
   <button type="button" className="secondary" disabled={busy||!more} onClick={()=>run(()=>history(page+1))}>Next</button>
  </div>}
 </>;
 const scanItems=scan?.items??[];
 const paginateReview=tab==='recent'&&mobileReview&&scanItems.length>1;
 const itemIndex=Math.min(reviewIndex,Math.max(0,scanItems.length-1));
 const visibleReviewItems=paginateReview?scanItems.slice(itemIndex,itemIndex+1):scanItems;

 const displayedUnitMismatches=paginateReview
  ? visibleReviewItems.filter(item=>!item.excluded&&!item.isNewProduct&&!!productFor(item)?.unit&&item.unit!==productFor(item)?.unit)
    .map(item=>`${item.productName||'Item'}: use “${productFor(item)?.unit}”`)
  : unitMismatches;

 const scanContent=<>
 {error&&<p className="error" role="alert">{error}</p>}
 {scan&&displayedUnitMismatches.length>0&&<p className="error" role="alert">Reviewed unit must match inventory. {displayedUnitMismatches.join('; ')}. Update each Unit field and save the review.</p>}
 {tab==='scan'&&!scan&&<><div className="camera-tools scan-capture-actions"><button type="button" className="secondary" disabled={busy||uncertain||files.length>=5} onClick={openCamera}><Camera size={16}/>Open camera</button><button type="button" className="secondary" disabled={busy||uncertain||files.length>=5} onClick={()=>photoInput.current?.click()}><Camera size={16}/>Upload photo</button></div>{cameraError&&<p className="error" role="status">{cameraError}</p>}{cameraOn&&<div className="camera-preview"><video ref={video} autoPlay playsInline muted/><canvas ref={canvas} hidden/><div className="camera-tools"><button type="button" className="primary" disabled={busy||files.length>=5} onClick={capturePhoto}><Camera size={16}/>Capture photo</button><button type="button" className="secondary" onClick={stopCamera}>Close camera</button></div></div>}<input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden disabled={busy||uncertain} onChange={e=>{addPhotos(Array.from(e.currentTarget.files||[]));e.currentTarget.value=''}}/>{files.length>0&&<div className="camera-tools"><span className="subtle">{files.length} photo{files.length===1?'':'s'} ready · 8 MiB each · 24 MiB total</span><button type="button" className="text-link" onClick={clearPhotos}>Clear photos</button></div>}<label className="field">Storage location<input maxLength={120} value={area} disabled={busy||uncertain} onChange={e=>{setArea(e.target.value);key.current=null}} placeholder="e.g. Pantry shelf A"/></label><p>Choose 1–5 photos. Analysis may take up to two minutes.</p>{files.length>0&&validateImages(files)&&<p className="error">{validateImages(files)}</p>}<button className="primary" disabled={busy||uncertain||!area.trim()||!files.length||!!validateImages(files)} onClick={()=>run(async()=>{key.current??=createIdempotencyKey();accept(await uploadScan(files,area.trim(),key.current,token));await history()},true)}>{busy?'Analyzing photos…':'Analyze'}</button>{uncertain&&<p>Do not start a fresh upload yet. Refresh recent scans and open the result for this area. If no result appears, a retry must use the same photos, area, and upload identifier.</p>}{uncertain&&<button className="secondary" disabled={busy} onClick={()=>run(async()=>{if(!key.current)return;accept(await uploadScan(files,area.trim(),key.current,token));await history()},true)}>Retry the same upload</button>}</>}
 {scan&&<><div className="notice"><div><strong>{scan.area}</strong><p>Status: {displayStatus(scan.status)} {scan.errorCode&&`· ${scan.errorCode}`}</p></div><button className="chip" disabled={busy} onClick={()=>run(async()=>{accept(await getScan(scan.id,token))})}><RefreshCw size={15}/>Refresh</button></div>{scan.status==='processing'&&<p>Analysis is still processing. Refresh this scan to check its status; do not upload the same photos again.</p>}
 {paginateReview&&<div className="scan-review-pages" aria-label="Scan item navigation">
  <button type="button" className="secondary" disabled={busy||itemIndex===0} onClick={()=>setReviewIndex(itemIndex-1)}>Previous</button>
  <span role="status">Item {itemIndex+1} of {scanItems.length}</span>
  <button type="button" className="secondary" disabled={busy||itemIndex===scanItems.length-1} onClick={()=>setReviewIndex(itemIndex+1)}>Next</button>
 </div>}
 {visibleReviewItems.map(item=>{
  const recordedUnit=item.isNewProduct?undefined:productFor(item)?.unit;
  const choices=recordedUnit?[{value:recordedUnit,label:recordedUnit}]:stockUnits;
  const selectedUnit=recordedUnit
   ? item.unit===recordedUnit?recordedUnit:''
   : standardStockUnit(item.unit)??'';
  const reviewSaved=!dirty.includes(item.id)&&(item.confirmed||item.excluded);
  const showReviewAction=tab==='scan'||(pending&&!reviewSaved);
  return <fieldset key={item.id} disabled={busy||!pending||uncertain} className="scan-item"><legend>{item.productName||'Unidentified item'}</legend>{(item.brand||item.packageSize||item.variation)&&<p>{[item.brand,item.packageSize,item.variation].filter(Boolean).join(' · ')}</p>}<label className="field">Match to a product<select value={item.isNewProduct?'new':item.productId??''} onChange={e=>edit(item.id,{isNewProduct:e.target.value==='new',productId:e.target.value==='new'||!e.target.value?null:Number(e.target.value),initialAreaQuantity:null})}><option value="">Choose a product</option><option value="new">Create a new product</option>{products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>{item.isNewProduct&&<div className="scan-new-product-fields"><label className="field">Product name<input maxLength={200} value={item.productName??''} onChange={e=>edit(item.id,{productName:e.target.value})}/></label><label className="field">Category<select value={item.categoryId??''} onChange={e=>edit(item.id,{categoryId:e.target.value?Number(e.target.value):null})}><option value="">Choose category</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>}
 <div className="scan-fields"><label className="field">Count<input type="number" min={0} max={2147483647} step={1} value={item.quantity??''} onChange={e=>edit(item.id,{quantity:e.target.value===''?null:Number(e.target.value)})}/></label><label className="field">Unit
  <select value={selectedUnit} onChange={event=>edit(item.id,{unit:event.target.value||null})}>
   <option value="">{item.unit&&!selectedUnit?`Detected: ${item.unit}. Choose a unit.`:'Choose a unit'}</option>
   {choices.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
  </select>
 </label><label className="field scan-expiration">Expiration date (optional)<input type="date" value={item.expirationDate??''} onChange={e=>edit(item.id,{expirationDate:e.target.value||null})}/></label></div>{item.excluded&&<p>Excluded in an earlier review.</p>}{showReviewAction&&<div className="scan-item-actions"><button className="secondary" disabled={!item.excluded&&(!Number.isInteger(item.quantity)||(item.quantity??-1)<0||!selectedUnit||(item.isNewProduct?(!item.productName?.trim()||!item.categoryId):!item.productId))} onClick={()=>run(async()=>{const updated=await reviewItem(scan.id,{...item,unit:selectedUnit||null},token);setScan(current=>current?{...updated,items:updated.items.map(server=>server.id===item.id?server:(current.items.find(local=>local.id===server.id)??server))}:updated);setDirty(d=>d.filter(id=>id!==item.id))},true)}>{reviewSaved?'Review saved':'Save review'}</button></div>}</fieldset>
 })}
 {pending&&<div className="scan-decision-actions">
  <button type="button" className="primary" disabled={busy||!ready} onClick={()=>run(async()=>{
   await decideScan(scan.id,'approve',token);
   if(tab==='scan'||captureReview.scan?.id===scan.id)startNewScan();
   if(tab==='recent'){
    setScan(null);
    setOpenRecentScanId(null);
   }
   const [inventoryRefresh,historyRefresh]=await Promise.allSettled([onApproved(),history()]);
   if(inventoryRefresh.status==='rejected'||historyRefresh.status==='rejected'){
    captureReview.setError('Scan approved. Some data could not refresh. You can start a new scan.');
   }
  },true)}>Approve scan</button>
  <button type="button" className="secondary" disabled={busy||uncertain} onClick={()=>run(async()=>{
   const updated=await decideScan(scan.id,'reject',token);
   accept(updated);
   if(tab==='recent'&&captureReview.scan?.id===scan.id)captureReview.setScan(updated);
   await history();
  },true)}>Reject scan</button>
 </div>}
 {tab==='scan'&&['approved','rejected','failed'].includes(scan.status)&&<button className="secondary" disabled={busy} onClick={startNewScan}>Start a new scan</button>}</>}
 </>;
 return <section className={tab==='recent'?'panel inventory-overview':'panel inventory-scan-panel'}>{tab==='scan'&&<><Camera/><h2>Scan a storage area</h2><p>Photos are sent to your backend for AI analysis. Review the product, count, and unit before approving. Approval changes real stock.</p></>}
 {tab==='recent'?<>
  {recentControls}
  <div className="inventory-scroll" role="region" aria-label="Scan history" tabIndex={0}>
   {recentResults}
   {!recentScanOpen&&error&&<p className="error" role="alert">{error}</p>}
  </div>
  <Popup className="inventory-dialog recent-scan-dialog" ref={recentScanDialog} aria-labelledby="recent-scan-title" onClose={()=>setOpenRecentScanId(null)}>
   {recentScanOpen&&<div className="detail-body">
    <div className="inventory-dialog-heading">
     <h2 id="recent-scan-title">Scan details</h2>
     <button type="button" className="close" aria-label="Close scan details" onClick={()=>recentScanDialog.current?.close()}><X size={18}/></button>
    </div>
    {scanContent}
   </div>}
  </Popup>
 </>:scanContent}
 </section>
}
