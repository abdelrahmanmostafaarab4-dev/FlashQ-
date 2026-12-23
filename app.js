// 1) ضع بيانات مشروع Supabase هنا بعد إنشائه
const SUPABASE_URL = "https://ozwgvezdqstyxifrldhg.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_E1YDbTRnAgxHzkkzF9ChDA_AhBrfpzh";
let BRANCH_ID = null; // بيتقرا تلقائياً من قاعدة البيانات
const ZONE_EXIT_METERS = 140; // هامش خروج لمنع تذبذب GPS حول حدود النطاق
const POLL_MS = 12000;
let db=null, user=null, watchId=null, lastInside=true, lastPosition=null, poller=null;

const $=id=>document.getElementById(id);
const setMsg=t=>$("message").textContent=t;
const show=id=>$(id).classList.remove("hidden");
const hide=id=>$(id).classList.add("hidden");
function distanceMeters(a,b){const R=6371000,rad=x=>x*Math.PI/180;const dLat=rad(b.lat-a.lat),dLon=rad(b.lng-a.lng);const x=Math.sin(dLat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.sqrt(x));}
async function keepAwake(){try{if(watchId!==null&&document.visibilityState==="visible")await navigator.wakeLock?.request("screen");}catch(e){}}
document.addEventListener("visibilitychange",keepAwake);
async function init(){
 if(window.supabase && !SUPABASE_URL.includes("YOUR_")){db=window.supabase.createClient(SUPABASE_URL,SUPABASE_ANON_KEY);$("connection").textContent="قاعدة البيانات جاهزة";}
 else $("connection").textContent="بانتظار إعداد قاعدة البيانات";
 $("loginBtn").onclick=login;$("logoutBtn").onclick=logout;$("adminLogout").onclick=logout;
 $("locationBtn").onclick=startLocation;$("refreshBtn").onclick=loadQueue;
 if("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(()=>{});
 if(db){const {data}=await db.auth.getSession();if(data.session){user=data.session.user;await enterApp();}}
}
async function login(){
 if(!db)return alert("أضف بيانات Supabase في app.js أولاً.");
 const {data,error}=await db.auth.signInWithPassword({email:$("email").value,password:$("password").value});
 if(error)return alert(error.message);user=data.user;await enterApp();
}
async function enterApp(){
 hide("loginPanel");
 const {data:profile,error}=await db.from("profiles").select("role,full_name,active").eq("id",user.id).single();
 if(error||!profile?.active){alert("الحساب غير مفعل. تواصل مع الإدارة.");await logout();return;}
 try{BRANCH_ID=(await getBranch()).id;}catch(e){alert("تعذر تحميل الفرع: "+e.message);await logout();return;}
 if(profile.role==="admin"){show("adminPanel");await loadQueue();poller=setInterval(loadQueue,POLL_MS);}
 else {show("riderPanel");$("status").textContent="جاهز لتفعيل متابعة الموقع";poller=setInterval(checkTicket,POLL_MS);}
}
async function logout(){if(watchId!==null)navigator.geolocation.clearWatch(watchId);if(poller)clearInterval(poller);watchId=null;poller=null;if(db)await db.auth.signOut();location.reload();}
async function getBranch(){const {data,error}=await db.from("branches").select("id,latitude,longitude,radius_meters,active").eq("active",true).limit(1).single();if(error)throw error;if(!data.active)throw Error("الفرع غير مفعل");return data;}
async function startLocation(){
 if(!navigator.geolocation)return setMsg("المتصفح لا يدعم تحديد الموقع.");
 if(!window.isSecureContext)return setMsg("يلزم فتح التطبيق عبر HTTPS لتفعيل GPS.");
 $("locationBtn").disabled=true;setMsg("جارٍ طلب صلاحية الموقع...");
 try{
  const branch=await getBranch();
  watchId=navigator.geolocation.watchPosition(async pos=>{
   const p={lat:pos.coords.latitude,lng:pos.coords.longitude,accuracy:pos.coords.accuracy};
   lastPosition=p;
   const dist=distanceMeters(p,{lat:Number(branch.latitude),lng:Number(branch.longitude)});
   $("status").textContent=`المسافة عن الفرع: ${Math.round(dist)} متر`;
   if(p.accuracy>100){setMsg("دقة الموقع ضعيفة. حاول الخروج لمكان مفتوح.");return;}
   if(dist<=Number(branch.radius_meters)){
    if(!lastInside){lastInside=true;await enqueue("entry");}
    else if(!$("ticket").dataset.entry){await enqueue("entry");}
    setMsg("أنت داخل نطاق الفرع. إذا لم يظهر دورك، انتظر التحقق.");
   }else if(dist>Math.max(Number(branch.radius_meters)+ZONE_EXIT_METERS,Number(branch.radius_meters)*1.8)){
    if(lastInside){lastInside=false;await markExit();}
    setMsg("أنت خارج نطاق الفرع. ");
   }
  },err=>setMsg("تعذر تحديد الموقع: "+err.message),{enableHighAccuracy:true,maximumAge:5000,timeout:20000});
  keepAwake();setMsg("متابعة الموقع تعمل طالما الصفحة مفتوحة.");
 }catch(e){setMsg("خطأ في إعداد الفرع: "+e.message);$("locationBtn").disabled=false;}
}
async function enqueue(reason){
 const {data,error}=await db.rpc("enqueue_rider",{p_branch_id:BRANCH_ID,p_reason:reason,p_lat:lastPosition?.lat,p_lng:lastPosition?.lng,p_accuracy_m:lastPosition?.accuracy});
 if(error){setMsg("تعذر حجز الدور: "+error.message);return;}
 $("ticket").textContent=data.queue_number;$("ticket").dataset.entry=data.id;$("queueDate").textContent="يوم التشغيل: "+data.operating_date;
 setMsg("تم حجز دورك بنجاح.");
}
async function markExit(){
 const {error}=await db.rpc("mark_rider_exit",{p_branch_id:BRANCH_ID});
 if(error)setMsg("تعذر تسجيل الخروج: "+error.message);
 else {delete $("ticket").dataset.entry;setMsg("تم تسجيل خروجك من نطاق الفرع.");}
}
async function checkTicket(){
 const id=$("ticket").dataset.entry;if(!id)return;
 const {data}=await db.from("queue_entries").select("status").eq("id",id).single();
 if(data&&["completed","cancelled"].includes(data.status)){$("ticket").textContent="—";setMsg("دورك خلص. هتاخد رقم جديد لما تخرج من النطاق وترجع.");}
}
async function finishEntry(id){
 const {error}=await db.rpc("admin_complete_entry",{p_entry_id:id});
 if(error)return alert(error.message);await loadQueue();
}
async function loadQueue(){
 if(!db)return;const {data:day,error:dayError}=await db.rpc("current_operating_date");if(dayError){$("queueList").textContent=dayError.message;return;}
 const {data,error}=await db.from("queue_entries").select("id,queue_number,status,created_at,profiles(full_name)").eq("branch_id",BRANCH_ID).eq("operating_date",day).order("queue_number");
 if(error){$("queueList").textContent=error.message;return;}
 $("activeCount").textContent=data.length;$("waitingCount").textContent=data.filter(x=>x.status==="waiting").length;
 $("queueList").innerHTML=data.length?data.map(x=>`<div class="queue-item"><span>${escapeHtml(x.profiles?.full_name||"مندوب")}</span><span><b>#${x.queue_number}</b> · ${x.status==="waiting"?"منتظر":x.status==="completed"?"خلص":x.status}</span>${["waiting","called","serving"].includes(x.status)?`<button class="secondary" data-id="${x.id}">خرج بطلب</button>`:""}</div>`).join(""):"لا توجد حجوزات بعد.";
 $("queueList").querySelectorAll("button[data-id]").forEach(b=>b.onclick=()=>finishEntry(b.dataset.id));
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
init();
// آخر مكان لكل مندوب (للأدمن)
setInterval(async()=>{
 if(!db||$("adminPanel").classList.contains("hidden"))return;
 const {data}=await db.from("rider_locations").select("latitude,longitude,updated_at,profiles(full_name)").order("updated_at",{ascending:false});
 if(!data)return;
 let box=$("locations");if(!box){box=document.createElement("div");box.id="locations";$("adminPanel").appendChild(box);}
 box.innerHTML="<h3>أماكن المناديب</h3>"+data.map(x=>`<div class="queue-item"><span>${escapeHtml(x.profiles?.full_name||"مندوب")}</span><a style="color:#72f0cc" target="_blank" href="https://maps.google.com/?q=${Number(x.latitude)},${Number(x.longitude)}">${new Date(x.updated_at).toLocaleTimeString("ar-EG")}</a></div>`).join("");
},POLL_MS);
