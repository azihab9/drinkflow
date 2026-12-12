const SUPABASE_URL="https://rjmcjdvxfdpoiaojtsbm.supabase.co";
const SUPABASE_KEY="sb_publishable_s3tW5464tBsxroLNt755VA__ylslnOD";
const db=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
const $=s=>document.querySelector(s);
const money=n=>new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(Number(n)||0);
const state={products:[],zones:[],settings:{},cart:new Map(),category:"Semua",lastOrder:null,deliveryQuote:null,quotedAddress:""};
const safeUrl=value=>{try{const u=new URL(String(value||""));return u.protocol==="https:"?u.href:"";}catch{return "";}};
const escapeHtml=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function toast(message){const el=$("#toast");el.textContent=message;el.classList.add("show");clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove("show"),2600);}
function requestKey(){if(crypto?.randomUUID)return crypto.randomUUID();return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g,c=>{const r=Math.random()*16|0;return (c==="x"?r:(r&3|8)).toString(16);});}
function cartItems(){return [...state.cart.values()];}
function subtotal(){return cartItems().reduce((sum,item)=>sum+item.price*item.quantity,0);}
function selectedFulfillment(){return document.querySelector('[name="fulfillment_type"]:checked')?.value||"pickup";}
function deliveryFee(){return selectedFulfillment()==="delivery"?(Number(state.deliveryQuote?.delivery_fee)||0):0;}
function total(){return subtotal()+deliveryFee();}
function showClosedState(status){
 const reason=status?.reason||"disabled";
 const title=reason==="manual_closed"?"Pemesanan ditutup sementara":reason==="outside_hours"?"Kami sedang tidak beroperasi":"Pemesanan online belum tersedia";
 const detail=status?.message||"Pemesanan online sedang ditutup. Silakan kembali lagi nanti.";
 const panel=$("#closedNotice");
 panel.querySelector("h2").textContent=title;
 panel.querySelector("p").textContent=detail;
 panel.hidden=false;
 $("#menu").hidden=true;
 $("#storeNote").hidden=true;
 $("#cartFab").hidden=true;
}
function renderCategories(){
 const cats=["Semua",...new Set(state.products.map(p=>p.category).filter(Boolean))];
 $("#categoryTabs").innerHTML=cats.map(c=>'<button class="category-tab '+(state.category===c?"active":"")+'" data-category="'+escapeHtml(c)+'">'+escapeHtml(c)+'</button>').join("");
 $("#categoryTabs").querySelectorAll("button").forEach(b=>b.onclick=()=>{state.category=b.dataset.category;renderCategories();renderProducts();});
}
function renderProducts(){
 const items=state.products.filter(p=>state.category==="Semua"||p.category===state.category);
 $("#menuCount").textContent=state.products.length+" menu";
 $("#productGrid").innerHTML=items.map(p=>{
  const url=safeUrl(p.image_url),qty=state.cart.get(p.id)?.quantity||0;
  return '<article class="product-card"><div class="product-photo">'+(url?'<img src="'+escapeHtml(url)+'" alt="'+escapeHtml(p.name)+'" loading="lazy">':'<div class="photo-placeholder"><span>✳</span><small>MATCHABOY</small></div>')+'<span class="product-tag">'+(p.category?escapeHtml(p.category):"Fresh made")+'</span></div><div class="product-info"><div><h3>'+escapeHtml(p.name)+'</h3><p>'+escapeHtml(p.description||"Freshly made, just for you.")+'</p></div><div class="product-buy"><strong>'+money(p.price)+'</strong><button class="add-button" data-add="'+p.id+'" aria-label="Tambah '+escapeHtml(p.name)+'">'+(qty?qty+" in bag":"+ Add")+'</button></div></div></article>';
 }).join("")||'<div class="loading-card">Belum ada menu pada kategori ini.</div>';
 $("#productGrid").querySelectorAll("[data-add]").forEach(b=>b.onclick=()=>addToCart(b.dataset.add));
}
function addToCart(id){const p=state.products.find(x=>x.id===id);if(!p)return;const old=state.cart.get(id);state.cart.set(id,{...p,quantity:(old?.quantity||0)+1});renderProducts();renderCart();}
function changeQty(id,delta){const item=state.cart.get(id);if(!item)return;item.quantity+=delta;if(item.quantity<=0)state.cart.delete(id);else state.cart.set(id,item);renderProducts();renderCart();}
function renderCart(){
 const items=cartItems();
 $("#cartFabCount").textContent=items.reduce((n,x)=>n+x.quantity,0);
 $("#cartFabTotal").textContent=money(subtotal());
 $("#cartLines").innerHTML=items.map(x=>'<div class="cart-line"><div><b>'+escapeHtml(x.name)+'</b><small>'+money(x.price)+' / cup</small></div><div class="qty-control"><button data-qty="'+x.id+'" data-delta="-1">−</button><span>'+x.quantity+'</span><button data-qty="'+x.id+'" data-delta="1">+</button></div><strong>'+money(x.price*x.quantity)+'</strong></div>').join("")||'<div class="empty-cart">Keranjangmu masih kosong. Yuk pilih menu dulu.</div>';
 $("#cartLines").querySelectorAll("[data-qty]").forEach(b=>b.onclick=()=>changeQty(b.dataset.qty,Number(b.dataset.delta)));
 $("#cartSubtotal").textContent=money(subtotal());
 $("#checkoutSubtotal").textContent=money(subtotal());
 $("#checkoutDelivery").textContent=money(deliveryFee());
 $("#checkoutTotal").textContent=money(total());
 $("#checkoutButton").disabled=!items.length;
 $("#cartFab").classList.toggle("has-items",items.length>0);
}
function openModal(id){$(id).hidden=false;document.body.classList.add("modal-open");}
function closeModal(id){$(id).hidden=true;if(!document.querySelector(".modal-backdrop:not([hidden])"))document.body.classList.remove("modal-open");}
function syncFulfillment(){
 const delivery=selectedFulfillment()==="delivery";
 $("#deliveryFields").hidden=!delivery;
 $("#deliveryFields textarea").required=delivery;
 const address=$("#checkoutForm [name=delivery_address]").value.trim();
 if(address!==state.quotedAddress)state.deliveryQuote=null;
 $("#deliveryFeeHint").textContent=state.deliveryQuote?.serviceable
  ?"Jarak rute "+state.deliveryQuote.distance_km+" km · Ongkir "+money(state.deliveryQuote.delivery_fee)
  :"Masukkan alamat lengkap, lalu cek jarak dan ongkir.";
 $("#checkDeliveryQuote").hidden=!delivery;
 renderCart();
}
function renderZones(){
 $("#deliveryChoice").hidden=!state.settings.allow_delivery;
 if(!state.settings.allow_pickup){document.querySelector('[name="fulfillment_type"][value="delivery"]').checked=true;document.querySelector('[name="fulfillment_type"][value="pickup"]').disabled=true;}
 if(!state.settings.allow_delivery){document.querySelector('[name="fulfillment_type"][value="delivery"]').disabled=true;}
 syncFulfillment();
}
async function loadStore(){
 $("#productGrid").innerHTML='<div class="loading-card">Menyiapkan menu MATCHABOY...</div>';
 try{
  const {data:availability,error:availabilityError}=await db.rpc("online_order_status");
  if(availabilityError)throw availabilityError;
  if(!availability?.enabled){showClosedState(availability);return;}
  const {data,error}=await db.rpc("online_order_catalog");
  if(error)throw error;
  if(!data?.enabled){showClosedState(data);return;}
  state.products=data.products||[];state.zones=data.zones||[];state.settings=data.settings||{};
  if(!state.settings.allow_pickup&&!state.settings.allow_delivery)throw new Error("Pickup dan delivery sedang dinonaktifkan.");
  if(!state.settings.allow_pickup&&!state.settings.allow_delivery)$("#checkoutButton").disabled=true;
  if(state.settings.store_notice){$("#storeNote").hidden=false;$("#storeNote").textContent=state.settings.store_notice;}
  renderCategories();renderProducts();renderZones();renderCart();
 }catch(error){$("#productGrid").innerHTML='<div class="loading-card error-state">Menu gagal dimuat: '+escapeHtml(error.message)+'</div>';console.error(error);}
}
$("#cartFab").onclick=()=>openModal("#cartBackdrop");
$("#closeCart").onclick=()=>closeModal("#cartBackdrop");
$("#cartBackdrop").addEventListener("click",e=>{if(e.target===$("#cartBackdrop"))closeModal("#cartBackdrop");});
$("#checkoutButton").onclick=()=>{closeModal("#cartBackdrop");renderCart();openModal("#checkoutModal");};
$("#closeCheckout").onclick=()=>closeModal("#checkoutModal");
$("#checkoutModal").addEventListener("click",e=>{if(e.target===$("#checkoutModal"))closeModal("#checkoutModal");});
document.querySelectorAll('[name="fulfillment_type"]').forEach(x=>x.addEventListener("change",syncFulfillment));
$("#checkoutForm [name=delivery_address]").addEventListener("input",()=>{state.deliveryQuote=null;state.quotedAddress="";syncFulfillment();});
$("#checkDeliveryQuote").onclick=async()=>{
 const address=$("#checkoutForm [name=delivery_address]").value.trim(),hint=$("#deliveryFeeHint"),button=$("#checkDeliveryQuote");
 if(address.length<8){hint.textContent="Alamat lengkap minimal 8 karakter.";return;}
 button.disabled=true;button.textContent="Menghitung rute...";
 try{
  const {data,error}=await db.functions.invoke("online-order-api",{body:{action:"quote",address}});
  if(error)throw error;
  state.deliveryQuote=data;state.quotedAddress=address;
  hint.textContent=data.serviceable
   ?"Jarak rute "+data.distance_km+" km · Ongkir "+money(data.delivery_fee)
   :data.message;
  renderCart();
 }catch(error){state.deliveryQuote=null;hint.textContent=error.message||"Gagal menghitung ongkir. Coba lagi.";}
 finally{button.disabled=false;button.textContent="Cek jarak & ongkir";}
};
$("#checkoutForm").addEventListener("change",renderCart);
$("#checkoutForm").addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget,fd=new FormData(form),button=$("#placeOrderButton"),errorEl=$("#checkoutError");
 errorEl.textContent="";
 if(!cartItems().length){errorEl.textContent="Keranjang masih kosong.";return;}
 const fulfillment=String(fd.get("fulfillment_type"));
 const address=String(fd.get("delivery_address")||"").trim();
 if(fulfillment==="delivery"&&(!state.deliveryQuote?.serviceable||state.quotedAddress!==address)){
  errorEl.textContent="Cek jarak dan ongkir alamat terlebih dahulu.";return;
 }
 const minOrder=Number(state.settings.minimum_order)||0;
 if(subtotal()<minOrder){errorEl.textContent="Minimum belanja "+money(minOrder)+" belum terpenuhi.";return;}
 button.disabled=true;button.textContent="Sending order...";
 try{
  const payload={
   action:"create",address:fulfillment==="delivery"?address:"",
   p_request_key:requestKey(),p_customer_name:String(fd.get("customer_name")||"").trim(),
   p_customer_phone:String(fd.get("customer_phone")||"").trim(),p_fulfillment_type:fulfillment,
   p_zone_id:null,p_delivery_address:fulfillment==="delivery"?address:null,
   p_payment_method:String(fd.get("payment_method")),p_notes:String(fd.get("notes")||"").trim()||null,
   p_items:cartItems().map(x=>({product_id:x.id,quantity:x.quantity}))
  };
  const result=fulfillment==="delivery"
   ?await db.functions.invoke("online-order-api",{body:payload})
   :await db.rpc("online_order_create",payload);
  const {data,error}=result;if(error)throw error;
  state.lastOrder={...data,payment_method:payload.p_payment_method,customer_phone:payload.p_customer_phone};
  state.cart.clear();state.deliveryQuote=null;state.quotedAddress="";renderProducts();renderCart();form.reset();syncFulfillment();closeModal("#checkoutModal");
  $("#successOrderNumber").textContent=data.order_number;
  const qris=payload.p_payment_method==="qris";
  const qrisUrl=safeUrl(state.settings.qris_image_url);
  $("#successPaymentInfo").innerHTML=qris
   ?'<p>Pembayaran QRIS menunggu verifikasi Owner. '+(qrisUrl?'<img class="qris-image" src="'+escapeHtml(qrisUrl)+'" alt="QRIS MATCHABOY">':'')+'</p>'
   :'<p>Pembayaran cash dilakukan saat pesanan diterima. Pesanan akan diproses oleh outlet.</p>';
  openModal("#successModal");
 }catch(error){errorEl.textContent=error.message||"Pesanan gagal dikirim. Coba lagi.";console.error(error);}
 finally{button.disabled=false;button.innerHTML='Place order <span>→</span>';}
});
$("#trackThisOrder").onclick=()=>{closeModal("#successModal");$("#trackForm [name=order_number]").value=state.lastOrder?.order_number||"";$("#trackForm [name=customer_phone]").value=state.lastOrder?.customer_phone||"";$("#trackResult").hidden=true;openModal("#trackModal");};
$("#backToMenu").onclick=()=>closeModal("#successModal");
$("#openTrack").onclick=()=>{$("#trackResult").hidden=true;$("#trackError").textContent="";openModal("#trackModal");};
$("#closeTrack").onclick=()=>closeModal("#trackModal");
$("#trackModal").addEventListener("click",e=>{if(e.target===$("#trackModal"))closeModal("#trackModal");});
const orderLabels={pending:"Menunggu konfirmasi",processing:"Sedang disiapkan",completed:"Selesai",cancelled:"Dibatalkan"};
const payLabels={unpaid:"Belum dibayar",awaiting_verification:"Menunggu verifikasi QRIS",paid:"Sudah dibayar",rejected:"Pembayaran ditolak"};
const fulfilLabels={waiting:"Menunggu diproses",preparing:"Sedang disiapkan",ready:"Siap diambil / diantar",on_delivery:"Dalam pengantaran",delivered:"Sudah diterima",picked_up:"Sudah diambil",cancelled:"Dibatalkan"};
$("#trackForm").addEventListener("submit",async e=>{
 e.preventDefault();const fd=new FormData(e.currentTarget),button=$("#trackButton"),err=$("#trackError"),result=$("#trackResult");err.textContent="";result.hidden=true;button.disabled=true;button.textContent="Checking...";
 try{
  const {data,error}=await db.rpc("online_order_lookup",{p_order_number:String(fd.get("order_number")||"").trim(),p_customer_phone:String(fd.get("customer_phone")||"").trim()});
  if(error)throw error;
  result.innerHTML='<div class="track-order-head"><b>'+escapeHtml(data.order_number)+'</b><span>'+money(data.total_amount)+'</span></div><div class="track-status"><span>Pesanan</span><strong>'+escapeHtml(orderLabels[data.order_status]||data.order_status)+'</strong></div><div class="track-status"><span>Pembayaran</span><strong>'+escapeHtml(payLabels[data.payment_status]||data.payment_status)+'</strong></div><div class="track-status"><span>Penerimaan</span><strong>'+escapeHtml(fulfilLabels[data.fulfillment_status]||data.fulfillment_status)+'</strong></div><div class="track-items">'+(data.items||[]).map(x=>'<p>'+escapeHtml(x.name)+' × '+Number(x.quantity)+' <b>'+money(x.subtotal)+'</b></p>').join("")+'</div>';
  result.hidden=false;
 }catch(error){err.textContent=error.message||"Pesanan tidak ditemukan.";}
 finally{button.disabled=false;button.textContent="Check status";}
});
loadStore();
