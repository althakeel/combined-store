# Warehouse app developer — connect to HAM Store Hub

**Who this is for:** Flutter warehouse app developer (`com.store1920wareshouse.app`)  
**Dashboard:** HAM Store Hub (`hamstore1920`) — one staff dashboard for Store1920 and Hamody  
**Live dashboard:** [https://stores.althakeel.com](https://stores.althakeel.com)  
**Date:** 29 December 2026  
**Language:** English, left to right  

This document explains how the existing warehouse APK connects to Hamody and Store1920 through this hub at `https://stores.althakeel.com`. Keep the same paths, headers, and JSON the app already uses.

The warehouse app is a staff tool. It is not the customer shopper app.

Keep the warehouse key, Firebase tokens, and courier secrets on the server or the warehouse device. Do not put them in the customer app.

---

## 1. How the pieces connect

```text
Warehouse phone (Flutter APK)
        │  Store1920 or Hamody selected in the app
        │  same paths, Bearer token, optional x-warehouse-key
        ▼
https://stores.althakeel.com
HAM Store Hub warehouse APIs
        │  reads / writes that store only
        ├── Store1920 Mongo + Firebase store1920-7d673
        └── Hamody Mongo + Firebase hamody-93fcd
                │
                ▼
        Staff book Waslah/EMX or Next Drop on https://stores.althakeel.com/orders
        Warehouse scans the printed label, packs, receives returns
```

This dashboard is live at **https://stores.althakeel.com**. Staff open orders, products, and courier booking there. The warehouse APK should call the same host.

Staff pick **Store1920** or **Hamody** in the warehouse app. Paths stay identical. Only the Firebase project and inventory auth change.

| | Store1920 | Hamody |
|---|---|---|
| Warehouse APK base URL for this dashboard | `https://stores.althakeel.com` | `https://stores.althakeel.com` |
| Shop site | `https://www.store1920.com` | `https://www.hamody.com` |
| Hub orders (web, not this app) | `https://stores.althakeel.com/orders` | `https://stores.althakeel.com/orders` |
| Firebase project | `store1920-7d673` | `hamody-93fcd` |
| Firebase app in the APK | default app | named app `hamody` |
| Inventory in the APK | `GET`/`PATCH /api/store/inventory` with seller Bearer | `GET`/`PATCH /api/warehouse/inventory` with `x-warehouse-key` only |
| Device key on login | optional | required for stock |

**Host rule:** Use `https://stores.althakeel.com` exactly. Do not use `www.stores.althakeel.com`. Do not follow a redirect on authenticated calls, because a redirect can drop the `Authorization` header.

`stores.althakeel.com` does not contain `store1920` or `hamody` in the host name. The hub chooses the store from the Firebase token audience or the warehouse device key.

Each store returns only that store’s orders and products. A Hamody scan must never open a Store1920 order.

Hub staff login on `https://stores.althakeel.com/login` is the dashboard cookie session. The warehouse APK does not use that cookie. The APK signs in with the selected store’s Firebase account, or with a `/team` username or email and password, then sends `Authorization: Bearer <Firebase ID token>`. A `/team` user gets the full warehouse.

---

## 2. What the APK already calls

These paths are already in `lib/config/api_config.dart`. The hub implements the same routes.

| App job | Method and path | Auth |
|---|---|---|
| Sign-in gate | `GET /api/store/is-seller` | Seller Bearer |
| Warehouse queue | `GET /api/warehouse/orders` | Bearer or `x-warehouse-key` |
| Scan lookup | `GET`/`POST /api/warehouse/tracking` | Bearer or `x-warehouse-key` |
| One order | `GET`/`POST /api/warehouse/tracking/{orderId}` | Bearer or `x-warehouse-key` |
| Pack | `POST /api/store/orders/pack` | Seller Bearer only |
| Packed history | `GET /api/store/orders/packed` | Seller Bearer |
| Returned history | `GET /api/store/orders/returned` | Seller Bearer |
| Fallback lookup | `GET /api/store/orders/lookup?q=` | Seller Bearer |
| Fallback order list | `GET /api/store/orders` | Seller Bearer |
| Return preview / collect | `GET`/`POST /api/warehouse/returns/scan` | Bearer or `x-warehouse-key` |
| Return collect (legacy) | `POST /api/warehouse/returns/collect` | Bearer or `x-warehouse-key` |
| Store1920 stock | `GET`/`PATCH /api/store/inventory` | Seller Bearer |
| Store1920 stock history | `GET /api/store/inventory/history` | Seller Bearer |
| Store1920 stock export | `GET /api/store/inventory/history/export` | Seller Bearer |
| Hamody stock | `GET`/`PATCH /api/warehouse/inventory` | `x-warehouse-key` only |
| Schedule Waslah pickup | `POST /api/store/waslah/pickup` | Seller Bearer |
| Download EMX label | `GET /api/store/waslah/carrier-label?orderId=` | Seller Bearer |

Do not invent new paths for this APK.

---

## 3. Pointing the APK at this hub

This dashboard is `https://stores.althakeel.com`. Point both warehouse brands at that host.

In `lib/config/warehouse_brand.dart` change:

- Store1920 `apiBaseUrl` → `https://stores.althakeel.com`
- Hamody `apiBaseUrl` → `https://stores.althakeel.com`

Keep the paths in `api_config.dart`. Keep each brand’s Firebase app. A Hamody phone still signs in with Hamody Firebase. A Store1920 phone still signs in with Store1920 Firebase.

The APK currently still has:

- Store1920 → `https://www.store1920.com`
- Hamody → `https://www.hamody.com`

Those shop hosts are not this dashboard. After the APK is rebuilt, warehouse calls go to `https://stores.althakeel.com`.

On this host the hub chooses the store from:

1. Firebase ID token audience  
   - `store1920-7d673` → Store1920  
   - `hamody-93fcd` → Hamody  
2. `x-warehouse-key` matching that store’s `WAREHOUSE_SCANNER_API_KEY`

If both a device key and a Bearer token are sent, the matching device key wins. Store each brand’s key separately, which the APK already does.

If the token or device key belongs to the other store, lookup returns `WRONG_STORE` or `401`.

Local hub development runs on port `3010`. Use that only for a debug build on the same network. Release builds use `https://stores.althakeel.com`.

Warehouse routes on the live host must return JSON. A HTML 404 means that warehouse build is not deployed on `stores.althakeel.com` yet.

---

## 4. Hamody connection (required details)

Hamody is already a first-class brand in the APK:

- `WarehouseBrand.hamody`
- `usesDeviceKeyInventory: true`
- Firebase named app `hamody`, project `hamody-93fcd`
- Google redirect `https://hamody-93fcd.firebaseapp.com/__/auth/handler`

Hamody warehouse flow:

1. Staff select **Hamody** on the warehouse hub screen.
2. Staff sign in with a Hamody seller Firebase account.
3. `GET /api/store/is-seller` must return `isSeller: true` and warehouse access.
4. Scans, pack, returns, and the order list call `https://stores.althakeel.com` with a Hamody token.
5. Stock search and stock add use `GET`/`PATCH /api/warehouse/inventory` and send **only** `x-warehouse-key`. The APK already does this with `deviceKeyOnly: true`.
6. Pack still needs the Hamody seller Bearer token. The device key cannot pack.

Hamody login screen already asks for the warehouse device key as required for stock. Enter the Hamody key, not the Store1920 key.

If a Hamody scan belongs to Store1920, the hub returns `404`:

```json
{
  "error": "Order found but belongs to another store for this login",
  "q": "1000045344337",
  "code": "WRONG_STORE"
}
```

The app should keep treating `WRONG_STORE` and error text containing `another store` as a wrong-store scan.

Hamody product images stored on `hamody-uploads.s3` are rewritten to `https://www.hamody.com/api/media/...`. Other relative images become absolute `https` URLs on the Hamody site.

---

## 5. Store1920 connection

Store1920 stays on the default Firebase app, project `store1920-7d673`.

- Warehouse calls use `https://stores.althakeel.com` with a Store1920 Firebase token.
- Inventory uses `/api/store/inventory` with the seller Bearer token.
- The warehouse device key is optional.
- Pack, packed history, returned history, lookup fallback, pickup, and carrier label all need the Store1920 seller Bearer token.

A Store1920 scan that belongs to Hamody also returns `WRONG_STORE`.

---

## 6. Auth the hub accepts

Warehouse APIs accept one of these, except where noted.

| Method | Header | When |
|---|---|---|
| Warehouse device key | `x-warehouse-key: <key>` | Dedicated warehouse phone |
| Seller Firebase login | `Authorization: Bearer <Firebase ID token>` | Staff signed in with a store account |

Seller login uses the same Firebase account as that store’s `/store`. Google sign-in often has no Mongo user row yet. The hub matches the Firebase email to the store owner, `storeusers`, or a HAM Store Hub team member, and relinks `userId` when needed.

If neither method works, the hub returns `401` JSON:

```json
{
  "error": "Unauthorized",
  "hint": "Send x-warehouse-key or Authorization: Bearer <Firebase ID token>"
}
```

Who is recorded on pack and return collect:

| Auth | Actor saved |
|---|---|
| Device key | `warehouse-app` / `Warehouse app` |
| Seller login | Firebase uid, name, and email |

**Pack is different.** `POST /api/store/orders/pack` accepts only the seller Firebase Bearer token.

**Hamody inventory is different.** `GET` and `PATCH /api/warehouse/inventory` accept only the warehouse device key.

**Store1920 inventory** uses `/api/store/inventory` with the seller Bearer token.

The APK header helper already matches this:

- normal warehouse calls: Bearer and/or device key
- pack and Store1920 inventory: Bearer required
- Hamody inventory: device key only

---

## 7. Sign-in gate

```http
GET /api/store/is-seller
Authorization: Bearer <Firebase ID token>
```

The warehouse app must not open unless this says the user is a seller with warehouse access.

Success fields the app reads:

```json
{
  "isSeller": true,
  "isOwner": true,
  "userId": "…",
  "accessRole": "owner",
  "permissions": {
    "inventory": true,
    "warehouse": true,
    "orders": true
  },
  "storeInfo": {
    "_id": "<store mongo id>",
    "name": "Store display name"
  }
}
```

Access rule in the app:

- `isSeller` must be true
- owner, or any of `permissions.inventory` / `permissions.warehouse` / `permissions.orders`

If the Firebase email is not on that store, the hub returns `isSeller: false` with `reason: "not-seller-or-not-approved"`.

Hamody sign-in must call `https://stores.althakeel.com/api/store/is-seller` with a Hamody Firebase token. Store1920 sign-in must call the same URL with a Store1920 token.

---

## 8. Scan lookup

Clean the raw scan before lookup (spaces, leading zeros, GS1 `00`/`01`, embedded `1000…`, pasted track URLs). The hub also normalizes the scan. Find the order by any of:

| Value | Example |
|---|---|
| EMX Door-to-Door barcode | `1000045344337` (digits starting `1000`) |
| Next Drop AWB | printed Next Drop AWB (`nextdrop.awbNumber` / `nextdrop.reference`) |
| Order number | `618752` |
| Waslah reference | `S1920-618752` |
| Mongo order id | 24-character id |
| Return case | `RET-1920-123` |
| Return pickup reference | `618957-RP` |
| Return pickup AWB | another `1000…` on `waslahReturn.trackingNumber` |
| Pasted EMX track URL | URL with `trackingnumber=1000…` |

Waslah platform numbers starting `62` may still find the order. They are not the warehouse barcode.

After a Next Drop scan, `trackingNumber` / `emxTrackingNumber` stay empty unless the order also has an EMX `1000…` number. The hub still returns `nextdrop.awbNumber`.

**Lookup does not change order status.** Optional `live=true` refreshes Waslah status only. Next Drop status comes from the webhook already saved on the order.

Not found: `404` `{ "error": "Order not found", "q": "…" }`.

---

## 9. Pack, returns, and stock

### Pack

```http
POST /api/store/orders/pack
Authorization: Bearer <Firebase seller token>
Content-Type: application/json

{ "orderId": "<mongo id>", "force": false, "awb": "1000045344337", "notes": "" }
```

`{ "q": "…" }` is also accepted.

Pack:

1. Finds the order in the selected store only.
2. Refuses cancelled, delivered, returned, RTO, and return-request statuses.
3. Sets `warehousePacking.packed = true`.
4. Sets status to `WAITING_FOR_PICKUP`.
5. Emails the customer that the order is packed and waiting for pickup.

If the order is already packed and `force` is false, the hub does not pack again. It still sends the packed email if it was never sent, or when `resendEmail` is true.

### Return collect

```http
POST /api/warehouse/returns/scan

{
  "q": "1000045344337",
  "action": "collect",
  "type": "RETURNED",
  "restock": true,
  "notes": "",
  "itemIndexes": [0]
}
```

`action: collect`, `action: confirm`, or `confirm: true` all collect. `POST /api/warehouse/returns/collect` does the same job.

Collect sets `warehouseReturn.collected`, changes status to `RETURNED` or `RTO`, and restocks once unless `restock` is false. Cancelled orders cannot be collected.

If `type` is omitted:

- customer return after delivery → `RETURNED`
- undelivered parcel back to the warehouse → `RTO`

### Hamody stock add

```http
GET  /api/warehouse/inventory?q=SKU123&limit=12
PATCH /api/warehouse/inventory
x-warehouse-key: <Hamody warehouse key>
```

Empty `q` returns `{ "suggestions": [] }`. Exact SKU match first, otherwise name/SKU search, max 12.

PATCH body:

```json
{ "productId": "<mongo id>", "stockToAdd": 4 }
```

Variant product:

```json
{
  "productId": "<mongo id>",
  "variants": [{ "index": 0, "stockToAdd": 2 }]
}
```

Stock add must be greater than 0. A variant product cannot use top-level `stockToAdd`.

Success PATCH:

```json
{
  "success": true,
  "product": { "_id": "…", "name": "…", "sku": "…", "hasVariants": false, "stockQuantity": 4, "currentStock": 4, "inStock": true, "variantStocks": [], "image": "https://…" },
  "message": "Added 4 to stock successfully."
}
```

The hub records Hamody scanner stock adds as `warehouse-scanner` and mirrors matched SKU stock to the other store when that SKU exists there.

### Store1920 stock add

Same PATCH body on `/api/store/inventory` with the seller Bearer token. List success uses `items`, or `suggestions` when `suggest=true`, plus `pagination`.

---

## 10. Order card JSON the app shows

Warehouse tracking, warehouse orders, pack, and return collect return this card on `order`.

| Screen block | Fields |
|---|---|
| Header | `orderId` or `_id`, `shortOrderNumber`, `status`, `courier` |
| EMX barcode | `emxTrackingNumber`, `trackingNumber`, `trackingUrl` |
| Waslah | `waslah.trackingNumber`, `waslah.reference`, `waslah.orderId`, `waslah.liveStatus`, `waslah.events[]`, `waslah.lastLocation`, `waslah.lastStatusSyncAt` |
| Next Drop | `nextdrop.awbNumber`, `nextdrop.reference`, `nextdrop.status` |
| Label | `labelReady`, `labelUrl`, `labelPrintedAt`, `labelDownloadCount` |
| Pickup | `pickup.requested`, `pickup.date`, `pickup.time`, `pickup.vehicle` |
| Packing | `warehousePacking.packed`, `packedAt`, `packedByName` |
| Customer | `customer.name`, `customer.phone`, `customer.email`, `shippingAddress` |
| Lines | `items[]`: `itemIndex`, `productId`, `name`, `quantity`, `sku`, `image`, `variantOptions` |
| Return | `returnCollected` / `warehouseReturn`, `returnPickup` / `waslahReturn` |
| Money | `paymentMethod`, `total`, `currency` |

Product thumbnails are absolute `https` URLs even when the order line only stored a product id.

Lookup success:

```json
{
  "success": true,
  "mode": "lookup",
  "q": "1000045344337",
  "liveSync": { "changed": true, "skipped": false, "error": null },
  "order": {
    "orderId": "…",
    "shortOrderNumber": "618752",
    "status": "WAITING_FOR_PICKUP",
    "courier": "EMX",
    "emxTrackingNumber": "1000045344337",
    "warehousePacking": { "packed": true, "packedAt": "…", "packedByName": "…" },
    "nextdrop": { "awbNumber": "", "reference": "", "status": "" },
    "items": [
      {
        "itemIndex": 0,
        "name": "Product name",
        "quantity": 1,
        "sku": "SKU123",
        "image": "https://…"
      }
    ]
  }
}
```

---

## 11. Status changes

| Action | Status | Extra |
|---|---|---|
| Scan lookup | Unchanged | Optional Waslah live refresh |
| Pack | `WAITING_FOR_PICKUP` | Packed flag and customer email |
| Return collect | `RETURNED` or `RTO` | Return collected and restock once |

After a successful pack, the app shows **Packed** and **Waiting for pickup**.

The warehouse app does not book Waslah, EMX, or Next Drop. Booking and label print stay on `https://stores.althakeel.com/orders`. Pickup and carrier-label routes only work after that shipment already exists.

---

## 12. Errors the app already handles

| HTTP | Meaning | App action |
|---|---|---|
| 401 | Missing or wrong warehouse key or seller token | Ask staff to sign in again |
| 400 | Missing scan, bad date, or stock quantity | Show the `error` text |
| 404 JSON | Scan did not match an order in this store | Ask staff to rescan |
| 404 JSON `WRONG_STORE` | Scan belongs to the other store | Tell staff to switch Store1920 / Hamody |
| 404 HTML | Route not deployed on `stores.althakeel.com` | Treat as missing API |
| 409 or 400 on pack / collect | Status does not allow the action, or already done | Show the current status |

These routes return JSON, not HTML. Carrier-label success is a PDF. Inventory history export is CSV.

A 404 after a clean `1000…` scan usually means the EMX AWB was never saved on the order, or the phone is signed into the other store.

---

## 13. What the hub needs on the server

These values stay on the hub. Do not hard-code them in the APK.

| Hub env | Used for |
|---|---|
| `DASHBOARD_URL=https://stores.althakeel.com` | Public dashboard host |
| Store1920 Mongo URI | Store1920 orders and products |
| Hamody Mongo URI | Hamody orders and products |
| Store1920 Firebase web config | Verify Store1920 warehouse tokens |
| Hamody Firebase web config | Verify Hamody warehouse tokens |
| `STORE1920_WAREHOUSE_SCANNER_API_KEY` or Store1920 `WAREHOUSE_SCANNER_API_KEY` | Store1920 device key |
| `HAMODY_WAREHOUSE_SCANNER_API_KEY` or Hamody `WAREHOUSE_SCANNER_API_KEY` | Hamody device key, required for Hamody stock |
| `WAREHOUSE_STORE_ID` on each store | Optional. If missing, the hub uses that store’s Mongo `stores` document |

Seller Firebase login can open warehouse orders, scan, pack, and returns without the device key. Hamody stock add still needs the Hamody device key on the phone and the matching key on the hub.

Ask the dashboard owner for the production Hamody warehouse key. Do not copy keys into this document or into git.

---

## 14. App developer checklist

1. Keep Store1920 and Hamody as separate brands, Firebase apps, and device keys.
2. Keep the current paths in `api_config.dart`.
3. Set both `apiBaseUrl` values to `https://stores.althakeel.com`.
4. Do not use `www.stores.althakeel.com`. Do not follow redirects on authenticated calls.
5. Hamody stock stays on `/api/warehouse/inventory` with `x-warehouse-key` only.
6. Pack stays on seller Bearer only.
7. After choosing Hamody, sign in with the Hamody Firebase app and call `/api/store/is-seller` on `https://stores.althakeel.com`.
8. Keep the brand’s Firebase token so the hub can tell Hamody from Store1920.
9. Treat `WRONG_STORE` as “this label belongs to the other store”.
10. Do not put warehouse keys in the customer shopper app.
11. Do not require the warehouse app to create the courier shipment.

---

## 15. Smoke tests

Run these twice against `https://stores.althakeel.com`: once with a Hamody Firebase token, once with a Store1920 Firebase token. For Hamody stock, use the Hamody device key.

```bash
BASE=https://stores.althakeel.com
```

Expect **401** without auth, **404 JSON** for an unknown AWB, **200 JSON** with `success: true` when found.

```bash
# Gate
curl -s "$BASE/api/store/is-seller" -H "Authorization: Bearer $FIREBASE_ID_TOKEN"

# Orders
curl -s "$BASE/api/warehouse/orders?page=1&limit=20" -H "Authorization: Bearer $FIREBASE_ID_TOKEN"

# Scan — lookup must not change status
curl -s "$BASE/api/warehouse/tracking?q=1000045344337&live=false" \
  -H "Authorization: Bearer $FIREBASE_ID_TOKEN"

# Pack (seller token only)
curl -s -X POST "$BASE/api/store/orders/pack" \
  -H "Authorization: Bearer $FIREBASE_ID_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"q":"1000045344337","force":false}'

# Hamody stock (device key only)
curl -s "$BASE/api/warehouse/inventory?q=SKU123&limit=12" \
  -H "x-warehouse-key: $HAMODY_WAREHOUSE_KEY"
```

On a Hamody phone, also confirm:

- Hamody login opens the Hamody warehouse hub
- a Store1920 AWB returns `WRONG_STORE`
- stock search fails until the Hamody device key is entered
- pack still asks for seller login

---

## 16. Quick answers

**Does the warehouse app need a new API prefix?**  
No. Use the paths in section 2.

**What host should the warehouse APK call for this dashboard?**  
`https://stores.althakeel.com` for both Store1920 and Hamody.

**If both brands call stores.althakeel.com, how does the hub know Hamody?**  
From the Hamody Firebase token (`hamody-93fcd`) or the Hamody warehouse key.

**Does a scan change the order?**  
No. Lookup only opens the order. Pack and return collect change the order.

**Can the warehouse app create the shipment?**  
No. Staff create the shipment on `https://stores.althakeel.com/orders`, then the warehouse scans the printed label.

**Is this the customer app?**  
No. The customer app shops, checks out, and tracks. The warehouse app packs, scans, and receives returns.
