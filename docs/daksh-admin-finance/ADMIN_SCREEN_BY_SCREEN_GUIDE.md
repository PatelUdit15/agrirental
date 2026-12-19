# Dharti ERP — Admin Step-by-Step Screen Guide

This guide walks the **Super Admin / Owner** from **first login to every single screen** visible in the Admin sidebar, in the exact order to set up and run **Dharti Agri Rentals** smoothly.

> **Sidebar Groups Visible to Super Admin:**  
> `Overview` · `Master Data` · `Pricing & Contracts` · `Access & Governance` · `Finance & Khata` · `Operations Finance` · `Insights & Comms`  
> *(All field/workshop operational workspaces — Operator Portal, Inventory, Portable Tools, Fuel & Maintenance, Spares & Purchasing, and Mechanic Workspace — are intentionally hidden from the Super Admin sidebar to keep it clean.)*

---

## Start Here: How to Log In
### Screen 0: Login (`/login`)
1. Open the app — you automatically land on the single **Login** screen.
2. Enter your **Email** (Super Admin) and **Password**.
3. Click **Sign In**.
4. You are taken directly to **Owner Dashboard** (`/admin/dashboard`).
5. **First-time security step:** If a yellow banner appears saying you are using an initial/reset password, click **Change Password** (or use **Password** in the top header) to set a strong new password.

---

## Phase 1 — One-Time Business Setup (Do This First)

### Step 1: Add & Manage Staff → `Access & Governance → Staff Users` (`/admin/users`)
1. Click **Add Staff User**.
2. Fill in **Full Name**, **Email**, optional **Phone**, choose **Assigned Role** (from the 7 staff roles: Super Admin / Owner, Accountant, Booking Manager, Fleet Manager, Machine Operator, Inventory Manager, Mechanic), and set an **Initial Password** (at least 8 characters with uppercase, lowercase, and a number).
3. Click **Create Account**.
4. On any staff row you can:
   - Change their role (asks for confirmation first).
   - Click **Activity** to see what actions they have done.
   - Click **Revoke** to sign them out from all active devices immediately.
   - Click **Reset** to set a new temporary password.
   - Click **Deactivate / Activate** to turn access off or on (asks for confirmation; the last active Super Admin cannot be deactivated or demoted).

### Step 2: Review Access Rights → `Access & Governance → Roles & Permissions` (`/admin/roles`)
- **Configure Role tab:**
  1. Click any of the 7 role cards on the left.
  2. Use **Filter permissions...** to quickly find an item.
  3. Tick or untick permissions (each shows a clear badge: **View**, **Manage**, **Reverse**, **Export**, **Send**, **Execute**, or **Review**), or use **Enable all / Clear module**.
  4. Note: Core Super Admin permissions show a **Lock** icon so you can never lock yourself out.
  5. When changes are ready, click **Save Changes**, review the **Adding / Removing** list in the confirmation popup, and confirm.
- **Permission Matrix tab:**
  - Click **Permission Matrix** at the top right to see all 7 roles side-by-side in one checkmark table.

### Step 3: Set Up Served Villages → `Master Data → Villages` (`/admin/villages`)
1. Click **Add Village**.
2. Type the **Village Name** (e.g., *Simrol*).
3. Select **State** from the dropdown (**Madhya Pradesh** or **Gujarat**).
4. Select **District / City** from the updated dropdown list.
5. Watch the **Village Code** preview fill automatically in `ABC_XYZ_0XX` format (e.g., `SIM_IND_001` — first 3 letters of village + first 3 letters of district + next serial number).
6. Add optional **Tehsil**, **Pincode**, **Distance from Hub (km)**, and **Travel Buffer (min)**.
7. Keep **Active for new bookings & dispatch** checked and click **Create Village**.
8. Use **Edit** anytime to update details or mark a village inactive.

### Step 4: Set Land Unit Conversions → `Master Data → Area Conversions` (`/admin/area-conversions`)
1. Check existing district conversion rules (e.g., Indore **Bigha = 0.625 Acres**).
2. Test conversions using the **Live Bigha / Local Unit → Acre Converter** card at the top: choose District, Unit, enter Area (e.g., `8`), and click **Convert to Acres** (`5 acres`).
3. Click **Add Rule** to add a new district or unit rule, or **Edit** to adjust an existing factor (old field records keep their original factor).

### Step 5: Set Up Farming Seasons & Crops → `Master Data → Crops & Seasons` (`/admin/crops-seasons`)
1. Review **Farming Seasons** (Kharif / Soybean, Rabi / Wheat, Zaid / Summer) and **Crops** (Soybean, Maize, Cotton, Wheat, Chana, Mustard, Moong).
2. Click **Add Season** to create a season with Name, Start (`MM-DD`), End (`MM-DD`), and Description.
3. Click **Add Crop** to add a crop and link it to its season.
4. Click **Edit** on any row to rename, change notes, or deactivate.

### Step 6: Review Equipment Categories → `Master Data → Equipment Categories` (`/admin/equipment-categories`)
1. Review categories (Tractor, Rotavator, Seed Drill, Combine Harvester, Small Tools, etc.) and their group (**Heavy Machine**, **Attachment**, **Portable Tool**).
2. Click **Add Category** to define a new type (Name, Equipment Group, Service Interval in hours, Default Daily Rate, Default Deposit, and whether an operator is required).
3. Click **Edit** to update defaults. *(Individual physical machines are managed by Fleet / Inventory staff so nothing is duplicated.)*

### Step 7: Configure Rental Prices → `Pricing & Contracts → Rental Pricing` (`/admin/rental-pricing`)
1. Review the top summary cards showing **Agri Machine Hire GST**, **Small Tools / Ancillary GST**, and **Default Operator Wage**.
2. Review **Standard Rental Services** (Tractor + Rotavator ₹1,000/hr, Seed Drill ₹900/acre, Combine Harvester ₹2,000/acre, Small Tools ₹300/day + ₹1,000 deposit, Straw Reaper configurable).
3. To add a **new service price**, click **Add Rental Pricing**, fill Service Name, Billing Unit (Per Hour / Per Acre / Per Day), Standard Rate, optional Security Deposit, Effective From date, Setup Buffer, Productivity, Operator/Diesel checkboxes, and Notes, then click **Save Rental Pricing**.
4. To change an existing rate, click **Update Rate** on that row, enter the new rate, Effective From date, and **Reason for Rate Change**, then click **Save Rate Update**.
5. Every change automatically appears under **Effective-Dated Rate Change History**, while already-confirmed bookings keep their original promised price.

### Step 8: Set Negotiated Group Rates → `Pricing & Contracts → Group Pricing` (`/admin/group-pricing`)
1. Click **Add Group Rate**.
2. Select the **Farmer Group** and **Rental Service**.
3. Enter the **Negotiated Rate (₹)**, **Billing Unit**, **Effective From** date, optional **Effective To** date, and notes.
4. Click **Create Rate** (or **Edit** on any existing group rate).

---

## Phase 2 — Daily Billing, Collections & Farmer Credit

### Step 9: Check Daily Finance Summary → `Finance & Khata → Finance Dashboard` (`/finance/dashboard`)
1. See today's Cash/UPI/Bank collections, unpaid/partially paid/paid invoice counts, pending expense approvals, pending deposit refunds, upcoming EMIs, and pending subsidy claims.
2. Use the quick action buttons to jump straight to generating an invoice, recording a payment, viewing Khata, or checking expenses.

### Step 10: Create & Manage Bills → `Finance & Khata → Invoices` (`/finance/invoices`)
1. Click **Generate Invoice** to create a bill from verified completed work (you can combine multiple jobs for the same farmer into one consolidated bill).
2. Unverified or disputed jobs are automatically blocked so farmers are never billed incorrectly.
3. Search or filter invoices by status. Any unpaid invoice past its due date automatically displays an **OVERDUE** badge.
4. Click any invoice row to open **Invoice Details** (`/finance/invoices/:id`):
   - Click **Record Payment** right in the header to collect Cash / UPI (enter bank UTR) / Bank Transfer and mark it **PAID** or **PARTIALLY_PAID** immediately.
   - Click **Adjust** to issue a Credit Note (reduce bill) or Debit Note (increase bill) with a reason—original values remain preserved.
   - Click **Cancel** (only when ₹0 paid) to cancel with a reason.
   - Click **Print / PDF** to print or save a clean copy.

### Step 11: Manage Payments & Advances → `Finance & Khata → Payments & Advances` (`/finance/payments`)
1. Use this screen to see all Cash, UPI, Bank Transfer, and Harvest Credit records—including any **Advance / Credit** balance not yet applied to a bill.
2. Click **Record Payment** to enter a new payment (choose farmer, method, amount, UTR/receipt ref, and optionally apply it to an open invoice; leave unallocated to keep as Advance / Credit).
3. For **Pending** harvest credit rows (`CREDIT_HARVEST`), click **Confirm Paid** when the money arrives after crop sale, pick Cash/UPI/Bank Transfer, and apply it to an open invoice.
4. If a payment was entered by mistake, click **Reverse**, enter the authorized reason, and confirm—the balance on the invoice restores automatically.

### Step 12: Track Farmer Credit Accounts → `Finance & Khata → Digital Khata` (`/finance/khata`)
1. Review each farmer's **Invoiced**, **Paid**, **Outstanding**, **Overdue**, **Due Date**, and **Expected Mandi Date**.
2. Search by farmer or village, or toggle **Show outstanding balances only**.
3. Click **Hindi Alert** on any pending farmer row to send a simple Hindi reminder (automatically disabled on ₹0 settled accounts).
4. Click **Run Scheduled Reminders** at the top right to evaluate all due/overdue bills respecting the reminder interval.
5. Click any farmer row to open the quick ledger drawer, then click **Full Statement** (`/finance/khata/:farmerId`) to view and print their complete statement.

### Step 13: Follow Up Village Dues → `Finance & Khata → Receivables` (`/finance/receivables`)
1. View total receivable, total overdue, and all **5 aging buckets**: *Not Yet Due*, *1–30 Days*, *31–60 Days*, *61–90 Days*, and *90+ Days Overdue*.
2. Check the **Outstanding Dues by Village** bar chart and **Village Breakdown** table (including last collection date and upcoming due).
3. Under **Open Invoices**, click **Khata →** to drill straight into that farmer's Digital Khata statement, or click a row to open the invoice.

### Step 14: Settle Small Tool Deposits → `Finance & Khata → Tool Deposits` (`/finance/deposits`) & `Deposit Refunds` (`/finance/refunds`)
1. Review summary cards: **Deposits Currently Held** (liability, never counted as revenue), **Pending Refund Payouts**, **Approved Damage Deducted**, and **Refunds Confirmed**.
2. Pick any un-settled returned tool rental and click **Settle Financially** (or click the top button **Settle Tool Deposit**): confirm normal rent, late charges, approved damage, and deposit held. The app deducts approved damage from the deposit once, keeps any remaining refund pending, and creates a separate invoice for payable rent/late/excess damage.
3. Once money is actually handed back to the farmer, click **Confirm Refund** (in either **Tool Deposits** or **Deposit Refunds**), select Cash/UPI/Bank Transfer, enter the reference number and date, and confirm.

---

## Phase 3 — Costs, Staff Pay, Loans & Subsidies

### Step 15: Record & Approve Costs → `Operations Finance → Expenses` (`/finance/expenses`)
1. Check **Unposted Fuel Logs** (if any appear at the top) and click **Sync to Expense**—the same fuel slip can never be imported twice.
2. Click **Record Expense** to add Diesel, Lubricants, Maintenance, Repairs, Spare Parts, Operator Wages, Transportation, **Insurance**, Loan Interest, Administrative, Other Operating costs, or Capital Equipment Purchases (tracked separately from daily running costs).
3. Filter by search, category, or Operating vs Capital class.
4. Use **Approve**, **Reject** (with reason), or **Void** (with reason)—rejected/voided items are excluded automatically from surplus and reports.

### Step 16: Pay Operators → `Operations Finance → Operator Payroll` (`/finance/payroll`)
1. Click **Generate Payroll Run**.
2. Enter pay period label, start/end dates, operator details, **approved payable hours** (never raw engine hours), hourly rate, optional overtime, allowances, deductions, adjustment reason, and notes.
3. Click **Approve** on a draft payroll, then click **Mark Paid** after actual payout with the payment reference.

### Step 17: Track Tractor Loans & EMIs → `Operations Finance → Loans & EMI` (`/finance/loans`) & `EMI Schedule` (`/finance/emi`)
1. Click **Add Equipment Loan**.
2. Enter Lender, Account Reference, Equipment, Principal Amount, Annual Interest Rate (%), **Tenure (Months)**, **Start Date**, and **First EMI Due Date**.
3. The **End Date (Auto-calculated)** fills in automatically from **Start Date + Tenure (Months)**.
4. Click **Create Loan & Schedule** to generate every monthly installment split into **Principal** (reduces loan owed) and **Interest** (counted as a running expense).
5. Click any loan row to open its full schedule drawer (showing the loan end date in the subtitle), and click **Pay EMI** when paid—or view and pay installments across all loans from **EMI Schedule**.

### Step 18: Track Harvester Subsidy → `Operations Finance → Subsidies` (`/finance/subsidies`)
1. Click **New Subsidy Claim** (defaults to 40% subsidy rate, configurable).
2. Enter Scheme Name, Equipment, Purchase Amount, Eligible Cost, Subsidy %, and Application Date.
3. Notice **Expected Subsidy (Pipeline)** is kept separate from **Received Subsidy (Actual)**—expected money never inflates cash collected.
4. Click **Update** on a claim row to move it through Submitted → Under Review → Approved → Partially Received → Received (or Rejected), enter approved/received amounts and dates, and attach supporting documents.

---

## Phase 4 — Owner Insights, Safety Checks & Reports

### Step 19: Monitor Overall Health → `Overview → Owner Dashboard` (`/admin/dashboard`)
1. Use the top date filter (**Today**, **Yesterday**, **This Week**, **This Month**, **This Season**, **This Year**, or **Custom**).
2. Filter further by **Village**, **Equipment Code**, **Service**, or **Payment Method** (all charts update together).
3. Compare **Financial Performance** (for the selected period) separately from **Current Financial Position** and **Operational Status** (live snapshots of farmers, bookings, fleet availability, overdue tools, low spare parts, and operators).
4. Review all **10 charts**, **Upcoming EMI Payments**, and **Recent Invoices**.

### Step 20: Review Business Questions & Performance
- **`Overview → Owner Analytics` (`/admin/analytics`):** Quick executive summary answering revenue, collections, dues, top villages, best-earning machines, idle machines, diesel spend, pending payroll, EMIs, and subsidies.
- **`Overview → Machine Performance` (`/admin/equipment-performance`):** Shows each machine's jobs, allocated revenue (fairly split between tractor & attachment so nothing is double-counted), engine/billable/idle hours, running costs, and operating contribution.
- **`Overview → Seasonal Comparison` (`/admin/seasonal-reports`):** Compares **Soybean (Kharif)** vs **Wheat (Rabi)** revenue, collections, expenses, surplus, and pending dues side by side.

### Step 21: Run Safety Check → `Finance & Khata → Reconciliation` (`/finance/reconciliation`)
1. Review all **12 automatic checks** in one screen: verified jobs without bills, duplicate invoice sources, unallocated/pending payments, unsettled tool deposits, refunds waiting payout, unposted fuel logs, unposted maintenance/repairs, unpaid operator hours, overdue EMIs, approved subsidies awaiting payout, and failed integration events.
2. Click **Refresh** anytime; if a failed event appears, click **Retry** to re-process it.

### Step 22: Print & Download Reports → `Insights & Comms → Reports & Analytics` (`/reports`)
1. Pick any of the **29 reports** (Daily/Weekly/Seasonal/Soybean/Wheat summaries, Revenue, Collections, Cash Movement, Outstanding, Village Dues, Expenses, Machine Profitability/Utilization/Idle, Fuel, Maintenance, Breakdowns, Payroll, Loans/EMI, Subsidies, Deposits/Refunds).
2. Select your date range.
3. Click **Export CSV** to download a spreadsheet, or **Print** to print / save as PDF.

### Step 23: Send & Review Alerts → `Insights & Comms → Notifications` (`/notifications`)
1. Filter notifications by status, channel, or unread.
2. Click **Send Notification**, pick a Hindi or English template, fill in the simple input boxes shown for each placeholder (with a live preview), and click **Dispatch**.
3. Use **Mark Read**, **Mark All Read**, or **Retry** on any failed notification. *(External SMS/WhatsApp/Email sends are honestly marked **SIMULATED** until a real messaging gateway is connected.)*

### Step 24: Audit Everything & Manage Your Profile
- **`Access & Governance → Audit Logs` (`/admin/audit-logs`):** Filter by search, entity, module, or role. Click any row to see the exact before/after changes, actor, role, timestamp, reason, and request reference (passwords and tokens are always hidden).
- **`Insights & Comms → My Profile` (`/profile`):** View your name, email, employee code, assigned role, and enabled permissions (also reachable by clicking your name in the header or sidebar footer).
