(()=>{
const URL="https://rjmcjdvxfdpoiaojtsbm.supabase.co",KEY="sb_publishable_s3tW5464tBsxroLNt755VA__ylslnOD";
const db=window.supabase.createClient(URL,KEY);
const slug=new URLSearchParams(location.search).get("campaign")||"";
const $=id=>document.getElementById(id);
const btn=$("scratchBtn"),msg=$("message"),canvas=$("cover"),ctx=canvas.getContext("2d");
let isDrawing=false,revealed=false,lastCheck=0;
function paint(){
 const box=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
 canvas.width=Math.round(box.width*dpr);canvas.height=Math.round(box.height*dpr);
 ctx.setTransform(dpr,0,0,dpr,0,0);
 ctx.globalCompositeOperation="source-over";
 ctx.fillStyle="#aab3a5";ctx.fillRect(0,0,box.width,box.height);
 ctx.fillStyle="#fff";ctx.font="800 17px Manrope";ctx.textAlign="center";
 ctx.fillText("GOSOK UNTUK BUKA",box.width/2,box.height/2);
}
function erase(x,y,r=23){
 ctx.save();ctx.globalCompositeOperation="destination-out";
 ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();ctx.restore();
}
function scratchProgress(){
 const now=Date.now();if(now-lastCheck<180)return;lastCheck=now;
 const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
 let cleared=0,total=0;
 for(let i=3;i<pixels.length;i+=4){total++;if(pixels[i]<40)cleared++;}
 if(total&&cleared/total>=.42)finishScratch();
}
function finishScratch(){
 if(revealed)return;revealed=true;canvas.style.transition="opacity .25s";canvas.style.opacity="0";
 setTimeout(()=>canvas.remove(),280);
}
function point(e){const r=canvas.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
canvas.addEventListener("pointerdown",e=>{if(revealed)return;isDrawing=true;canvas.setPointerCapture(e.pointerId);const p=point(e);erase(p.x,p.y,28);});
canvas.addEventListener("pointermove",e=>{if(!isDrawing||revealed)return;const p=point(e);erase(p.x,p.y,25);scratchProgress();});
canvas.addEventListener("pointerup",()=>{isDrawing=false;scratchProgress();});
canvas.addEventListener("pointercancel",()=>{isDrawing=false;});
async function start(){
 msg.textContent="";const phone=$("phone").value.trim();
 if(!slug){msg.textContent="Link campaign tidak lengkap. Minta link terbaru dari MATCHABOY.";return;}
 if(phone.replace(/\D/g,"").length<9){msg.textContent="Masukkan nomor HP yang valid.";return;}
 btn.disabled=true;btn.textContent="Mengacak hadiah...";
 try{
  const {data,error}=await db.rpc("scratch_claim",{p_campaign_slug:slug,p_phone:phone});
  if(error)throw error;
  $("entry").classList.add("hidden");$("scratch").classList.add("show");
  if(data.outcome==="win"){
   $("prizeTitle").textContent=data.prize;
   $("prizeDetail").textContent="Voucher potongan "+new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(data.discount_amount);
   $("voucherCode").textContent=data.voucher_code;$("voucherCode").classList.remove("hidden");\n   if(data.qr_token&&window.QRCode){$("scratch").classList.add("has-qr");$("voucherQrWrap").classList.remove("hidden");$("voucherQr").innerHTML="";new QRCode($("voucherQr"),{text:data.qr_token,width:134,height:134,colorDark:"#193b2a",colorLight:"#ffffff",correctLevel:QRCode.CorrectLevel.M});}
  }else{
   $("prizeTitle").textContent="Belum beruntung";
   $("prizeDetail").textContent="Terima kasih sudah ikut. Sampai jumpa di CFD berikutnya!";
  }
  requestAnimationFrame(()=>{paint();});
  btn.textContent="Gosok kartu di atas";
 }catch(e){msg.textContent=e.message||"Terjadi kesalahan. Coba lagi.";btn.disabled=false;btn.textContent="Gosok kartu sekarang";}
}
btn.addEventListener("click",start);
})();