const SUPABASE_URL="https://rjmcjdvxfdpoiaojtsbm.supabase.co";
const SUPABASE_KEY="sb_publishable_s3tW5464tBsxroLNt755VA__ylslnOD";
const authGate=document.querySelector("#authGate"),appShell=document.querySelector("#appShell"),authMessage=document.querySelector("#authMessage");
let supabaseClient=null,currentRole='cashier';
let orderRealtimeChannel=null,knownPendingOrderIds=new Set(),orderNotificationAudio=null;
function authStatus(message,isError=true){if(authMessage){authMessage.textContent=message;authMessage.style.color=isError?"#a14e42":"#64836b";}}
function initSupabase(){
 if(!window.supabase?.createClient){authStatus("Komponen login gagal dimuat. Muat ulang halaman dengan Ctrl + Shift + R.");return false;}
 try{supabaseClient=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY);return true;}
 catch(error){authStatus("Gagal menyiapkan koneksi: "+error.message);return false;}
}
const money=value=>new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(value||0);
const orderProductRevenue=order=>Math.max(0,Number(order?.subtotal??order?.total_amount??0)-Number(order?.discount_amount||0));
const dateLabel=document.querySelector("#todayLabel");
if(dateLabel)dateLabel.textContent=new Intl.DateTimeFormat("id-ID",{weekday:"short",day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Jakarta"}).format(new Date());
document.querySelector("#year").textContent=new Date().getFullYear();
function showApp(profile,user){
 currentRole=profile?.role||'cashier';
 document.body.dataset.role=currentRole;
 startOrderNotifications();
 authGate.hidden=true;appShell.hidden=false;
 const display=profile?.full_name||user.email?.split("@")[0]||"User";
 document.querySelector(".user-mini b").textContent=display;
 document.querySelector(".user-mini small").textContent=profile?.role==="owner"?"Owner account":"Cashier account";
 document.querySelector("#topAvatar").textContent=display.slice(0,1).toUpperCase();
 document.querySelectorAll("[data-owner-only]").forEach(node=>{node.hidden=currentRole!=="owner";});
 document.querySelectorAll("[data-expense-access]").forEach(node=>{node.hidden=!["owner","cashier"].includes(currentRole);});
 let savedView="overview";
 try{
  const candidate=sessionStorage.getItem("drinkflow:lastView");
  if(candidate&&Object.prototype.hasOwnProperty.call(labels,candidate))savedView=candidate;
 }catch(error){}
 if(currentRole!=="owner"&&!["overview","pos","orders","salesHistory","expenses"].includes(savedView))savedView="pos";
 navigate(savedView);
}
async function checkSession(){
 try{
  const {data:{session},error}=await supabaseClient.auth.getSession();
  if(error)throw error;
  if(!session){appShell.hidden=true;authGate.hidden=false;return;}
  const {data:profile,error:profileError}=await supabaseClient.from("profiles").select("full_name,role,is_active").eq("id",session.user.id).single();
  if(profileError||!profile||!profile.is_active){await supabaseClient.auth.signOut();authStatus("Profil belum aktif atau tidak ditemukan. Hubungi Owner.");appShell.hidden=true;authGate.hidden=false;return;}
  showApp(profile,session.user);
 }catch(error){appShell.hidden=true;authGate.hidden=false;authStatus("Gagal memeriksa sesi: "+(error.message||"Periksa koneksi internet."));}
}
document.querySelectorAll("[data-auth-mode]").forEach(tab=>tab.addEventListener("click",()=>{
 const mode=tab.dataset.authMode;
 document.querySelectorAll("[data-auth-mode]").forEach(x=>x.classList.toggle("active",x===tab));
 document.querySelector("#ownerLoginForm").hidden=mode!=="owner";
 document.querySelector("#cashierLoginForm").hidden=mode!=="cashier";
 authStatus("",false);
}));
document.querySelector("#ownerLoginForm").addEventListener("submit",async event=>{
 event.preventDefault();
 const submit=event.currentTarget.querySelector('button[type="submit"]');
 submit.disabled=true;submit.textContent="Memproses...";
 authStatus("Menghubungkan ke akun...",false);
 try{
  if(!supabaseClient)throw new Error("Koneksi Supabase belum siap. Muat ulang halaman.");
  const email=document.querySelector("#loginEmail").value.trim(),password=document.querySelector("#loginPassword").value;
  const {data,error}=await supabaseClient.auth.signInWithPassword({email,password});
  if(error)throw error;
  const {data:profile,error:profileError}=await supabaseClient.from("profiles").select("full_name,role,is_active").eq("id",data.user.id).single();
  if(profileError)throw profileError;
  if(!profile||!profile.is_active||profile.role!=="owner"){await supabaseClient.auth.signOut();throw new Error("Akun ini bukan Owner aktif.");}
  authStatus("",false);showApp(profile,data.user);
 }catch(error){authStatus("Login gagal: "+(error.message||"Terjadi kesalahan. Coba lagi."));}
 finally{submit.disabled=false;submit.textContent="Masuk sebagai Owner";}
});
document.querySelector("#cashierLoginForm").addEventListener("submit",async event=>{
 event.preventDefault();
 const submit=event.currentTarget.querySelector('button[type="submit"]');
 submit.disabled=true;submit.textContent="Memverifikasi...";
 authStatus("Memverifikasi ID Kasir dan PIN...",false);
 try{
  if(!supabaseClient)throw new Error("Koneksi Supabase belum siap. Muat ulang halaman.");
  const cashier_code=document.querySelector("#cashierCode").value.trim().toUpperCase();
  const pin=document.querySelector("#cashierPin").value;
  const response=await fetch(SUPABASE_URL+"/functions/v1/cashier-auth",{
   method:"POST",headers:{"Content-Type":"application/json","apikey":SUPABASE_KEY},
   body:JSON.stringify({action:"login",cashier_code,pin})
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||"Login kasir gagal.");
  const {error:sessionError}=await supabaseClient.auth.setSession({access_token:result.session.access_token,refresh_token:result.session.refresh_token});
  if(sessionError)throw sessionError;
  const {data:profile,error:profileError}=await supabaseClient.from("profiles").select("full_name,role,is_active").eq("id",result.user.id).single();
  if(profileError||!profile||!profile.is_active||profile.role!=="cashier"){await supabaseClient.auth.signOut();throw new Error("Akun kasir tidak aktif. Hubungi Owner.");}
  document.querySelector("#cashierPin").value="";
  authStatus("",false);showApp(profile,result.user);
 }catch(error){authStatus("Login kasir gagal: "+(error.message||"Periksa ID dan PIN."));}
 finally{submit.disabled=false;submit.textContent="Masuk sebagai Kasir";}
});
document.querySelector("#logoutButton").addEventListener("click",async()=>{try{sessionStorage.removeItem("drinkflow:lastView");}catch(error){}await stopVoucherCamera();posState.cart=[];cleanupPOSOverlays();if(orderRealtimeChannel){await supabaseClient.removeChannel(orderRealtimeChannel);orderRealtimeChannel=null;}await supabaseClient.auth.signOut();appShell.hidden=true;authGate.hidden=false;});

const labels={overview:"Overview",pos:"Point of Sale",orders:"Orders",salesHistory:"Riwayat Penjualan",products:"Products",productPerformance:"Product Performance",inventory:"Inventory",purchasing:"Purchasing",expenses:"Expenses",finance:"Finance",reports:"Reports",costRecipe:"Cost & Recipe",franchiseSetup:"Franchise Setup",scratchCampaigns:"Scratch & Win",settings:"Settings"};

function updateOrderNotificationBadge(count){
 const badge=document.querySelector("#orderNotificationBadge");
 if(!badge)return;
 badge.textContent=String(count||0);
 badge.hidden=!(count>0);
}
function playOrderNotificationSound(){
 try{
  const AudioCtx=window.AudioContext||window.webkitAudioContext;
  if(!AudioCtx)return;
  orderNotificationAudio=orderNotificationAudio||new AudioCtx();
  if(orderNotificationAudio.state==="suspended")orderNotificationAudio.resume();
  const ctx=orderNotificationAudio,osc=ctx.createOscillator(),gain=ctx.createGain();
  osc.type="sine";osc.frequency.setValueAtTime(880,ctx.currentTime);
  osc.frequency.setValueAtTime(1174,ctx.currentTime+0.12);
  gain.gain.setValueAtTime(0.0001,ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.12,ctx.currentTime+0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001,ctx.currentTime+0.42);
  osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+0.45);
 }catch(error){}
}
async function enableOrderBrowserNotifications(){
 if(!("Notification" in window)){notify("Browser ini belum mendukung notifikasi.");return;}
 try{
  const permission=await Notification.requestPermission();
  if(permission==="granted")notify("Notifikasi pesanan diaktifkan untuk browser ini.");
  else notify("Izin notifikasi belum diberikan. Notifikasi tetap muncul saat DrinkFlow terbuka.");
 }catch(error){notify("Izin notifikasi tidak dapat diaktifkan.");}
}
function showNewOrderAlert(order){
 const number=order.order_number||String(order.id||"").slice(0,8);
 notify("Pesanan baru "+number+" menunggu konfirmasi Owner.");
 playOrderNotificationSound();
 if("Notification" in window&&Notification.permission==="granted"){
  try{
   const n=new Notification("Pesanan baru · MATCHABOY PASID",{body:"Pesanan "+number+" menunggu konfirmasi.",tag:"drinkflow-order-"+order.id});
   n.onclick=()=>{window.focus();navigate("orders");n.close();};
  }catch(error){}
 }
 const badge=document.querySelector("#orderNotificationBadge");
 const current=Number(badge?.textContent||0);
 updateOrderNotificationBadge(current+1);
}
function startOrderNotifications(){
 if(currentRole!=="owner"||!supabaseClient)return;
 if(orderRealtimeChannel){supabaseClient.removeChannel(orderRealtimeChannel);orderRealtimeChannel=null;}
 supabaseClient.from("orders").select("id").eq("order_status","pending").eq("is_test",false).then(({data,error})=>{
  if(!error)knownPendingOrderIds=new Set((data||[]).map(x=>String(x.id)));
  updateOrderNotificationBadge(knownPendingOrderIds.size);
 });
 orderRealtimeChannel=supabaseClient.channel("owner-order-notifications")
  .on("postgres_changes",{event:"INSERT",schema:"public",table:"orders"},payload=>{
   const order=payload.new||{};
   if(order.order_status==="pending"&&!order.is_test&&!knownPendingOrderIds.has(String(order.id))){
    knownPendingOrderIds.add(String(order.id));
    // POS checkout now confirms payment immediately; only alert if still pending shortly afterward.
    window.setTimeout(async()=>{
     const {data:latest,error}=await supabaseClient.from("orders").select("order_status,order_number,is_test").eq("id",order.id).maybeSingle();
     if(!error&&latest?.order_status==="pending"&&!latest?.is_test)showNewOrderAlert({...order,...latest});
     else knownPendingOrderIds.delete(String(order.id));
     updateOrderNotificationBadge(knownPendingOrderIds.size);
    },1200);
   }
  })
  .on("postgres_changes",{event:"UPDATE",schema:"public",table:"orders"},payload=>{
   const order=payload.new||{};
   if(order.order_status!=="pending")knownPendingOrderIds.delete(String(order.id));
   updateOrderNotificationBadge(knownPendingOrderIds.size);
  })
  .subscribe(status=>{
   if(status==="CHANNEL_ERROR"||status==="TIMED_OUT")console.warn("DrinkFlow order notifications:",status);
  });
}

function notify(message){const toast=document.querySelector("#toast");toast.textContent=message;toast.classList.add("show");window.clearTimeout(notify.timer);notify.timer=window.setTimeout(()=>toast.classList.remove("show"),2800);}

function dfDayOffset(offset){const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));return new Date(Date.UTC(+p.year,+p.month-1,+p.day+offset)).toISOString().slice(0,10);}
function dfStart(offset){return dfDayOffset(offset)+"T00:00:00+07:00";}
let overviewProgressTimer = null;
async function loadOverview(){
 const page=document.querySelector("#pageContent");
 if(overviewProgressTimer){clearInterval(overviewProgressTimer);overviewProgressTimer=null;}
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID</div><h1>Overview</h1><p>Ringkasan berdasarkan transaksi yang sudah selesai.</p></div><button class="secondary-button" id="refreshOverview">↻ Refresh</button></div><div class="panel">Memuat ringkasan...</div>';
 const todayDate=dfDayOffset(0),monthStart=todayDate.slice(0,7)+"-01",dateRange=dfDateRange("overview");
 const rangeStart=dateRange.from||"2000-01-01",rangeEnd=dateRange.to||"2100-01-01";
 const rangeStartTime=rangeStart+"T00:00:00+07:00",rangeEndTime=new Date(new Date(rangeEnd+"T00:00:00+07:00").getTime()+86400000).toISOString(),rangeEndDate=new Date(Date.UTC(Number(rangeEnd.slice(0,4)),Number(rangeEnd.slice(5,7))-1,Number(rangeEnd.slice(8,10))+1)).toISOString().slice(0,10);
 const nextMonth=new Date(Date.UTC(Number(todayDate.slice(0,4)),Number(todayDate.slice(5,7)),1)).toISOString().slice(0,10);
 const monthStartTime=monthStart+"T00:00:00+07:00",nextMonthTime=nextMonth+"T00:00:00+07:00";
 const [t,w,p,ch,pend,monthSales,monthExpenses,monthPayroll,targetTodayOrders,targetMonthOrders,capitalSettingsResult]=await Promise.all([
  supabaseClient.from("orders").select("id,total_amount,subtotal,discount_amount,net_amount,channel_id,ordered_at").eq("order_status","completed").eq("is_test",false).gte("ordered_at",rangeStartTime).lt("ordered_at",rangeEndTime),
  supabaseClient.from("orders").select("id,total_amount,subtotal,discount_amount,ordered_at").eq("order_status","completed").eq("is_test",false).gte("ordered_at",dfStart(-6)).lt("ordered_at",dfStart(1)),
  supabaseClient.from("products").select("id",{count:"exact",head:true}).eq("is_active",true),
  supabaseClient.from("sales_channels").select("id,name").eq("is_active",true),
  supabaseClient.from("orders").select("id",{count:"exact",head:true}).eq("order_status","pending").eq("is_test",false),
  supabaseClient.from("orders").select("id,total_amount,subtotal,discount_amount").eq("order_status","completed").eq("is_test",false).gte("ordered_at",rangeStartTime).lt("ordered_at",rangeEndTime),
  supabaseClient.from("expenses").select("amount").gte("expense_date",rangeStart).lt("expense_date",rangeEndDate),
  supabaseClient.from("payroll_items").select("net_amount,paid_at").not("paid_at","is",null).gte("paid_at",rangeStartTime).lt("paid_at",rangeEndTime),
  supabaseClient.from("orders").select("id,total_amount,subtotal,discount_amount").eq("order_status","completed").eq("is_test",false).gte("ordered_at",dfStart(0)).lt("ordered_at",dfStart(1)),
  supabaseClient.from("orders").select("id,total_amount,subtotal,discount_amount").eq("order_status","completed").eq("is_test",false).gte("ordered_at",monthStartTime).lt("ordered_at",nextMonthTime),
  supabaseClient.from("business_capital_settings").select("initial_capital,start_date").eq("id",1).maybeSingle()
 ]);
 const err=[t,w,p,ch,pend,monthSales,monthExpenses,monthPayroll,targetTodayOrders,targetMonthOrders,capitalSettingsResult].find(x=>x.error);
 if(err){page.innerHTML='<div class="panel"><h2>Gagal memuat Overview</h2><p>'+escapeHtml(err.error.message)+'</p><button class="secondary-button" id="retryOverview">Coba lagi</button></div>';document.querySelector("#retryOverview").onclick=loadOverview;return;}
 const today=t.data||[],week=w.data||[],salesMonth=monthSales.data||[],expensesMonth=monthExpenses.data||[],payrollMonth=monthPayroll.data||[];
 const sum=(items,key)=>items.reduce((n,x)=>n+Number(x[key]||0),0);
 const grossMonth=salesMonth.reduce((n,x)=>n+orderProductRevenue(x),0),expenseMonth=sum(expensesMonth,"amount"),salaryMonth=sum(payrollMonth,"net_amount");
 const operatingRemainder=grossMonth-expenseMonth-salaryMonth;
 const capitalSettings=capitalSettingsResult.data||null,initialCapital=Number(capitalSettings?.initial_capital||0),capitalStartDate=capitalSettings?.start_date||todayDate;
 const [capitalExpensesResult,capitalPurchasesResult]=capitalSettings?await Promise.all([
  supabaseClient.from("expenses").select("amount").gte("expense_date",capitalStartDate).lte("expense_date",todayDate),
  supabaseClient.from("cash_transactions").select("amount").eq("transaction_type","expense").eq("source_type","purchase").gte("transaction_date",capitalStartDate).lte("transaction_date",todayDate)
 ]):[{data:[],error:null},{data:[],error:null}];
 const capitalDataError=capitalExpensesResult.error||capitalPurchasesResult.error;
 if(capitalDataError){page.innerHTML='<div class="panel"><h2>Gagal memuat sisa modal</h2><p>'+escapeHtml(capitalDataError.message)+'</p><button class="secondary-button" id="retryOverview">Coba lagi</button></div>';page.querySelector("#retryOverview").onclick=loadOverview;return;}
 const expenseCapitalSpent=(capitalExpensesResult.data||[]).reduce((n,x)=>n+Number(x.amount||0),0),purchaseCapitalSpent=(capitalPurchasesResult.data||[]).reduce((n,x)=>n+Number(x.amount||0),0),capitalSpent=expenseCapitalSpent+purchaseCapitalSpent,remainingCapital=initialCapital-capitalSpent,remainingCapitalPct=initialCapital>0?Math.max(0,Math.min(100,remainingCapital/initialCapital*100)):0;
 const dailyTarget=200000,monthlyTarget=8000000;
 const dailyAchievement=(targetTodayOrders.data||[]).reduce((n,x)=>n+orderProductRevenue(x),0);
 const monthlyAchievement=(targetMonthOrders.data||[]).reduce((n,x)=>n+orderProductRevenue(x),0);
 const dailyProgress=dailyAchievement/dailyTarget*100,monthlyProgress=monthlyAchievement/monthlyTarget*100;
 const achievementLabel=pct=>pct>=100?"Target tercapai":pct>=75?"Hampir tercapai":pct>=50?"Lebih dari setengah":pct>0?"Mulai bertumbuh":"Belum ada penjualan";
 const ring=(kind,label,value,target,pct)=>'<article class="achievement-card '+kind+'"><div class="achievement-ring-wrap"><div class="achievement-ring" data-ring="'+kind+'" style="--progress:0deg"><div class="achievement-ring-center"><strong data-ring-percent="'+kind+'">0%</strong><span>tercapai</span></div></div></div><div class="achievement-info"><span class="achievement-kicker">'+label+'</span><strong class="achievement-value" data-ring-value="'+kind+'">Rp0</strong><small>Target '+money(target)+'</small><div class="achievement-track"><span style="width:0%" data-ring-bar="'+kind+'"></span></div><b class="achievement-status">'+achievementLabel(pct)+'</b></div><span class="achievement-spark" aria-hidden="true">✦</span></article>';
 const monthLabel=dateRange.preset==="all"?"Semua tanggal":rangeStart+" s.d. "+rangeEnd;
 const channelRows=(ch.data||[]).map(x=>'<div class="channel-row"><span class="channel-badge">'+escapeHtml(x.name.slice(0,2).toUpperCase())+'</span><span><b>'+escapeHtml(x.name)+'</b><small>Omzet completed sesuai filter</small></span><strong>'+money(today.filter(o=>o.channel_id===x.id).reduce((n,o)=>n+orderProductRevenue(o),0))+'</strong></div>').join("");
 page.innerHTML='<div class="welcome-row"><div class="welcome-copy"><div class="eyebrow">MATCHABOY PASID · OPERATIONAL DASHBOARD</div><h1>Halo, Matchaboy! <span class="welcome-wave">👋</span></h1><p>Ini ringkasan performa usahamu hari ini.</p></div><div class="welcome-illustration" aria-hidden="true"><svg viewBox="0 0 420 150" fill="none"><path d="M38 120c42-28 73-22 106-6 31 15 61 11 92-9 36-23 65-20 98 1 22 14 40 14 58 2" stroke="#8EAD70" stroke-width="3" stroke-linecap="round"/><path d="M112 93h120l-12 42H126z" fill="#DDE9D0" stroke="#648C50" stroke-width="4"/><path d="M103 88q69-24 139 0l-10 12H113z" fill="#A7C47D" stroke="#648C50" stroke-width="4"/><path d="M128 84q44-40 91-1" stroke="#557D43" stroke-width="5" stroke-linecap="round"/><path d="M278 22l-20 63M270 19q23-5 33 9l-18 21q-19-9-15-30zM300 80l42-53M337 24q25-2 34 18l-26 16q-15-11-8-34z" stroke="#C99D43" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M63 39q18-17 34 0M83 21l7-10M352 112q15-18 30-3M379 92l8-9" stroke="#7EA66C" stroke-width="4" stroke-linecap="round"/></svg></div><button class="secondary-button" id="refreshOverview">↻ Refresh</button></div>'+dfDateFilterMarkup("overview")+'<div class="metric-grid"><article class="metric-card"><div class="metric-top"><span>Omzet sesuai filter</span><span class="metric-icon green">↗</span></div><strong>'+money(today.reduce((n,o)=>n+orderProductRevenue(o),0))+'</strong><small class="muted">Transaksi completed saja</small></article><article class="metric-card"><div class="metric-top"><span>Transaksi sesuai filter</span><span class="metric-icon amber">▤</span></div><strong>'+today.length+'</strong><small class="muted">'+(pend.count||0)+' pending seluruh periode</small></article><article class="metric-card"><div class="metric-top"><span>Estimasi diterima sesuai filter</span><span class="metric-icon blue">▣</span></div><strong>'+money(sum(today,"net_amount"))+'</strong><small class="muted">Setelah komisi platform</small></article><article class="metric-card"><div class="metric-top"><span>Produk aktif</span><span class="metric-icon green">◇</span></div><strong>'+(p.count||0)+'</strong><small class="positive">Katalog aktif</small></article></div><section class="achievement-panel"><div class="achievement-heading"><div><div class="eyebrow">TARGET & PENCAPAIAN</div><h2>Progress MATCHABOY</h2><p>Pergerakan penjualan menuju target yang ditetapkan</p></div><span class="achievement-live">● LIVE GOAL</span></div><div class="achievement-grid">'+ring("daily","TARGET HARIAN",dailyAchievement,dailyTarget,dailyProgress)+ring("monthly","TARGET BULANAN",monthlyAchievement,monthlyTarget,monthlyProgress)+'</div></section><section class="panel monthly-finance-panel"><div class="panel-heading"><div><div class="eyebrow">FINANCIAL OVERVIEW</div><h2>Ringkasan keuangan bulanan</h2><p>'+monthLabel+' · Berdasarkan transaksi dan pembayaran tercatat</p></div><div class="finance-goal-mini capital-goal-mini"><div class="finance-goal-ring" data-capital-ring style="--progress:0deg"><div><strong data-capital-percent>0%</strong><small>tersisa</small></div></div><span><b>Sisa modal awal</b><small data-capital-value>'+ (initialCapital>0?money(remainingCapital)+" dari "+money(initialCapital):"Atur modal awal di Finance") +'</small></span></div></div><div class="monthly-finance-grid"><article class="monthly-finance-card income"><span>Omzet kotor</span><strong data-finance-count="gross">'+money(grossMonth)+'</strong><small>Penjualan completed, sebelum komisi platform</small></article><article class="monthly-finance-card expense"><span>Pengeluaran manual sesuai filter</span><strong data-finance-count="expense">'+money(expenseMonth)+'</strong><small>Dari menu Expenses</small></article><article class="monthly-finance-card payroll"><span>Gaji dibayar sesuai filter</span><strong data-finance-count="payroll">'+money(salaryMonth)+'</strong><small>Hanya payroll dengan status sudah dibayar</small></article><article class="monthly-finance-card remainder"><span>Sisa operasional sementara</span><strong data-finance-count="remainder">'+money(operatingRemainder)+'</strong><small>Omzet kotor dikurangi pengeluaran dan gaji</small></article></div><div class="monthly-finance-footnote">Belum dikurangi HPP, pembelian stok, atau komisi platform. Angka ini merupakan ringkasan operasional sementara, bukan laba bersih.</div></section><div class="content-grid"><article class="panel"><div class="panel-heading"><div><h2>Performa 7 hari</h2><p>Omzet transaksi completed</p></div></div><div class="overview-week"><strong>'+money(week.reduce((n,o)=>n+orderProductRevenue(o),0))+'</strong><small>'+week.length+' transaksi selesai</small></div><p class="overview-note">Pending dan cancelled tidak dihitung sebagai omzet.</p></article><article class="panel"><div class="panel-heading"><div><h2>Sales channels</h2><p>Omzet hari ini</p></div></div>'+channelRows+'</article></div><div class="panel"><h2>Catatan profit</h2><p class="overview-note">Laba belum dihitung karena HPP resep dan biaya operasional belum lengkap. Ringkasan bulanan di atas hanya mengurangi pengeluaran manual dan gaji yang sudah dibayar.</p></div>';
 const animateAchievement=(kind,value,pct)=>{
  const ringEl=page.querySelector('[data-ring="'+kind+'"]'),percentEl=page.querySelector('[data-ring-percent="'+kind+'"]'),valueEl=page.querySelector('[data-ring-value="'+kind+'"]'),barEl=page.querySelector('[data-ring-bar="'+kind+'"]');
  const bounded=Math.max(0,Math.min(100,pct));
  requestAnimationFrame(()=>{ringEl.style.setProperty("--progress",(bounded*3.6)+"deg");barEl.style.width=bounded+"%";});
  const start=performance.now(),duration=1050;
  const tick=now=>{const t=Math.min(1,(now-start)/duration),eased=1-Math.pow(1-t,3);percentEl.textContent=Math.round(Math.max(0,pct)*eased)+"%";valueEl.textContent=money(value*eased);if(t<1)requestAnimationFrame(tick);};
  requestAnimationFrame(tick);
 };
 animateAchievement("daily",dailyAchievement,dailyProgress);

 animateAchievement("monthly",monthlyAchievement,monthlyProgress);
 let progressRefreshBusy=false;
 overviewProgressTimer=setInterval(async()=>{
  if(!page.querySelector('[data-ring="daily"]')){clearInterval(overviewProgressTimer);overviewProgressTimer=null;return;}
  if(document.hidden||progressRefreshBusy)return;
  progressRefreshBusy=true;
  try{
   const [dailyLive,monthlyLive]=await Promise.all([
    supabaseClient.from("orders").select("total_amount,subtotal,discount_amount").eq("order_status","completed").eq("is_test",false).gte("ordered_at",dfStart(0)).lt("ordered_at",dfStart(1)),
    supabaseClient.from("orders").select("total_amount,subtotal,discount_amount").eq("order_status","completed").eq("is_test",false).gte("ordered_at",monthStartTime).lt("ordered_at",nextMonthTime)
   ]);
   if(dailyLive.error||monthlyLive.error)throw dailyLive.error||monthlyLive.error;
   const dailyValue=(dailyLive.data||[]).reduce((n,x)=>n+orderProductRevenue(x),0);
   const monthlyValue=(monthlyLive.data||[]).reduce((n,x)=>n+orderProductRevenue(x),0);
   const updateLiveRing=(kind,value,target)=>{
    const pct=value/target*100,bounded=Math.max(0,Math.min(100,pct));
    const ringEl=page.querySelector('[data-ring="'+kind+'"]'),percentEl=page.querySelector('[data-ring-percent="'+kind+'"]'),valueEl=page.querySelector('[data-ring-value="'+kind+'"]'),barEl=page.querySelector('[data-ring-bar="'+kind+'"]');
    if(!ringEl||!percentEl||!valueEl||!barEl)return;
    ringEl.style.setProperty("--progress",(bounded*3.6)+"deg");
    percentEl.textContent=Math.round(Math.max(0,pct))+"%";
    valueEl.textContent=money(value);
    barEl.style.width=bounded+"%";
    const status=ringEl.closest(".achievement-card")?.querySelector(".achievement-status");
    if(status)status.textContent=achievementLabel(pct);
   };
   updateLiveRing("daily",dailyValue,dailyTarget);
   updateLiveRing("monthly",monthlyValue,monthlyTarget);
  }catch(error){console.warn("DrinkFlow live goal refresh:",error.message);}
  finally{progressRefreshBusy=false;}
 },30000);
 const financeRing=page.querySelector("[data-capital-ring]"),financePercent=page.querySelector("[data-capital-percent]");
 if(initialCapital>0){const financePct=remainingCapitalPct,financeArc=Math.max(0,Math.min(100,financePct)),financeStart=performance.now(),financeDuration=1150;
 const financeTick=now=>{const t=Math.min(1,(now-financeStart)/financeDuration),ease=1-Math.pow(1-t,3);financeRing.style.setProperty("--progress",(financeArc*3.6*ease)+"deg");financePercent.textContent=Math.round(financePct*ease)+"%";if(t<1)requestAnimationFrame(financeTick);};requestAnimationFrame(financeTick);}
 const financeValues={gross:grossMonth,expense:expenseMonth,payroll:salaryMonth,remainder:operatingRemainder};
 const financeCountStart=performance.now();
 const financeCountTick=now=>{const t=Math.min(1,(now-financeCountStart)/1050),ease=1-Math.pow(1-t,3);Object.entries(financeValues).forEach(([key,value])=>{const node=page.querySelector('[data-finance-count="'+key+'"]');if(node)node.textContent=money(value*ease);});if(t<1)requestAnimationFrame(financeCountTick);};requestAnimationFrame(financeCountTick);

 document.querySelector("#refreshOverview").onclick=loadOverview;
 dfBindDateFilter(page,"overview",loadOverview);
}

let dfDateFilters = {};
function dfDateRange(key){
 const today=dfDayOffset(0),month=today.slice(0,7)+"-01";
 if(dfDateFilters[key])return dfDateFilters[key];
 if(key==="orders"||key==="salesHistory")return {preset:"today",from:today,to:today};
 return {preset:"month",from:month,to:today};
}
const dfOrderStatusFilters={};
function dfOrderStatusMarkup(key){
 const selected=dfOrderStatusFilters[key]||"all";
 const options=[["all","Semua status"],["pending","Menunggu pembayaran"],["processing","Diproses"],["completed","Selesai"],["cancelled","Dibatalkan"]];
 return '<div class="date-filter-panel order-status-filter"><div class="date-filter-title"><strong>Filter status</strong><small>Pilih status transaksi yang ingin ditampilkan</small></div><div class="date-filter-controls"><label>Status<select data-order-status-filter="'+key+'">'+options.map(x=>'<option value="'+x[0]+'" '+(selected===x[0]?'selected':'')+'>'+x[1]+'</option>').join("")+'</select></label></div></div>';
}
function dfBindOrderStatusFilter(page,key,reload){
 const select=page.querySelector('[data-order-status-filter="'+key+'"]');
 if(select)select.addEventListener("change",()=>{dfOrderStatusFilters[key]=select.value;reload();});
}
function dfFilterOrderStatus(rows,key){
 const selected=dfOrderStatusFilters[key]||"all";
 return selected==="all"?rows:rows.filter(o=>o.order_status===selected);
}
function dfDateFilterMarkup(key){
 const f=dfDateRange(key);
 const presets=[["today","Hari ini"],["7","7 hari"],["30","30 hari"],["month","Bulan ini"],["all","Semua tanggal"],["custom","Rentang khusus"]];
 return '<form class="date-filter-panel" data-date-filter="'+key+'"><div class="date-filter-title"><strong>Filter tanggal</strong><small>Atur periode data yang ingin ditampilkan</small></div><div class="date-filter-controls"><label>Periode<select name="preset">'+presets.map(x=>'<option value="'+x[0]+'" '+(f.preset===x[0]?'selected':'')+'>'+x[1]+'</option>').join("")+'</select></label><label>Dari tanggal<input type="date" name="from" value="'+(f.from||'')+'" '+(f.preset==="all"?'disabled':'')+'></label><label>Sampai tanggal<input type="date" name="to" value="'+(f.to||'')+'" '+(f.preset==="all"?'disabled':'')+'></label><button class="secondary-button" type="submit">Terapkan</button><button class="text-button" type="button" data-date-reset>Reset</button></div></form>';
}
function dfBindDateFilter(page,key,reload){
 const form=page.querySelector('[data-date-filter="'+key+'"]');if(!form)return;
 const preset=form.elements.preset,from=form.elements.from,to=form.elements.to;
 const sync=()=>{const all=preset.value==="all";from.disabled=all;to.disabled=all;};
 const useCustomDates=()=>{if(preset.value!=="all"&&preset.value!=="custom"){preset.value="custom";sync();}};
 preset.addEventListener("change",sync);
 from.addEventListener("change",useCustomDates);
 to.addEventListener("change",useCustomDates);
 sync();
 form.addEventListener("submit",e=>{
  e.preventDefault();const p=preset.value,today=dfDayOffset(0);
  let start=from.value||today,end=to.value||today;
  if(p==="today"){start=today;end=today;}
  else if(p==="7"){start=dfDayOffset(-6);end=today;}
  else if(p==="30"){start=dfDayOffset(-29);end=today;}
  else if(p==="month"){start=today.slice(0,7)+"-01";end=today;}
  else if(p==="all"){start="";end="";}
  else if(p==="custom"){start=from.value;end=to.value;}
  if(start&&end&&start>end){notify("Tanggal mulai tidak boleh melewati tanggal akhir.");return;}
  dfDateFilters[key]={preset:p,from:start,to:end};reload();
 });
 form.querySelector("[data-date-reset]").addEventListener("click",()=>{delete dfDateFilters[key];reload();});
}
function dfFilterRows(rows,dateField,key){
 const range=dfDateRange(key);
 if(range.preset==="all")return rows;
 const start=key==="payroll"&&range.from?range.from.slice(0,7)+"-01":range.from;
 const end=key==="payroll"&&range.to?range.to.slice(0,7)+"-31":range.to;
 return rows.filter(row=>{
  const raw=row?.[dateField];if(!raw)return false;
  const day=String(raw).slice(0,10);
  return (!start||day>=start)&&(!end||day<=end);
 });
}

async function loadProductPerformance(){
 const page=document.querySelector("#pageContent");
 if(currentRole!=="owner"){page.innerHTML='<div class="panel"><h2>Akses Owner diperlukan</h2><p>Analisis performa produk hanya tersedia untuk Owner.</p></div>';return;}
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · PRODUCT ANALYTICS</div><h1>Product Performance</h1><p>Analisis produk terlaris dan kontribusi keuntungan berdasarkan transaksi selesai.</p></div><button class="secondary-button" id="refreshProductPerformance">↻ Refresh</button></div>'+dfDateFilterMarkup("productPerformance")+'<div class="panel">Menghitung performa produk...</div>';
 const range=dfDateRange("productPerformance");
 const startTime=range.from?range.from+"T00:00:00+07:00":null;
 const endTime=range.to?new Date(new Date(range.to+"T00:00:00+07:00").getTime()+86400000).toISOString():null;
 let orderQuery=supabaseClient.from("orders").select("id,total_amount,platform_fee,ordered_at").eq("order_status","completed").eq("is_test",false).order("ordered_at",{ascending:false});
 if(startTime)orderQuery=orderQuery.gte("ordered_at",startTime);
 if(endTime)orderQuery=orderQuery.lt("ordered_at",endTime);
 const [orderResult,productResult]=await Promise.all([
  orderQuery,
  supabaseClient.from("products").select("id,sku,name,is_active").order("name")
 ]);
 const error=orderResult.error||productResult.error;
 if(error){page.innerHTML='<div class="panel"><h2>Gagal memuat Product Performance</h2><p>'+escapeHtml(error.message)+'</p><button class="secondary-button" id="retryProductPerformance">Coba lagi</button></div>';page.querySelector("#retryProductPerformance").onclick=loadProductPerformance;return;}
 const orders=orderResult.data||[],products=productResult.data||[];
 const ids=orders.map(x=>x.id);
 let items=[];
 if(ids.length){
  const itemResult=await supabaseClient.from("order_items").select("order_id,product_name,quantity,subtotal").in("order_id",ids);
  if(itemResult.error){page.innerHTML='<div class="panel"><h2>Gagal memuat detail produk</h2><p>'+escapeHtml(itemResult.error.message)+'</p><button class="secondary-button" id="retryProductPerformance">Coba lagi</button></div>';page.querySelector("#retryProductPerformance").onclick=loadProductPerformance;return;}
  items=itemResult.data||[];
 }
 const productByName=new Map(products.map(p=>[String(p.name||"").trim().toLocaleLowerCase("id-ID"),p]));
 const orderItems=new Map();
 items.forEach(item=>{if(!orderItems.has(item.order_id))orderItems.set(item.order_id,[]);orderItems.get(item.order_id).push(item);});
 const stats=new Map();
 orders.forEach(order=>{
  const lines=orderItems.get(order.id)||[];
  const itemRevenue=lines.reduce((n,x)=>n+Number(x.subtotal||0),0);
  lines.forEach(line=>{
   const name=String(line.product_name||"Produk tidak dikenal").trim(),key=name.toLocaleLowerCase("id-ID");
   if(!stats.has(key)){const product=productByName.get(key)||null;stats.set(key,{key,name,product,quantity:0,revenue:0,allocatedFee:0,hpp:null,hppReady:false,hppError:null});}
   const row=stats.get(key),qty=Number(line.quantity||0),revenue=Number(line.subtotal||0);
   row.quantity+=qty;row.revenue+=revenue;
   row.allocatedFee+=itemRevenue>0?Number(order.platform_fee||0)*(revenue/itemRevenue):0;
  });
 });
 const sold=[...stats.values()];
 const hppResults=await Promise.all(sold.filter(x=>x.product).map(async row=>{
  const result=await supabaseClient.rpc("calculate_product_hpp",{p_product_sku:row.product.sku});
  if(result.error)return {key:row.key,error:result.error.message};
  const data=Array.isArray(result.data)?result.data[0]:result.data;
  if(!data||data.hpp===null||Number(data.ingredients_with_missing_cost||0)>0)return {key:row.key,error:"HPP belum lengkap"};
  return {key:row.key,hpp:Number(data.hpp),ready:true};
 }));
 const hppMap=new Map(hppResults.map(x=>[x.key,x]));
 sold.forEach(row=>{
  const h=hppMap.get(row.key);
  if(h?.ready){row.hpp=h.hpp;row.hppReady=true;}
  else row.hppError=h?.error||(row.product?"HPP belum lengkap":"Nama produk tidak cocok dengan katalog");
  row.estimatedProfit=row.hppReady?row.revenue-row.allocatedFee-row.hpp*row.quantity:null;
  row.margin=row.hppReady&&row.revenue>0?row.estimatedProfit/row.revenue*100:null;
 });
 const sum=(arr,key)=>arr.reduce((n,x)=>n+Number(x[key]||0),0);
 const totalQty=sum(sold,"quantity"),totalRevenue=sum(sold,"revenue"),totalFees=sum(sold,"allocatedFee");
 const readyRows=sold.filter(x=>x.hppReady),profitTotal=sum(readyRows,"estimatedProfit");
 const topSeller=[...sold].sort((a,b)=>b.quantity-a.quantity)[0],topProfit=[...readyRows].sort((a,b)=>b.estimatedProfit-a.estimatedProfit)[0];
 const rangeLabel=range.preset==="all"?"Semua tanggal":(range.from+" s.d. "+range.to);
 const maxQty=Math.max(1,...sold.map(x=>x.quantity));
 const chart=[...sold].sort((a,b)=>b.quantity-a.quantity).slice(0,5);
 const chartRows=chart.map((x,i)=>'<div class="pp-chart-row"><div class="pp-chart-label"><span>'+(i+1)+'. '+escapeHtml(x.name)+'</span><b>'+x.quantity+' cup</b></div><div class="pp-chart-track"><span style="width:'+Math.max(2,x.quantity/maxQty*100)+'%"></span></div></div>').join("");
 const ranked=[...sold].sort((a,b)=>b.quantity-a.quantity);
 const tableRows=ranked.map((x,i)=>{
  const profit=x.hppReady?'<strong class="'+(x.estimatedProfit<0?'negative':'positive')+'">'+money(x.estimatedProfit)+'</strong>':'<span class="pp-unavailable">HPP belum siap</span>';
  const margin=x.margin===null?'—':x.margin.toFixed(1).replace(".",",")+"%";
  return '<tr><td><span class="pp-rank">'+(i+1)+'</span></td><td><strong>'+escapeHtml(x.name)+'</strong><small class="table-sub">'+(x.product?escapeHtml(x.product.sku):'Produk tidak ditemukan di katalog')+'</small></td><td><strong>'+x.quantity+'</strong></td><td>'+money(x.revenue)+'</td><td>'+(x.hppReady?money(x.hpp):'<span class="pp-unavailable">Belum ada</span>')+'</td><td>'+profit+'</td><td>'+margin+'</td></tr>';
 }).join("");
 const missing=sold.filter(x=>!x.hppReady).length;
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · PRODUCT ANALYTICS</div><h1>Product Performance</h1><p>Kenali menu paling laris dan menu dengan kontribusi laba terbaik.</p></div><button class="secondary-button" id="refreshProductPerformance">↻ Refresh</button></div>'+dfDateFilterMarkup("productPerformance")+
 '<div class="pp-summary-grid"><article class="pp-summary-card pp-green"><span>Total cup terjual</span><strong>'+totalQty.toLocaleString("id-ID")+'</strong><small>Produk dari transaksi completed</small></article><article class="pp-summary-card pp-yellow"><span>Total omzet produk</span><strong>'+money(totalRevenue)+'</strong><small>'+orders.length+' transaksi selesai</small></article><article class="pp-summary-card pp-blue"><span>Estimasi laba produk</span><strong>'+(readyRows.length?money(profitTotal):'Belum tersedia')+'</strong><small>Hanya produk dengan HPP lengkap · setelah komisi</small></article><article class="pp-summary-card pp-pink"><span>Produk terjual</span><strong>'+sold.length+'</strong><small>'+missing+' produk perlu dilengkapi HPP/katalog</small></article></div>'+
 '<div class="pp-highlight-grid"><section class="panel pp-highlight"><div class="eyebrow">TOP SELLER</div><h2>'+(topSeller?escapeHtml(topSeller.name):'Belum ada penjualan')+'</h2><strong>'+(topSeller?topSeller.quantity.toLocaleString("id-ID")+' cup':'—')+'</strong><small>Jumlah unit terjual terbanyak · '+escapeHtml(rangeLabel)+'</small></section><section class="panel pp-highlight pp-profit-highlight"><div class="eyebrow">TOP PROFIT</div><h2>'+(topProfit?escapeHtml(topProfit.name):'Belum dapat dihitung')+'</h2><strong>'+(topProfit?money(topProfit.estimatedProfit):'—')+'</strong><small>'+(topProfit?'Estimasi kontribusi setelah HPP dan alokasi komisi':'Lengkapi resep dan biaya bahan baku di Cost & Recipe')+'</small></section></div>'+
 '<div class="pp-analysis-grid"><section class="panel"><div class="panel-heading"><div><h2>Produk paling laris</h2><p>Diurutkan berdasarkan jumlah cup terjual</p></div></div><div class="pp-chart">'+(chartRows||'<p class="muted">Belum ada data penjualan pada periode ini.</p>')+'</div></section><section class="panel"><div class="panel-heading"><div><h2>Ringkasan keuntungan</h2><p>HPP dan komisi platform diperhitungkan</p></div></div><div class="pp-profit-lines"><div><span>Omzet produk</span><b>'+money(totalRevenue)+'</b></div><div><span>Estimasi komisi platform</span><b>−'+money(totalFees)+'</b></div><div><span>HPP produk yang siap dihitung</span><b>−'+money(sum(readyRows.map(x=>({cost:x.hpp*x.quantity})),"cost"))+'</b></div><div class="pp-profit-total"><span>Estimasi laba produk siap HPP</span><b>'+money(profitTotal)+'</b></div></div><p class="pp-note">Belum termasuk biaya operasional, gaji, dan produk yang HPP-nya belum lengkap.</p></section></div>'+
 '<section class="panel pp-table-panel"><div class="panel-heading"><div><h2>Ranking semua produk</h2><p>Urutan berdasarkan volume penjualan · '+escapeHtml(rangeLabel)+'</p></div><span class="pp-count">'+sold.length+' produk</span></div><div class="table-wrap"><table class="data-table pp-table"><thead><tr><th>#</th><th>Produk</th><th>Terjual</th><th>Omzet</th><th>HPP/cup</th><th>Estimasi laba</th><th>Margin</th></tr></thead><tbody>'+(tableRows||'<tr><td colspan="7">Belum ada penjualan untuk periode ini.</td></tr>')+'</tbody></table></div></section>'+
 '<p class="pp-disclaimer">Catatan: alokasi komisi dibagi proporsional berdasarkan subtotal item dalam setiap pesanan. Laba hanya dihitung untuk produk yang cocok dengan katalog dan memiliki HPP lengkap. Ini estimasi kontribusi produk, bukan laba bersih usaha.</p>';
 page.querySelector("#refreshProductPerformance").onclick=loadProductPerformance;
 dfBindDateFilter(page,"productPerformance",loadProductPerformance);
}

async function loadReports(){
 const page=document.querySelector("#pageContent");
 if(currentRole!=="owner"){page.innerHTML='<div class="panel"><h2>Akses Owner diperlukan</h2><p>Laporan penjualan hanya tersedia untuk Owner.</p></div>';return;}
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID</div><h1>Reports</h1><p>Laporan berdasarkan filter tanggal · transaksi completed saja.</p></div><button class="secondary-button" id="refreshReports">↻ Refresh</button></div><div class="panel">Memuat laporan...</div>';
 const dateRange=dfDateRange("reports");
 const [o,ch]=await Promise.all([
  supabaseClient.from("orders").select("id,total_amount,subtotal,discount_amount,platform_fee,net_amount,channel_id,ordered_at").eq("order_status","completed").eq("is_test",false).gte("ordered_at",dateRange.from?dateRange.from+"T00:00:00+07:00":"2000-01-01T00:00:00+07:00").lt("ordered_at",dateRange.to?new Date(new Date(dateRange.to+"T00:00:00+07:00").getTime()+86400000).toISOString():"2100-01-01T00:00:00+07:00").order("ordered_at",{ascending:true}),
  supabaseClient.from("sales_channels").select("id,name").eq("is_active",true)
 ]);
 if(o.error||ch.error){page.innerHTML='<div class="panel"><h2>Gagal memuat laporan</h2><p>'+escapeHtml(o.error?.message||ch.error?.message)+'</p><button class="secondary-button" id="retryReports">Coba lagi</button></div>';document.querySelector("#retryReports").onclick=loadReports;return;}
 const orders=o.data||[],channels=ch.data||[],sum=(a,k)=>a.reduce((n,x)=>n+Number(x[k]||0),0),daily=new Map();
 const rangeLabel=dateRange.preset==="all"?"Semua tanggal":(dateRange.from+" s.d. "+dateRange.to);
 orders.forEach(x=>{const key=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(x.ordered_at));daily.set(key,(daily.get(key)||0)+orderProductRevenue(x));});
 const dailyRows=Array.from(daily.entries()).sort((a,b)=>a[0].localeCompare(b[0])).map(([key,value])=>'<tr><td>'+new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeZone:"Asia/Jakarta"}).format(new Date(key+"T12:00:00+07:00"))+'</td><td>'+money(value)+'</td></tr>').join("");
 const channelRows=channels.map(x=>{const a=orders.filter(z=>z.channel_id===x.id);return '<tr><td>'+escapeHtml(x.name)+'</td><td>'+a.length+'</td><td>'+money(a.reduce((n,o)=>n+orderProductRevenue(o),0))+'</td><td>'+money(sum(a,"platform_fee"))+'</td><td>'+money(sum(a,"net_amount"))+'</td></tr>';}).join("");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID</div><h1>Reports</h1><p>Laporan 7 hari terakhir · transaksi completed saja.</p></div><button class="secondary-button" id="refreshReports">↻ Refresh</button></div>'+dfDateFilterMarkup("reports")+'<div class="metric-grid"><article class="metric-card"><div class="metric-top"><span>Total omzet</span></div><strong>'+money(orders.reduce((n,o)=>n+orderProductRevenue(o),0))+'</strong><small class="muted">'+escapeHtml(rangeLabel)+'</small></article><article class="metric-card"><div class="metric-top"><span>Transaksi selesai</span></div><strong>'+orders.length+'</strong><small class="muted">Tidak termasuk pending</small></article><article class="metric-card"><div class="metric-top"><span>Komisi platform</span></div><strong>'+money(sum(orders,"platform_fee"))+'</strong><small class="muted">Akumulasi komisi</small></article><article class="metric-card"><div class="metric-top"><span>Estimasi diterima</span></div><strong>'+money(sum(orders,"net_amount"))+'</strong><small class="muted">Setelah komisi</small></article></div><div class="content-grid"><article class="panel"><div class="panel-heading"><div><h2>Omzet harian</h2><p>7 hari terakhir</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Tanggal</th><th>Omzet</th></tr></thead><tbody>'+dailyRows+'</tbody></table></div></article><article class="panel"><div class="panel-heading"><div><h2>Per channel</h2><p>Transaksi completed</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Channel</th><th>Order</th><th>Omzet</th><th>Komisi</th><th>Diterima</th></tr></thead><tbody>'+channelRows+'</tbody></table></div></article></div><div class="panel"><h2>Catatan laporan</h2><p class="overview-note">Omzet dan estimasi penerimaan bukan laba. HPP dan biaya operasional belum dikurangkan. Pending dan cancelled dikecualikan.</p></div>';
 document.querySelector("#refreshReports").onclick=loadReports;
 dfBindDateFilter(page,"reports",loadReports);
}
async function loadProducts(){
 const page=document.querySelector("#pageContent");
 if(currentRole!=="owner"){page.innerHTML='<div class="panel"><h2>Akses Owner diperlukan</h2><p>Pengelolaan produk hanya tersedia untuk Owner.</p></div>';return;}
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID</div><h1>Products</h1><p>Memuat katalog produk...</p></div></div><div class="panel">Mengambil data dari Supabase...</div>';
 const [{data:products,error:productError},{data:channels,error:channelError}]=await Promise.all([
  supabaseClient.from("products").select("*").order("created_at",{ascending:true}),
  supabaseClient.from("sales_channels").select("id,code,name,commission_rate,is_active").eq("is_active",true).order("name")
 ]);
 if(productError||channelError){
  page.innerHTML='<div class="panel"><h2>Gagal memuat katalog</h2><p>'+String(productError?.message||channelError?.message)+'</p><button class="secondary-button" id="retryProducts">Coba lagi</button></div>';
  document.querySelector("#retryProducts").addEventListener("click",loadProducts);return;
 }
 const {data:prices,error:priceError}=await supabaseClient.from("product_channel_prices").select("product_id,channel_id,price");
 if(priceError){page.innerHTML='<div class="panel"><h2>Gagal memuat harga channel</h2><p>'+priceError.message+'</p></div>';return;}
 const priceMap=new Map((prices||[]).map(x=>[x.product_id+"_"+x.channel_id,x.price]));
 const channelNames=(channels||[]).map(c=>c.name).join(" · ");
 const rows=(products||[]).map(p=>{
  const pPrices=(channels||[]).map(c=>{const raw=priceMap.get(p.id+"_"+c.id);const rate=Number(c.commission_rate||0);return '<span class="price-chip"><b>'+escapeHtml(c.name)+'</b><strong>'+(raw===undefined?'Belum diatur':money(raw))+'</strong><small>Komisi '+rate+'%</small></span>';}).join("");
  return '<tr><td>'+escapeHtml(p.sku)+'</td><td><strong>'+escapeHtml(p.name)+'</strong><small class="table-sub">'+escapeHtml(p.unit||"cup")+'</small></td><td>'+pPrices+'</td><td><span class="product-status '+(p.is_active===false?"inactive":"")+'">'+(p.is_active===false?"Nonaktif":"Aktif")+'</span></td><td><button class="table-action" data-edit-product="'+p.id+'">Edit</button></td></tr>';
 }).join("");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID</div><h1>Products</h1><p>'+(products||[]).length+' produk · Harga per channel penjualan</p></div><button class="primary-button" id="addProduct">＋ Tambah produk</button></div><div class="panel"><div class="panel-heading"><div><h2>Product catalog</h2><p>Data langsung dari database DrinkFlow</p></div><button class="text-button" id="refreshProducts">↻ Refresh</button></div><div class="table-wrap"><table class="data-table product-table"><thead><tr><th>SKU</th><th>Nama produk</th><th>Harga channel</th><th>Status</th><th>Aksi</th></tr></thead><tbody>'+(rows||'<tr><td colspan="5">Belum ada produk.</td></tr>')+'</tbody></table></div></div><div id="productEditor"></div>';
 document.querySelector("#addProduct").addEventListener("click",()=>openProductEditor(null,channels,priceMap));
 document.querySelector("#refreshProducts").addEventListener("click",loadProducts);
 document.querySelectorAll("[data-edit-product]").forEach(btn=>btn.addEventListener("click",()=>openProductEditor(products.find(p=>p.id===btn.dataset.editProduct),channels,priceMap)));
}
function escapeHtml(value){return String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));}
function openProductEditor(product,channels,priceMap){
 const editing=!!product;
 const prices=(channels||[]).map(c=>{
  const value=editing?(priceMap.get(product.id+"_"+c.id)??""):"";
  return '<label class="price-field"><span>'+escapeHtml(c.name)+'</span><input type="number" min="0" step="500" name="price_'+c.id+'" placeholder="Harga Rp" value="'+value+'"></label>';
 }).join("");
 const overlay=document.createElement("div");
 overlay.className="editor-backdrop product-editor-overlay";
 overlay.innerHTML='<form class="product-editor" id="productForm" role="dialog" aria-modal="true" aria-labelledby="productEditorTitle"><div class="editor-heading"><div><div class="eyebrow">PRODUCT MANAGEMENT</div><h2 id="productEditorTitle">'+(editing?"Edit produk":"Tambah produk")+'</h2><p>Isi informasi produk dan harga setiap channel.</p></div><button type="button" class="icon-close" id="closeEditor" aria-label="Tutup form">×</button></div><div class="form-grid"><label>SKU<input name="sku" required maxlength="30" value="'+escapeHtml(product?.sku||"")+'" placeholder="MTC012"></label><label>Nama produk<input name="name" required value="'+escapeHtml(product?.name||"")+'" placeholder="Nama minuman"></label><label>Satuan<input name="unit" required value="'+escapeHtml(product?.unit||"cup")+'" placeholder="cup"></label><label class="wide-field">Deskripsi<textarea name="description" rows="2" placeholder="Deskripsi singkat (opsional)">'+escapeHtml(product?.description||"")+'</textarea></label><label class="wide-field product-image-field">Foto produk<input name="product_image" type="file" accept="image/jpeg,image/png,image/webp"><small class="table-sub">Pilih JPG, PNG, atau WebP. Foto otomatis diubah ke WebP 600 × 600 px dan dikompres sebelum diunggah.</small><span class="product-image-preview-wrap"><img id="productImagePreview" class="product-image-preview" src="'+escapeHtml(safeProductImageUrl(product?.image_url)||"")+'" alt="Preview foto produk" '+(product?.image_url?'':'hidden')+'><span id="productImageEmpty" class="product-image-empty" '+(product?.image_url?'hidden':'')+'>Belum ada foto produk</span></span></label></div><div class="price-section"><h3>Harga jual per channel</h3><div class="price-grid">'+prices+'</div></div>'+(editing?'<label class="active-toggle"><input type="checkbox" name="is_active" '+(product.is_active===false?"":"checked")+'> Produk aktif dan dapat dijual</label>':'')+'<div class="editor-actions"><button type="button" class="secondary-button" id="cancelEditor">Batal</button><button type="submit" class="primary-button" id="saveProduct">Simpan produk</button></div><p class="editor-message" id="editorMessage" role="status"></p></form>';
 document.body.appendChild(overlay);
 const form=overlay.querySelector("#productForm");
 const close=()=>{
  overlay.removeEventListener("click",onBackdropClick);
  document.removeEventListener("keydown",onEscape);
  document.body.classList.remove("product-editor-open");
  overlay.remove();
 };
 const onBackdropClick=event=>{if(event.target===overlay)close();};
 const onEscape=event=>{if(event.key==="Escape")close();};
 overlay.addEventListener("click",onBackdropClick);
 document.addEventListener("keydown",onEscape);
 document.body.classList.add("product-editor-open");
 overlay.querySelector("#closeEditor").addEventListener("click",close);
 overlay.querySelector("#cancelEditor").addEventListener("click",close);

 const imageInput=form.querySelector('[name="product_image"]');
 imageInput.addEventListener("change",()=>{
  const file=imageInput.files?.[0],preview=overlay.querySelector("#productImagePreview"),empty=overlay.querySelector("#productImageEmpty");
  if(!file)return;
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)){imageInput.value="";notify("Pilih foto JPG, PNG, atau WebP.");return;}
  const reader=new FileReader();
  reader.onload=()=>{preview.src=String(reader.result);preview.hidden=false;empty.hidden=true;};
  reader.readAsDataURL(file);
 });
 form.querySelector('[name="sku"]').focus();
 form.addEventListener("submit",async event=>{
  event.preventDefault();
  const button=overlay.querySelector("#saveProduct"),message=overlay.querySelector("#editorMessage");
  button.disabled=true;button.textContent="Menyimpan...";
  try{
   const fd=new FormData(form),payload={sku:String(fd.get("sku")).trim(),name:String(fd.get("name")).trim(),unit:String(fd.get("unit")).trim(),description:String(fd.get("description")||"").trim()||null,image_url:product?.image_url||null,updated_at:new Date().toISOString()};
   if(editing)payload.is_active=fd.get("is_active")==="on";
   let saved;
   if(editing){
    const result=await supabaseClient.from("products").update(payload).eq("id",product.id).select("id").single();
    if(result.error)throw result.error;saved=result.data;
   }else{
    const result=await supabaseClient.from("products").insert(payload).select("id").single();
    if(result.error)throw result.error;saved=result.data;
   }
   const imageFile=fd.get("product_image");
   if(imageFile instanceof File&&imageFile.size>0){
    button.textContent="Mengompres & mengunggah foto...";
    await uploadProductImage(imageFile,saved.id,product?.image_url||null);
   }
   for(const channel of channels){
    const raw=String(fd.get("price_"+channel.id)||"").trim();
    if(!raw)continue;
    const numeric=Number(raw);
    if(!Number.isFinite(numeric)||numeric<0)throw new Error("Harga "+channel.name+" tidak valid.");
    const {data:existing,error:findError}=await supabaseClient.from("product_channel_prices").select("id").eq("product_id",saved.id).eq("channel_id",channel.id).maybeSingle();
    if(findError)throw findError;
    const result=existing
     ?await supabaseClient.from("product_channel_prices").update({price:numeric}).eq("id",existing.id)
     :await supabaseClient.from("product_channel_prices").insert({product_id:saved.id,channel_id:channel.id,price:numeric});
    if(result.error)throw result.error;
   }
   close();notify(editing?"Produk berhasil diperbarui.":"Produk berhasil ditambahkan.");await loadProducts();
  }catch(error){message.textContent="Gagal menyimpan: "+error.message;button.disabled=false;button.textContent="Simpan produk";}
 });
}

let posState={products:[],channels:[],prices:[],channel:null,cart:[]};
async function loadPOS(){
 const page=document.querySelector("#pageContent");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID</div><h1>Point of Sale</h1><p>Memuat menu dan harga channel...</p></div></div><div class="panel">Menyiapkan kasir...</div>';
 const [{data:products,error:pe},{data:channels,error:ce},{data:prices,error:pr}]=await Promise.all([
  supabaseClient.from("products").select("id,sku,name,unit,is_active,image_url").eq("is_active",true).order("name"),
  supabaseClient.from("sales_channels").select("id,code,name,commission_rate,is_active").eq("is_active",true).order("name"),
  supabaseClient.from("product_channel_prices").select("product_id,channel_id,price")
 ]);
 if(pe||ce||pr){page.innerHTML='<div class="panel"><h2>Kasir belum bisa dimuat</h2><p>'+escapeHtml(pe?.message||ce?.message||pr?.message)+'</p></div>';return;}
 posState={products:products||[],channels:channels||[],prices:prices||[],channel:null,cart:[]};
 posState.channel=posState.channels.find(c=>c.code==="offline")||posState.channels[0]||null;
 renderPOS();
}

function safeProductImageUrl(value){try{const url=new URL(String(value||"").trim());return ["https:","http:"].includes(url.protocol)?url.href:"";}catch(error){return "";}}
const PRODUCT_IMAGE_BUCKET="product-images";
async function compressProductImage(file){
 if(!file||!/^image\/(jpeg|png|webp)$/.test(file.type))throw new Error("Format foto harus JPG, PNG, atau WebP.");
 if(file.size>12*1024*1024)throw new Error("Ukuran foto asli maksimal 12 MB.");
 const bitmap=await createImageBitmap(file);
 try{
  const scale=Math.min(1,600/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext("2d",{alpha:false});
  ctx.fillStyle="#ffffff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  let blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/webp",.82));
  if(!blob)throw new Error("Browser gagal mengompres foto.");
  if(blob.size>180*1024)blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/webp",.68));
  if(!blob)throw new Error("Gagal membuat foto WebP.");
  return blob;
 }finally{bitmap.close?.();}
}
function productStoragePathFromUrl(value){
 try{
  const url=new URL(String(value||""));
  const marker="/storage/v1/object/public/"+PRODUCT_IMAGE_BUCKET+"/";
  const index=url.pathname.indexOf(marker);
  return index>=0?decodeURIComponent(url.pathname.slice(index+marker.length)):"";
 }catch(error){return "";}
}
async function uploadProductImage(file,productId,oldUrl){
 const blob=await compressProductImage(file);
 const path=String(productId)+"/"+Date.now()+".webp";
 const {error:uploadError}=await supabaseClient.storage.from(PRODUCT_IMAGE_BUCKET).upload(path,blob,{contentType:"image/webp",cacheControl:"31536000",upsert:false});
 if(uploadError)throw uploadError;
 const {data}=supabaseClient.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path);
 const publicUrl=data?.publicUrl;
 if(!publicUrl)throw new Error("Foto terunggah, tetapi URL publik tidak tersedia.");
 const {error:updateError}=await supabaseClient.from("products").update({image_url:publicUrl,updated_at:new Date().toISOString()}).eq("id",productId);
 if(updateError){await supabaseClient.storage.from(PRODUCT_IMAGE_BUCKET).remove([path]);throw updateError;}
 const oldPath=productStoragePathFromUrl(oldUrl);
 if(oldPath&&oldPath!==path)await supabaseClient.storage.from(PRODUCT_IMAGE_BUCKET).remove([oldPath]);
 return publicUrl;
}
function posPrice(productId,channelId){const found=posState.prices.find(x=>x.product_id===productId&&x.channel_id===channelId);return found?Number(found.price):null;}
function renderPOS(){
 cleanupPOSOverlays();
 const page=document.querySelector("#pageContent");
 const channelOptions=posState.channels.map(c=>'<option value="'+c.id+'" '+(posState.channel?.id===c.id?'selected':'')+'>'+escapeHtml(c.name)+' · Komisi '+Number(c.commission_rate||0)+'%</option>').join("");
 const productCards=posState.products.map(p=>{
  const price=posPrice(p.id,posState.channel?.id);
  const unavailable=price===null;
  const sku=String(p.sku||"").toUpperCase();const cell=Math.max(0,Math.min(11,Number(sku.match(/(\d+)$/)?.[1]||1)-1));const col=cell%4,row=Math.floor(cell/4);const position=(col/3*100)+"% "+(row/2*100)+"%";const imageUrl=safeProductImageUrl(p.image_url);const thumb=imageUrl?'<img class="pos-product-image" src="'+escapeHtml(imageUrl)+'" alt="'+escapeHtml(p.name)+'" loading="lazy" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span class="pos-product-fallback" hidden style="background-position:'+position+'" role="img" aria-label="'+escapeHtml(p.name)+'"></span>':'<span class="pos-product-fallback" style="background-position:'+position+'" role="img" aria-label="'+escapeHtml(p.name)+'"></span>';return '<button class="pos-product '+(unavailable?'unavailable':'')+'" data-add-cart="'+p.id+'" '+(unavailable?'disabled':'')+'><span class="pos-product-thumb">'+thumb+'</span><span class="pos-product-info"><span class="pos-product-name">'+escapeHtml(p.name)+'</span><small>'+escapeHtml(p.sku)+'</small><strong>'+(unavailable?'Harga belum diatur':money(price))+'</strong></span></button>';
 }).join("");
 page.innerHTML='<div class="welcome-row pos-welcome"><div><div class="eyebrow">MATCHABOY PASID · CASHIER</div><h1>Point of Sale</h1><p>Pilih channel, tambahkan menu, lalu catat transaksi.</p></div></div><div class="pos-layout"><section class="panel pos-menu-panel"><div class="pos-toolbar"><div><h2>Pilih channel penjualan</h2><p>Harga mengikuti channel yang dipilih.</p></div><select id="posChannel" class="pos-select">'+channelOptions+'</select></div><div class="pos-products-grid">'+(productCards||'<p>Belum ada produk aktif.</p>')+'</div></section><aside class="panel pos-cart-panel" id="posCartPanel"><div class="panel-heading"><div><h2>Pesanan</h2><p id="cartCount">0 item</p></div><div class="pos-cart-heading-actions"><button class="text-button" id="clearCart">Kosongkan</button><button class="pos-cart-close" id="closeCartSheet" aria-label="Tutup pesanan">×</button></div></div><div id="cartItems" class="cart-items"><div class="cart-empty">Pilih minuman untuk memulai pesanan</div></div><div class="cart-summary" id="cartSummary"></div><div class="payment-label qr-camera-field"><span>Voucher Scratch &amp; Win (opsional)</span><input id="scratchVoucherCode" type="text" maxlength="80" placeholder="Token QR akan terisi otomatis" autocomplete="off" spellcheck="false" readonly><button type="button" class="secondary-button qr-camera-button" id="openVoucherCamera">▣ Scan dengan kamera</button><div class="qr-camera-panel" id="voucherCameraPanel" hidden><div id="voucherCameraReader"></div><p id="voucherCameraStatus">Arahkan kamera ke QR voucher pelanggan.</p><button type="button" class="text-button" id="closeVoucherCamera">Tutup kamera</button></div><small class="field-hint">Scan QR pelanggan langsung melalui kamera perangkat.</small></div><label class="payment-label">Metode pembayaran<select id="paymentMethod" class="pos-select"><option value="cash">Tunai</option><option value="qris">QRIS</option><option value="transfer">Transfer</option></select></label><label class="payment-label">Catatan (opsional)<textarea id="saleNotes" rows="2" placeholder="Catatan pesanan"></textarea></label><button class="primary-button checkout-button" id="checkoutButton" disabled>Konfirmasi pesanan &amp; pembayaran</button><p class="checkout-message" id="checkoutMessage" role="alert" aria-live="assertive" hidden></p><p class="pos-footnote">Pastikan pembayaran sudah diterima sebelum menekan tombol konfirmasi. Pesanan langsung tercatat Selesai dan Lunas.</p></aside></div><div class="pos-cart-backdrop" id="posCartBackdrop"></div><div class="pos-mobile-cartbar" id="posMobileCartbar"><div class="pos-mobile-cart-info"><span class="pos-mobile-cart-count" id="mobileCartCount">0</span><span><b>Pesanan</b><small id="mobileCartTotal">Belum ada item</small></span></div><button type="button" id="openCartSheet">Lihat pesanan <span>→</span></button></div>';
 if(window.matchMedia("(max-width: 760px)").matches){
  document.body.append(document.querySelector("#posCartPanel"),document.querySelector("#posCartBackdrop"),document.querySelector("#posMobileCartbar"));
 }
 document.querySelector("#posChannel").addEventListener("change",e=>{posState.channel=posState.channels.find(c=>c.id===e.target.value);posState.cart=[];renderPOS();});
 document.querySelectorAll("[data-add-cart]").forEach(btn=>btn.addEventListener("click",()=>addToCart(btn.dataset.addCart)));
 document.querySelector("#clearCart").addEventListener("click",()=>{posState.cart=[];renderCart();toggleCartSheet(false);const notes=document.querySelector("#saleNotes");if(notes)notes.value="";const payment=document.querySelector("#paymentMethod");if(payment)payment.value="cash";notify("Pesanan dikosongkan. Silakan pilih menu lagi.");});
 document.querySelector("#checkoutButton").addEventListener("click",submitSale);
 const cameraButton=document.querySelector("#openVoucherCamera");
 cameraButton?.addEventListener("click",startVoucherCamera);
 document.querySelector("#closeVoucherCamera")?.addEventListener("click",stopVoucherCamera);

 document.querySelector("#openCartSheet").addEventListener("click",()=>toggleCartSheet(true));
 document.querySelector("#closeCartSheet").addEventListener("click",()=>toggleCartSheet(false));
 document.querySelector("#posCartBackdrop").addEventListener("click",()=>toggleCartSheet(false));
 renderCart();
}
function addToCart(id){
 const product=posState.products.find(p=>p.id===id),price=posPrice(id,posState.channel.id);
 if(!product||price===null){notify("Harga produk untuk channel ini belum diatur.");return;}
 const item=posState.cart.find(x=>x.product.id===id);
 if(item)item.quantity++;else posState.cart.push({product,price,quantity:1});
 renderCart();
}
function renderCart(){
 const host=document.querySelector("#cartItems");if(!host)return;
 const count=posState.cart.reduce((n,x)=>n+x.quantity,0);
 const subtotal=posState.cart.reduce((n,x)=>n+x.price*x.quantity,0);
 const rate=Number(posState.channel?.commission_rate||0),fee=Math.round(subtotal*rate/100),net=subtotal-fee;
 document.querySelector("#cartCount").textContent=count+" item";
 host.innerHTML=posState.cart.length?posState.cart.map(x=>'<div class="cart-line"><div class="cart-line-main"><b>'+escapeHtml(x.product.name)+'</b><small>'+money(x.price)+' / cup</small></div><div class="qty-control"><button data-qty-minus="'+x.product.id+'">−</button><span>'+x.quantity+'</span><button data-qty-plus="'+x.product.id+'">+</button></div><strong>'+money(x.price*x.quantity)+'</strong></div>').join(""):'<div class="cart-empty">Pilih minuman untuk memulai pesanan</div>';
 host.querySelectorAll("[data-qty-minus]").forEach(b=>b.addEventListener("click",()=>changeQty(b.dataset.qtyMinus,-1)));
 host.querySelectorAll("[data-qty-plus]").forEach(b=>b.addEventListener("click",()=>changeQty(b.dataset.qtyPlus,1)));
 document.querySelector("#cartSummary").innerHTML='<div><span>Subtotal</span><b>'+money(subtotal)+'</b></div><div><span>Komisi '+rate+'%</span><b>'+money(fee)+'</b></div><div class="cart-net"><span>Estimasi diterima</span><b>'+money(net)+'</b></div>';
 document.querySelector("#checkoutButton").disabled=!posState.cart.length;
 const mobileCount=document.querySelector("#mobileCartCount"),mobileTotal=document.querySelector("#mobileCartTotal");
 if(mobileCount)mobileCount.textContent=String(count);
 if(mobileTotal)mobileTotal.textContent=posState.cart.length?money(subtotal):"Belum ada item";
 const mobileBar=document.querySelector("#posMobileCartbar");
 if(mobileBar)mobileBar.classList.toggle("has-items",count>0);
}
function cleanupPOSOverlays(){
 ["posCartPanel","posCartBackdrop","posMobileCartbar"].forEach(id=>{
  const node=document.getElementById(id);
  if(node&&node.parentElement===document.body)node.remove();
 });
 document.body.classList.remove("pos-sheet-open");
}
function toggleCartSheet(open){
 const panel=document.querySelector("#posCartPanel"),backdrop=document.querySelector("#posCartBackdrop");
 if(!panel||!backdrop)return;
 panel.classList.toggle("is-open",open);
 backdrop.classList.toggle("is-visible",open);
 document.body.classList.toggle("pos-sheet-open",open);
}
function changeQty(id,delta){const item=posState.cart.find(x=>x.product.id===id);if(!item)return;item.quantity+=delta;if(item.quantity<=0)posState.cart=posState.cart.filter(x=>x.product.id!==id);renderCart();}

let voucherQrScanner=null;
async function startVoucherCamera(){
 const panel=document.querySelector("#voucherCameraPanel");
 const status=document.querySelector("#voucherCameraStatus");
 if(!window.Html5Qrcode){notify("Modul kamera QR belum termuat. Muat ulang halaman.");return;}
 panel.hidden=false;
 status.textContent="Meminta izin kamera...";
 try{
  voucherQrScanner=new Html5Qrcode("voucherCameraReader");
  const cameras=await Html5Qrcode.getCameras();
  if(!cameras.length)throw new Error("Kamera tidak ditemukan pada perangkat ini.");
  const preferred=cameras.find(c=>/back|rear|environment|belakang/i.test(c.label))||cameras[cameras.length-1];
  await voucherQrScanner.start(
   preferred.id,
   {fps:10,qrbox:{width:230,height:230},aspectRatio:1},
   async decodedText=>{
    const token=String(decodedText||"").trim();
    if(!token)return;
    document.querySelector("#scratchVoucherCode").value=token;
    status.textContent="QR berhasil terbaca. Kamera ditutup.";
    await stopVoucherCamera();
    notify("QR voucher berhasil dipindai. Lanjutkan konfirmasi transaksi.");
   },
   ()=>{}
  );
  status.textContent="Arahkan kamera ke QR voucher pelanggan.";
 }catch(error){
  status.textContent=error.message||"Tidak dapat membuka kamera.";
  notify("Kamera gagal dibuka: "+status.textContent);
  if(voucherQrScanner){try{await voucherQrScanner.clear();}catch(_){}voucherQrScanner=null;}
 }
}
async function stopVoucherCamera(){
 if(voucherQrScanner){
  try{if(voucherQrScanner.isScanning)await voucherQrScanner.stop();}catch(_){}
  try{await voucherQrScanner.clear();}catch(_){}
  voucherQrScanner=null;
 }
 const panel=document.querySelector("#voucherCameraPanel");
 if(panel)panel.hidden=true;
}

async function submitSale(){
 if(!posState.cart.length)return;
 const voucherCode=document.querySelector("#scratchVoucherCode")?.value.trim();
 const button=document.querySelector("#checkoutButton");button.disabled=true;button.textContent="Menyimpan pesanan...";
 try{
  const payload={p_channel_code:posState.channel.code,p_payment_method:document.querySelector("#paymentMethod").value,p_items:posState.cart.map(x=>({product_id:x.product.id,quantity:x.quantity})),p_notes:document.querySelector("#saleNotes").value.trim()||null};
  const {data:created,error:createError}=await supabaseClient.rpc("create_sale",payload);
  if(createError)throw createError;
  const orderId=typeof created==="string"?created:(created?.order_id||created?.id||created?.sale_id);
  if(!orderId){notify("Pesanan tersimpan, tetapi ID transaksi tidak diterima. Periksa Orders untuk memastikan statusnya.");await loadOrders(true);return;}
  if(voucherCode){
   button.textContent="Memvalidasi voucher...";
   const {data:voucher,error:voucherError}=await supabaseClient.rpc("scratch_apply_voucher",{p_order_id:orderId,p_code:voucherCode,p_phone:null});
   if(voucherError||!voucher?.success){
    const {error:cancelError}=await supabaseClient.rpc("cancel_sale_order",{p_order_id:orderId,p_reason:"Voucher Scratch & Win gagal divalidasi"});
    const reason=voucherError?.message||"Voucher tidak dapat digunakan.";
    const cancelNote=cancelError?" Pesanan perlu diperiksa manual di Orders.":" Pesanan otomatis dibatalkan.";
    throw new Error(reason+cancelNote);
   }
  }
  button.textContent="Mengonfirmasi pembayaran...";
  const confirmation=await confirmSalePaymentSafely(orderId);
  if(!confirmation.success){
   posState.cart=[];
   notify("Pesanan sudah tersimpan, tetapi pembayaran belum terkonfirmasi. Jangan buat pesanan ulang. Owner dapat mencoba konfirmasi kembali dari menu Orders.");
   await loadOrders(true);return;
  }
  posState.cart=[];
  await stopVoucherCamera();
  const voucherInput=document.querySelector("#scratchVoucherCode");if(voucherInput)voucherInput.value="";
  const notesInput=document.querySelector("#saleNotes");if(notesInput)notesInput.value="";
  const paymentInput=document.querySelector("#paymentMethod");if(paymentInput)paymentInput.value="cash";
  cleanupPOSOverlays();
  document.body.classList.remove("pos-sheet-open");
  notify("Pesanan berhasil dikonfirmasi. Status Selesai dan Lunas.");
  await loadOrders(true);
 }catch(error){
  const message="Transaksi gagal: "+(error?.message||"Terjadi kesalahan.");
  const messageHost=document.querySelector("#checkoutMessage");
  if(messageHost){messageHost.textContent=message;messageHost.hidden=false;}
  notify(message);
  console.error("DrinkFlow checkout:",error);
  if(button){button.disabled=false;button.textContent="Konfirmasi pesanan & pembayaran";}
 }
}

async function loadOrderCreatorMap(orders){
 const ids=[...new Set((orders||[]).map(o=>o.created_by).filter(Boolean))];
 const map=new Map();
 if(!ids.length)return map;
 const {data,error}=await supabaseClient.rpc("get_order_creator_names",{p_user_ids:ids});
 if(error){console.warn("Nama pembuat pesanan tidak dapat dimuat:",error.message);return map;}
 (data||[]).forEach(row=>map.set(row.user_id,row.full_name||"Staf"));
 return map;
}
function orderCreatorLabel(order,creatorMap,channelMap){
 if(channelMap?.get(order.channel_id)==="Online Ordering")return "Pelanggan Online";
 return order.created_by?(creatorMap.get(order.created_by)||"Akun staf"):"Tidak tercatat (pesanan lama)";
}
async function loadOrders(openLatestReceipt=false){
 const page=document.querySelector("#pageContent");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID</div><h1>Orders</h1><p>Daftar transaksi dan konfirmasi pembayaran.</p></div><button class="secondary-button" id="refreshOrders">↻ Refresh</button></div><div class="panel">Memuat transaksi...</div>';
 const [orderResult,channelResult]=await Promise.all([
  supabaseClient.from("orders").select("*").order("created_at",{ascending:false}).limit(1000),
  supabaseClient.from("sales_channels").select("id,name")
 ]);
 if(orderResult.error||channelResult.error){
  page.innerHTML='<div class="panel"><h2>Gagal memuat transaksi</h2><p>'+escapeHtml(orderResult.error?.message||channelResult.error?.message)+'</p><button class="secondary-button" id="retryOrders">Coba lagi</button></div>';
  document.querySelector("#retryOrders").addEventListener("click",loadOrders);return;
 }
 const allOrders=orderResult.data||[],channels=channelResult.data||[],ids=allOrders.map(o=>o.id);
 let items=[];
 if(ids.length){
  const itemResult=await supabaseClient.from("order_items").select("order_id,product_name,quantity,subtotal").in("order_id",ids);
  if(itemResult.error){page.innerHTML='<div class="panel"><h2>Gagal memuat detail pesanan</h2><p>'+escapeHtml(itemResult.error.message)+'</p></div>';return;}
  items=itemResult.data||[];
 }
 const orders=dfFilterOrderStatus(dfFilterRows(allOrders,"created_at","orders"),"orders");
 const creatorMap=await loadOrderCreatorMap(orders);
 const channelMap=new Map(channels.map(c=>[c.id,c.name])),itemMap=new Map();
 items.forEach(i=>{if(!itemMap.has(i.order_id))itemMap.set(i.order_id,[]);itemMap.get(i.order_id).push(i);});
 const pending=orders.filter(o=>o.order_status==="pending").length;
 const rows=orders.map(o=>{
  const lines=(itemMap.get(o.id)||[]).map(i=>'<div class="order-item-line"><span>'+escapeHtml(i.product_name)+' × '+Number(i.quantity)+'</span><b>'+money(i.subtotal)+'</b></div>').join("");
  const labels={pending:"Menunggu pembayaran",processing:"Diproses",completed:"Selesai",cancelled:"Dibatalkan"};
  const date=o.created_at?new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(new Date(o.created_at)):"—";
  const payment={cash:"Tunai",qris:"QRIS",transfer:"Transfer"}[o.payment_method]||o.payment_method||"—";
  const customerPhone=String(o.customer_phone||"").replace(/\D/g,"");
  const whatsappPhone=customerPhone.startsWith("0")?"62"+customerPhone.slice(1):customerPhone;
  const customerInfo='<div class="order-customer-info"><strong>'+escapeHtml(o.customer_name||"Pelanggan")+'</strong>'+(customerPhone?'<span>WhatsApp: '+escapeHtml(o.customer_phone)+'</span><a class="secondary-button" href="https://wa.me/'+whatsappPhone+'" target="_blank" rel="noopener noreferrer">↗ Chat WhatsApp</a>':'<span>Nomor WhatsApp tidak tersedia</span>')+'</div>';
  return '<article class="order-card"><div class="order-card-top"><div><strong>'+escapeHtml(o.order_number)+'</strong>'+(o.is_test?'<span class="test-order-badge">TEST · INTERNAL</span>':'')+'<small>'+escapeHtml(channelMap.get(o.channel_id)||"Channel")+' · '+date+'</small><small class="order-creator">Dibuat oleh: <b>'+escapeHtml(orderCreatorLabel(o,creatorMap,channelMap))+'</b></small></div><span class="order-status '+escapeHtml(o.order_status)+'">'+escapeHtml(labels[o.order_status]||o.order_status)+'</span></div>'+customerInfo+'<div class="order-items">'+(lines||"<small>Detail item tidak tersedia.</small>")+'</div><div class="order-totals"><span>Total <b>'+money(o.total_amount)+'</b></span><span>Komisi <b>'+money(o.platform_fee)+'</b></span><span>Estimasi diterima <b>'+money(o.net_amount)+'</b></span></div><div class="order-card-bottom"><small>Pembayaran: '+escapeHtml(payment)+'</small>'+(o.fulfillment_type==="delivery"&&o.delivery_latitude!=null&&o.delivery_longitude!=null?'<a class="secondary-button location-button" href="https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(Number(o.delivery_latitude)+","+Number(o.delivery_longitude))+'" target="_blank" rel="noopener noreferrer">↗ Lihat lokasi</a>':'')+'<button type="button" class="secondary-button receipt-button" data-view-receipt="'+o.id+'">Lihat struk</button>'+(o.is_online_order&&o.payment_method==="qris"&&o.payment_status==="awaiting_verification"&&o.order_status==="pending"&&currentRole==="owner"?'<button type="button" class="primary-button verify-online-qris" data-verify-online-qris="'+o.id+'">Verifikasi QRIS</button>':(o.order_status==="pending"&&currentRole==="owner"&&!(o.is_online_order&&o.payment_method==="qris")?'<button class="primary-button confirm-payment" data-confirm-order="'+o.id+'">Konfirmasi pembayaran</button>':''))+(o.is_online_order&&o.fulfillment_type==="pickup"&&o.order_status==="processing"&&o.payment_status==="paid"&&currentRole==="owner"?'<button type="button" class="primary-button complete-online-pickup" data-complete-online-pickup="'+o.id+'">Selesaikan Pesanan</button>':'')+(o.is_online_order&&o.fulfillment_type==="delivery"&&o.order_status==="processing"&&o.payment_status==="paid"&&currentRole==="owner"?'<button type="button" class="primary-button complete-online-delivery" data-complete-online-delivery="'+o.id+'">Konfirmasi Delivery Selesai</button>':'')+(o.is_online_order&&o.fulfillment_type==="delivery"&&o.order_status==="completed"&&currentRole==="owner"&&!o.courier_expense_id?'<button type="button" class="secondary-button record-courier-expense" data-record-courier-expense="'+o.id+'">Catat bayar kurir · '+money(o.delivery_fee)+'</button>':'')+(o.courier_expense_id?'<small class="positive">Ongkir kurir tercatat sebagai biaya operasional</small>':'')+(["pending","completed"].includes(o.order_status)?'<button type="button" class="secondary-button cancel-order-button" data-cancel-order="'+o.id+'" data-cancel-status="'+o.order_status+'">Batalkan pesanan</button>':'')+'</div>'+(o.notes?'<p class="order-notes">Catatan: '+escapeHtml(o.notes)+'</p>':'')+'</article>';
 }).join("");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID</div><h1>Orders</h1><p>Kelola transaksi dan konfirmasi pembayaran.</p></div><button class="secondary-button" id="refreshOrders">↻ Refresh</button></div>'+dfDateFilterMarkup("orders")+dfOrderStatusMarkup("orders")+'<div class="order-summary"><div class="order-summary-card"><small>Total transaksi terbaru</small><strong>'+orders.length+'</strong></div><div class="order-summary-card"><small>Menunggu konfirmasi</small><strong>'+pending+'</strong></div><div class="order-summary-card"><small>Selesai</small><strong>'+orders.filter(o=>o.order_status==="completed").length+'</strong></div></div><div class="orders-list">'+(rows||'<div class="panel order-empty">Belum ada transaksi. Buat pesanan pertama dari Point of Sale.</div>')+'</div>';
 document.querySelector("#refreshOrders").addEventListener("click",loadOrders);
 dfBindDateFilter(page,"orders",loadOrders);
 dfBindOrderStatusFilter(page,"orders",loadOrders);
 document.querySelectorAll("[data-view-receipt]").forEach(b=>b.addEventListener("click",()=>showOrderReceipt(b.dataset.viewReceipt,orders, itemMap, channelMap,creatorMap)));
 document.querySelectorAll("[data-confirm-order]").forEach(b=>b.addEventListener("click",()=>confirmPayment(b.dataset.confirmOrder,b)));
 document.querySelectorAll("[data-verify-online-qris]").forEach(b=>b.addEventListener("click",()=>verifyOnlineQris(b.dataset.verifyOnlineQris,b)));
  document.querySelectorAll("[data-complete-online-pickup]").forEach(b=>b.addEventListener("click",()=>completeOnlinePickup(b.dataset.completeOnlinePickup,b)));
 document.querySelectorAll("[data-complete-online-delivery]").forEach(b=>b.addEventListener("click",()=>completeOnlineDelivery(b.dataset.completeOnlineDelivery,b)));
 document.querySelectorAll("[data-record-courier-expense]").forEach(b=>b.addEventListener("click",()=>recordOnlineCourierExpense(b.dataset.recordCourierExpense,b)));
 document.querySelectorAll("[data-cancel-order]").forEach(b=>b.addEventListener("click",()=>cancelOrder(b.dataset.cancelOrder,b.dataset.cancelStatus==="completed",b)));
 if(openLatestReceipt&&orders.length)showOrderReceipt(orders[0].id,orders,itemMap,channelMap);
}
async function completeOnlineDelivery(orderId,button){
 if(!await dfConfirm({title:"Konfirmasi delivery selesai?",message:"Pastikan pesanan sudah diterima pelanggan dan pembayaran sudah terverifikasi. Setelah selesai, status pesanan berubah menjadi Selesai dan biaya kurir dapat dicatat terpisah.",confirmText:"Ya, pesanan sudah diterima"}))return;
 button.disabled=true;button.textContent="Menyelesaikan...";
 try{
  const {data,error}=await supabaseClient.rpc("online_order_admin_action",{p_order_id:orderId,p_action:"complete"});
  if(error)throw error;
  if(!data?.success)throw new Error(data?.message||"Pesanan belum berhasil diselesaikan.");
  notify("Delivery berhasil diselesaikan. Catat ongkir setelah kurir benar-benar dibayar.");
  await loadOrders();
 }catch(error){
  notify("Gagal menyelesaikan delivery: "+(error?.message||"Terjadi kesalahan."));
  button.disabled=false;button.textContent="Konfirmasi Delivery Selesai";
 }
}
async function recordOnlineCourierExpense(orderId,button){
 if(!await dfConfirm({title:"Catat pembayaran ongkir?",message:"Sistem akan mencatat nominal ongkir pesanan sebagai pengeluaran dari Kas MATCHABOY. Gunakan hanya setelah kurir benar-benar dibayar.",confirmText:"Ya, kurir sudah dibayar"}))return;
 button.disabled=true;button.textContent="Mencatat...";
 const {data,error}=await supabaseClient.rpc("record_online_delivery_expense",{p_order_id:orderId});
 if(error){notify("Gagal mencatat ongkir: "+error.message);button.disabled=false;button.textContent="Catat bayar kurir";return;}
 notify("Pembayaran kurir tercatat sebagai biaya operasional.");await loadOrders();
}
async function loadSalesHistory(){
 const page=document.querySelector("#pageContent");
 const range=dfDateRange("salesHistory"),today=dfDayOffset(0);
 const from=range.preset==="all"?"":(range.from||today),to=range.preset==="all"?"":(range.to||today);
 const start=from?from+"T00:00:00+07:00":"2000-01-01T00:00:00+07:00";
 const end=to?new Date(new Date(to+"T00:00:00+07:00").getTime()+86400000).toISOString():"2100-01-01T00:00:00+07:00";
 const rangeLabel=from&&to?(from===to?new Intl.DateTimeFormat("id-ID",{dateStyle:"long",timeZone:"Asia/Jakarta"}).format(new Date(from+"T12:00:00+07:00")):from+" s.d. "+to):(from?"Mulai "+from:(to?"Sampai "+to:"Semua tanggal"));
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · CASHIER</div><h1>Riwayat Penjualan</h1><p>Rekap transaksi, total penjualan, dan metode pembayaran berdasarkan periode.</p></div><button class="secondary-button" id="refreshSalesHistory">↻ Refresh</button></div>'+dfDateFilterMarkup("salesHistory")+dfOrderStatusMarkup("salesHistory")+'<div class="panel">Memuat riwayat penjualan...</div>';
 const [orderResult,channelResult]=await Promise.all([
  supabaseClient.from("orders").select("*").eq("is_test",false).gte("created_at",start).lt("created_at",end).order("created_at",{ascending:false}).limit(1000),
  supabaseClient.from("sales_channels").select("id,name")
 ]);
 if(orderResult.error||channelResult.error){
  page.innerHTML='<div class="panel"><h2>Riwayat belum bisa dimuat</h2><p>'+escapeHtml(orderResult.error?.message||channelResult.error?.message)+'</p><button class="secondary-button" id="retrySalesHistory">Coba lagi</button></div>';
  page.querySelector("#retrySalesHistory").onclick=loadSalesHistory;return;
 }
 const orders=dfFilterOrderStatus(orderResult.data||[],"salesHistory"),channels=channelResult.data||[],ids=orders.map(o=>o.id);
 const creatorMap=await loadOrderCreatorMap(orders);
 let items=[];
 if(ids.length){
  const result=await supabaseClient.from("order_items").select("order_id,product_name,quantity,subtotal").in("order_id",ids);
  if(result.error){page.innerHTML='<div class="panel"><h2>Detail penjualan gagal dimuat</h2><p>'+escapeHtml(result.error.message)+'</p></div>';return;}
  items=result.data||[];
 }
 const channelMap=new Map(channels.map(c=>[c.id,c.name])),itemMap=new Map();
 items.forEach(i=>{if(!itemMap.has(i.order_id))itemMap.set(i.order_id,[]);itemMap.get(i.order_id).push(i);});
 const completed=orders.filter(o=>o.order_status==="completed");
 const revenue=completed.reduce((n,o)=>n+orderProductRevenue(o),0);
 const pending=orders.filter(o=>o.order_status==="pending").length;
 const paymentLabels={cash:"Tunai",qris:"QRIS",transfer:"Transfer"};
 const paymentSummary=["cash","qris","transfer"].map(method=>({method,label:paymentLabels[method],count:completed.filter(o=>o.payment_method===method).length,total:completed.filter(o=>o.payment_method===method).reduce((n,o)=>n+Number(o.total_amount||0),0)}));
 const rows=orders.map(o=>{
  const lines=(itemMap.get(o.id)||[]).map(i=>'<div class="history-item-line"><span>'+escapeHtml(i.product_name)+' × '+Number(i.quantity)+'</span><b>'+money(i.subtotal)+'</b></div>').join("");
  const statusLabels={pending:"Menunggu",processing:"Diproses",completed:"Selesai",cancelled:"Dibatalkan"};
  const date=o.created_at?new Intl.DateTimeFormat("id-ID",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Jakarta"}).format(new Date(o.created_at)):"—";
  return '<article class="history-sale-card"><div class="history-sale-head"><div><strong>'+escapeHtml(o.order_number||"Transaksi")+'</strong><small>'+date+' · '+escapeHtml(channelMap.get(o.channel_id)||"Channel")+'</small><small class="order-creator">Dibuat oleh: <b>'+escapeHtml(orderCreatorLabel(o,creatorMap,channelMap))+'</b></small></div><span class="order-status '+escapeHtml(o.order_status)+'">'+escapeHtml(statusLabels[o.order_status]||o.order_status)+'</span></div><div class="history-sale-items">'+(lines||'<small class="muted">Detail item tidak tersedia.</small>')+'</div><div class="history-sale-foot"><span>'+escapeHtml(paymentLabels[o.payment_method]||o.payment_method||"—")+'</span><strong>'+money(o.total_amount)+'</strong>'+(o.fulfillment_type==="delivery"&&o.delivery_latitude!=null&&o.delivery_longitude!=null?'<a class="table-action location-button" href="https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(Number(o.delivery_latitude)+","+Number(o.delivery_longitude))+'" target="_blank" rel="noopener noreferrer">↗ Lihat lokasi</a>':'')+'<button class="table-action" data-history-receipt="'+o.id+'">Lihat struk</button></div></article>';
 }).join("");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · CASHIER</div><h1>Riwayat Penjualan</h1><p>Rekap transaksi dan rincian setiap pesanan.</p></div><button class="secondary-button" id="refreshSalesHistory">↻ Refresh</button></div>'+dfDateFilterMarkup("salesHistory")+dfOrderStatusMarkup("salesHistory")+'<div class="sales-history-metrics"><article class="metric-card"><div class="metric-top"><span>Penjualan selesai</span></div><strong>'+money(revenue)+'</strong><small class="muted">Hanya transaksi berstatus selesai · '+escapeHtml(rangeLabel)+'</small></article><article class="metric-card"><div class="metric-top"><span>Total transaksi</span></div><strong>'+orders.length+'</strong><small class="muted">Semua status pada periode ini</small></article><article class="metric-card"><div class="metric-top"><span>Menunggu pembayaran</span></div><strong>'+pending+'</strong><small class="muted">Perlu tindak lanjut Owner</small></article></div><div class="sales-history-payments">'+paymentSummary.map(x=>'<div class="panel"><small>'+x.label+'</small><strong>'+money(x.total)+'</strong><span>'+x.count+' transaksi selesai</span></div>').join("")+'</div><div class="history-list-heading"><h2>Daftar transaksi</h2><span>'+escapeHtml(rangeLabel)+'</span></div><div class="sales-history-list">'+(rows||'<div class="panel order-empty">Belum ada penjualan pada periode ini.</div>')+'</div>';
 dfBindDateFilter(page,"salesHistory",loadSalesHistory);
 dfBindOrderStatusFilter(page,"salesHistory",loadSalesHistory);
 page.querySelector("#refreshSalesHistory").addEventListener("click",loadSalesHistory);
 page.querySelectorAll("[data-history-receipt]").forEach(b=>b.addEventListener("click",()=>showOrderReceipt(b.dataset.historyReceipt,orders,itemMap,channelMap,creatorMap)));
}
function showOrderReceipt(orderId,orders,itemMap,channelMap,creatorMap=new Map()){
 const order=orders.find(x=>x.id===orderId);if(!order){notify("Data transaksi tidak ditemukan.");return;}
 const lines=itemMap.get(order.id)||[];
 const date=order.created_at?new Intl.DateTimeFormat("id-ID",{weekday:"short",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Jakarta"}).format(new Date(order.created_at)):"—";
 const payment={cash:"Tunai",qris:"QRIS",transfer:"Transfer"}[order.payment_method]||order.payment_method||"—";
 const status={pending:"Menunggu pembayaran",processing:"Diproses",completed:"Selesai",cancelled:"Dibatalkan"}[order.order_status]||order.order_status;
 const host=document.createElement("div");host.className="receipt-backdrop";host.id="receiptModal";
 host.innerHTML='<section class="receipt-modal" role="dialog" aria-modal="true" aria-label="Struk transaksi"><div class="receipt-actions"><button type="button" class="secondary-button" id="receiptClose">Tutup</button><button type="button" class="secondary-button" id="receiptShare">Bagikan</button><button type="button" class="primary-button" id="receiptPrint">Cetak / PDF</button></div><div class="receipt-paper" id="receiptPaper"><header class="receipt-brand"><span class="receipt-mark">d.</span><h2>drinkflow</h2><small>MATCHABOY PASID</small><b>STRUK PEMBELIAN</b></header><div class="receipt-rule"></div><div class="receipt-meta"><span>No. Transaksi</span><b>'+escapeHtml(order.order_number||"—")+'</b></div><div class="receipt-meta"><span>Tanggal</span><b>'+escapeHtml(date)+'</b></div><div class="receipt-meta"><span>Channel</span><b>'+escapeHtml(channelMap.get(order.channel_id)||"—")+'</b></div><div class="receipt-meta"><span>Dibuat oleh</span><b>'+escapeHtml(orderCreatorLabel(order,creatorMap,channelMap))+'</b></div><div class="receipt-meta"><span>Status</span><b>'+escapeHtml(status)+'</b></div><div class="receipt-rule"></div><div class="receipt-items">'+(lines.map(i=>'<div class="receipt-item"><div><b>'+escapeHtml(i.product_name)+'</b><small>'+Number(i.quantity)+' × '+money(Number(i.quantity)?Number(i.subtotal)/Number(i.quantity):i.subtotal)+'</small></div><strong>'+money(i.subtotal)+'</strong></div>').join("")||'<small>Detail item tidak tersedia.</small>')+'</div><div class="receipt-rule"></div><div class="receipt-meta"><span>Subtotal</span><b>'+money(order.subtotal)+'</b></div><div class="receipt-meta"><span>Diskon</span><b>'+money(order.discount_amount)+'</b></div><div class="receipt-meta"><span>Komisi channel</span><b>'+money(order.platform_fee)+'</b></div><div class="receipt-total"><span>TOTAL</span><strong>'+money(order.total_amount)+'</strong></div><div class="receipt-meta"><span>Pembayaran</span><b>'+escapeHtml(payment)+'</b></div><div class="receipt-meta"><span>Estimasi diterima</span><b>'+money(order.net_amount)+'</b></div>'+(order.notes?'<div class="receipt-note">Catatan: '+escapeHtml(order.notes)+'</div>':'')+'<div class="receipt-rule"></div><footer class="receipt-thanks"><b>Terima kasih sudah membeli!</b><span>Enjoy your matcha 💚</span></footer></div></section>';
 document.body.appendChild(host);
 const close=()=>host.remove();
 host.querySelector("#receiptClose").onclick=close;
 host.addEventListener("click",e=>{if(e.target===host)close();});
 host.querySelector("#receiptPrint").onclick=()=>{document.body.classList.add("printing-receipt");window.print();document.body.classList.remove("printing-receipt");};
 host.querySelector("#receiptShare").onclick=async()=>{
  const textContent=["DRINKFLOW — MATCHABOY PASID","STRUK PEMBELIAN","No. "+(order.order_number||"—"),date,...lines.map(i=>i.product_name+" × "+i.quantity+" — "+money(i.subtotal)),"TOTAL: "+money(order.total_amount),"Pembayaran: "+payment,"Terima kasih sudah membeli!"].join("\n");
  try{if(navigator.share)await navigator.share({title:"Struk "+(order.order_number||""),text:textContent});else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(textContent);notify("Ringkasan struk disalin.");}else throw new Error("Fitur berbagi tidak tersedia di browser ini.");}
  catch(error){if(error.name!=="AbortError")notify("Tidak dapat membagikan struk: "+error.message);}
 };
}
function dfConfirm({title,message,confirmText="Ya, lanjutkan",danger=false}={}){
 return new Promise(resolve=>{
  const host=document.createElement("div");host.className="df-dialog-backdrop";
  const panel=document.createElement("section");panel.className="df-dialog";panel.setAttribute("role","dialog");panel.setAttribute("aria-modal","true");
  panel.innerHTML='<div class="df-dialog-icon">'+(danger?"!":"✓")+'</div><div class="df-dialog-eyebrow">DRINKFLOW · KONFIRMASI</div><h2></h2><p></p><div class="df-dialog-actions"><button type="button" class="df-dialog-secondary" data-cancel>Batal</button><button type="button" class="df-dialog-danger" data-confirm></button></div>';
  panel.querySelector("h2").textContent=title||"Konfirmasi tindakan";panel.querySelector("p").textContent=message||"Lanjutkan tindakan ini?";panel.querySelector("[data-confirm]").textContent=confirmText;
  host.appendChild(panel);document.body.appendChild(host);
  const finish=value=>{host.remove();document.removeEventListener("keydown",onKey);resolve(value);};
  const onKey=e=>{if(e.key==="Escape")finish(false);if(e.key==="Enter")finish(true);};
  host.addEventListener("click",e=>{if(e.target===host)finish(false);});
  panel.querySelector("[data-cancel]").onclick=()=>finish(false);panel.querySelector("[data-confirm]").onclick=()=>finish(true);
  document.addEventListener("keydown",onKey);panel.querySelector("[data-confirm]").focus();
 });
}
function dfPayrollPaymentDialog(accounts,defaultAccountIndex){
 return new Promise(resolve=>{
  const host=document.createElement("div");host.className="df-dialog-backdrop";
  const panel=document.createElement("section");panel.className="df-dialog";panel.setAttribute("role","dialog");panel.setAttribute("aria-modal","true");
  panel.innerHTML='<div class="df-dialog-icon">↗</div><div class="df-dialog-eyebrow">PAYROLL · PEMBAYARAN</div><h2>Catat pembayaran gaji</h2><p>Periksa metode dan sumber dana sebelum menandai gaji sebagai dibayar.</p><label for="dfPayMethod">Metode pembayaran</label><select id="dfPayMethod"><option value="transfer">Transfer</option><option value="cash">Tunai</option></select><label for="dfPayAccount" style="margin-top:14px">Sumber dana</label><select id="dfPayAccount"></select><label for="dfPayReference" style="margin-top:14px">Catatan / referensi (opsional)</label><input id="dfPayReference" type="text" maxlength="120" placeholder="Nomor referensi atau catatan"><small class="df-dialog-hint" data-error role="alert"></small><div class="df-dialog-actions"><button type="button" class="df-dialog-secondary" data-cancel>Batal</button><button type="button" class="df-dialog-danger" data-confirm>Tandai sudah dibayar</button></div>';
  const accountSelect=panel.querySelector("#dfPayAccount");
  accounts.forEach((account,index)=>{const option=document.createElement("option");option.value=String(index);option.textContent=account.name;accountSelect.appendChild(option);});
  accountSelect.value=String(defaultAccountIndex);
  host.appendChild(panel);document.body.appendChild(host);
  const finish=value=>{host.remove();document.removeEventListener("keydown",onKey);resolve(value);};
  const onKey=e=>{if(e.key==="Escape")finish(null);if(e.key==="Enter"&&e.target.tagName!=="TEXTAREA"){e.preventDefault();panel.querySelector("[data-confirm]").click();}};
  host.addEventListener("click",e=>{if(e.target===host)finish(null);});
  panel.querySelector("[data-cancel]").onclick=()=>finish(null);
  panel.querySelector("[data-confirm]").onclick=()=>{const selected=accounts[Number(accountSelect.value)];if(!selected){panel.querySelector("[data-error]").textContent="Pilih sumber dana yang valid.";return;}finish({method:panel.querySelector("#dfPayMethod").value,account:selected,reference:panel.querySelector("#dfPayReference").value.trim()||null});};
  document.addEventListener("keydown",onKey);panel.querySelector("#dfPayMethod").focus();
 });
}
function showCancelOrderDialog(isCompleted){
 return new Promise(resolve=>{
  const host=document.createElement("div");host.className="df-dialog-backdrop";
  const paymentCheck=isCompleted?'<label class="cancel-payment-check"><input id="cancelPaymentReconciled" type="checkbox"><span>Saya memastikan pembayaran untuk order ini <b>tidak lagi menjadi penerimaan order ini</b> (belum diterima, sudah dikembalikan, atau sudah dialihkan ke order pengganti).</span></label><small class="df-dialog-hint">Jika uang masih diterima dan belum direfund/dialihkan, jangan centang. Selesaikan koreksi pembayaran terlebih dahulu.</small>':'<small class="df-dialog-hint">Order yang masih pending belum dicatat sebagai pemasukan Finance.</small>';
  host.innerHTML='<section class="df-dialog" role="dialog" aria-modal="true" aria-labelledby="cancelDialogTitle"><div class="df-dialog-icon">!</div><div class="df-dialog-eyebrow">KONFIRMASI PEMBATALAN</div><h2 id="cancelDialogTitle">Batalkan pesanan?</h2><p>Status pesanan akan berubah menjadi <b>Dibatalkan</b>. Riwayat transaksi tetap tersimpan.</p>'+paymentCheck+'<label for="cancelOrderReason">Alasan pembatalan <span>*</span></label><textarea id="cancelOrderReason" rows="3" maxlength="300" placeholder="Contoh: Salah input pesanan..." required></textarea><small class="df-dialog-reason-hint">Alasan ini akan disimpan dalam riwayat pembatalan.</small><div class="df-dialog-actions"><button type="button" class="df-dialog-secondary" data-dialog-cancel>Batal</button><button type="button" class="df-dialog-danger" data-dialog-confirm>Ya, batalkan</button></div></section>';
  document.body.appendChild(host);const input=host.querySelector("#cancelOrderReason"),confirmButton=host.querySelector("[data-dialog-confirm]");
  const finish=value=>{host.remove();document.removeEventListener("keydown",onKey);resolve(value);};
  const onKey=e=>{if(e.key==="Escape")finish(null);if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();confirmButton.click();}};
  host.addEventListener("click",e=>{if(e.target===host)finish(null);});
  host.querySelector("[data-dialog-cancel]").onclick=()=>finish(null);
  confirmButton.onclick=()=>{const reason=input.value.trim(),checked=!isCompleted||host.querySelector("#cancelPaymentReconciled")?.checked;if(!reason){host.querySelector(".df-dialog-reason-hint").textContent="Isi alasan pembatalan terlebih dahulu.";input.focus();return;}if(!checked){host.querySelector(".df-dialog-hint").textContent="Konfirmasi dulu bahwa pembayaran tidak lagi menjadi penerimaan order ini.";return;}finish({reason,removePaymentRecord:isCompleted});};
  document.addEventListener("keydown",onKey);input.focus();
 });
}
async function cancelOrder(orderId,isCompleted,button){
 const confirmation=await showCancelOrderDialog(isCompleted);
 if(confirmation===null)return;
 button.disabled=true;button.textContent="Membatalkan...";
 try{
  const {data,error}=await supabaseClient.rpc("cancel_sale_order",{p_order_id:orderId,p_reason:confirmation.reason,p_remove_payment_record:confirmation.removePaymentRecord});
  if(error)throw error;
  if(!data?.success)throw new Error("Pembatalan tidak berhasil.");
  notify(isCompleted?"Pesanan dibatalkan dan pencatatan pembayaran terkait dikoreksi.":"Pesanan berhasil dibatalkan. Riwayat pembatalan tersimpan.");await loadOrders();
 }catch(error){notify("Gagal membatalkan pesanan: "+error.message);button.disabled=false;button.textContent="Batalkan pesanan";}
}

async function verifyOnlineQris(orderId,button){
 if(!await dfConfirm({title:"Verifikasi pembayaran QRIS?",message:"Pastikan dana QRIS benar-benar sudah masuk ke rekening atau merchant MATCHABOY. Jangan verifikasi hanya berdasarkan screenshot atau bukti transfer dari pelanggan.",confirmText:"Ya, dana sudah masuk"}))return;
 button.disabled=true;button.textContent="Memverifikasi...";
 try{
  const {data,error}=await supabaseClient.rpc("online_order_admin_action",{p_order_id:orderId,p_action:"verify_payment"});
  if(error)throw error;
  if(!data?.success)throw new Error(data?.message||"Verifikasi QRIS tidak berhasil.");
  notify("Pembayaran QRIS terverifikasi. Pesanan masuk ke tahap persiapan.");
  await loadOrders();
 }catch(error){
  notify("Gagal verifikasi QRIS: "+(error?.message||"Terjadi kesalahan."));
  button.disabled=false;button.textContent="Verifikasi QRIS";
 }
}

async function completeOnlinePickup(orderId,button){
  if(!await dfConfirm({title:"Selesaikan pesanan pickup?",message:"Pastikan minuman sudah diserahkan langsung kepada pelanggan. Setelah selesai, pesanan tidak bisa diproses kembali.",confirmText:"Ya, sudah diserahkan"}))return;
  button.disabled=true;button.textContent="Menyelesaikan...";
  try{
   const {data,error}=await supabaseClient.rpc("online_order_admin_action",{p_order_id:orderId,p_action:"complete"});
   if(error)throw error;
   if(!data?.success)throw new Error(data?.message||"Pesanan belum berhasil diselesaikan.");
   notify("Pesanan pickup berhasil diselesaikan.");
   await loadOrders();
  }catch(error){
   notify("Gagal menyelesaikan pesanan: "+(error?.message||"Terjadi kesalahan."));
   button.disabled=false;button.textContent="Selesaikan Pesanan";
  }
}

async function confirmSalePaymentSafely(orderId){
 // Recheck first so a retry after a network timeout cannot create duplicate cash entries.
 const readOrder=async()=>{
  const {data,error}=await supabaseClient.from("orders").select("id,order_status").eq("id",orderId).maybeSingle();
  if(error)throw error;
  if(!data)throw new Error("Transaksi tidak ditemukan atau akses tidak tersedia.");
  return data.order_status;
 };
 let status=await readOrder();
 if(status==="completed")return {success:true,alreadyCompleted:true};
 if(status!=="pending")throw new Error("Status transaksi saat ini: "+status+". Konfirmasi hanya dapat dilakukan untuk transaksi Menunggu.");
 const {data,error}=await supabaseClient.rpc("confirm_sale_payment",{p_order_id:orderId});
 if(!error&&data?.success)return {success:true,alreadyCompleted:false};
 // RPC may have committed even when the browser lost its response. Verify before offering another attempt.
 status=await readOrder();
 if(status==="completed")return {success:true,alreadyCompleted:true};
 throw error||new Error(data?.message||"Konfirmasi belum berhasil. Status transaksi masih "+status+".");
}

async function confirmPayment(orderId,button){
 if(!await dfConfirm({title:"Konfirmasi pembayaran?",message:"Pastikan pembayaran benar-benar sudah diterima sebelum transaksi diselesaikan. Jika sebelumnya konfirmasi timeout, sistem akan memeriksa status terbaru agar tidak mencatat kas dua kali.",confirmText:"Ya, konfirmasi"}))return;
 button.disabled=true;button.textContent="Memeriksa pembayaran...";
 try{
  const result=await confirmSalePaymentSafely(orderId);
  notify(result.alreadyCompleted?"Transaksi ternyata sudah selesai. Tidak ada pencatatan kas tambahan.":"Pembayaran berhasil dikonfirmasi dan dicatat.");
  await loadOrders();
 }catch(error){notify("Gagal konfirmasi: "+(error?.message||"Terjadi kesalahan."));button.disabled=false;button.textContent="Konfirmasi pembayaran";}
}


async function loadPurchasing(){
 const page=document.querySelector("#pageContent");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · INVENTORY CONTROL</div><h1>Purchasing</h1><p>Kelola pembelian bahan baku dan penerimaan barang.</p></div><button class="primary-button" id="newPurchase">＋ Pembelian baru</button></div><div class="panel">Memuat data pembelian...</div>';
 const [purchases,suppliers,ingredients,cashAccounts]=await Promise.all([
  supabaseClient.from("purchases").select("*").order("created_at",{ascending:false}).limit(1000),
  supabaseClient.from("suppliers").select("id,name,is_active").eq("is_active",true).order("name"),
  supabaseClient.from("ingredients").select("id,sku,name,unit,stock_quantity,average_cost,is_active").eq("is_active",true).order("name"),
  supabaseClient.from("cash_accounts").select("id,code,name,is_active,opening_balance_set").eq("is_active",true).order("code")
 ]);
 const err=[purchases,suppliers,ingredients,cashAccounts].find(x=>x.error);
 if(err){page.innerHTML='<div class="panel"><h2>Gagal memuat Purchasing</h2><p>'+escapeHtml(err.error.message)+'</p><button class="secondary-button" id="retryPurchasing">Coba lagi</button></div>';document.querySelector("#retryPurchasing").onclick=loadPurchasing;return;}
 const readyAccounts=(cashAccounts.data||[]).filter(x=>x.opening_balance_set);
 const cashAccountMap=new Map((cashAccounts.data||[]).map(x=>[x.id,x.name]));
 const allPurchases=purchases.data||[],supplierMap=new Map((suppliers.data||[]).map(s=>[s.id,s.name])),ids=allPurchases.map(x=>x.id);
 let items=[];
 if(ids.length){const r=await supabaseClient.from("purchase_items").select("purchase_id,ingredient_id,quantity,unit,unit_cost,subtotal,purchase_quantity,purchase_unit,conversion_factor,purchase_unit_cost").in("purchase_id",ids);if(r.error){page.innerHTML='<div class="panel"><h2>Gagal memuat rincian pembelian</h2><p>'+escapeHtml(r.error.message)+'</p></div>';return;}items=r.data||[];}
 const list=dfFilterRows(allPurchases,"purchase_date","purchasing");
 const ingredientMap=new Map((ingredients.data||[]).map(x=>[x.id,x.name]));
 const itemMap=new Map();items.forEach(x=>{if(!itemMap.has(x.purchase_id))itemMap.set(x.purchase_id,[]);itemMap.get(x.purchase_id).push(x);});
 const draftCount=list.filter(x=>x.purchase_status==="draft").length,receivedCount=list.filter(x=>x.purchase_status==="received").length,totalReceived=list.filter(x=>x.purchase_status==="received").reduce((n,x)=>n+Number(x.total_amount||0),0);
 const statusLabel={draft:"Draft",received:"Diterima",cancelled:"Dibatalkan"};
 const rows=list.map(p=>{const lines=(itemMap.get(p.id)||[]).map(x=>'<div class="purchase-item-preview"><span>'+escapeHtml(ingredientMap.get(x.ingredient_id)||"Bahan")+' · '+Number(x.purchase_quantity??x.quantity)+' '+escapeHtml(x.purchase_unit??x.unit)+' → '+Number(x.quantity)+' '+escapeHtml(x.unit)+'</span><b>'+money(x.subtotal)+'</b></div>').join("");const date=p.purchase_date?new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeZone:"Asia/Jakarta"}).format(new Date(p.purchase_date+"T12:00:00+07:00")):"—";return '<article class="purchase-card"><div class="purchase-card-head"><div><strong>'+escapeHtml(p.purchase_number)+'</strong><small>'+date+' · '+escapeHtml(supplierMap.get(p.supplier_id)||"Tanpa supplier")+' · Dibayar dari '+escapeHtml(cashAccountMap.get(p.payment_account_id)||"Belum tercatat")+'</small></div><span class="purchase-status '+escapeHtml(p.purchase_status)+'">'+(statusLabel[p.purchase_status]||escapeHtml(p.purchase_status))+'</span></div><div class="purchase-lines">'+lines+'</div><div class="purchase-card-foot"><strong>'+money(p.total_amount)+'</strong>'+(p.purchase_status==="draft"?'<button class="primary-button receive-purchase" data-receive-purchase="'+p.id+'">Terima barang</button>':'<small class="muted">'+(p.purchase_status==="received"?"Stok sudah diperbarui":"Tidak ada tindakan")+'</small>')+'</div>'+(p.notes?'<p class="purchase-note">'+escapeHtml(p.notes)+'</p>':'')+'</article>';}).join("");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · INVENTORY CONTROL</div><h1>Purchasing</h1><p>Buat draft pembelian, lalu terima barang saat bahan tiba.</p></div><button class="primary-button" id="newPurchase">＋ Pembelian baru</button></div>'+dfDateFilterMarkup("purchasing")+'<div class="metric-grid"><article class="metric-card"><div class="metric-top"><span>Draft menunggu</span></div><strong>'+draftCount+'</strong><small class="muted">Belum menambah stok</small></article><article class="metric-card"><div class="metric-top"><span>Pembelian diterima</span></div><strong>'+receivedCount+'</strong><small class="muted">Sudah masuk persediaan</small></article><article class="metric-card"><div class="metric-top"><span>Nilai pembelian diterima</span></div><strong>'+money(totalReceived)+'</strong><small class="muted">Dari 50 transaksi terbaru</small></article><article class="metric-card"><div class="metric-top"><span>Bahan baku aktif</span></div><strong>'+(ingredients.data||[]).length+'</strong><small class="muted">Terdaftar di inventory</small></article></div><div class="panel"><div class="panel-heading"><div><h2>Riwayat pembelian</h2><p>50 pembelian terbaru</p></div><button class="text-button" id="refreshPurchasing">↻ Refresh</button></div><div class="purchase-list">'+(rows||'<div class="order-empty">Belum ada pembelian.</div>')+'</div></div><div id="purchaseEditor"></div>';
 document.querySelector("#newPurchase").onclick=()=>openPurchaseEditor(ingredients.data||[],suppliers.data||[],readyAccounts);
 document.querySelector("#refreshPurchasing").onclick=loadPurchasing;
 dfBindDateFilter(page,"purchasing",loadPurchasing);
 document.querySelectorAll("[data-receive-purchase]").forEach(b=>b.onclick=()=>receivePurchase(b.dataset.receivePurchase,b));
}
function openPurchaseEditor(ingredients,suppliers,accounts){
 const host=document.querySelector("#purchaseEditor");
 const ingredientOptions=ingredients.map(i=>'<option value="'+i.id+'" data-unit="'+escapeHtml(i.unit)+'">'+escapeHtml(i.name)+' ('+escapeHtml(i.unit)+')</option>').join("");
 const supplierOptions='<option value="">Tanpa supplier</option>'+suppliers.map(s=>'<option value="'+s.id+'">'+escapeHtml(s.name)+'</option>').join("");
 const cashAccountOptions=accounts.map(x=>'<option value="'+x.id+'">'+escapeHtml(x.name)+'</option>').join("");
 host.innerHTML='<div class="editor-backdrop"><form class="purchase-editor" id="purchaseForm"><div class="editor-heading"><div><div class="eyebrow">PURCHASING</div><h2>Pembelian baru</h2><p>Pembayaran langsung dicatat dari sumber dana yang dipilih. Stok hanya bertambah setelah barang diterima.</p></div><button type="button" class="icon-close" id="closePurchaseEditor">×</button></div><label class="purchase-form-label">Supplier<select name="supplier_id">'+supplierOptions+'</select></label><label class="purchase-form-label">Dibayar dari<select name="cash_account_id" required>'+(cashAccountOptions||'<option value="">Atur saldo awal di Finance terlebih dahulu</option>')+'</select></label><label class="purchase-form-label">Metode pembayaran<select name="payment_method" required><option value="transfer">Transfer</option><option value="cash">Tunai</option><option value="qris">QRIS</option></select></label><div class="purchase-form-label"><span>Item pembelian</span><div id="purchaseLineRows"></div><button type="button" class="secondary-button add-purchase-line" id="addPurchaseLine">＋ Tambah bahan</button></div><label class="purchase-form-label">Catatan<textarea name="notes" rows="2" placeholder="Nomor nota atau catatan pembelian (opsional)"></textarea></label><div class="purchase-total"><span>Total pembelian</span><strong id="purchaseTotal">Rp0</strong></div><div class="editor-actions"><button type="button" class="secondary-button" id="cancelPurchaseEditor">Batal</button><button type="submit" class="primary-button" id="savePurchase">Simpan draft</button></div><p class="editor-message" id="purchaseMessage"></p></form></div>';
 const rows=document.querySelector("#purchaseLineRows");
 const packageChoices=(ingredient)=>{
  const name=(ingredient?.name||"").toLowerCase(),unit=ingredient?.unit||"";
  if(name.includes("yakult"))return [{label:"Bungkus isi 5 pcs",unit:"bungkus-5",factor:5},{label:"Pcs",unit:"pcs",factor:1}];
  if(name.includes("hydrococo"))return [{label:"Botol 250 ml",unit:"botol-250ml",factor:250},{label:"Mililiter",unit:"ml",factor:1}];
  if(name.includes("uht"))return [{label:"Kotak 1 liter",unit:"kotak",factor:1000},{label:"Karton 12 × 1 liter",unit:"karton",factor:12000},{label:"Liter",unit:"liter",factor:1000},{label:"Mililiter",unit:"ml",factor:1}];
  if(name.includes("susu kental manis")||name.includes("skm"))return [{label:"Kaleng 370 ml",unit:"kaleng",factor:370},{label:"Dus 48 × 370 ml",unit:"dus",factor:17760},{label:"Liter",unit:"liter",factor:1000},{label:"Mililiter",unit:"ml",factor:1}];
  if(name.includes("matcha")||name.includes("bubuk"))return [{label:"Kilogram",unit:"kg",factor:1000},{label:"Gram",unit:"gram",factor:1}];
  if(name.includes("es batu"))return [{label:"Kemasan 5 kg",unit:"kemasan-5kg",factor:5000},{label:"Kotak 5 kg",unit:"kotak-5kg",factor:5000},{label:"Kilogram",unit:"kg",factor:1000},{label:"Gram",unit:"gram",factor:1}];
  if(unit==="ml")return [{label:"Mililiter",unit:"ml",factor:1}];
  if(unit==="pcs")return [{label:"Pcs",unit:"pcs",factor:1}];
  return [{label:unit,unit:unit,factor:1}];
 };
 const updateRow=(row)=>{
  const id=row.querySelector(".purchase-ingredient").value,ingredient=ingredients.find(x=>x.id===id),packages=packageChoices(ingredient),select=row.querySelector(".purchase-package");
  const previous=select.value;
  select.innerHTML=packages.map(p=>'<option value="'+p.unit+'" data-factor="'+p.factor+'">'+escapeHtml(p.label)+'</option>').join("");
  if(packages.some(p=>p.unit===previous))select.value=previous;
  const chosen=packages.find(p=>p.unit===select.value)||packages[0];
  const qty=Number(row.querySelector(".purchase-quantity").value)||0,cost=Number(row.querySelector(".purchase-cost").value)||0;
  row.querySelector(".purchase-unit").textContent=ingredient?('Stok masuk: '+(qty*chosen.factor).toLocaleString("id-ID")+' '+ingredient.unit+' · biaya/'+ingredient.unit+' Rp '+new Intl.NumberFormat("id-ID",{minimumFractionDigits:0,maximumFractionDigits:2}).format(cost/chosen.factor)):"Pilih bahan terlebih dahulu";
  updateTotal();
 };
 const addLine=()=>{
  const row=document.createElement("div");row.className="purchase-line-input";
  row.innerHTML='<label>Bahan<select class="purchase-ingredient" required><option value="">Pilih bahan</option>'+ingredientOptions+'</select></label><label>Kemasan<select class="purchase-package" required><option value="">Pilih bahan dulu</option></select></label><label>Jumlah kemasan<input class="purchase-quantity" type="number" min="0.001" step="0.001" placeholder="0" required></label><label>Harga per kemasan<input class="purchase-cost" type="number" min="0" step="1" placeholder="Rp" required></label><small class="purchase-unit">Pilih bahan terlebih dahulu</small><button type="button" class="remove-purchase-line" aria-label="Hapus item">×</button>';
  rows.appendChild(row);
  row.querySelector(".purchase-ingredient").addEventListener("change",()=>updateRow(row));
  row.querySelector(".purchase-package").addEventListener("change",()=>updateRow(row));
  row.querySelectorAll("input").forEach(x=>x.addEventListener("input",()=>updateRow(row)));
  row.querySelector(".remove-purchase-line").onclick=()=>{row.remove();updateTotal();};
 };
 const updateTotal=()=>{const total=[...rows.querySelectorAll(".purchase-line-input")].reduce((n,r)=>n+(Number(r.querySelector(".purchase-quantity").value)||0)*(Number(r.querySelector(".purchase-cost").value)||0),0);document.querySelector("#purchaseTotal").textContent=money(total);};
 const close=()=>host.innerHTML="";
 document.querySelector("#closePurchaseEditor").onclick=close;document.querySelector("#cancelPurchaseEditor").onclick=close;document.querySelector("#addPurchaseLine").onclick=addLine;addLine();
 document.querySelector("#purchaseForm").onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,button=document.querySelector("#savePurchase"),message=document.querySelector("#purchaseMessage");const items=[...rows.querySelectorAll(".purchase-line-input")].map(r=>{const select=r.querySelector(".purchase-ingredient"),pkg=r.querySelector(".purchase-package"),ingredient=ingredients.find(x=>x.id===select.value),factor=Number(pkg.selectedOptions[0]?.dataset.factor),quantity=Number(r.querySelector(".purchase-quantity").value),cost=Number(r.querySelector(".purchase-cost").value);return {ingredient_id:select.value,unit:ingredient?.unit,purchase_quantity:quantity,purchase_unit:pkg.value,conversion_factor:factor,purchase_unit_cost:cost};});if(!items.length||items.some(x=>!x.ingredient_id||!Number.isFinite(x.purchase_quantity)||x.purchase_quantity<=0||!Number.isFinite(x.conversion_factor)||x.conversion_factor<=0||!Number.isFinite(x.purchase_unit_cost)||x.purchase_unit_cost<0)){message.textContent="Lengkapi bahan, kemasan, jumlah, dan harga setiap item.";return;}button.disabled=true;button.textContent="Menyimpan...";try{const fd=new FormData(form);const {data,error}=await supabaseClient.rpc("create_purchase_with_cash",{p_supplier_id:fd.get("supplier_id")||null,p_items:items,p_notes:String(fd.get("notes")||"").trim()||null,p_cash_account_id:fd.get("cash_account_id"),p_payment_method:fd.get("payment_method")});if(error)throw error;if(!data?.success)throw new Error("Draft pembelian tidak berhasil dibuat.");close();notify(data.owner_capital_contribution>0?"Pembelian dicatat. Dana pribadi berkurang dan modal pemilik bertambah.":"Pembelian dan pembayaran berhasil dicatat.");await loadPurchasing();}catch(error){message.textContent="Gagal menyimpan: "+error.message;button.disabled=false;button.textContent="Simpan draft";}};
}
async function receivePurchase(id,button){
 if(!await dfConfirm({title:"Terima barang?",message:"Pastikan barang sudah diterima secara fisik. Setelah dikonfirmasi, stok bahan baku akan bertambah.",confirmText:"Ya, terima barang"}))return;
 button.disabled=true;button.textContent="Memproses...";
 try{const {data,error}=await supabaseClient.rpc("receive_purchase",{p_purchase_id:id});if(error)throw error;if(!data?.success)throw new Error("Penerimaan tidak berhasil.");notify("Barang diterima. Stok berhasil diperbarui.");await loadPurchasing();}catch(error){notify("Gagal menerima barang: "+error.message);button.disabled=false;button.textContent="Terima barang";}
}
async function loadInventory(){
 const page=document.querySelector("#pageContent");
 if(currentRole!=="owner"){page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID</div><h1>Inventory</h1><p>Informasi persediaan dikelola oleh Owner.</p></div></div><div class="panel"><h2>Akses Owner diperlukan</h2><p>Hubungi Owner untuk melihat dan mengelola stok bahan baku.</p></div>';return;}
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · STOCK CONTROL</div><h1>Inventory</h1><p>Pantau stok bahan baku dan riwayat pergerakannya.</p></div><button class="secondary-button" id="refreshInventory">↻ Refresh</button></div><div class="panel">Memuat persediaan...</div>';
 const [ingredients,movements]=await Promise.all([
  supabaseClient.from("ingredients").select("*").order("name"),
  supabaseClient.from("inventory_movements").select("id,ingredient_id,movement_type,quantity,unit,reference_type,notes,created_at").order("created_at",{ascending:false}).limit(1000)
 ]);
 const err=ingredients.error||movements.error;
 if(err){page.innerHTML='<div class="panel"><h2>Gagal memuat Inventory</h2><p>'+escapeHtml(err.message)+'</p><button class="secondary-button" id="retryInventory">Coba lagi</button></div>';document.querySelector("#retryInventory").onclick=loadInventory;return;}
 const movementData=dfFilterRows(movements.data||[],"created_at","inventory");
 const data=ingredients.data||[],active=data.filter(x=>x.is_active!==false),totalValue=active.reduce((n,x)=>n+Number(x.stock_quantity||0)*Number(x.average_cost||0),0),low=active.filter(x=>Number(x.stock_quantity||0)<=Number(x.minimum_stock||0));
 const rows=data.map(x=>'<tr><td><strong>'+escapeHtml(x.name)+'</strong><small class="table-sub">'+escapeHtml(x.sku||"Tanpa SKU")+'</small></td><td>'+escapeHtml(x.unit)+'</td><td><strong>'+Number(x.stock_quantity||0).toLocaleString("id-ID")+'</strong></td><td>'+money(x.average_cost)+'</td><td>'+money(Number(x.stock_quantity||0)*Number(x.average_cost||0))+'</td><td><span class="product-status '+(x.is_active===false?"inactive":Number(x.stock_quantity||0)<=Number(x.minimum_stock||0)?"inactive":"")+'">'+(x.is_active===false?"Nonaktif":Number(x.stock_quantity||0)<=Number(x.minimum_stock||0)?"Perlu stok":"Tersedia")+'</span></td></tr>').join("");
 const nameMap=new Map(data.map(x=>[x.id,x.name])),typeLabel={purchase:"Pembelian",sale:"Pemakaian",adjustment:"Penyesuaian",waste:"Rusak",return:"Retur"};
 const movementRows=movementData.map(x=>'<tr><td>'+new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(new Date(x.created_at))+'</td><td>'+escapeHtml(nameMap.get(x.ingredient_id)||"Bahan")+'</td><td>'+escapeHtml(typeLabel[x.movement_type]||x.movement_type)+'</td><td>'+Number(x.quantity).toLocaleString("id-ID")+' '+escapeHtml(x.unit)+'</td><td>'+escapeHtml(x.notes||"—")+'</td></tr>').join("");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · STOCK CONTROL</div><h1>Inventory</h1><p>Persediaan bahan baku berdasarkan penerimaan dan pergerakan stok.</p></div><div class="inventory-actions"><button class="secondary-button" id="refreshInventory">↻ Refresh</button><button class="secondary-button" id="addOpeningStockButton">＋ Stok awal</button><button class="primary-button" id="addIngredientButton">＋ Tambah bahan</button></div></div>'+dfDateFilterMarkup("inventory")+'<div class="metric-grid"><article class="metric-card"><div class="metric-top"><span>Bahan aktif</span></div><strong>'+active.length+'</strong><small class="muted">Jenis bahan baku</small></article><article class="metric-card"><div class="metric-top"><span>Stok perlu diperiksa</span></div><strong>'+low.length+'</strong><small class="muted">Stok sama dengan atau di bawah minimum</small></article><article class="metric-card"><div class="metric-top"><span>Nilai persediaan</span></div><strong>'+money(totalValue)+'</strong><small class="muted">Stok × average cost</small></article><article class="metric-card"><div class="metric-top"><span>Pergerakan terbaru</span></div><strong>'+movementData.length+'</strong><small class="muted">Aktivitas sesuai filter tanggal</small></article></div><div class="panel"><div class="panel-heading"><div><h2>Daftar bahan baku</h2><p>Bahan baru dimulai dengan stok nol. Catat stok dan harga melalui Purchasing.</p></div><button class="text-button" data-view="purchasing">Buka Purchasing →</button></div><div class="table-wrap"><table class="data-table inventory-table"><thead><tr><th>Bahan</th><th>Satuan dasar</th><th>Stok</th><th>Average cost</th><th>Nilai stok</th><th>Status</th></tr></thead><tbody>'+(rows||'<tr><td colspan="6">Belum ada bahan baku.</td></tr>')+'</tbody></table></div></div><div class="panel"><div class="panel-heading"><div><h2>Riwayat pergerakan stok</h2><p>30 aktivitas terakhir</p></div></div><div class="table-wrap"><table class="data-table inventory-table"><thead><tr><th>Waktu</th><th>Bahan</th><th>Jenis</th><th>Jumlah</th><th>Catatan</th></tr></thead><tbody>'+(movementRows||'<tr><td colspan="5">Belum ada pergerakan stok.</td></tr>')+'</tbody></table></div></div><div id="ingredientEditorHost"></div><div id="openingStockHost"></div>';
 document.querySelector("#refreshInventory").onclick=loadInventory;
 dfBindDateFilter(page,"inventory",loadInventory);
 document.querySelector("#addIngredientButton").onclick=openIngredientEditor;
 document.querySelector("#addOpeningStockButton").onclick=()=>openOpeningStockEditor(data.filter(x=>x.is_active!==false));
 page.querySelector('[data-view="purchasing"]').onclick=()=>navigate("purchasing");
}

function openOpeningStockEditor(ingredients){
 if(currentRole!=="owner"){notify("Hanya Owner yang dapat menambah stok.");return;}
 const host=document.querySelector("#openingStockHost");
 if(!host||!ingredients.length){notify("Belum ada bahan aktif untuk ditambahkan stoknya.");return;}
 const options=ingredients.map(x=>'<option value="'+x.id+'">'+escapeHtml(x.name)+' · '+escapeHtml(x.unit)+' · stok '+Number(x.stock_quantity||0).toLocaleString("id-ID")+'</option>').join("");
 host.innerHTML='<div class="editor-backdrop opening-stock-backdrop"><form class="ingredient-editor opening-stock-editor" id="openingStockForm"><div class="editor-heading"><div><div class="eyebrow">INVENTORY MANAGEMENT · OPENING STOCK</div><h2>Catat stok yang sudah dibeli</h2><p>Masukkan sisa stok fisik dan modal per satuan dasar. Tidak membuat transaksi pembelian baru.</p></div><button type="button" class="icon-close" id="closeOpeningStock">×</button></div><label class="recipe-name-field">Bahan baku<select name="ingredient_id" id="openingStockIngredient" required><option value="">Pilih bahan</option>'+options+'</select></label><div class="ingredient-form-grid"><label>Jumlah stok tersisa<input name="quantity" type="number" min="0.000001" step="any" required placeholder="Contoh: 850"><small id="openingStockUnit">Pilih bahan untuk melihat satuan</small></label><label>Modal per satuan dasar<input name="unit_cost" type="number" min="0.000001" step="any" required placeholder="Contoh: 365"><small>Isi biaya per gram / ml / pcs, bukan harga per bungkus.</small></label></div><label class="recipe-name-field">Catatan<textarea name="notes" rows="2" maxlength="300" placeholder="Contoh: Stok tersisa dari pembelian sebelum memakai DrinkFlow"></textarea></label><div class="ingredient-stock-note"><strong>Stok akan ditambahkan ke persediaan saat ini.</strong><p>Average cost dihitung ulang secara tertimbang. Catatan penyesuaian akan masuk ke riwayat Inventory.</p></div><div class="editor-actions"><button type="button" class="secondary-button" id="cancelOpeningStock">Batal</button><button type="submit" class="primary-button" id="saveOpeningStock">Simpan stok</button></div><p class="editor-message" id="openingStockMessage"></p></form></div>';
 const overlay=host.firstElementChild;
 document.body.appendChild(overlay);
 const close=()=>{overlay.remove();host.replaceChildren();document.body.classList.remove("opening-stock-open");};
 document.body.classList.add("opening-stock-open");
 overlay.querySelector("#closeOpeningStock").addEventListener("click",e=>{e.preventDefault();close();});
 overlay.querySelector("#cancelOpeningStock").addEventListener("click",e=>{e.preventDefault();close();});
 overlay.addEventListener("click",e=>{if(e.target===overlay)close();});
 const ingredientSelect=overlay.querySelector("#openingStockIngredient");
 ingredientSelect.addEventListener("change",()=>{
  const item=ingredients.find(x=>x.id===ingredientSelect.value);
  overlay.querySelector("#openingStockUnit").textContent=item?"Satuan dasar: "+item.unit+" · stok sekarang: "+Number(item.stock_quantity||0).toLocaleString("id-ID"):"Pilih bahan untuk melihat satuan";
 });
 overlay.querySelector("#openingStockForm").addEventListener("submit",async event=>{
  event.preventDefault();
  const form=event.currentTarget,fd=new FormData(form),button=overlay.querySelector("#saveOpeningStock"),message=overlay.querySelector("#openingStockMessage");
  const ingredient=ingredients.find(x=>x.id===String(fd.get("ingredient_id")||""));
  const quantity=Number(fd.get("quantity")),unitCost=Number(fd.get("unit_cost")),notes=String(fd.get("notes")||"").trim();
  if(!ingredient||!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(unitCost)||unitCost<=0){message.textContent="Pilih bahan dan isi jumlah serta modal per satuan dengan benar.";return;}
  button.disabled=true;button.textContent="Menyimpan...";
  try{
   const {data,error}=await supabaseClient.rpc("add_opening_stock",{p_ingredient_id:ingredient.id,p_quantity:quantity,p_unit_cost:unitCost,p_notes:notes||"Stok awal dari pembelian sebelum DrinkFlow"});
   if(error)throw error;
   notify("Stok "+ingredient.name+" berhasil ditambahkan.");
   close();
   await loadInventory();
  }catch(error){message.textContent="Gagal menambahkan stok: "+error.message;button.disabled=false;button.textContent="Simpan stok";}
 });
}
function openIngredientEditor(){
 if(currentRole!=="owner"){notify("Hanya Owner yang dapat menambahkan bahan.");return;}
 const host=document.querySelector("#ingredientEditorHost");
 if(!host)return;
 host.innerHTML='<div class="editor-backdrop"><form class="ingredient-editor" id="ingredientForm"><div class="editor-heading"><div><div class="eyebrow">INVENTORY MANAGEMENT</div><h2>Tambah bahan baku</h2><p>Daftarkan bahan terlebih dahulu, lalu catat stok masuk melalui Purchasing.</p></div><button type="button" class="icon-close" id="closeIngredientEditor">×</button></div><div class="ingredient-form-grid"><label>SKU bahan<input name="sku" required maxlength="30" placeholder="ING006" autocomplete="off"></label><label>Nama bahan<input name="name" required maxlength="100" placeholder="Contoh: Sirup Vanilla"></label><label>Satuan dasar<select name="unit" required><option value="">Pilih satuan</option><option value="gram">gram</option><option value="ml">ml</option><option value="pcs">pcs</option></select><small>Gunakan satuan dasar untuk resep dan stok.</small></label><label>Stok minimum<input name="minimum_stock" type="number" min="0" step="any" value="0" required><small>Peringatan saat stok mencapai batas ini.</small></label></div><div class="ingredient-stock-note"><strong>Stok awal: 0</strong><span>Harga rata-rata: Rp0</span><p>Stok dan harga tidak diisi di sini. Buat pembelian di menu Purchasing agar stok, average cost, dan riwayat pembelian tercatat dengan benar.</p></div><div class="editor-actions"><button type="button" class="secondary-button" id="cancelIngredientEditor">Batal</button><button type="submit" class="primary-button" id="saveIngredientButton">Simpan bahan</button></div><p class="editor-message" id="ingredientEditorMessage"></p></form></div>';
 const overlay=host.firstElementChild;
 document.body.appendChild(overlay);
 const close=()=>{overlay.remove();host.replaceChildren();document.body.classList.remove("ingredient-editor-open");};
 document.body.classList.add("ingredient-editor-open");
 overlay.addEventListener("click",event=>{if(event.target===overlay)close();});
 overlay.querySelector("#closeIngredientEditor").onclick=event=>{event.preventDefault();close();};
 overlay.querySelector("#cancelIngredientEditor").onclick=event=>{event.preventDefault();close();};
 overlay.querySelector("#ingredientForm").onsubmit=async event=>{
  event.preventDefault();
  const form=event.currentTarget,button=overlay.querySelector("#saveIngredientButton"),message=overlay.querySelector("#ingredientEditorMessage"),fd=new FormData(form);
  const payload={sku:String(fd.get("sku")||"").trim().toUpperCase(),name:String(fd.get("name")||"").trim(),unit:String(fd.get("unit")||""),stock_quantity:0,minimum_stock:Number(fd.get("minimum_stock")),average_cost:0,is_active:true};
  if(!payload.sku||!payload.name||!["gram","ml","pcs"].includes(payload.unit)||!Number.isFinite(payload.minimum_stock)||payload.minimum_stock<0){message.textContent="Periksa kembali SKU, nama, satuan, dan stok minimum.";return;}
  button.disabled=true;button.textContent="Menyimpan...";
  try{
   const {data,error}=await supabaseClient.from("ingredients").insert(payload).select("id,sku,name").single();
   if(error)throw error;
   close();notify("Bahan "+data.name+" berhasil ditambahkan. Lanjut catat pembelian di Purchasing.");await loadInventory();
  }catch(error){message.textContent="Gagal menambahkan bahan: "+error.message;button.disabled=false;button.textContent="Simpan bahan";}
 };
}

async function loadCostRecipe(){
 const page=document.querySelector("#pageContent");
 if(currentRole!=="owner"){page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID</div><h1>Cost & Recipe</h1><p>Pengelolaan HPP dan resep hanya tersedia untuk Owner.</p></div></div><div class="panel"><h2>Akses Owner diperlukan</h2><p>Kasir tidak dapat mengubah HPP atau resep.</p></div>';return;}
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · COST CONTROL</div><h1>Cost & Recipe</h1><p>Kelola komposisi resep dan pantau HPP berdasarkan average cost bahan baku.</p></div><button class="secondary-button" id="refreshCostRecipe">↻ Refresh</button></div><div class="panel">Memuat resep dan menghitung HPP...</div>';
 const [productResult,ingredientResult,recipeResult]=await Promise.all([
  supabaseClient.from("products").select("id,sku,name,is_active").eq("is_active",true).order("name"),
  supabaseClient.from("ingredients").select("id,sku,name,unit,stock_quantity,average_cost,is_active").eq("is_active",true).order("name"),
  supabaseClient.from("recipes").select("id,product_id,name,version,is_active").eq("is_active",true)
 ]);
 const loadError=productResult.error||ingredientResult.error||recipeResult.error;
 if(loadError){page.innerHTML='<div class="panel"><h2>Gagal memuat Cost & Recipe</h2><p>'+escapeHtml(loadError.message)+'</p><button class="secondary-button" id="retryCostRecipe">Coba lagi</button></div>';document.querySelector("#retryCostRecipe").onclick=loadCostRecipe;return;}
 const products=productResult.data||[],ingredients=ingredientResult.data||[],recipes=recipeResult.data||[];
 const recipeIds=recipes.map(x=>x.id);
 let recipeLines=[];
 if(recipeIds.length){
  const lineResult=await supabaseClient.from("recipe_ingredients").select("id,recipe_id,ingredient_id,quantity,unit").in("recipe_id",recipeIds);
  if(lineResult.error){page.innerHTML='<div class="panel"><h2>Gagal memuat detail resep</h2><p>'+escapeHtml(lineResult.error.message)+'</p><button class="secondary-button" id="retryCostRecipe">Coba lagi</button></div>';document.querySelector("#retryCostRecipe").onclick=loadCostRecipe;return;}
  recipeLines=lineResult.data||[];
 }
 const recipeByProduct=new Map(recipes.map(x=>[x.product_id,x]));
 const linesByRecipe=new Map();
 recipeLines.forEach(x=>{if(!linesByRecipe.has(x.recipe_id))linesByRecipe.set(x.recipe_id,[]);linesByRecipe.get(x.recipe_id).push(x);});
 const results=await Promise.all(products.map(async p=>{
  const r=await supabaseClient.rpc("calculate_product_hpp",{p_product_sku:p.sku});
  if(r.error)return {product:p,error:r.error.message,recipe:recipeByProduct.get(p.id)||null};
  const d=Array.isArray(r.data)?r.data[0]:r.data;
  return {product:p,data:d||null,recipe:recipeByProduct.get(p.id)||null};
 }));
 const ready=results.filter(x=>x.data&&x.data.hpp!==null&&!Number(x.data.ingredients_with_missing_cost)).length;
 const missing=results.length-ready;
 const total=results.reduce((n,x)=>n+(Number(x.data?.hpp)||0),0);
 const rows=results.map(x=>{
  const d=x.data,problem=x.error||(!d?"Resep belum tersedia":Number(d.ingredients_with_missing_cost)>0?"Ada bahan tanpa biaya":d.hpp===null?"HPP belum dapat dihitung":"");
  const version=x.recipe?'v'+x.recipe.version:'Belum ada';
  return '<tr><td><strong>'+escapeHtml(x.product.name)+'</strong><small class="table-sub">'+escapeHtml(x.product.sku)+'</small></td><td>'+(d?escapeHtml(d.recipe_name||x.recipe?.name||"—"):"—")+'<small class="table-sub">'+version+'</small></td><td>'+(d&&d.hpp!==null?'<strong>'+money(d.hpp)+'</strong>':'—')+'</td><td><span class="product-status '+(problem?'inactive':'')+'">'+(problem?escapeHtml(problem):'Siap')+'</span></td><td><button class="table-action" data-recipe-edit="'+x.product.id+'">Edit resep</button></td></tr>';
 }).join("");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · COST CONTROL</div><h1>Cost & Recipe</h1><p>HPP dihitung otomatis dari average cost bahan baku dan takaran resep.</p></div><button class="secondary-button" id="refreshCostRecipe">↻ Refresh</button></div><div class="metric-grid"><article class="metric-card"><div class="metric-top"><span>Produk aktif</span></div><strong>'+results.length+'</strong><small class="muted">Menu terdaftar</small></article><article class="metric-card"><div class="metric-top"><span>HPP siap</span></div><strong>'+ready+'</strong><small class="muted">Semua bahan memiliki biaya</small></article><article class="metric-card"><div class="metric-top"><span>Perlu dilengkapi</span></div><strong>'+missing+'</strong><small class="muted">Resep atau biaya belum lengkap</small></article><article class="metric-card"><div class="metric-top"><span>Total HPP seluruh menu</span></div><strong>'+money(total)+'</strong><small class="muted">Jumlah HPP per satuan produk</small></article></div><div class="panel"><div class="panel-heading"><div><h2>HPP dan resep per produk</h2><p>Edit komposisi untuk membuat versi resep berikutnya.</p></div></div><div class="table-wrap"><table class="data-table inventory-table"><thead><tr><th>Produk</th><th>Resep aktif</th><th>HPP / unit</th><th>Status</th><th>Aksi</th></tr></thead><tbody>'+(rows||'<tr><td colspan="5">Belum ada produk aktif.</td></tr>')+'</tbody></table></div></div><div class="panel cost-recipe-note"><h2>Riwayat versi</h2><p>Setiap penyimpanan membuat versi resep baru. Versi sebelumnya tetap tersimpan dan tidak dihapus. Harga bahan mengikuti pembelian dan average cost Inventory.</p></div><div id="recipeEditorHost"></div>';
 document.querySelector("#refreshCostRecipe").onclick=loadCostRecipe;
 page.querySelectorAll("[data-recipe-edit]").forEach(button=>button.addEventListener("click",()=>{
  const product=products.find(x=>x.id===button.dataset.recipeEdit);
  const activeRecipe=recipeByProduct.get(product.id)||null;
  const currentLines=activeRecipe?(linesByRecipe.get(activeRecipe.id)||[]):[];
  openRecipeEditor(product,ingredients,activeRecipe,currentLines);
 }));
}

function openRecipeEditor(product,ingredients,activeRecipe,currentLines){
 const host=document.querySelector("#recipeEditorHost");
 if(!host)return;
 const initial=currentLines.length?currentLines.map(x=>({ingredient_id:x.ingredient_id,quantity:x.quantity,unit:x.unit})):[];
 let items=initial.length?initial:[{ingredient_id:"",quantity:"",unit:""}];
 const options='<option value="">Pilih bahan baku</option>'+ingredients.map(x=>'<option value="'+x.id+'">'+escapeHtml(x.name)+' · '+escapeHtml(x.unit)+'</option>').join("");
 host.innerHTML='<div class="editor-backdrop recipe-editor-backdrop"><form class="recipe-editor" id="recipeEditorForm"><div class="editor-heading"><div><div class="eyebrow">RECIPE MANAGEMENT · '+escapeHtml(product.sku)+'</div><h2>Edit resep '+escapeHtml(product.name)+'</h2><p>'+(activeRecipe?'Versi aktif v'+activeRecipe.version:'Belum ada resep aktif · akan dibuat sebagai versi pertama')+'</p></div><button type="button" class="icon-close" id="closeRecipeEditor">×</button></div><label class="recipe-name-field">Nama resep<input name="recipe_name" required maxlength="100" value="'+escapeHtml(activeRecipe?.name||product.name+' - Standar')+'"></label><div class="recipe-lines-heading"><div><h3>Komposisi bahan</h3><p>Takaran menggunakan satuan dasar Inventory.</p></div><button type="button" class="secondary-button" id="addRecipeIngredient">＋ Tambah bahan</button></div><div id="recipeIngredientRows"></div><div class="recipe-editor-hint">Pastikan satuan takaran sesuai dengan satuan bahan baku. HPP akan dihitung ulang setelah resep disimpan.</div><div class="editor-actions"><button type="button" class="secondary-button" id="cancelRecipeEditor">Batal</button><button type="submit" class="primary-button" id="saveRecipeButton">Simpan versi resep</button></div><p class="editor-message" id="recipeEditorMessage"></p></form></div>';
 const editorOverlay=host.firstElementChild;
 document.body.appendChild(editorOverlay);
 const rowsHost=document.querySelector("#recipeIngredientRows");
 const renderRows=()=>{
  rowsHost.innerHTML=items.map((item,index)=>{
   const selected=ingredients.find(x=>x.id===item.ingredient_id);
   return '<div class="recipe-line" data-recipe-line="'+index+'"><label class="recipe-ingredient-field"><span>Bahan baku</span><select class="recipe-ingredient">'+options+'</select><small class="recipe-stock">'+(selected?'Stok: '+Number(selected.stock_quantity||0).toLocaleString("id-ID")+' '+escapeHtml(selected.unit)+' · '+money(selected.average_cost)+' / '+escapeHtml(selected.unit):'Pilih bahan untuk melihat stok dan biaya')+'</small></label><label class="recipe-quantity-field"><span>Takaran</span><input class="recipe-quantity" type="number" min="0.001" step="any" required placeholder="0" value="'+escapeHtml(item.quantity)+'"></label><label class="recipe-unit-field"><span>Satuan</span><input class="recipe-unit" value="'+escapeHtml(item.unit||selected?.unit||"")+'" readonly placeholder="Otomatis"></label><button type="button" class="remove-recipe-line" aria-label="Hapus bahan" '+(items.length===1?'disabled':'')+'>×</button></div>';
  }).join("");
  rowsHost.querySelectorAll(".recipe-line").forEach((row,index)=>{
   const select=row.querySelector(".recipe-ingredient"),unit=row.querySelector(".recipe-unit"),stock=row.querySelector(".recipe-stock");
   select.value=items[index].ingredient_id||"";
   select.onchange=()=>{
    const ingredient=ingredients.find(x=>x.id===select.value);
    items[index].ingredient_id=select.value;items[index].unit=ingredient?.unit||"";
    unit.value=ingredient?.unit||"";
    stock.textContent=ingredient?'Stok: '+Number(ingredient.stock_quantity||0).toLocaleString("id-ID")+' '+ingredient.unit+' · '+money(ingredient.average_cost)+' / '+ingredient.unit:'Pilih bahan untuk melihat stok dan biaya';
   };
   row.querySelector(".recipe-quantity").oninput=e=>items[index].quantity=e.target.value;
   row.querySelector(".remove-recipe-line").onclick=()=>{if(items.length>1){items.splice(index,1);renderRows();}};
  });
 };
 const close=()=>{
  editorOverlay.remove();
  host.replaceChildren();
  document.body.classList.remove("recipe-editor-open");
 };
 document.body.classList.add("recipe-editor-open");
 editorOverlay.querySelector("#closeRecipeEditor").addEventListener("click",event=>{event.preventDefault();event.stopPropagation();close();});
 editorOverlay.querySelector("#cancelRecipeEditor").addEventListener("click",event=>{event.preventDefault();event.stopPropagation();close();});
 editorOverlay.querySelector("#addRecipeIngredient").addEventListener("click",event=>{event.preventDefault();items.push({ingredient_id:"",quantity:"",unit:""});renderRows();});
 editorOverlay.addEventListener("click",event=>{if(event.target===editorOverlay)close();});
 renderRows();
 editorOverlay.querySelector("#recipeEditorForm").onsubmit=async event=>{
  event.preventDefault();
  const button=editorOverlay.querySelector("#saveRecipeButton"),message=editorOverlay.querySelector("#recipeEditorMessage");
  const payload=items.map(x=>({ingredient_id:x.ingredient_id,quantity:Number(x.quantity),unit:x.unit}));
  if(payload.some(x=>!x.ingredient_id||!Number.isFinite(x.quantity)||x.quantity<=0||!x.unit)){message.textContent="Pilih bahan dan isi takaran yang valid pada setiap baris.";return;}
  if(new Set(payload.map(x=>x.ingredient_id)).size!==payload.length){message.textContent="Bahan yang sama hanya boleh dimasukkan satu kali.";return;}
  button.disabled=true;button.textContent="Menyimpan...";
  try{
   const recipeName=String(new FormData(event.currentTarget).get("recipe_name")||"").trim();
   const {data,error}=await supabaseClient.rpc("save_product_recipe",{p_product_id:product.id,p_recipe_name:recipeName,p_items:payload});
   if(error)throw error;
   if(!data?.success)throw new Error("Penyimpanan resep tidak berhasil.");
   notify("Resep tersimpan sebagai versi v"+data.version+".");
   close();
   await loadCostRecipe();
  }catch(error){message.textContent="Gagal menyimpan resep: "+error.message;button.disabled=false;button.textContent="Simpan versi resep";}
 };
}


async function loadFranchiseSetup(tab="products"){
 const page=document.querySelector("#pageContent");
 if(currentRole!=="owner"){page.innerHTML='<div class="panel"><h2>Akses Owner diperlukan</h2></div>';return;}
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · FRANCHISE STANDARD</div><h1>Franchise Setup</h1><p>Kelola master bahan, menu, dan resep standar franchise tanpa mengubah Inventory atau transaksi POS.</p></div><button class="secondary-button" id="refreshFranchiseSetup">↻ Refresh</button></div><div class="panel">Memuat data franchise...</div>';
 const [ingredientResult,productResult,inventoryResult]=await Promise.all([
  supabaseClient.from("franchise_ingredients").select("*").order("name"),
  supabaseClient.from("franchise_products").select("*").order("name"),
  supabaseClient.from("ingredients").select("id,sku,name,unit,average_cost,is_active").eq("is_active",true).order("name")
 ]);
 const err=ingredientResult.error||productResult.error||inventoryResult.error;
 if(err){page.innerHTML='<div class="panel"><h2>Franchise Setup belum siap</h2><p>'+escapeHtml(err.message)+'</p><p>Pastikan migrasi Franchise Setup sudah dijalankan di Supabase SQL Editor.</p><button class="secondary-button" id="retryFranchiseSetup">Coba lagi</button></div>';page.querySelector("#retryFranchiseSetup").onclick=()=>loadFranchiseSetup(tab);return;}
 const ingredients=ingredientResult.data||[],products=productResult.data||[],inventory=inventoryResult.data||[];
 const recipeResult=await supabaseClient.from("franchise_recipe_items").select("id,product_id,ingredient_id,quantity,unit,standard_line_cost,notes");
 if(recipeResult.error){page.innerHTML='<div class="panel"><h2>Gagal memuat resep franchise</h2><p>'+escapeHtml(recipeResult.error.message)+'</p></div>';return;}
 const recipeItems=recipeResult.data||[];
 const tabs='<div class="segmented-tabs"><button type="button" data-franchise-tab="products" class="'+(tab==="products"?"active":"")+'">Menu Franchise</button><button type="button" data-franchise-tab="ingredients" class="'+(tab==="ingredients"?"active":"")+'">Bahan Franchise</button><button type="button" data-franchise-tab="history" class="'+(tab==="history"?"active":"")+'">Riwayat perubahan</button></div>';
 let content="";
 if(tab==="ingredients"){
  const rows=ingredients.map(x=>'<tr><td><form class="franchise-ingredient-edit" data-franchise-ingredient="'+x.id+'"><input name="name" value="'+escapeHtml(x.name)+'" aria-label="Nama bahan" required><small class="table-sub">'+escapeHtml(x.notes||"Standar franchise")+'</small></form></td><td>'+escapeHtml(x.unit)+'</td><td><form class="franchise-ingredient-edit" data-franchise-ingredient="'+x.id+'"><input name="standard_unit_cost" type="number" min="0" step="0.0001" value="'+Number(x.standard_unit_cost||0)+'" aria-label="Harga standar"><input name="actual_unit_cost" type="number" min="0" step="0.0001" value="'+(x.actual_unit_cost??"")+'" placeholder="Belum disesuaikan" aria-label="Harga aktual"></form></td><td><select data-franchise-link="'+x.id+'" aria-label="Hubungkan Inventory"><option value="">Tidak terhubung</option>'+inventory.filter(i=>i.unit===x.unit).map(i=>'<option value="'+i.id+'" '+(x.inventory_ingredient_id===i.id?"selected":"")+'>'+escapeHtml(i.name)+' · '+money(i.average_cost)+'/'+escapeHtml(i.unit)+'</option>').join("")+'</select></td><td><button class="table-action" data-save-franchise-ingredient="'+x.id+'">Simpan</button></td></tr>').join("");
  content='<div class="panel"><div class="panel-heading"><div><h2>Master bahan franchise</h2><p>Harga standar berasal dari dokumen pusat. Harga aktual dapat diisi manual atau ditautkan ke Inventory.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Bahan</th><th>Satuan</th><th>Harga standar / aktual per satuan</th><th>Sumber aktual Inventory</th><th>Aksi</th></tr></thead><tbody>'+rows+'</tbody></table></div></div><div class="panel"><div class="panel-heading"><div><h2>Tambah bahan franchise</h2><p>Buat bahan baru tanpa menambah stok Inventory.</p></div></div><form id="franchiseIngredientAdd" class="finance-form"><label>Nama bahan<input name="name" required maxlength="100"></label><label>Satuan<select name="unit"><option value="gram">gram</option><option value="ml">ml</option><option value="pcs">pcs</option></select></label><label>Harga standar per satuan (Rp)<input name="standard_unit_cost" type="number" min="0" step="0.0001" value="0" required></label><label>Harga aktual per satuan (Rp)<input name="actual_unit_cost" type="number" min="0" step="0.0001" placeholder="Opsional"></label><label class="wide-field">Catatan<input name="notes" maxlength="240" placeholder="Sumber harga atau keterangan"></label><button class="primary-button" type="submit">＋ Tambah bahan</button><p class="editor-message" id="franchiseIngredientMessage"></p></form></div>';
 }else if(tab==="history"){
  const history=await supabaseClient.from("franchise_audit_log").select("*").order("changed_at",{ascending:false}).limit(100);
  if(history.error){content='<div class="panel"><h2>Riwayat belum tersedia</h2><p>'+escapeHtml(history.error.message)+'</p></div>';}
  else{
   const logRows=(history.data||[]).map(x=>'<tr><td>'+new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(new Date(x.changed_at))+'</td><td>'+escapeHtml(x.table_name)+'</td><td>'+escapeHtml(x.action)+'</td><td><small>'+escapeHtml(JSON.stringify(x.new_data||x.old_data||{}).slice(0,180))+'</small></td></tr>').join("");
   content='<div class="panel"><div class="panel-heading"><div><h2>Riwayat perubahan</h2><p>100 perubahan terakhir pada master franchise dan resep.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Waktu</th><th>Data</th><th>Aksi</th><th>Ringkasan</th></tr></thead><tbody>'+(logRows||'<tr><td colspan="4">Belum ada perubahan.</td></tr>')+'</tbody></table></div></div>';
  }
 }else{
  const rows=products.map(p=>{
   const lines=recipeItems.filter(x=>x.product_id===p.id),standardCalc=lines.reduce((n,x)=>n+Number(x.standard_line_cost||0),0);
   const actual=lines.reduce((n,x)=>{const ing=ingredients.find(i=>i.id===x.ingredient_id);const linked=inventory.find(i=>i.id===ing?.inventory_ingredient_id);const cost=linked&&Number(linked.average_cost)>0?Number(linked.average_cost):Number(ing?.actual_unit_cost??0);return n+Number(x.quantity)*cost;},0);
   const hasActual=lines.length>0&&lines.every(x=>{const ing=ingredients.find(i=>i.id===x.ingredient_id);const linked=inventory.find(i=>i.id===ing?.inventory_ingredient_id);return !!((linked&&Number(linked.average_cost)>0)||ing?.actual_unit_cost!==null);});
   return '<tr><td><strong>'+escapeHtml(p.name)+'</strong><small class="table-sub">'+lines.length+' bahan · '+escapeHtml(p.notes||'Standar franchise')+'</small></td><td>'+money(p.official_hpp)+'</td><td>'+money(standardCalc)+'</td><td>'+(hasActual?money(actual):'<span class="muted">Belum lengkap</span>')+'</td><td><button class="table-action" data-edit-franchise-product="'+p.id+'">Edit menu & resep</button></td></tr>';
  }).join("");
  content='<div class="panel"><div class="panel-heading"><div><h2>Menu franchise</h2><p>HPP dokumen dibandingkan dengan komposisi standar dan harga aktual yang kamu masukkan.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Menu</th><th>HPP dokumen</th><th>HPP komposisi</th><th>HPP aktual</th><th>Aksi</th></tr></thead><tbody>'+rows+'</tbody></table></div><p class="expense-helper">Catatan: HPP aktual baru dihitung jika setiap bahan sudah diisi harga aktual atau ditautkan ke bahan Inventory dengan satuan yang sama. Data ini tidak mengubah stok, resep operasional, atau transaksi.</p></div><div class="panel"><div class="panel-heading"><div><h2>Tambah menu franchise</h2><p>Menu baru disimpan di master franchise, tidak otomatis masuk katalog POS.</p></div></div><form id="franchiseProductAdd" class="finance-form"><label>Nama menu<input name="name" required maxlength="100"></label><label>HPP dokumen (Rp)<input name="official_hpp" type="number" min="0" step="1" required></label><label class="wide-field">Catatan<input name="notes" maxlength="240"></label><button class="primary-button" type="submit">＋ Tambah menu</button><p class="editor-message" id="franchiseProductMessage"></p></form></div>';
 }
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · FRANCHISE STANDARD</div><h1>Franchise Setup</h1><p>Master terpisah dari Inventory, resep operasional, dan katalog POS.</p></div><button class="secondary-button" id="refreshFranchiseSetup">↻ Refresh</button></div>'+tabs+content+'<div id="franchiseEditorHost"></div>';
 page.querySelectorAll("[data-franchise-tab]").forEach(b=>b.addEventListener("click",()=>loadFranchiseSetup(b.dataset.franchiseTab)));
 page.querySelector("#refreshFranchiseSetup").onclick=()=>loadFranchiseSetup(tab);
 if(tab==="ingredients"){
  page.querySelectorAll("[data-save-franchise-ingredient]").forEach(btn=>btn.addEventListener("click",async()=>{
   const id=btn.dataset.saveFranchiseIngredient,forms=page.querySelectorAll('[data-franchise-ingredient="'+id+'"]'),name=String(new FormData(forms[0]).get("name")||"").trim(),fd=new FormData(forms[1]),link=page.querySelector('[data-franchise-link="'+id+'"]');
   btn.disabled=true;
   const {error}=await supabaseClient.from("franchise_ingredients").update({name,standard_unit_cost:Number(fd.get("standard_unit_cost")),actual_unit_cost:fd.get("actual_unit_cost")===""?null:Number(fd.get("actual_unit_cost")),inventory_ingredient_id:link.value||null,updated_at:new Date().toISOString()}).eq("id",id);
   if(error){notify("Gagal menyimpan bahan: "+error.message);btn.disabled=false;return;}
   const linkedLines=await supabaseClient.from("franchise_recipe_items").select("id,quantity").eq("ingredient_id",id);
   if(linkedLines.error){notify("Bahan tersimpan, tetapi biaya resep belum diperbarui: "+linkedLines.error.message);loadFranchiseSetup("ingredients");return;}
   for(const line of linkedLines.data||[]){const cost=await supabaseClient.from("franchise_recipe_items").update({standard_line_cost:Number(line.quantity)*Number(fd.get("standard_unit_cost"))}).eq("id",line.id);if(cost.error){notify("Sebagian biaya resep belum diperbarui: "+cost.error.message);break;}}
   notify("Bahan dan biaya resep terkait diperbarui.");loadFranchiseSetup("ingredients");
  }));
  page.querySelector("#franchiseIngredientAdd").addEventListener("submit",async e=>{
   e.preventDefault();const fd=new FormData(e.currentTarget),msg=page.querySelector("#franchiseIngredientMessage");
   const {error}=await supabaseClient.from("franchise_ingredients").insert({name:String(fd.get("name")).trim(),unit:fd.get("unit"),standard_unit_cost:Number(fd.get("standard_unit_cost")),actual_unit_cost:fd.get("actual_unit_cost")===""?null:Number(fd.get("actual_unit_cost")),notes:String(fd.get("notes")||"").trim()||null});
   if(error){msg.textContent="Gagal menambah bahan: "+error.message;return;}notify("Bahan franchise ditambahkan.");loadFranchiseSetup("ingredients");
  });
 }
 if(tab==="products"){
  page.querySelectorAll("[data-edit-franchise-product]").forEach(btn=>btn.addEventListener("click",()=>openFranchiseProductEditor(products.find(x=>x.id===btn.dataset.editFranchiseProduct),ingredients,recipeItems)));
  page.querySelector("#franchiseProductAdd").addEventListener("submit",async e=>{
   e.preventDefault();const fd=new FormData(e.currentTarget),msg=page.querySelector("#franchiseProductMessage");
   const {error}=await supabaseClient.from("franchise_products").insert({name:String(fd.get("name")).trim(),official_hpp:Number(fd.get("official_hpp")),notes:String(fd.get("notes")||"").trim()||null});
   if(error){msg.textContent="Gagal menambah menu: "+error.message;return;}notify("Menu franchise ditambahkan.");loadFranchiseSetup("products");
  });
 }
}

function openFranchiseProductEditor(product,ingredients,recipeItems){
 const host=document.querySelector("#franchiseEditorHost");if(!host||!product)return;
 let items=recipeItems.filter(x=>x.product_id===product.id).map(x=>({ingredient_id:x.ingredient_id,quantity:String(x.quantity),unit:x.unit,standard_line_cost:String(x.standard_line_cost),notes:x.notes||""}));
 if(!items.length)items=[{ingredient_id:"",quantity:"",unit:"gram",standard_line_cost:"0",notes:""}];
 const opts='<option value="">Pilih bahan franchise</option>'+ingredients.filter(x=>x.is_active).map(x=>'<option value="'+x.id+'">'+escapeHtml(x.name)+' ('+escapeHtml(x.unit)+')</option>').join("");
 const overlay=document.createElement("div");overlay.className="editor-backdrop recipe-editor-backdrop";
 overlay.innerHTML='<form class="recipe-editor" id="franchiseProductEditor"><div class="editor-heading"><div><div class="eyebrow">FRANCHISE SETUP</div><h2>'+escapeHtml(product.name)+'</h2><p>Edit standar HPP dan komposisi resep franchise.</p></div><button type="button" class="icon-close" data-close-franchise>×</button></div><label>Nama menu<input name="name" maxlength="100" value="'+escapeHtml(product.name)+'" required></label><label>HPP dokumen (Rp)<input name="official_hpp" type="number" min="0" step="1" value="'+Number(product.official_hpp)+'" required></label><label>Catatan<input name="notes" maxlength="240" value="'+escapeHtml(product.notes||"")+'"></label><div class="recipe-lines-heading"><div><h3>Komposisi bahan</h3><p>Biaya baris mengikuti dokumen franchise; harga aktual diatur di Master Bahan.</p></div><button type="button" class="secondary-button" id="addFranchiseLine">＋ Tambah bahan</button></div><div id="franchiseRecipeRows"></div><div class="editor-actions"><button type="button" class="secondary-button" data-close-franchise>Batal</button><button type="submit" class="primary-button" id="saveFranchiseRecipe">Simpan perubahan</button></div><p class="editor-message" id="franchiseRecipeMessage"></p></form>';
 document.body.appendChild(overlay);document.body.classList.add("recipe-editor-open");
 const rows=overlay.querySelector("#franchiseRecipeRows");
 const render=()=>{rows.innerHTML=items.map((x,i)=>'<div class="recipe-line" data-franchise-line="'+i+'"><label class="recipe-ingredient-field"><span>Bahan</span><select class="franchise-line-ingredient">'+opts+'</select></label><label class="recipe-quantity-field"><span>Takaran</span><input class="franchise-line-quantity" type="number" min="0.001" step="any" value="'+escapeHtml(x.quantity)+'" required></label><label class="recipe-unit-field"><span>Satuan</span><input class="franchise-line-unit" value="'+escapeHtml(x.unit||"")+'" readonly></label><label class="recipe-quantity-field"><span>Biaya standar (Rp)</span><input class="franchise-line-cost" type="number" min="0" step="1" value="'+escapeHtml(x.standard_line_cost)+'" required></label><button type="button" class="remove-recipe-line">×</button></div>').join("");
  rows.querySelectorAll(".recipe-line").forEach((row,i)=>{const sel=row.querySelector("select");sel.value=items[i].ingredient_id||"";sel.onchange=()=>{const ing=ingredients.find(x=>x.id===sel.value);items[i].ingredient_id=sel.value;items[i].unit=ing?.unit||"";row.querySelector(".franchise-line-unit").value=ing?.unit||"";};row.querySelector(".franchise-line-quantity").oninput=e=>items[i].quantity=e.target.value;row.querySelector(".franchise-line-cost").oninput=e=>items[i].standard_line_cost=e.target.value;row.querySelector(".remove-recipe-line").onclick=()=>{if(items.length>1){items.splice(i,1);render();}};});
 };
 const close=()=>{overlay.remove();document.body.classList.remove("recipe-editor-open");};
 overlay.querySelectorAll("[data-close-franchise]").forEach(b=>b.onclick=close);
 overlay.addEventListener("click",e=>{if(e.target===overlay)close();});
 overlay.querySelector("#addFranchiseLine").onclick=()=>{items.push({ingredient_id:"",quantity:"1",unit:"gram",standard_line_cost:"0"});render();};
 render();
 overlay.querySelector("#franchiseProductEditor").onsubmit=async e=>{
  e.preventDefault();const button=overlay.querySelector("#saveFranchiseRecipe"),msg=overlay.querySelector("#franchiseRecipeMessage"),fd=new FormData(e.currentTarget);
  const payload=items.map(x=>({product_id:product.id,ingredient_id:x.ingredient_id,quantity:Number(x.quantity),unit:x.unit,standard_line_cost:Number(x.standard_line_cost)}));
  if(payload.some(x=>!x.ingredient_id||!x.unit||!Number.isFinite(x.quantity)||x.quantity<=0||!Number.isFinite(x.standard_line_cost)||x.standard_line_cost<0)){msg.textContent="Lengkapi bahan, takaran, satuan, dan biaya setiap baris.";return;}
  if(new Set(payload.map(x=>x.ingredient_id)).size!==payload.length){msg.textContent="Satu bahan hanya boleh muncul sekali. Gabungkan takarannya jika digunakan lebih dari satu kali.";return;}
  button.disabled=true;button.textContent="Menyimpan...";
  try{
   const productUpdate=await supabaseClient.from("franchise_products").update({name:String(fd.get("name")||"").trim(),official_hpp:Number(fd.get("official_hpp")),notes:String(fd.get("notes")||"").trim()||null,updated_at:new Date().toISOString()}).eq("id",product.id);
   if(productUpdate.error)throw productUpdate.error;
   const existing=recipeItems.filter(x=>x.product_id===product.id);
   const saved=await supabaseClient.from("franchise_recipe_items").upsert(payload,{onConflict:"product_id,ingredient_id"});
   if(saved.error)throw saved.error;
   const keep=new Set(payload.map(x=>x.ingredient_id));
   for(const old of existing){if(!keep.has(old.ingredient_id)){const del=await supabaseClient.from("franchise_recipe_items").delete().eq("id",old.id);if(del.error)throw del.error;}}
   notify("Standar menu dan resep franchise disimpan.");close();loadFranchiseSetup("products");
  }catch(error){msg.textContent="Gagal menyimpan: "+error.message;button.disabled=false;button.textContent="Simpan perubahan";}
 };
}

async function loadSettings(){
 const page=document.querySelector("#pageContent");
 if(currentRole!=="owner"){page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">DRINKFLOW SETTINGS</div><h1>Settings</h1><p>Pengaturan akun hanya tersedia untuk Owner.</p></div></div><div class="panel"><h2>Akses Owner diperlukan</h2></div>';return;}
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · ACCESS CONTROL</div><h1>Settings</h1><p>Kelola akun kasir dan akses operasional.</p></div></div><div class="panel cashier-management"><div class="panel-heading"><div><h2>Tambah akun kasir</h2><p>Kasir masuk menggunakan ID dan PIN 6 digit, tanpa email.</p></div></div><form id="createCashierForm" class="cashier-create-form"><label>Nama kasir<input name="full_name" required maxlength="80" placeholder="Nama lengkap kasir"></label><label>ID kasir<input name="cashier_code" required maxlength="11" pattern="KSR[0-9]{3,8}" placeholder="KSR001" value="KSR001"></label><label>PIN 6 digit<input name="pin" required type="password" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" placeholder="••••••"></label><button class="primary-button" type="submit" id="createCashierButton">＋ Buat akun kasir</button><p class="editor-message" id="cashierCreateMessage"></p></form></div><div class="panel"><div class="panel-heading"><div><h2>Daftar akun kasir</h2><p>Aktifkan atau nonaktifkan akses kasir.</p></div><button class="secondary-button" id="refreshCashiers">↻ Refresh</button></div><div id="cashierList" class="cashier-list">Memuat akun...</div></div>';
 const form=page.querySelector("#createCashierForm"),message=page.querySelector("#cashierCreateMessage"),button=page.querySelector("#createCashierButton");
 async function refreshList(){
  const list=page.querySelector("#cashierList");list.textContent="Memuat akun...";
  const {data,error}=await supabaseClient.functions.invoke("cashier-auth",{body:{action:"list"}});
  if(error||data?.error){list.textContent="Gagal memuat: "+(data?.error||error.message);return;}
  const rows=data.cashiers||[];
  list.innerHTML=rows.length?rows.map(x=>{
   const profile=Array.isArray(x.profiles)?x.profiles[0]:x.profiles;
   return '<div class="cashier-row"><div><strong>'+escapeHtml(profile?.full_name||"Kasir")+'</strong><small>'+escapeHtml(x.cashier_code)+'</small></div><span class="cashier-status '+(x.is_active?"active":"inactive")+'">'+(x.is_active?"Aktif":"Nonaktif")+'</span><button type="button" class="secondary-button" data-cashier-toggle="'+escapeHtml(x.cashier_code)+'" data-active="'+(!x.is_active)+'">'+(x.is_active?"Nonaktifkan":"Aktifkan")+'</button></div>';
  }).join(""):'<p class="empty-state">Belum ada akun kasir.</p>';
  list.querySelectorAll("[data-cashier-toggle]").forEach(btn=>btn.addEventListener("click",async()=>{
   btn.disabled=true;
   const {data,error}=await supabaseClient.functions.invoke("cashier-auth",{body:{action:"set_active",cashier_code:btn.dataset.cashierToggle,is_active:btn.dataset.active==="true"}});
   if(error||data?.error){notify("Gagal mengubah status: "+(data?.error||error.message));btn.disabled=false;return;}
   notify("Status akun kasir diperbarui.");refreshList();
  }));
 }
 form.addEventListener("submit",async event=>{
  event.preventDefault();const fd=new FormData(form),payload={action:"create",full_name:String(fd.get("full_name")||"").trim(),cashier_code:String(fd.get("cashier_code")||"").trim().toUpperCase(),pin:String(fd.get("pin")||"")};
  button.disabled=true;button.textContent="Membuat akun...";message.textContent="";
  const {data,error}=await supabaseClient.functions.invoke("cashier-auth",{body:payload});
  if(error||data?.error){
   let detail=data?.error||error?.message||"Permintaan gagal.";
   if(error?.context instanceof Response){
    try{const body=await error.context.clone().json();detail=body.error||body.message||detail;}catch(parseError){}
   }
   message.textContent="Gagal membuat akun: "+detail;
   button.disabled=false;button.textContent="＋ Buat akun kasir";return;
  }
  message.textContent="Akun "+data.cashier_code+" berhasil dibuat.";
  form.reset();form.elements.cashier_code.value="KSR001";
  button.disabled=false;button.textContent="＋ Buat akun kasir";refreshList();
 });
 page.querySelector("#refreshCashiers").onclick=refreshList;
 await refreshList();
}

async function loadExpenses(){
 const page=document.querySelector("#pageContent");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · OPERASIONAL</div><h1>Expenses</h1><p>Catat pengeluaran operasional dan bahan baku dari sumber dana yang benar.</p></div><button class="secondary-button" id="refreshExpenses">↻ Refresh</button></div><div class="panel">Memuat pengeluaran...</div>';
 const ingredientCategories=["Bubuk Matcha","Susu Kental Manis (SKM)","Susu UHT","Kemasan Cup","Es Batu","Powder Coklat","Cookies","Powder Strawberry","Powder Taro","Creamer","Madu","Keju","Crumble","Machiato"];
 const categoryPrefix="Bahan Baku — ";
 const [cats,rows,accountResult]=await Promise.all([
  supabaseClient.from("expense_categories").select("id,name").eq("is_active",true).order("name"),
  supabaseClient.from("expenses").select("*").order("expense_date",{ascending:false}).limit(1000),
  supabaseClient.from("cash_accounts").select("id,code,name,is_active,opening_balance_set").eq("is_active",true).order("code")
 ]);
 if(cats.error||rows.error){const err=cats.error||rows.error;page.innerHTML='<div class="panel"><h2>Gagal memuat Expenses</h2><p>'+escapeHtml(err.message)+'</p><button class="secondary-button" id="retryExpenses">Coba lagi</button></div>';page.querySelector("#retryExpenses").onclick=loadExpenses;return;}
 let categories=cats.data||[];
 const existingNames=new Set(categories.map(c=>c.name));
 const missing=ingredientCategories.filter(name=>!existingNames.has(categoryPrefix+name));
 if(missing.length&&currentRole==="owner"){
  const inserted=await supabaseClient.from("expense_categories").insert(missing.map(name=>({name:categoryPrefix+name,is_active:true}))).select("id,name");
  if(inserted.error){page.innerHTML='<div class="panel"><h2>Kategori bahan baku belum bisa dibuat</h2><p>'+escapeHtml(inserted.error.message)+'</p><p>Data pengeluaran lama tetap aman.</p><button class="secondary-button" id="retryExpenses">Coba lagi</button></div>';page.querySelector("#retryExpenses").onclick=loadExpenses;return;}
  categories=categories.concat(inserted.data||[]);
 }
 const accounts=accountResult.data||[],businessAccount=accounts.find(x=>x.code==="business"),businessReady=!!businessAccount?.opening_balance_set,availableAccounts=accounts.filter(x=>x.code==="personal"||(x.code==="business"&&businessReady)),accountMap=Object.fromEntries(accounts.map(x=>[x.id,x.code==="personal"?"Dana Pribadi · modal pemilik":x.name]));
 const expenses=dfFilterRows(rows.data||[],"expense_date","expenses"),categoryNames=Object.fromEntries(categories.map(c=>[c.id,c.name]));
 const total=expenses.reduce((n,x)=>n+Number(x.amount||0),0),today=dfDayOffset(0),month=today.slice(0,7);
 const monthTotal=expenses.filter(x=>String(x.expense_date).startsWith(month)).reduce((n,x)=>n+Number(x.amount||0),0);
 const ordinary=categories.filter(c=>!c.name.startsWith(categoryPrefix));
 const ingredients=categories.filter(c=>c.name.startsWith(categoryPrefix));
 const options=ordinary.map(c=>'<option value="'+c.id+'">'+escapeHtml(c.name)+'</option>').join("");
 const ingredientOptions=ingredients.map(c=>'<option value="'+c.id+'">'+escapeHtml(c.name.slice(categoryPrefix.length))+'</option>').join("");
 const accountOptions=availableAccounts.map(x=>'<option value="'+x.id+'">'+escapeHtml(x.code==="personal"?"Dana Pribadi · menjadi modal yang harus dikembalikan":x.name)+'</option>').join("");
 const list=expenses.map(x=>'<tr><td>'+new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeZone:"Asia/Jakarta"}).format(new Date(x.expense_date+"T12:00:00+07:00"))+'</td><td><strong>'+escapeHtml(categoryNames[x.category_id]||"Lain-lain")+'</strong><small class="table-sub">'+escapeHtml(x.description)+'</small></td><td>'+escapeHtml(accountMap[x.cash_account_id]||"Belum diklasifikasikan")+'</td><td>'+({cash:"Tunai",qris:"QRIS",transfer:"Transfer"}[x.payment_method]||x.payment_method)+'</td><td class="money-cell">'+money(x.amount)+'</td><td><button class="table-action danger-text" data-delete-expense="'+x.id+'" data-tracked="'+(x.cash_transaction_id?"true":"false")+'">Hapus</button></td></tr>').join("");
 const trackingWarning=accountResult.error?'<div class="cash-setup-warning">Pelacakan sumber dana belum aktif. Jalankan migrasi database terlebih dahulu.</div>':(!businessReady?'<div class="cash-setup-warning">Saldo awal Kas MATCHABOY belum diatur. Pengeluaran dari Dana Pribadi tetap bisa dicatat sebagai modal pemilik; pengeluaran dari kas usaha aktif setelah saldo awal diatur di Finance.</div>':"");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · OPERASIONAL</div><h1>Expenses</h1><p>Catat pengeluaran operasional dan bahan baku dari sumber dana yang benar.</p></div><button class="secondary-button" id="refreshExpenses">↻ Refresh</button></div>'+dfDateFilterMarkup("expenses")+trackingWarning+'<div class="metric-grid"><article class="metric-card"><div class="metric-top"><span>Pengeluaran sesuai filter</span></div><strong>'+money(monthTotal)+'</strong><small class="muted">'+month+'</small></article><article class="metric-card"><div class="metric-top"><span>Total pengeluaran sesuai filter</span></div><strong>'+money(total)+'</strong><small class="muted">'+expenses.length+' catatan</small></article><article class="metric-card"><div class="metric-top"><span>Kategori aktif</span></div><strong>'+categories.length+'</strong><small class="muted">Termasuk bahan baku</small></article><article class="metric-card"><div class="metric-top"><span>Sumber dana</span></div><strong>'+availableAccounts.length+'/2</strong><small class="muted">Sumber pembayaran tersedia</small></article></div><div class="panel expense-editor-panel"><div class="panel-heading"><div><h2>Catat pengeluaran</h2><p>Pilih kategori dan sumber uang yang benar-benar dipakai.</p></div></div><form id="expenseForm" class="finance-form"><label>Tanggal<input name="expense_date" type="date" value="'+today+'" required></label><label>Sumber dana<select name="cash_account_id" id="expenseCashAccount" '+(!availableAccounts.length?"disabled":"")+' required>'+(accountOptions||'<option value="">Migrasi database belum dijalankan</option>')+'</select></label><label>Jenis pengeluaran<select name="expense_type" id="expenseType"><option value="general">Operasional / lainnya</option><option value="ingredient">Bahan baku</option></select></label><label id="generalCategoryWrap">Kategori<select name="category_id" id="generalCategory">'+options+'</select></label><label id="ingredientCategoryWrap" hidden>Bahan baku<select id="ingredientCategory">'+ingredientOptions+'</select></label><label>Nominal (Rp)<input name="amount" type="number" min="1" step="1" required placeholder="Contoh: 15000"></label><label>Metode pembayaran<select name="payment_method"><option value="cash">Tunai</option><option value="qris">QRIS</option><option value="transfer">Transfer</option></select></label><label class="wide-field">Keterangan<input name="description" maxlength="180" required placeholder="Contoh: Beli 2 kg bubuk matcha"></label><label class="wide-field">Link bukti / nota (opsional)<input name="receipt_url" type="url" placeholder="https://..."></label><button class="primary-button" type="submit" id="saveExpense" '+(!availableAccounts.length?"disabled":"")+' >＋ Simpan pengeluaran</button><p class="editor-message" id="expenseMessage"></p><p class="expense-helper wide-field">Semua pengeluaran dicatat manual di sini, termasuk pembelian bahan baku. Pencatatan ini hanya memengaruhi sumber dana dan laporan pengeluaran; tidak menambah atau mengurangi stok Inventory dan tidak mengubah HPP.</p></form></div><div class="panel"><div class="panel-heading"><div><h2>Riwayat pengeluaran</h2><p>100 catatan terbaru</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Tanggal</th><th>Kategori / Keterangan</th><th>Sumber dana</th><th>Pembayaran</th><th>Nominal</th><th>Aksi</th></tr></thead><tbody>'+(list||'<tr><td colspan="6">Belum ada pengeluaran.</td></tr>')+'</tbody></table></div></div>';
 const typeSelect=page.querySelector("#expenseType"),generalWrap=page.querySelector("#generalCategoryWrap"),ingredientWrap=page.querySelector("#ingredientCategoryWrap"),generalSelect=page.querySelector("#generalCategory"),ingredientSelect=page.querySelector("#ingredientCategory"),saveExpenseButton=page.querySelector("#saveExpense"),expenseHelper=page.querySelector(".expense-helper");
 const syncCategory=()=>{const isIngredient=typeSelect.value==="ingredient";generalWrap.hidden=isIngredient;ingredientWrap.hidden=!isIngredient;generalSelect.disabled=isIngredient;ingredientSelect.disabled=!isIngredient;generalSelect.required=!isIngredient;ingredientSelect.required=isIngredient;saveExpenseButton.disabled=!availableAccounts.length;expenseHelper.textContent=isIngredient?"Pembelian bahan baku dicatat manual sebagai pengeluaran. Pilih nama bahan di sini. Pencatatan tidak mengubah stok Inventory atau HPP.":"Pengeluaran operasional dicatat manual dan mengurangi sumber dana yang dipilih. Jika dibayar dari Dana Pribadi, nilainya menambah kewajiban modal yang harus dikembalikan kepada pemilik.";};
 typeSelect.addEventListener("change",syncCategory);syncCategory();
 page.querySelector("#refreshExpenses").onclick=loadExpenses;
 dfBindDateFilter(page,"expenses",loadExpenses);
 page.querySelector("#expenseForm").addEventListener("submit",async e=>{
  e.preventDefault();const fd=new FormData(e.currentTarget),btn=page.querySelector("#saveExpense"),msg=page.querySelector("#expenseMessage");
  btn.disabled=true;btn.textContent="Menyimpan...";
  const selectedCategory=fd.get("expense_type")==="ingredient"?ingredientSelect.value:generalSelect.value;
  const payload={p_expense_date:fd.get("expense_date"),p_category_id:selectedCategory,p_amount:Number(fd.get("amount")),p_payment_method:fd.get("payment_method"),p_description:String(fd.get("description")||"").trim(),p_receipt_url:String(fd.get("receipt_url")||"").trim()||null,p_cash_account_id:fd.get("cash_account_id")};
  const {error}=await supabaseClient.rpc("record_expense_with_cash",payload);
  if(error){msg.textContent="Gagal menyimpan: "+error.message;btn.disabled=false;btn.textContent="＋ Simpan pengeluaran";return;}
  notify("Pengeluaran dan arus kas berhasil dicatat.");await loadExpenses();
 });
 page.querySelectorAll("[data-delete-expense]").forEach(btn=>btn.onclick=async()=>{
  if(btn.dataset.tracked==="true"){notify("Pengeluaran yang sudah masuk buku kas tidak dapat dihapus langsung. Catat transaksi koreksi agar saldo tetap akurat.");return;}
  if(!await dfConfirm({title:"Hapus catatan pengeluaran?",message:"Catatan lama ini belum terhubung ke buku kas. Penghapusan tidak dapat dibatalkan.",confirmText:"Hapus catatan",danger:true}))return;
  btn.disabled=true;const {error}=await supabaseClient.from("expenses").delete().eq("id",btn.dataset.deleteExpense);
  if(error){notify("Gagal menghapus: "+error.message);btn.disabled=false;return;}notify("Catatan lama dihapus.");loadExpenses();
 });
}
async function loadFinance(){
 const page=document.querySelector("#pageContent");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · FINANCE</div><h1>Finance</h1><p>Kas usaha dan kewajiban pengembalian modal pemilik.</p></div><button class="secondary-button" id="refreshFinance">↻ Refresh</button></div><div class="panel">Memuat buku kas...</div>';
 const today=dfDayOffset(0),month=today.slice(0,7),monthStart=month+"-01";
 const [accountsResult,txResult,balancesResult,monthSummaryResult,capitalResult,repaymentsResult,qrisAllocationsResult,capitalSettingsResult]=await Promise.all([
  supabaseClient.from("cash_accounts").select("*").eq("is_active",true).order("code"),
  supabaseClient.from("cash_transactions").select("*").order("transaction_date",{ascending:false}).order("created_at",{ascending:false}).limit(1000),
  supabaseClient.rpc("get_cash_account_balances"),
  supabaseClient.rpc("get_cash_month_summary",{p_month_start:monthStart}),
  supabaseClient.from("owner_capital_contributions").select("*").order("contribution_date",{ascending:false}).limit(1000),
  supabaseClient.from("owner_capital_repayments").select("*").order("repayment_date",{ascending:false}).limit(1000),
  supabaseClient.from("owner_qris_allocations").select("*").order("transaction_date",{ascending:false}).limit(1000),
  supabaseClient.from("business_capital_settings").select("initial_capital,start_date").eq("id",1).maybeSingle()
 ]);
 const err=accountsResult.error||txResult.error||balancesResult.error||monthSummaryResult.error||capitalResult.error||repaymentsResult.error||qrisAllocationsResult.error||capitalSettingsResult.error;
 if(err){
  page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · FINANCE</div><h1>Finance</h1><p>Kas usaha dan kewajiban pengembalian modal pemilik.</p></div></div><div class="panel cash-setup-warning"><h2>Database belum diperbarui</h2><p>Jalankan migrasi owner-capital-payable terlebih dahulu agar modal pribadi dihitung sebagai kewajiban yang harus dikembalikan.</p><button class="secondary-button" id="retryFinance">Coba lagi</button></div>';
  page.querySelector("#retryFinance").onclick=loadFinance;return;
 }
 const accounts=accountsResult.data||[],businessAccount=accounts.find(x=>x.code==="business"),businessReady=!!businessAccount?.opening_balance_set;
 const capitalSettings=capitalSettingsResult.data||null,initialCapital=Number(capitalSettings?.initial_capital||0),capitalStartDate=capitalSettings?.start_date||today;
 const businessTransactions=dfFilterRows(txResult.data||[],"transaction_date","finance").filter(x=>x.account_id===businessAccount?.id);
 const contributions=capitalResult.data||[],repayments=repaymentsResult.data||[],qrisAllocations=qrisAllocationsResult.data||[];
 const filteredContributions=dfFilterRows(contributions,"contribution_date","finance"),filteredRepayments=dfFilterRows(repayments,"repayment_date","finance"),filteredQrisAllocations=dfFilterRows(qrisAllocations,"transaction_date","finance");
 const totalContributed=contributions.reduce((n,x)=>n+Number(x.amount||0),0),totalRepaid=repayments.reduce((n,x)=>n+Number(x.amount||0),0),outstandingCapital=Math.max(0,totalContributed-totalRepaid);
 const contributedInRange=filteredContributions.reduce((n,x)=>n+Number(x.amount||0),0),repaidInRange=filteredRepayments.reduce((n,x)=>n+Number(x.amount||0),0);
 const qrisReceivedInRange=filteredQrisAllocations.reduce((n,x)=>n+Number(x.total_amount||0),0),qrisCapitalReturnedInRange=filteredQrisAllocations.reduce((n,x)=>n+Number(x.capital_repayment_amount||0),0),qrisOwnerShareInRange=filteredQrisAllocations.reduce((n,x)=>n+Number(x.owner_profit_amount||0),0);
 const balances=(balancesResult.data||[]).map(x=>({...x,balance:Number(x.current_balance||0),hasTransactions:Number(x.transaction_count||0)>0}));
 const businessBalance=balances.find(x=>x.code==="business");
 const totalIn=businessTransactions.filter(x=>["income","transfer_in"].includes(x.transaction_type)).reduce((n,x)=>n+Number(x.amount||0),0),totalOut=businessTransactions.filter(x=>["expense","transfer_out"].includes(x.transaction_type)).reduce((n,x)=>n+Number(x.amount||0),0);
 const dateText=new Intl.DateTimeFormat("id-ID",{month:"long",year:"numeric",timeZone:"Asia/Jakarta"}).format(new Date(month+"-01T12:00:00+07:00"));
 const openingForms=balances.filter(x=>x.code==="business"&&!x.opening_balance_set).map(x=>'<form class="cash-opening-form" data-opening-account="'+x.id+'"><div><b>Saldo awal · Kas MATCHABOY</b><small>Masukkan saldo aktual usaha pada tanggal mulai pencatatan.</small></div><label>Saldo awal (Rp)<input name="opening_balance" type="number" min="0" step="1" value="'+Number(x.opening_balance||0)+'" required></label><label>Berlaku sejak<input name="opening_balance_date" type="date" value="'+escapeHtml(x.opening_balance_date||today)+'" required></label><button class="secondary-button" type="submit">Simpan saldo awal</button></form>').join("");
 const txRows=businessTransactions.slice(0,100).map(t=>{const labels={income:"Pemasukan",expense:"Pengeluaran",transfer_in:"Transfer masuk",transfer_out:"Transfer keluar"},positive=["income","transfer_in"].includes(t.transaction_type);return '<tr><td>'+escapeHtml(t.transaction_date)+'</td><td><strong>'+escapeHtml(labels[t.transaction_type]||t.transaction_type)+'</strong><small class="table-sub">'+escapeHtml(t.category||"")+' · '+escapeHtml(t.description||"")+'</small></td><td>Kas MATCHABOY</td><td class="'+(positive?"positive":"negative")+'">'+(positive?"+ ":"− ")+money(t.amount)+'</td></tr>';}).join("");
 const repaymentDisabled=!businessReady||outstandingCapital<=0;
 const capitalRows=filteredContributions.map(x=>({date:x.contribution_date,type:"Modal ditambahkan",description:x.description,amount:Number(x.amount),sign:"+"})).concat(filteredRepayments.map(x=>({date:x.repayment_date,type:x.payment_method==="qris"?"Modal dikembalikan · QRIS otomatis":"Modal dikembalikan",description:x.description,amount:Number(x.amount),sign:"−"}))).sort((a,b)=>b.date.localeCompare(a.date)).map(x=>'<tr><td>'+escapeHtml(x.date)+'</td><td>'+x.type+'</td><td>'+escapeHtml(x.description)+'</td><td class="'+(x.sign==="+"?"money-cell":"negative")+'">'+x.sign+' '+money(x.amount)+'</td></tr>').join("");
 const qrisAllocationRows=filteredQrisAllocations.map(x=>'<tr><td>'+escapeHtml(x.transaction_date)+'</td><td>'+({qris:"QRIS",transfer:"Transfer"}[x.payment_method]||"QRIS")+'</td><td>'+money(x.total_amount)+'</td><td class="positive">'+money(x.capital_repayment_amount)+'</td><td>'+money(x.owner_profit_amount)+'</td></tr>').join("");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · FINANCE</div><h1>Finance</h1><p>'+dateText+' · Saldo kas usaha dipisahkan dari modal pemilik yang masih harus dikembalikan.</p></div><button class="secondary-button" id="refreshFinance">↻ Refresh</button></div>'+dfDateFilterMarkup("finance")+'<div class="cash-balance-grid"><article class="monthly-finance-card business-fund"><span>Kas MATCHABOY</span><strong>'+(businessReady?money(businessBalance?.balance||0):"Belum diset")+'</strong><small>'+(businessReady?"Saldo kas usaha · sejak "+escapeHtml(businessAccount.opening_balance_date):"Atur saldo awal kas usaha di bawah")+'</small></article><article class="monthly-finance-card personal-fund"><span>Modal pemilik harus dikembalikan</span><strong>'+money(outstandingCapital)+'</strong><small>Total kewajiban usaha kepada pemilik</small></article></div><div class="metric-grid"><article class="metric-card"><div class="metric-top"><span>Uang masuk kas usaha</span></div><strong>'+money(totalIn)+'</strong><small class="muted">Sesuai filter tanggal</small></article><article class="metric-card"><div class="metric-top"><span>Uang keluar kas usaha</span></div><strong>'+money(totalOut)+'</strong><small class="muted">Sesuai filter tanggal</small></article><article class="metric-card"><div class="metric-top"><span>Modal pribadi ditambahkan</span></div><strong>'+money(contributedInRange)+'</strong><small class="muted">Sesuai filter tanggal</small></article><article class="metric-card"><div class="metric-top"><span>Modal dikembalikan</span></div><strong>'+money(repaidInRange)+'</strong><small class="muted">Sesuai filter tanggal</small></article><article class="metric-card qris-metric-card"><div class="metric-top"><span>Pembayaran online masuk rekening pemilik</span><span class="metric-icon qris-icon">▦</span></div><strong>'+money(qrisReceivedInRange)+'</strong><small class="qris-caption">Pengembalian modal '+money(qrisCapitalReturnedInRange)+' · bagian pemilik '+money(qrisOwnerShareInRange)+'</small><span class="qris-tag">QRIS & transfer online · Rekening pemilik</span></article><article class="metric-card finance-transactions-card"><div class="metric-top"><span>Transaksi kas usaha</span><span class="metric-icon transactions-icon">↔</span></div><strong>'+businessTransactions.length+'</strong><small class="transactions-caption">Jumlah transaksi Kas MATCHABOY sesuai filter tanggal.</small><span class="transactions-tag">Aktivitas kas usaha</span></article></div><div class="panel"><div class="panel-heading"><div><h2>Saldo awal kas usaha</h2><p>Dana Pribadi tidak lagi diperlakukan sebagai saldo kas. Hanya Kas MATCHABOY yang membutuhkan saldo awal.</p></div></div>'+(openingForms||'<p class="overview-note">Saldo awal Kas MATCHABOY sudah dikunci. Gunakan transaksi koreksi untuk penyesuaian berikutnya.</p>')+'</div><div class="content-grid"><div class="panel"><div class="panel-heading"><div><h2>Pengembalian modal pemilik</h2><p>Pengembalian manual hanya dari Kas MATCHABOY. Penerimaan QRIS dan transfer online ke rekening pemilik dialokasikan otomatis dan tidak mengurangi kas usaha.</p></div></div><form id="ownerRepaymentForm" class="finance-form"><label>Tanggal<input name="repayment_date" type="date" value="'+today+'" required></label><label>Nominal (Rp)<input name="amount" type="number" min="1" max="'+outstandingCapital+'" step="1" required placeholder="Maksimal '+Math.floor(outstandingCapital)+'"></label><label>Metode pembayaran<select name="payment_method"><option value="transfer">Transfer</option><option value="cash">Tunai</option></select></label><label class="wide-field">Keterangan<input name="description" maxlength="180" placeholder="Pengembalian modal dari kas usaha"></label><button class="primary-button" type="submit" '+(repaymentDisabled?"disabled":"")+'>Catat pengembalian modal</button><p class="editor-message" id="repaymentMessage"></p><small class="wide-field muted">Sisa kewajiban saat ini: '+money(outstandingCapital)+'. Pengembalian tidak boleh melebihi sisa kewajiban atau saldo kas usaha.</small></form></div><div class="panel"><div class="panel-heading"><div><h2>Catat pemasukan manual</h2><p>Pemasukan selain penjualan POS, langsung masuk ke Kas MATCHABOY.</p></div></div><form id="cashIncomeForm" class="finance-form"><label>Tanggal<input name="transaction_date" type="date" value="'+today+'" required></label><label>Nominal (Rp)<input name="amount" type="number" min="1" step="1" required></label><label>Kategori<input name="category" maxlength="80" value="Pemasukan manual" required></label><label class="wide-field">Keterangan<input name="description" maxlength="180" required placeholder="Sumber pemasukan"></label><button class="primary-button" type="submit" '+(!businessReady?"disabled":"")+'>Catat pemasukan</button><p class="editor-message" id="incomeMessage"></p></form></div></div><div class="panel"><div class="panel-heading"><div><h2>Riwayat arus kas usaha</h2><p>Transaksi yang benar-benar menambah atau mengurangi kas MATCHABOY.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Tanggal</th><th>Transaksi</th><th>Sumber dana</th><th>Nominal</th></tr></thead><tbody>'+(txRows||'<tr><td colspan="4">Belum ada transaksi kas usaha pada periode ini.</td></tr>')+'</tbody></table></div></div><div class="panel"><div class="panel-heading"><div><h2>Riwayat modal pemilik</h2><p>Pengeluaran yang dibayar langsung dari Dana Pribadi dan pengembaliannya.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Tanggal</th><th>Jenis</th><th>Keterangan</th><th>Nominal</th></tr></thead><tbody>'+(capitalRows||'<tr><td colspan="4">Belum ada pergerakan modal pada periode ini.</td></tr>')+'</tbody></table></div></div><div class="panel"><div class="panel-heading"><div><h2>Alokasi pembayaran online ke rekening pemilik</h2><p>QRIS dan transfer online tidak masuk kas usaha. Sistem mengalokasikan penerimaan untuk mengembalikan kewajiban modal terlebih dahulu; sisanya menjadi bagian pemilik.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Tanggal</th><th>Metode</th><th>Total diterima</th><th>Pengembalian modal</th><th>Bagian pemilik</th></tr></thead><tbody>'+(qrisAllocationRows||'<tr><td colspan="5">Belum ada pembayaran online pada periode ini.</td></tr>')+'</tbody></table></div></div>';
 page.querySelector("#refreshFinance").onclick=loadFinance;
 dfBindDateFilter(page,"finance",loadFinance);
 page.querySelectorAll("[data-opening-account]").forEach(form=>form.onsubmit=async e=>{
  e.preventDefault();const fd=new FormData(form),btn=form.querySelector("button");btn.disabled=true;btn.textContent="Menyimpan...";
  const {error}=await supabaseClient.rpc("set_cash_account_opening_balance",{p_account_id:form.dataset.openingAccount,p_opening_balance:Number(fd.get("opening_balance")),p_opening_balance_date:fd.get("opening_balance_date")});
  if(error){notify("Gagal menyimpan saldo awal: "+error.message);btn.disabled=false;btn.textContent="Simpan saldo awal";return;}notify("Saldo awal kas usaha disimpan.");loadFinance();
 });
 page.querySelector("#ownerRepaymentForm").onsubmit=async e=>{
  e.preventDefault();const fd=new FormData(e.currentTarget),msg=page.querySelector("#repaymentMessage"),btn=e.currentTarget.querySelector("button[type=submit]");btn.disabled=true;btn.textContent="Menyimpan...";
  const {data,error}=await supabaseClient.rpc("repay_owner_capital",{p_repayment_date:fd.get("repayment_date"),p_amount:Number(fd.get("amount")),p_payment_method:fd.get("payment_method"),p_description:String(fd.get("description")||"").trim()||"Pengembalian modal pemilik"});
  if(error){msg.textContent="Pengembalian gagal: "+error.message;btn.disabled=false;btn.textContent="Catat pengembalian modal";return;}
  notify("Pengembalian modal dicatat. Sisa kewajiban: "+money(data?.remaining_owner_capital||0));loadFinance();
 };
 page.querySelector("#cashIncomeForm").onsubmit=async e=>{
  e.preventDefault();const fd=new FormData(e.currentTarget),msg=page.querySelector("#incomeMessage"),btn=e.currentTarget.querySelector("button[type=submit]");btn.disabled=true;
  const {error}=await supabaseClient.rpc("record_cash_income",{p_account_id:businessAccount.id,p_transaction_date:fd.get("transaction_date"),p_amount:Number(fd.get("amount")),p_category:fd.get("category"),p_description:String(fd.get("description")).trim()});
  if(error){msg.textContent="Pemasukan gagal: "+error.message;btn.disabled=false;return;}notify("Pemasukan Kas MATCHABOY dicatat.");loadFinance();
 };
}
async function loadPayroll(){
 if(currentRole!=="owner"){notify("Payroll hanya dapat diakses Owner.");navigate("overview");return;}
 const today=dfDayOffset(0);
 const page=document.querySelector("#pageContent");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · HUMAN RESOURCES</div><h1>Payroll</h1><p>Gaji bulanan tetap, satu kali pembayaran setiap bulan.</p></div><button class="secondary-button" id="refreshPayroll">↻ Refresh</button></div><div class="panel">Memuat data payroll...</div>';
 let employees,periods;
 try {
  const queries=Promise.all([
   supabaseClient.from("employees").select("*").order("full_name"),
   supabaseClient.from("payroll_periods").select("*").order("period_month",{ascending:false}).limit(120)
  ]);
  const timeout=new Promise((_,reject)=>setTimeout(()=>reject(new Error("Permintaan ke Supabase tidak mendapat respons dalam 15 detik. Periksa koneksi, sesi login, dan status Supabase.")),15000));
  [employees,periods]=await Promise.race([queries,timeout]);
 } catch(error) {
  page.innerHTML='<div class="panel"><h2>Payroll tidak berhasil dimuat</h2><p>'+escapeHtml(error?.message||String(error))+'</p><p>Coba tekan Refresh. Jika berulang, kirim screenshot pesan ini.</p><button class="secondary-button" id="retryPayrollError">Coba lagi</button></div>';
  page.querySelector("#retryPayrollError").onclick=loadPayroll;
  return;
 }
 const err=employees?.error||periods?.error;
 if(err){page.innerHTML='<div class="panel"><h2>Gagal memuat Payroll</h2><p>'+escapeHtml(err.message)+'</p><p>Periksa tabel employees, payroll_periods, dan kebijakan RLS di Supabase.</p><button class="secondary-button" id="retryPayrollError">Coba lagi</button></div>';page.querySelector("#retryPayrollError").onclick=loadPayroll;return;}
 const emps=employees.data||[],runs=dfFilterRows(periods.data||[],"period_month","payroll");
 const employeeRows=emps.map(x=>'<tr><td><strong>'+escapeHtml(x.full_name)+'</strong><small class="table-sub">'+escapeHtml(x.employee_code)+' · '+escapeHtml(x.position||"Karyawan")+'</small></td><td>'+money(x.base_salary)+'</td><td><span class="product-status '+(x.is_active?"":"inactive")+'">'+(x.is_active?"Aktif":"Nonaktif")+'</span></td></tr>').join("");
 const periodRows=runs.map(x=>'<tr><td><strong>'+new Intl.DateTimeFormat("id-ID",{month:"long",year:"numeric",timeZone:"Asia/Jakarta"}).format(new Date(x.period_month+"T12:00:00+07:00"))+'</strong></td><td>'+money(x.total_amount)+'</td><td><span class="purchase-status '+x.status+'">'+(x.status==="paid"?"Dibayar":"Draft")+'</span></td><td><button class="table-action" data-open-payroll="'+x.id+'">Lihat rincian →</button></td></tr>').join("");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY PASID · HUMAN RESOURCES</div><h1>Payroll</h1><p>Gaji bulanan tetap · pembayaran tunai atau transfer · akses Owner.</p></div><button class="secondary-button" id="refreshPayroll">↻ Refresh</button></div>'+dfDateFilterMarkup("payroll")+'<div class="metric-grid"><article class="metric-card"><div class="metric-top"><span>Karyawan aktif</span></div><strong>'+emps.filter(x=>x.is_active).length+'</strong><small class="muted">Terdaftar</small></article><article class="metric-card"><div class="metric-top"><span>Total gaji pokok bulanan</span></div><strong>'+money(emps.filter(x=>x.is_active).reduce((n,x)=>n+Number(x.base_salary||0),0))+'</strong><small class="muted">Sebelum tunjangan dan potongan</small></article><article class="metric-card"><div class="metric-top"><span>Periode tersimpan</span></div><strong>'+runs.length+'</strong><small class="muted">18 periode terbaru</small></article><article class="metric-card"><div class="metric-top"><span>Akses</span></div><strong>Owner</strong><small class="muted">Data gaji bersifat privat</small></article></div><div class="panel"><div class="panel-heading"><div><h2>Tambah karyawan</h2><p>Daftarkan karyawan dan gaji pokok bulanannya.</p></div></div><form id="employeeForm" class="finance-form"><label>ID karyawan<input name="employee_code" required maxlength="20" placeholder="EMP001"></label><label>Nama lengkap<input name="full_name" required maxlength="100" placeholder="Nama karyawan"></label><label>Jabatan<input name="position" maxlength="80" placeholder="Crew / Barista"></label><label>Gaji pokok bulanan<input name="base_salary" type="number" min="0" step="1000" required placeholder="Contoh: 2000000"></label><label>Tanggal mulai<input name="hire_date" type="date"></label><button class="primary-button" type="submit" id="saveEmployee">＋ Simpan karyawan</button><p class="editor-message" id="employeeMessage"></p></form></div><div class="panel"><div class="panel-heading"><div><h2>Daftar karyawan</h2><p>Data dasar untuk perhitungan gaji.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Karyawan</th><th>Gaji pokok</th><th>Status</th></tr></thead><tbody>'+(employeeRows||'<tr><td colspan="3">Belum ada karyawan.</td></tr>')+'</tbody></table></div></div><div class="panel"><div class="panel-heading"><div><h2>Periode penggajian</h2><p>Buat satu periode per bulan. Setiap karyawan dibayar satu kali.</p></div></div><form id="periodForm" class="finance-form period-create-form"><label>Bulan gaji<input name="period_month" type="month" required value="'+today.slice(0,7)+'"></label><button class="primary-button" type="submit" id="createPayrollPeriod" '+(!emps.some(x=>x.is_active)?"disabled":"")+'>＋ Buat payroll bulan ini</button><p class="editor-message" id="periodMessage"></p></form><div class="table-wrap"><table class="data-table"><thead><tr><th>Periode</th><th>Total gaji</th><th>Status</th><th>Rincian</th></tr></thead><tbody>'+(periodRows||'<tr><td colspan="4">Belum ada periode payroll.</td></tr>')+'</tbody></table></div></div><div id="payrollDetail"></div>';
 page.querySelector("#refreshPayroll").onclick=loadPayroll;
 dfBindDateFilter(page,"payroll",loadPayroll);
 page.querySelector("#employeeForm").onsubmit=async e=>{
  e.preventDefault();const fd=new FormData(e.currentTarget),btn=page.querySelector("#saveEmployee"),msg=page.querySelector("#employeeMessage");btn.disabled=true;btn.textContent="Menyimpan...";
  const payload={employee_code:String(fd.get("employee_code")).trim().toUpperCase(),full_name:String(fd.get("full_name")).trim(),position:String(fd.get("position")||"").trim()||null,base_salary:Number(fd.get("base_salary")),hire_date:fd.get("hire_date")||null};
  const {error}=await supabaseClient.from("employees").insert(payload);
  if(error){msg.textContent="Gagal menyimpan: "+error.message;btn.disabled=false;btn.textContent="＋ Simpan karyawan";return;}notify("Karyawan ditambahkan.");loadPayroll();
 };
 page.querySelector("#periodForm").onsubmit=async e=>{
  e.preventDefault();const month=e.currentTarget.elements.period_month.value,btn=page.querySelector("#createPayrollPeriod"),msg=page.querySelector("#periodMessage");
  if(!await dfConfirm({title:"Buat periode payroll?",message:"Buat payroll untuk "+month+" berdasarkan gaji pokok karyawan aktif saat ini?",confirmText:"Buat payroll"}))return;
  btn.disabled=true;btn.textContent="Membuat...";
  const periodDate=month+"-01";
  const {data:period,error}=await supabaseClient.from("payroll_periods").insert({period_month:periodDate,status:"draft"}).select().single();
  if(error){msg.textContent="Gagal membuat periode: "+error.message;btn.disabled=false;btn.textContent="＋ Buat payroll bulan ini";return;}
  const active=emps.filter(x=>x.is_active);
  const items=active.map(x=>({period_id:period.id,employee_id:x.id,base_salary:Number(x.base_salary||0)}));
  const {error:itemError}=await supabaseClient.from("payroll_items").insert(items);
  if(itemError){await supabaseClient.from("payroll_periods").delete().eq("id",period.id);msg.textContent="Gagal membuat rincian: "+itemError.message;btn.disabled=false;btn.textContent="＋ Buat payroll bulan ini";return;}
  const total=items.reduce((n,x)=>n+x.base_salary,0);await supabaseClient.from("payroll_periods").update({total_amount:total}).eq("id",period.id);
  notify("Periode payroll dibuat sebagai draft.");loadPayroll();
 };
 page.querySelectorAll("[data-open-payroll]").forEach(b=>b.onclick=()=>openPayrollDetail(b.dataset.openPayroll));
}
async function openPayrollDetail(periodId){
 const host=document.querySelector("#payrollDetail");if(!host)return;
 host.innerHTML='<div class="panel">Memuat rincian payroll...</div>';
 const [period,items]=await Promise.all([
  supabaseClient.from("payroll_periods").select("*").eq("id",periodId).single(),
  supabaseClient.from("payroll_items").select("*,employees(full_name,employee_code,position)").eq("period_id",periodId).order("created_at")
 ]);
 if(period.error||items.error){host.innerHTML='<div class="panel">Gagal memuat rincian: '+escapeHtml(period.error?.message||items.error?.message)+'</div>';return;}
 const p=period.data,rows=items.data||[],isPaid=p.status==="paid";
 host.innerHTML='<div class="panel payroll-detail"><div class="panel-heading"><div><h2>Rincian payroll · '+new Intl.DateTimeFormat("id-ID",{month:"long",year:"numeric",timeZone:"Asia/Jakarta"}).format(new Date(p.period_month+"T12:00:00+07:00"))+'</h2><p>Status: '+(isPaid?"Sudah dibayar":"Draft · periksa komponen sebelum pembayaran")+'</p></div><button class="secondary-button" id="closePayrollDetail">Tutup</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Karyawan</th><th>Gaji pokok</th><th>Tunjangan</th><th>Bonus</th><th>Potongan</th><th>Gaji bersih</th><th>Pembayaran</th></tr></thead><tbody>'+rows.map(x=>'<tr><td><strong>'+escapeHtml(x.employees?.full_name||"Karyawan")+'</strong><small class="table-sub">'+escapeHtml(x.employees?.employee_code||"")+'</small></td><td>'+money(x.base_salary)+'</td><td>'+money(x.allowance)+'</td><td>'+money(x.bonus)+'</td><td>'+money(x.deduction)+'</td><td><strong>'+money(x.net_amount)+'</strong></td><td>'+(x.paid_at?'<span class="purchase-status paid">Dibayar · '+(x.payment_method==="cash"?"Tunai":"Transfer")+'</span>':isPaid? "—":'<button class="table-action" data-pay-item="'+x.id+'">Bayar</button>')+'</td></tr>').join("")+'</tbody></table></div><div class="finance-summary-row finance-total"><span>Total payroll</span><strong>'+money(rows.reduce((n,x)=>n+Number(x.net_amount||0),0))+'</strong></div><p class="overview-note">Tunjangan, bonus, dan potongan dapat diatur sebelum pembayaran dengan tombol Atur komponen.</p><div class="payroll-adjust-list">'+rows.filter(x=>!x.paid_at&&!isPaid).map(x=>'<form class="payroll-adjust-row" data-adjust-item="'+x.id+'"><b>'+escapeHtml(x.employees?.full_name||"Karyawan")+'</b><input name="allowance" type="number" min="0" value="'+x.allowance+'" aria-label="Tunjangan"><input name="bonus" type="number" min="0" value="'+x.bonus+'" aria-label="Bonus"><input name="deduction" type="number" min="0" value="'+x.deduction+'" aria-label="Potongan"><button class="secondary-button" type="submit">Simpan komponen</button></form>').join("")+'</div></div>';
 host.querySelector("#closePayrollDetail").onclick=()=>host.innerHTML="";
 host.querySelectorAll("[data-adjust-item]").forEach(form=>form.onsubmit=async e=>{
  e.preventDefault();const fd=new FormData(form),id=form.dataset.adjustItem;
  const {error}=await supabaseClient.from("payroll_items").update({allowance:Number(fd.get("allowance")),bonus:Number(fd.get("bonus")),deduction:Number(fd.get("deduction"))}).eq("id",id).is("paid_at",null);
  if(error){notify("Gagal menyimpan komponen: "+error.message);return;}
  const refreshed=await supabaseClient.from("payroll_items").select("net_amount").eq("period_id",periodId),sum=(refreshed.data||[]).reduce((n,x)=>n+Number(x.net_amount||0),0);
  await supabaseClient.from("payroll_periods").update({total_amount:sum}).eq("id",periodId);notify("Komponen gaji diperbarui.");openPayrollDetail(periodId);
 });
 host.querySelectorAll("[data-pay-item]").forEach(btn=>btn.onclick=async()=>{
  const {data:cashAccounts,error:cashAccountError}=await supabaseClient.from("cash_accounts").select("id,code,name").eq("is_active",true).eq("opening_balance_set",true).order("code");
  if(cashAccountError||!cashAccounts?.length){notify("Pelacakan sumber dana belum aktif. Jalankan migrasi database sebelum mencatat pembayaran gaji.");return;}
  const businessIndex=Math.max(0,cashAccounts.findIndex(x=>x.code==="business"));
  const payment=await dfPayrollPaymentDialog(cashAccounts,businessIndex);
  if(!payment)return;
  const {method:normalized,account:selectedAccount,reference}=payment;
  btn.disabled=true;const {error}=await supabaseClient.from("payroll_items").update({payment_method:normalized,payment_reference:reference,payment_account_id:selectedAccount.id,paid_at:new Date().toISOString()}).eq("id",btn.dataset.payItem).is("paid_at",null);
  if(error){notify("Gagal mencatat pembayaran: "+error.message);btn.disabled=false;return;}
  const fresh=await supabaseClient.from("payroll_items").select("net_amount,paid_at").eq("period_id",periodId);
  const allPaid=(fresh.data||[]).length>0&&(fresh.data||[]).every(x=>x.paid_at),sum=(fresh.data||[]).reduce((n,x)=>n+Number(x.net_amount||0),0);
  await supabaseClient.from("payroll_periods").update({status:allPaid?"paid":"draft",paid_at:allPaid?new Date().toISOString():null,total_amount:sum}).eq("id",periodId);
  notify("Pembayaran gaji dicatat.");openPayrollDetail(periodId);
 });
}


async function loadScratchCampaigns(){
 const page=document.querySelector("#pageContent");
 page.innerHTML='<div class="welcome-row"><div><div class="eyebrow">MATCHABOY · PROMOTION</div><h1>Scratch & Win</h1><p>Buat campaign CFD, atur kuota hadiah, dan pantau voucher.</p></div></div><section class="panel"><div class="panel-heading"><div><h2>Buat campaign baru</h2><p>Gunakan satu link bersama untuk semua peserta.</p></div></div><form id="scratchCampaignForm" class="settings-form scratch-form"><label class="scratch-field">Nama campaign<input name="name" required placeholder="MATCHABOY CFD Desember"></label><label class="scratch-field">Slug link<input name="slug" required pattern="[a-z0-9-]+" placeholder="cfd-desember-2026"><small>Dipakai sebagai alamat link publik campaign.</small></label><div class="form-grid scratch-datetime-grid"><label>Mulai<input name="starts" type="datetime-local" required></label><label>Berakhir<input name="ends" type="datetime-local" required></label></div><label class="scratch-field scratch-limit">Batas peserta<input name="limit" type="number" min="1" step="1" required value="100"><small>Maksimal jumlah nomor HP yang bisa ikut.</small></label><label class="scratch-field scratch-prizes">Daftar hadiah <small>Format setiap baris: Nama hadiah | nominal diskon | jumlah pemenang</small><textarea name="prizes" rows="4" required placeholder="Voucher 2K | 2000 | 3&#10;Voucher 5K | 5000 | 2"></textarea></label><button class="primary-button scratch-submit" type="submit">Buat campaign</button><p class="muted scratch-message" id="scratchFormMessage"></p></form></section><section class="panel"><div class="panel-heading"><div><h2>Campaign tersimpan</h2><p>Link publik dan ringkasan voucher.</p></div><button class="secondary-button" id="refreshScratchCampaigns">Refresh</button></div><div id="scratchCampaignList">Memuat campaign...</div></section>';
 const form=page.querySelector("#scratchCampaignForm"),msg=page.querySelector("#scratchFormMessage");
 form.addEventListener("submit",async e=>{
  e.preventDefault();const f=new FormData(form);const lines=String(f.get("prizes")||"").split(/\n/).map(x=>x.trim()).filter(Boolean);
  const prizes=lines.map(line=>{const parts=line.split("|").map(x=>x.trim());if(parts.length!==3||!parts[0]||!Number.isFinite(Number(parts[1]))||Number(parts[1])<=0||!Number.isInteger(Number(parts[2]))||Number(parts[2])<0)throw new Error("Format hadiah salah. Gunakan: Nama | nominal | jumlah.");return {prize_name:parts[0],discount_amount:Number(parts[1]),quantity:Number(parts[2])};});
  if(!prizes.length) {msg.textContent="Minimal satu hadiah harus diisi.";return;}
  const starts=new Date(f.get("starts")),ends=new Date(f.get("ends"));if(!(ends>starts)){msg.textContent="Waktu berakhir harus setelah waktu mulai.";return;}
  const button=form.querySelector("button[type=submit]");button.disabled=true;msg.textContent="Menyimpan campaign...";
  try{
   const {data:campaign,error}=await supabaseClient.from("scratch_campaigns").insert({name:String(f.get("name")).trim(),slug:String(f.get("slug")).trim().toLowerCase(),starts_at:starts.toISOString(),ends_at:ends.toISOString(),participant_limit:Number(f.get("limit")),created_by:(await supabaseClient.auth.getUser()).data.user.id,is_active:true}).select().single();
   if(error)throw error;
   const {error:prizeError}=await supabaseClient.from("scratch_prizes").insert(prizes.map(p=>({...p,campaign_id:campaign.id})));
   if(prizeError){await supabaseClient.from("scratch_campaigns").delete().eq("id",campaign.id);throw prizeError;}
   notify("Campaign berhasil dibuat.");form.reset();await loadScratchCampaigns();
  }catch(error){msg.textContent="Gagal membuat campaign: "+error.message;button.disabled=false;}
 });
 page.querySelector("#refreshScratchCampaigns").onclick=loadScratchCampaigns;
 const {data:campaigns,error}=await supabaseClient.from("scratch_campaigns").select("*").order("created_at",{ascending:false});
 const host=page.querySelector("#scratchCampaignList");if(error){host.textContent="Gagal memuat: "+error.message;return;}
 if(!campaigns?.length){host.innerHTML='<p class="muted">Belum ada campaign.</p>';return;}
 const ids=campaigns.map(c=>c.id);
 const [participants,vouchers]=await Promise.all([
  supabaseClient.from("scratch_participants").select("campaign_id,outcome").in("campaign_id",ids),
  supabaseClient.from("scratch_vouchers").select("campaign_id,status,code,discount_amount").in("campaign_id",ids)
 ]);
 if(participants.error||vouchers.error){host.textContent="Gagal memuat statistik: "+(participants.error?.message||vouchers.error?.message);return;}
 host.innerHTML=campaigns.map(c=>{
  const people=(participants.data||[]).filter(x=>x.campaign_id===c.id),vs=(vouchers.data||[]).filter(x=>x.campaign_id===c.id);
  const link=location.origin+location.pathname.replace(/[^/]*$/,"")+"scratch.html?campaign="+encodeURIComponent(c.slug);
  const start=new Date(c.starts_at).toLocaleString("id-ID"),end=new Date(c.ends_at).toLocaleString("id-ID");
  return '<article class="order-card"><div class="order-card-top"><div><strong>'+escapeHtml(c.name)+'</strong><small>'+escapeHtml(c.slug)+' · '+start+' – '+end+'</small></div><span class="order-status '+(c.is_active?'completed':'cancelled')+'">'+(c.is_active?'Aktif':'Nonaktif')+'</span></div><div class="order-totals"><span>Peserta <b>'+people.length+'/'+c.participant_limit+'</b></span><span>Pemenang <b>'+vs.length+'</b></span><span>Voucher ditebus <b>'+vs.filter(x=>x.status==="redeemed").length+'</b></span></div><div class="order-card-bottom"><a class="secondary-button" href="'+escapeHtml(link)+'" target="_blank" rel="noopener">Buka link peserta ↗</a><button class="secondary-button" data-copy-scratch="'+escapeHtml(link)+'">Salin link</button><button class="secondary-button" data-toggle-scratch="'+c.id+'" data-active="'+c.is_active+'">'+(c.is_active?'Nonaktifkan':'Aktifkan')+'</button></div></article>';
 }).join("");
 host.querySelectorAll("[data-copy-scratch]").forEach(b=>b.onclick=async()=>{await navigator.clipboard.writeText(b.dataset.copyScratch);notify("Link campaign disalin.");});
 host.querySelectorAll("[data-toggle-scratch]").forEach(b=>b.onclick=async()=>{const active=b.dataset.active==="true";const {error}=await supabaseClient.from("scratch_campaigns").update({is_active:!active}).eq("id",b.dataset.toggleScratch);if(error)notify("Gagal mengubah status: "+error.message);else loadScratchCampaigns();});
}

function navigate(view){
 const cashierAllowedViews=["overview","pos","orders","salesHistory","expenses"];
 if(currentRole!=="owner"&&!cashierAllowedViews.includes(view)){notify("Menu ini hanya tersedia untuk Owner.");return;}
 if(view!=="pos")cleanupPOSOverlays();try{sessionStorage.setItem("drinkflow:lastView",view);}catch(error){}document.querySelector("#breadcrumbTitle").textContent=labels[view]||"Overview";document.querySelectorAll(".df-top-tabs [data-view]").forEach(button=>button.classList.toggle("active",button.dataset.view===view));document.querySelectorAll(".nav-link[data-view]").forEach(button=>button.classList.toggle("active",button.dataset.view===view));document.querySelector("#sidebar").classList.remove("open");if(view==="products"){loadProducts();return;}if(view==="productPerformance"){loadProductPerformance();return;}if(view==="pos"){loadPOS();return;}if(view==="orders"){loadOrders();return;}if(view==="salesHistory"){loadSalesHistory();return;}if(view==="purchasing"){loadPurchasing();return;}if(view==="inventory"){loadInventory();return;}if(view==="costRecipe"){loadCostRecipe();return;}if(view==="franchiseSetup"){loadFranchiseSetup();return;}if(view==="scratchCampaigns"){loadScratchCampaigns();return;}if(view==="overview"){loadOverview();return;}if(view==="reports"){loadReports();return;}if(view==="expenses"){loadExpenses();return;}if(view==="finance"){loadFinance();return;}if(view==="payroll"){loadPayroll();return;}if(view==="settings"){loadSettings();return;}if(view!=="overview"){notify((labels[view]||view)+" module sedang disiapkan.");return;}}
document.querySelectorAll("[data-view]").forEach(button=>button.addEventListener("click",()=>navigate(button.dataset.view)));
document.querySelector("#mobileMenu").addEventListener("click",()=>document.querySelector("#sidebar").classList.toggle("open"));
document.addEventListener("click",event=>{
 const sidebar=document.querySelector("#sidebar"),menuButton=document.querySelector("#mobileMenu");
 if(!sidebar?.classList.contains("open"))return;
 if(sidebar.contains(event.target)||menuButton?.contains(event.target))return;
 if(window.matchMedia("(max-width:760px)").matches)sidebar.classList.remove("open");
});
document.querySelector("#enableOrderNotifications")?.addEventListener("click",enableOrderBrowserNotifications);
if(initSupabase()){
 supabaseClient.auth.onAuthStateChange((event,session)=>{if(event==="SIGNED_OUT"){appShell.hidden=true;authGate.hidden=false;}});
 checkSession();
}
