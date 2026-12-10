import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ORIGIN = { lat: 1.3621444889148302, lon: 99.28641908187885 };
const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const OSRM = "https://router.project-osrm.org/route/v1/driving";


async function routeForAddress(address: string) {
  const clean = address.trim().replace(/\\s+/g, " ");
  if (clean.length < 8 || clean.length > 500) throw new Error("Masukkan alamat lengkap minimal 8 karakter.");

  // GPS coordinates are accepted directly; never send "lat, lon" to geocoding.
  const coordinateMatch = clean.match(/^(-?\\d+(?:\\.\\d+)?)\\s*,\\s*(-?\\d+(?:\\.\\d+)?)$/);
  let destination: { lat: number; lon: number };
  if (coordinateMatch) {
    destination = { lat: Number(coordinateMatch[1]), lon: Number(coordinateMatch[2]) };
    if (!Number.isFinite(destination.lat) || !Number.isFinite(destination.lon)
      || Math.abs(destination.lat) > 90 || Math.abs(destination.lon) > 180) {
      throw new Error("Koordinat GPS tidak valid.");
    }
  } else {
    const hashBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(clean.toLowerCase()));
    const addressHash = Array.from(new Uint8Array(hashBytes), b => b.toString(16).padStart(2, "0")).join("");
    const { data: cached } = await admin.from("online_delivery_route_cache")
      .select("destination_lat,destination_lon,distance_km,expires_at")
      .eq("address_hash", addressHash).maybeSingle();
    if (cached && new Date(cached.expires_at).getTime() > Date.now()) {
      destination = { lat: Number(cached.destination_lat), lon: Number(cached.destination_lon) };
      return await routeForDestination(destination);
    }
    const query = new URLSearchParams({ q: clean + ", Padangsidimpuan, Sumatera Utara, Indonesia", format: "jsonv2", limit: "1", countrycodes: "id" });
    const geoResponse = await fetch(`${NOMINATIM}?${query}`, {
      headers: { "User-Agent": "DrinkFlow-MATCHABOY-OnlineOrdering/1.0 (delivery distance estimate)" },
      signal: AbortSignal.timeout(8000),
    });
    if (!geoResponse.ok) {
      const providerBody = await geoResponse.text();
      console.error("Nominatim request failed", { status: geoResponse.status, statusText: geoResponse.statusText, responsePreview: providerBody.slice(0, 500) });
      throw new Error("Layanan pencarian alamat sedang tidak tersedia. Coba lagi.");
    }
    const places = await geoResponse.json();
    if (!Array.isArray(places) || !places[0]) throw new Error("Alamat belum ditemukan. Tambahkan nama jalan, kelurahan, dan patokan.");
    destination = { lat: Number(places[0].lat), lon: Number(places[0].lon) };
    const result = await routeForDestination(destination);
    await admin.from("online_delivery_route_cache").upsert({
      address_hash: addressHash, normalized_address: clean,
      destination_lat: destination.lat, destination_lon: destination.lon,
      distance_km: Number(result.distanceKm.toFixed(3)),
      expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });
    return result;
  }
  return await routeForDestination(destination);
}

async function routeForDestination(destination: { lat: number; lon: number }) {
  const routeResponse = await fetch(`${OSRM}/${ORIGIN.lon},${ORIGIN.lat};${destination.lon},${destination.lat}?overview=false&alternatives=false&steps=false`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!routeResponse.ok) throw new Error("Rute jalan tidak dapat dihitung saat ini. Coba lagi.");
  const routeData = await routeResponse.json();
  const route = routeData?.routes?.[0];
  if (!route || !Number.isFinite(route.distance)) throw new Error("Rute kendaraan ke alamat ini tidak ditemukan.");
  return { distanceKm: route.distance / 1000, destination };
}

function deliveryFee(km: number) {
  if (km <= 5) return 10000;
  if (km <= 6) return 12000;
  if (km <= 7) return 14000;
  if (km <= 8) return 16000;
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Method tidak didukung." });
  const contentLength = Number(req.headers.get("content-length") || "0");
  if (contentLength > 16_384) return json(413, { error: "Permintaan terlalu besar." });
  try {
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).byteLength > 16_384) {
      return json(413, { error: "Permintaan terlalu besar." });
    }
    const body = JSON.parse(rawBody);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json(400, { error: "Format permintaan tidak valid." });
    }
    const action = String(body.action || "");
    if (action !== "quote" && action !== "create") return json(400, { error: "Aksi tidak dikenal." });

    // Supabase's edge gateway supplies the client address in forwarding headers.
    const forwardedFor = req.headers.get("x-forwarded-for");
    const clientIp = (forwardedFor?.split(",")[0] || req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "").trim();
    if (!clientIp || clientIp.length > 64) {
      return json(503, { error: "Tidak dapat memverifikasi koneksi. Coba lagi." });
    }
    const rateKeyBytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`drinkflow-online-api-v1|${clientIp}`),
    );
    const rateKeyHash = Array.from(new Uint8Array(rateKeyBytes), b => b.toString(16).padStart(2, "0")).join("");
    const rateLimit = action === "quote"
      ? { limit: 15, windowSeconds: 60 }
      : { limit: 5, windowSeconds: 900 };
    const { data: allowed, error: rateError } = await admin.rpc("online_order_rate_limit", {
      p_key_hash: rateKeyHash,
      p_action: action,
      p_limit: rateLimit.limit,
      p_window_seconds: rateLimit.windowSeconds,
    });
    if (rateError) {
      console.error("Online API rate limiter failed:", rateError.message);
      return json(503, { error: "Layanan pemesanan sedang sibuk. Coba lagi." });
    }
    if (allowed !== true) {
      return json(429, { error: "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi." });
    }

    const fulfillment = String(body.p_fulfillment_type || "");
    if (action === "create" && fulfillment === "delivery") {
      const deliveryAddress = String(body.p_delivery_address || "").trim();
      if (deliveryAddress.length < 8 || deliveryAddress.length > 500) {
        return json(400, { error: "Alamat pengantaran wajib diisi (8-500 karakter). GPS hanya digunakan untuk menentukan pin." });
      }
    }
    if (action === "create") {
      if (!Array.isArray(body.p_items) || body.p_items.length < 1 || body.p_items.length > 30) {
        return json(400, { error: "Keranjang pesanan tidak valid." });
      }
      if (typeof body.p_notes === "string" && body.p_notes.length > 500) {
        return json(400, { error: "Catatan maksimal 500 karakter." });
      }
      if (typeof body.p_customer_name !== "string" || body.p_customer_name.trim().length > 100) {
        return json(400, { error: "Nama pelanggan tidak valid." });
      }
      if (typeof body.p_customer_phone !== "string" || body.p_customer_phone.length > 24) {
        return json(400, { error: "Nomor WhatsApp tidak valid." });
      }
    }
    if (action === "create" && fulfillment === "pickup") {
      const { action: _action, address: _address, ...rpcPayload } = body;
      const { data, error } = await admin.rpc("online_order_create", {
        ...rpcPayload, p_fulfillment_type: "pickup", p_zone_id: null, p_delivery_address: null,
      });
      if (error) throw error;
      return json(200, data);
    }

    const address = String(body.address || "");
    const route = await routeForAddress(address);
    const fee = deliveryFee(route.distanceKm);

    if (action === "quote") {
      if (fee === null) return json(200, { serviceable: false, distance_km: Number(route.distanceKm.toFixed(2)), message: "Alamat berada di luar jangkauan delivery MATCHABOY (maksimal 8 km)." });
      const zoneName = "Jarak " + (route.distanceKm <= 5 ? "0-5 km" : route.distanceKm <= 6 ? ">5-6 km" : route.distanceKm <= 7 ? ">6-7 km" : ">7-8 km");
      const { data: zone, error: zoneError } = await admin.from("online_delivery_zones")
        .select("id,name").eq("name", zoneName).eq("is_active", true).single();
      if (zoneError || !zone) throw new Error("Konfigurasi tarif delivery belum tersedia.");
      return json(200, { serviceable: true, distance_km: Number(route.distanceKm.toFixed(2)), delivery_fee: fee, zone_id: zone.id, zone_name: zone.name });
    }
    if (fulfillment !== "delivery") return json(400, { error: "Metode penerimaan pesanan tidak valid." });
    if (fee === null) return json(422, { error: "Alamat berada di luar jangkauan delivery MATCHABOY (maksimal 8 km)." });

    const zoneName = "Jarak " + (route.distanceKm <= 5 ? "0-5 km" : route.distanceKm <= 6 ? ">5-6 km" : route.distanceKm <= 7 ? ">6-7 km" : ">7-8 km");
    const { data: zone, error: zoneError } = await admin.from("online_delivery_zones")
      .select("id,name").eq("name", zoneName).eq("is_active", true).single();
    if (zoneError || !zone) throw new Error("Konfigurasi tarif delivery belum tersedia.");

    const { action: _action, address: _address, ...rpcPayload } = body;
    const { data, error } = await admin.rpc("online_order_create", {
      ...rpcPayload, p_fulfillment_type: "delivery", p_zone_id: zone.id,
      p_delivery_address: String(body.p_delivery_address || "").trim(),
    });
    if (error) throw error;
    return json(200, { ...data, distance_km: Number(route.distanceKm.toFixed(2)), delivery_fee: fee });
  } catch (error) {
    if (error instanceof SyntaxError) return json(400, { error: "Format JSON tidak valid." });
    if (error instanceof DOMException && error.name === "TimeoutError") {
      return json(503, { error: "Layanan perhitungan rute sedang lambat. Coba lagi." });
    }
    return json(400, { error: error instanceof Error ? error.message : "Permintaan gagal." });
  }
});
