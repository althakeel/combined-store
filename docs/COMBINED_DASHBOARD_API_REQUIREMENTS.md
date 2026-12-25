# Combined Dashboard — Developer Requirements

**Document for:** Store1920 developer and Hamody developer  
**Prepared for:** Combined orders + products dashboard  
**Date:** 25 December 2026  
**Sites:** [store1920.com](https://www.store1920.com) and [hamody.com](https://www.hamody.com)

---

## 1. Purpose

We are building **one dashboard** that can see:

- Orders from **Store1920**
- Orders from **Hamody**
- Products from **Store1920**
- Products from **Hamody**

Each website already has its own seller dashboard:

| Website | Seller dashboard | Login |
|---|---|---|
| Store1920 | https://www.store1920.com/store | https://www.store1920.com/store/login |
| Hamody | https://www.hamody.com/store | https://www.hamody.com/store/login |

The new dashboard will **read** this data from both sites and show it in one place. Staff should be able to filter by **All / Store1920 / Hamody**.

This first version is **view only**. No order status change, no product edit, no delete.

---

## 2. What already works

Public product lists are already live:

| Website | Public products API | Notes |
|---|---|---|
| Store1920 | `GET https://www.store1920.com/api/products?paginated=true&page=1&limit=20` | Shop catalog only |
| Hamody | `GET https://www.hamody.com/api/products?paginated=true&page=1&limit=20` | Shop catalog only |

Public products are **not enough** for a seller dashboard. They do not replace:

- unpublished / draft products
- full stock and SKU dashboard fields
- orders, customer details, payment, and status

Orders are private. Both live sites currently return **401 Unauthorized** without a key or seller login:

- `GET https://www.store1920.com/api/warehouse/orders`
- `GET https://www.hamody.com/api/warehouse/orders`

---

## 3. Current live status

| Item | Store1920 | Hamody |
|---|---|---|
| Website live | Yes | Yes |
| Public products API | Yes | Yes |
| Seller orders API | Yes, login required | Yes, login required |
| Seller products API | Yes, login required | Yes, login required |
| Warehouse orders API | Present, key required | Present, key required |
| ERP products/stock API | Live (`/api/erp/*`, key required) | Documented, but live `/api/erp/products` returns **404** |

---

## 4. What we need from BOTH developers

Please send the same pack from **Store1920** and from **Hamody**.

### 4.1 Access keys (read-only)

| Item | Required | Why |
|---|---|---|
| `WAREHOUSE_SCANNER_API_KEY` | Yes | Lets the combined dashboard read warehouse orders |
| `WAREHOUSE_STORE_ID` | Yes | Required with the warehouse key |
| Confirm the key is enabled on **production** | Yes | Local/dev keys are not enough |

Header to use:

```http
x-warehouse-key: <WAREHOUSE_SCANNER_API_KEY>
```

If warehouse keys cannot be shared, send one of these instead:

1. A new **read-only dashboard API key**, or
2. A dedicated seller account for the combined dashboard

Do **not** send customer passwords.

### 4.2 Live endpoints that must work

Please confirm these production endpoints work with the key or dashboard account.

**Orders**

| Method | Endpoint | Use |
|---|---|---|
| GET | `/api/warehouse/orders?page=1&limit=50` | Order list |
| GET | `/api/warehouse/orders?page=1&limit=50&q=SEARCH` | Search by order number, name, phone, AWB |
| GET | `/api/warehouse/orders?status=ORDER_PLACED` | Status filter |
| GET | `/api/warehouse/orders?fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD` | Date filter |
| GET | `/api/warehouse/tracking/[orderId]` | One order detail |

Seller dashboard alternative, if warehouse API is not used:

| Method | Endpoint | Auth |
|---|---|---|
| GET | `/api/store/orders?page=1&limit=50` | `Authorization: Bearer <Firebase ID token>` |
| GET | `/api/store/orders/[orderId]` | Same seller token |

**Products**

| Method | Endpoint | Use |
|---|---|---|
| GET | `/api/store/product?page=1&limit=50&manage=true` | Dashboard product list, including unpublished |
| GET | `/api/store/product?page=1&limit=50&manage=true&search=SKU_OR_NAME` | Product search |
| GET | `/api/store/product?productId=PRODUCT_ID` | One product detail |

Public fallback, shop catalog only:

| Method | Endpoint |
|---|---|
| GET | `/api/products?paginated=true&page=1&limit=50&includeOutOfStock=true` |

### 4.3 Required order fields

Each order in the list/detail response should include:

| Field | Example |
|---|---|
| Order ID | Mongo / internal id |
| Order number | `shortOrderNumber` |
| Created date/time | ISO date |
| Status | `ORDER_PLACED`, `PROCESSING`, `SHIPPED`, `DELIVERED`, `CANCELLED`, etc. |
| Payment method | COD, card, Tabby, Tamara, wallet |
| Payment status / paid flag | Paid or unpaid |
| Order total | AED amount |
| Customer name | |
| Customer phone | |
| Customer email | |
| City / address summary | |
| Tracking / AWB | if available |
| Line items | name, SKU, quantity, price |

### 4.4 Required product fields

Each product in the dashboard list should include:

| Field | Example |
|---|---|
| Product ID | |
| Name | English name |
| SKU | |
| Slug | for product link |
| Price | selling price |
| Compare-at / original price | if used |
| Stock quantity | |
| In stock | true / false |
| Published | true / false |
| Image URL | |
| Brand | if available |
| Updated date | |

### 4.5 Pagination, search, and filters

Please confirm:

- Page and limit
- Total count and total pages
- Search by order number, customer name, phone, SKU, product name
- Filter by order status
- Filter by date range
- Filter products by stock and published status

### 4.6 Sample responses

Please send **one real sample JSON** (customer phone/email can be masked):

1. One order list item
2. One order detail
3. One dashboard product

### 4.7 Server access

The combined dashboard will call these APIs from its **server**, not from the browser.

Please confirm:

- Production API accepts the key from our dashboard server
- Rate limit is high enough for dashboard refresh
- HTTPS only
- Read-only access for this first version

### 4.8 Documents to send back

| Document | Store1920 | Hamody |
|---|---|---|
| Warehouse / orders API note | Yes | Yes |
| Product dashboard API note | Yes | Yes |
| ERP API note | Yes, already exists | Yes, if ERP will be deployed |
| Sample JSON | Yes | Yes |

---

## 5. Extra request: Store1920 developer

Store1920 already has ERP live.

Please also send:

| Item | Value needed |
|---|---|
| Production `ERP_API_KEY` | Yes |
| Confirm `GET https://www.store1920.com/api/erp/products` | Yes |
| Confirm `GET https://www.store1920.com/api/erp/stock` | Yes |
| Header | `x-erp-key: <ERP_API_KEY>` |

ERP is useful for products and stock. **ERP does not replace orders.** Orders still need warehouse or seller API access.

Existing Store1920 ERP docs:

- Base URL: `https://www.store1920.com`
- API root: `https://www.store1920.com/api/erp`

---

## 6. Extra request: Hamody developer

Hamody ERP is documented, but live check on 25 December 2026:

```http
GET https://www.hamody.com/api/erp/products?limit=1
```

returned **404 Not Found**.

Please do one of these:

1. **Deploy ERP on production** and send `ERP_API_KEY`, or
2. Confirm we should use **warehouse + seller APIs only** for Hamody

Also send:

| Item | Value needed |
|---|---|
| Production `WAREHOUSE_SCANNER_API_KEY` | Yes |
| Production `WAREHOUSE_STORE_ID` | Yes |
| Confirm `GET https://www.hamody.com/api/warehouse/orders` | Yes |

Existing Hamody docs mention ERP at `https://www.hamody.com/api/erp`, but that path is not live yet.

---

## 7. Access level

| Action | Needed now? |
|---|---|
| View orders | Yes |
| View products | Yes |
| Search and filter | Yes |
| Change order status | No |
| Pack / ship / print label | No |
| Edit product price or stock | No |
| Delete order or product | No |

If later we want to manage orders from the combined dashboard, that will be a second request with write access.

---

## 8. What not to send

Please do **not** send:

- Customer login passwords
- Full database dump, unless API access is refused
- Payment secret keys
- Write/admin keys, unless we ask for edit access later

API keys should be sent privately, not in a public group chat.

---

## 9. Reply checklist

Please fill this and send it back.

### Store1920

| Check | Yes / No | Notes |
|---|---|---|
| Warehouse key sent | | |
| Warehouse store ID sent | | |
| `/api/warehouse/orders` works on production | | |
| `/api/store/product?manage=true` can be used | | |
| ERP key sent | | |
| `/api/erp/products` works on production | | |
| Sample order JSON sent | | |
| Sample product JSON sent | | |
| Read-only access confirmed | | |

**Store1920 contact name:**  
**Date sent:**  

### Hamody

| Check | Yes / No | Notes |
|---|---|---|
| Warehouse key sent | | |
| Warehouse store ID sent | | |
| `/api/warehouse/orders` works on production | | |
| `/api/store/product?manage=true` can be used | | |
| ERP deployed on production | | |
| ERP key sent, if ERP is live | | |
| Sample order JSON sent | | |
| Sample product JSON sent | | |
| Read-only access confirmed | | |

**Hamody contact name:**  
**Date sent:**  

---

## 10. Copy-paste message for both developers

> We are building one dashboard for Store1920 and Hamody to view orders and products from both websites.
>
> Please send **read-only** production access:
>
> 1. `WAREHOUSE_SCANNER_API_KEY`
> 2. `WAREHOUSE_STORE_ID`
> 3. Confirm these live endpoints work:
>    - `GET /api/warehouse/orders`
>    - `GET /api/warehouse/tracking/[orderId]`
>    - `GET /api/store/product?manage=true`
> 4. Sample JSON for 1 order and 1 product
> 5. Pagination, search, status, and date filters
> 6. Read-only access only. No edit or delete.
>
> Store1920: also send production `ERP_API_KEY`.
> Hamody: `/api/erp/products` currently returns 404. Please deploy ERP or confirm warehouse/seller APIs instead.
>
> Please send keys privately.

---

## 11. Copy-paste message: Store1920 only

> Store1920 team: please send production read-only access for the combined dashboard.
>
> Need:
> - `WAREHOUSE_SCANNER_API_KEY`
> - `WAREHOUSE_STORE_ID`
> - `ERP_API_KEY`
> - Confirm `/api/warehouse/orders`, `/api/store/product?manage=true`, `/api/erp/products`, `/api/erp/stock`
> - Sample JSON for 1 order and 1 product
>
> Access needed: view orders and products only.

---

## 12. Copy-paste message: Hamody only

> Hamody team: please send production read-only access for the combined dashboard.
>
> Need:
> - `WAREHOUSE_SCANNER_API_KEY`
> - `WAREHOUSE_STORE_ID`
> - Confirm `/api/warehouse/orders` and `/api/store/product?manage=true`
> - Sample JSON for 1 order and 1 product
> - ERP: `https://www.hamody.com/api/erp/products` currently returns 404. Please deploy it and send `ERP_API_KEY`, or confirm warehouse/seller APIs instead.
>
> Access needed: view orders and products only.
