# ERTAH (ارتاح) Security Specification & Data Invariants

## 1. Core Data Invariants
1. **City Exclusivity**: All `bookings` must strictly enforce `city in ['makkah', 'jeddah']`. No other city may ever be persisted.
2. **Payment Method Exclusivity**: All `bookings` and `payments` must strictly enforce `paymentMethod in ['cash', 'bank_transfer']`.
3. **No Client-Side Auto-Confirmation**: A newly created booking by a non-admin customer must initialize with `status == 'new'` and `paymentStatus in ['unpaid', 'pending_verification']`. Customers cannot set `status` to `'confirmed'`, `'completed'`, or `paymentStatus` to `'paid'`.
4. **PII Isolation**: Customer profiles (`profiles`), user records (`users`), bookings (`bookings`), payments (`payments`), and bank transfer receipts (`bank_transfers`) are strictly readable/listable ONLY by the owning `request.auth.uid` or verified `isAdmin()`.
5. **Privilege Escalation Prevention**: Only `isAdmin()` (bootstrapped `artah.store1@gmail.com` with `email_verified == true` or verified entries in `admin_roles`) may write to `admin_roles`, `packages`, `services`, `package_services`, `staff`, `store_settings`, `faqs`, `reviews` (approval), or `audit_logs`.
6. **Immutable Ownership & Timestamps**: `userId` and `createdAt` fields cannot be altered after creation; `createdAt` and `updatedAt` are validated against `request.time`.

## 2. Adversarial "Dirty Dozen" Attack Payloads
1. **Privilege Escalation on `users/{uid}`**: Customer creates `users/uid` with `role: "admin"` -> Denied.
2. **Self-Admin Role Injection on `admin_roles/{uid}`**: Customer creates `admin_roles/uid` -> Denied.
3. **Cross-Tenant Booking Read**: Customer A requests `get` or `list` on Customer B's booking -> Denied.
4. **Booking Auto-Confirmation Bypass**: Customer submits booking with `status: "confirmed"` and `paymentStatus: "paid"` -> Denied.
5. **Invalid City Injection**: Customer submits booking with `city: "riyadh"` -> Denied.
6. **Invalid Payment Gateway Injection**: Customer submits booking with `paymentMethod: "apple_pay"` -> Denied.
7. **Shadow Field Injection on Booking**: Customer adds `isFree: true` to booking payload -> Denied (`hasOnly` rejects).
8. **Unverified Admin Email Spoof**: User with `email == "artah.store1@gmail.com"` and `email_verified == false` attempts admin write -> Denied.
9. **ID Poisoning Attack**: Attacker creates booking with 2KB ID string or `/` characters -> Denied (`isValidId`).
10. **Bank Transfer Auto-Approval**: Customer creates `bank_transfers` with `status: "approved"` -> Denied.
11. **Customer Deleting Audit Logs**: Customer attempts `delete` on `audit_logs/{id}` -> Denied.
12. **Customer Modifying Package Price**: Customer attempts `update` on `packages/{id}` with `price: 1` -> Denied.
