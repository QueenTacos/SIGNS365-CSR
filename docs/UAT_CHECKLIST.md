# Browser user acceptance test (fictional data only) — dev project

Rules: use only ticket IDs 900000–999999, order numbers `0009xxxxxx`, names starting “Test ”. The dev database rejects anything else.
Record PASS/FAIL + notes for each line.

## A. Access
1. Sign in with your owner login → Dashboard loads; role “owner” bottom-left.
2. Sign out → sign-in page; wrong password → “Email or password is incorrect.”
3. (Optional) second test login as viewer → no Add Ticket, edits disabled.

## B. Master data
4. Master Data shows 31 records, oldest first, unknown dates last. Sort newest / ticket / value; filter by material and filing status.
5. Search `0009000004`, `Test Customer 07`, `RIGID` → expected rows.
6. Click a cell (Issue) → edit → Enter → toast “Saved…”, value persists after ↻ Refresh.
7. Clear a filled cell → asks to confirm removal; cancel keeps the value.
8. Enter `0` in Customer Shipping → asks to confirm $0.00.
9. Open the same ticket in two tabs, save in one, then save in the other → “changed since you opened it”, no overwrite.
10. Bulk edit 3 rows: Last Action → preview shows per-record change/kept → apply → History shows 3 entries.

## C. Add ticket
11. Create `900201`, order `0009000201`, “Test Customer UAT” → opens the new ticket; order keeps leading zeros.
12. Create `900201` again → duplicate refused, “Open it” link.
13. Create an order-only record for `0009000202` → independent `ORD-…` key.
14. Paste text in Assisted entry with Ticket/Order/Tracking → suggestions shown; “Use” fills fields; nothing saved until Create.
15. Try ticket `123456` → refused (development guard).

## D. LIMITS
16. LIMITS queue → open a READY TO FILE record → 10 answers in official order, Copy buttons, choices highlighted.
17. Edit a missing answer inline (e.g., PROBLEM) → status updates.
18. Change RESOLUTION to DISCOUNT/CREDIT → Q4/Q5 become DISCOUNT VALUE / TOTAL ORDER VALUE.
19. APPROVAL is never pre-filled with ME.
20. Mark as filed → requires checkbox → snapshot in History → offers next oldest. Ticket open/closed status unchanged.
21. Reopen → requires a reason → back in queue; snapshot still in History.

## E. Claims
22. Claim with unconfirmed eligibility → NEEDS REVIEW banner; Confirm eligible → status recalculates.
23. COST shows product cost only; SHIPPING COST shows actual FedEx cost; combined total labeled informational.
24. Mark as filed only affects the claim, not LIMITS.

## F. Other pages
25. Filed, Closed Tickets, Missing Data (each category opens the right tab), Data Review (resolve the 900105 conflict with a note).
26. History tab → Undo an edit → value restored as a new entry.
27. Analytics totals exclude unknown values.
28. Settings → paste LIMITS form link → “Open official form” opens it. Import authorization cannot be enabled (development).
29. Import / Export → Download Excel workbook → opens in Excel, IDs keep leading zeros. Download JSON snapshot.
30. Run a backup now → new row SUCCEEDED; Download works.

## G. AI approval (only after you authorize AI testing)
31. A preview created by a test key appears in AI Activity → Approve/Reject works; unapproved commits are refused.
