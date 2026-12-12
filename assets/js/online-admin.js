const SUPABASE_URL="https://rjmcjdvxfdpoiaojtsbm.supabase.co";
const SUPABASE_KEY="sb_publishable_s3tW5464tBsxroLNt755VA__ylslnOD";
const db=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
const $=s=>document.querySelector(s);
const money=n=>new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(Number(n)||0);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let zones=[],ordersChannel=null;
function toast(s){const t=$("#toast");t.textContent=s;t.classList.add("show");clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.classList.remove("show"),2600);}
async function requireOwner(){
 const {data:{session},error}=await db.auth.getSession();if(error)throw error;if(!session){location.href="index.html";return false;}
 const {data:profile,error:pe}=await db.from("profiles").select("role,is_active").eq("id",session.user.id).single();
 if(pe||!profile?.is_active||profile.role!=="owner"){document.body.innerHTML='<main class="access-denied"><h1>Owner access required</h1><p>Silakan masuk menggunakan akun Owner DrinkFlow.</p><a href="index.html">Kembali ke DrinkFlow</a></main>';return false;}return true;
}
async function loadSettings(){
 const {data,error}=await db.from("online_order_settings").select("*").eq("id",1).single();if(error)throw error;
 const f=$("#settingsForm");for(const key of ["is_enabled","allow_pickup","allow_delivery"])f.elements[key].checked=!!data[key];
 f.elements.minimum_order.value=Number(data.minimum_order||0);f.elements.qris_image_url.value=data.qris_image_url||"";f.elements.store_notice.value=data.store_notice||"";
 const {data:availability,error:statusError}=await db.rpc("online_order_status");if(statusError)throw statusError;
 $("#storeStatus").textContent=availability.enabled?"Pemesanan buka":availability.reason==="manual_closed"?"Ditutup manual":availability.reason==="outside_hours"?"Di luar jam order":"Dinonaktifkan";
 $("#storeStatus").classList.toggle("active",availability.enabled);
 $("#manualCloseToggle").textContent=availability.manual_closed?"Buka kembali pemesanan":"Tutup pesanan sekarang";
 $("#manualCloseToggle").classList.toggle("reopen",availability.manual_closed);
 $("#manualCloseHint").textContent=availability.manual_closed
  ?"Toko sedang ditutup manual. Klik Buka kembali untuk kembali mengikuti jadwal otomatis."
  :"Jadwal aktif Senin–Sabtu 11.00–18.00 WIB. Minggu tutup otomatis.";
}
async function loadZones(){
 const {data,error}=await db.from("online_delivery_zones").select("*").order("sort_order").order("name");if(error)throw error;zones=data||[];
 $("#zoneList").innerHTML=zones.map(z=>'<div class="zone-row"><div><b>'+esc(z.name)+'</b><small>'+esc(z.description||"Tanpa deskripsi")+' · Minimum '+money(z.min_order)+'</small><span class="zone-state '+(z.is_active?"active":"")+'">'+(z.is_active?"Aktif":"Nonaktif")+'</span></div><strong>'+money(z.delivery_fee)+'</strong><button class="text-button" data-edit-zone="'+z.id+'">Edit</button></div>').join("")||'<p class="empty-state">Belum ada zona. Tambahkan zona pertama untuk mengaktifkan delivery.</p>';
 $("#zoneList").querySelectorAll("[data-edit-zone]").forEach(b=>b.onclick=()=>editZone(b.dataset.editZone));
}
function editZone(id){const z=zones.find(x=>x.id===id);const f=$("#zoneForm");f.hidden=false;f.elements.id.value=z?.id||"";f.elements.name.value=z?.name||"";f.elements.description.value=z?.description||"";f.elements.delivery_fee.value=z?.delivery_fee||0;f.elements.min_order.value=z?.min_order||0;f.elements.sort_order.value=z?.sort_order||0;f.elements.is_active.checked=z?.is_active??true;$("#zoneMessage").textContent="";f.scrollIntoView({behavior:"smooth",block:"center"});}
$("#newZone").onclick=()=>editZone(null);$("#cancelZone").onclick=()=>{$("#zoneForm").hidden=true;};
$("#settingsForm").onsubmit=async e=>{e.preventDefault();const f=e.currentTarget,b=$("#saveSettings"),m=$("#settingsMessage");b.disabled=true;b.textContent="Menyimpan...";m.textContent="";
 try{const d=Object.fromEntries(new FormData(f));const {error}=await db.rpc("online_order_save_settings",{p_is_enabled:f.elements.is_enabled.checked,p_allow_pickup:f.elements.allow_pickup.checked,p_allow_delivery:f.elements.allow_delivery.checked,p_minimum_order:Number(f.elements.minimum_order.value),p_qris_image_url:f.elements.qris_image_url.value.trim()||null,p_store_notice:f.elements.store_notice.value.trim()||null});if(error)throw error;m.textContent="Pengaturan berhasil disimpan.";toast("Store settings updated.");await loadSettings();}
 catch(err){m.textContent=err.message||"Gagal menyimpan.";}finally{b.disabled=false;b.textContent="Simpan pengaturan";}
};
$("#manualCloseToggle").onclick=async()=>{
 const button=$("#manualCloseToggle"),closing=!button.classList.contains("reopen");
 const prompt=closing?"Tutup penerimaan pesanan online sekarang?":"Buka kembali pemesanan dan ikuti jadwal otomatis?";
 if(!confirm(prompt))return;
 button.disabled=true;
 try{const {data,error}=await db.rpc("online_order_set_manual_closed",{p_closed:closing});if(error)throw error;toast(closing?"Pemesanan ditutup manual.":"Tutup manual dibatalkan.");await loadSettings();}
 catch(error){toast(error.message||"Status pemesanan gagal diubah.");}
 finally{button.disabled=false;}
};
$("#zoneForm").onsubmit=async e=>{e.preventDefault();const f=e.currentTarget,b=$("#saveZone"),m=$("#zoneMessage");b.disabled=true;b.textContent="Menyimpan...";m.textContent="";
 try{const {error}=await db.rpc("online_order_save_zone",{p_zone_id:f.elements.id.value||null,p_name:f.elements.name.value.trim(),p_description:f.elements.description.value.trim()||null,p_delivery_fee:Number(f.elements.delivery_fee.value),p_min_order:Number(f.elements.min_order.value),p_is_active:f.elements.is_active.checked,p_sort_order:Number(f.elements.sort_order.value)||0});if(error)throw error;f.hidden=true;toast("Zona pengiriman disimpan.");await loadZones();}
 catch(err){m.textContent=err.message||"Gagal menyimpan zona.";}finally{b.disabled=false;b.textContent="Simpan zona";}
};
const orderLabel={pending:"Menunggu konfirmasi",processing:"Sedang diproses",completed:"Selesai",cancelled:"Dibatalkan"};
const payLabel={unpaid:"Belum dibayar",awaiting_verification:"Menunggu verifikasi QRIS",paid:"Sudah dibayar",rejected:"Pembayaran ditolak"};
const fulfilLabel={waiting:"Menunggu",preparing:"Disiapkan",ready:"Siap",on_delivery:"Diantar",delivered:"Diterima",picked_up:"Diambil",cancelled:"Dibatalkan"};
function actions(o){
 const a=[];
 if(o.payment_method==="qris"&&o.payment_status==="awaiting_verification"){a.push(["verify_payment","Konfirmasi QRIS","primary"],["reject_payment","Tolak pembayaran","danger"]);}
 if(o.payment_method==="cash"&&o.order_status==="pending")a.push(["accept_cash","Terima pesanan","primary"]);
 if(o.payment_method==="cash"&&o.payment_status==="unpaid"&&o.order_status!=="cancelled")a.push(["mark_paid_cash","Terima pembayaran","secondary"]);
 if(o.payment_status==="paid"&&o.order_status==="processing"&&o.fulfillment_status==="preparing")a.push(["ready","Tandai siap","primary"]);
 if(o.fulfillment_status==="ready"&&o.fulfillment_type==="delivery")a.push(["on_delivery","Sedang diantar","secondary"]);
 if(o.payment_status==="paid"&&["processing"].includes(o.order_status)&&(o.fulfillment_type==="pickup"||o.fulfillment_status==="on_delivery"||o.fulfillment_status==="ready"))a.push(["complete",o.fulfillment_type==="pickup"?"Pesanan diambil":"Pesanan diterima","primary"]);
 if(!["completed","cancelled"].includes(o.order_status)&&o.payment_status!=="paid")a.push(["cancel","Batalkan","danger"]);
 return a;
}
async function runAction(id,action,label){if(!confirm("Lanjutkan: "+label+"?"))return;try{const {error}=await db.rpc("online_order_admin_action",{p_order_id:id,p_action:action});if(error)throw error;toast(label+" berhasil.");await loadOrders();}catch(e){toast(e.message||"Aksi gagal.");}}
async function loadOrders(){
 $("#orderList").innerHTML='<p class="empty-state">Memuat pesanan...</p>';
 const {data,error}=await db.from("orders").select("id,order_number,order_status,payment_status,payment_method,customer_name,customer_phone,fulfillment_type,fulfillment_status,total_amount,delivery_fee,delivery_address,created_at,delivery_zone_id").eq("is_online_order",true).order("created_at",{ascending:false}).limit(80);
 if(error){$("#orderList").innerHTML='<p class="error-message">'+esc(error.message)+'</p>';return;}
 const list=data||[];if(!list.length){$("#orderList").innerHTML='<p class="empty-state">Belum ada pesanan online. Pesanan pelanggan akan muncul di sini.</p>';return;}
 const zoneMap=new Map(zones.map(z=>[z.id,z.name]));
 const itemResults=await Promise.all(list.map(o=>db.from("order_items").select("product_name,quantity,subtotal").eq("order_id",o.id)));
 $("#orderList").innerHTML=list.map((o,i)=>{
  const items=itemResults[i].data||[],buttons=actions(o);
  return '<article class="order-card"><div class="order-card-top"><div><span class="eyebrow">'+new Date(o.created_at).toLocaleString("id-ID",{dateStyle:"medium",timeStyle:"short"})+'</span><h3>'+esc(o.order_number)+'</h3><p>'+esc(o.customer_name)+' · '+esc(o.customer_phone)+'</p></div><strong>'+money(o.total_amount)+'</strong></div><div class="order-badges"><span>'+esc(orderLabel[o.order_status]||o.order_status)+'</span><span>'+esc(payLabel[o.payment_status]||o.payment_status)+'</span><span>'+(o.fulfillment_type==="delivery"?"Delivery":"Pickup")+' · '+esc(fulfilLabel[o.fulfillment_status]||o.fulfillment_status)+'</span></div><div class="order-detail"><div><b>Item</b>'+(items.map(x=>'<p>'+esc(x.product_name)+' × '+Number(x.quantity)+' <strong>'+money(x.subtotal)+'</strong></p>').join("")||'<p>Detail item tidak tersedia.</p>')+'</div>'+(o.fulfillment_type==="delivery"?'<div><b>Alamat</b><p>'+esc(zoneMap.get(o.delivery_zone_id)||"Zona")+' · '+money(o.delivery_fee)+'</p><p>'+esc(o.delivery_address)+'</p></div>':'')+'</div><div class="order-actions">'+buttons.map(([action,label,kind])=>'<button class="'+kind+'" data-order-action="'+action+'" data-order-id="'+o.id+'">'+label+'</button>').join("")+'</div></article>';
 }).join("");
 $("#orderList").querySelectorAll("[data-order-action]").forEach(b=>b.onclick=()=>runAction(b.dataset.orderId,b.dataset.orderAction,b.textContent));
}
async function boot(){
 try{if(!await requireOwner())return;await Promise.all([loadSettings(),loadZones()]);await loadOrders();$("#refreshOrders").onclick=loadOrders;
 ordersChannel=db.channel("online-admin-orders").on("postgres_changes",{event:"*",schema:"public",table:"orders"},payload=>{if(payload.new?.is_online_order||payload.old?.is_online_order)loadOrders();}).subscribe();
 }catch(e){document.querySelector(".admin-main").innerHTML='<section class="panel"><h2>Gagal membuka pengaturan</h2><p>'+esc(e.message)+'</p><a href="index.html">Kembali ke DrinkFlow</a></section>';}
}
$("#logout").onclick=async()=>{if(ordersChannel)await db.removeChannel(ordersChannel);await db.auth.signOut();location.href="index.html";};
boot();
