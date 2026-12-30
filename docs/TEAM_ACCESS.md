# Team access — dashboard and warehouse app

**Who this is for:** Super admin of HAM Store Hub  
**Dashboard:** [https://stores.althakeel.com/team](https://stores.althakeel.com/team)  
**Date:** 29 December 2026  

`/team` is where the super admin creates staff users for this dashboard. Those same users sign in to the warehouse app with the same username or email and password, and they get the full warehouse.

The warehouse app is the staff scanner. It is not the customer shopper app.

---

## 1. Is `/team` used for the warehouse app?

Yes, for staff who sign in with email or username and password.

The warehouse app accepts:

| Sign-in | What it opens |
|---|---|
| Seller Firebase account of Store1920 or Hamody | That store’s warehouse screens |
| A `/team` user signing in with username or email and password | Full warehouse screens for the selected store |
| Warehouse device key | Scan, returns, and Hamody stock. Pack still needs a signed-in seller or team user |

A `/team` user gets the full warehouse: orders, scan, pack, returns, and inventory. Access stops if the user is turned off or removed.

Hamody stock add still also needs the Hamody warehouse device key on the phone.

---

## 2. Create a user

Open [https://stores.althakeel.com/team](https://stores.althakeel.com/team) and tap **Create user**.

| Field | Required | Notes |
|---|---|---|
| Name | Yes | Shown on the team list and on warehouse pack / return records |
| Username | Email or username | 3 to 32 characters. Letters, numbers, dot, dash, underscore |
| Email | Email or username | Real inbox. Needed if the user must verify email or reset a password by email |
| Password | Yes | At least 6 characters. Tell the staff member this password |
| Page access | At least one page | Orders or Inventory for warehouse work |
| Ask this user to verify their email | Optional | Only available when a real email is entered |
| Send a welcome email | Optional | Sends the dashboard link. The password is not emailed |

The hub creates the sign-in account in both Store1920 Firebase and Hamody Firebase, so the same email and password work on both warehouse brands.

If only a username is entered, the hub stores a login email of `username@users.stores.althakeel.com`. Dashboard and warehouse login both accept the username and password.

---

## 3. Optional email verification

Leave **Ask this user to verify their email** unticked to let the user sign in immediately.

Tick it when the user has a real email and must open the verification link first. Until they verify:

- dashboard sign-in is blocked
- warehouse sign-in for that `/team` user is blocked

Username-only users cannot verify an inbox, so verification stays off for them.

---

## 4. Sign in

Dashboard: [https://stores.althakeel.com/login](https://stores.althakeel.com/login)

- Email or username
- Password created on `/team`

Warehouse app:

1. Pick Store1920 or Hamody
2. Sign in with the same username or email and password
3. On Hamody, enter the Hamody device key if the user will add stock

---

## 5. Change or stop a user

| Action | Result |
|---|---|
| Edit access | Change name, username, pages, or verification. The password is set when the user is created |
| Turn off | Dashboard and warehouse sign-in stop |
| Turn on | Access returns |
| Remove | User leaves the team and can no longer open the dashboard or warehouse app with that team access |

The super admin account cannot be edited or removed here.

---

## 6. What `/team` does not do

- It does not create customer shopper accounts
- It does not replace the Hamody warehouse device key for stock add
- It does not let a device key pack an order
- A team scan on the hub can find the order on Store1920 or Hamody
