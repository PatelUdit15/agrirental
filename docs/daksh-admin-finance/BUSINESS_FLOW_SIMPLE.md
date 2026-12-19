# Dharti Agri Rentals — Complete Simple Guide (How Everything Works)

This guide explains **every part of the Dharti ERP system in plain, everyday language**—no technical words at all. Anyone (a rental owner, accountant, staff member, or judge) can read this and clearly explain how the whole business runs inside the app.

---

## 1. The Problem We Are Solving

Running a farm-equipment rental business across ~40 villages near Indore means juggling:
- Phone calls and missed inquiries from farmers.
- Tractors, rotavators, seed drills, combine harvesters, straw reapers, and small tools.
- Drivers (operators), breakdowns, repairs, and diesel bills.
- Credit written in paper *khata* books until the farmer sells wheat or soybean at the mandi.
- Tractor bank loans (EMIs) and government subsidy claims.

Without one system, the owner cannot easily answer:
- *"How much money have I actually earned vs actually collected?"*
- *"Which village still owes me the most money?"*
- *"Which tractor is making money, and which one is sitting idle?"*
- *"Was this bill already made? Was this diesel slip already entered?"*

**Dharti ERP puts everything in one clean place**, from the very first setup to the final rupee collected after harvest.

---

## 2. Who Uses the App (7 Staff Roles)

Everyone signs in through **one single login screen**, and each person sees **only the work meant for them**:

| Staff Role | What They Do |
|---|---|
| **Super Admin / Owner** | Sees the whole business, manages staff, sets prices & villages, reviews profits, loans, subsidies, and safety checks. |
| **Accountant** | Makes bills, records payments, manages Digital Khata, expenses, operator salaries, loans, subsidies, and reports. |
| **Booking Manager** | Notes farmer inquiries, books machines, manages fair waiting lists and farmer group bookings. |
| **Fleet Manager** | Schedules tractors/machines, handles travel time between villages, and shifts dates during rain. |
| **Machine Operator** | Sees assigned farm jobs, records start/end meter readings, actual land covered, breakdowns, and farmer confirmation. |
| **Inventory Manager** | Hands out and takes back small tools, tracks deposits, diesel records, spare parts, and shop purchases. |
| **Mechanic** | Handles machine servicing, breakdown repairs, and approves whether a machine is safe to use again. |

*(Farmers do not have a login screen yet—they receive clean printable bills, receipts, and simple Hindi reminders.)*

---

## 3. Keeping Everything Safe & Controlled

- **Staff Accounts:** The owner can add new staff, change their role, temporarily turn off their account (if someone leaves), reset their password, or view what they did.
- **No Accidental Lockout:** The app will never let the owner turn off or demote the very last active owner account.
- **Roles & Permissions:** In one clean screen, the owner can:
  - Choose what each role is allowed to **View, Manage, Reverse, Export, Send, Execute, or Review**.
  - Search permissions or turn an entire section on/off at once.
  - Compare all 7 roles side-by-side in one simple checkmark table.
  - See a summary of what is being added or removed before clicking **Save**.
  - Core owner access is locked so the owner can never accidentally lock themselves out.
- **Activity Log (Permanent History Book):** Every important change—adding a staff member, changing a price, creating a bill, reversing a payment, approving an expense, paying a salary, paying an EMI, or updating a subsidy—is written down with *who did it, what changed, when, and why*. Nobody can silently erase it.

---

## 4. The Complete Story — Step by Step

```mermaid
flowchart TD
    A["1. Owner sets up Villages, Land Units, Crops & Prices"] --> B["2. Farmer requests & books a machine"]
    B --> C["3. Operator finishes job & farmer confirms actual work"]
    C --> D{"Work confirmed?"}
    D -- "No / Disputed" --> E["Bill is blocked until resolved"]
    D -- "Yes" --> F["4. One clear bill is made for the farmer"]
    F --> G["5. Farmer pays full, partial, advance, or after harvest"]
    G --> H["6. Digital Khata updates balance automatically"]
    H -- "Still pending" --> I["7. Simple Hindi reminder sent"]
    C --> J["8. Diesel, repairs, tool deposits & operator wages tracked"]
    J --> K["9. Tractor EMIs & 40% subsidy tracked separately"]
    F & G & J & K --> L["10. Owner sees live Profit, Dues & Reports"]
```

---

### Step 1: Setting Up Basic Business Lists
Before taking bookings, the owner sets up:
- **Villages:**
  - Choose the **State** from a dropdown (**Madhya Pradesh** or **Gujarat**).
  - Choose the **District / City** from the matching dropdown list.
  - Enter the village name, optional tehsil, pincode, and distance/travel time from the business hub.
  - The system **automatically creates a neat village code** like `SIM_IND_001` (first 3 letters of village + first 3 letters of district + next serial number).
- **Land Area Conversion (Bigha to Acres):**
  - Different districts measure *bigha* differently.
  - The owner sets the exact conversion factor per district (for example, in Indore: **1 bigha = 0.625 acres**, so **8 bigha = 5 acres**).
  - A built-in live calculator lets you check any conversion immediately.
  - The farmer's original entered measurement is always remembered alongside acres.
- **Crops & Farming Seasons:**
  - Set up seasons (**Kharif / Soybean**, **Rabi / Wheat**, **Zaid / Summer**) with start and end month/day.
  - Link crops (Soybean, Maize, Cotton, Wheat, Chana, Mustard, Moong) to their season.
  - No messy internal codes shown—just clean names.
- **Equipment Categories:**
  - Organize types like Tractor, Rotavator, Seed Drill, Combine Harvester, Straw Reaper, and Small Tools (with default servicing hours, daily rate, and deposit).
  - Physical machines stay managed by the Fleet/Inventory team so nothing is entered twice.

---

### Step 2: Setting Rental Prices & Group Discounts
- **Standard Prices Already Set:**
  - **Tractor + Rotavator:** ₹1,000 per hour (operator and diesel included).
  - **Seed Drill:** ₹900 per acre (tractor and operator included).
  - **Combine Harvester:** ₹2,000 per acre (operator included).
  - **Small Tools:** ₹300 per day (with ₹1,000 refundable deposit).
  - **Straw Reaper:** customizable rate.
- **Add New Rental Pricing:** The owner can add a brand-new rental service at any time (with name, unit: per hour / per acre / per day, rate, optional deposit, operator/diesel included checkbox, and effective date).
- **Price History Is Always Saved:** When a price changes later, the old price and reason stay recorded. **Bookings that were already confirmed keep the exact price promised to the farmer.**
- **Farmer Group Pricing:** If a village group negotiates a special rate (for example, ₹800/acre instead of ₹900/acre), the owner saves it with start and end dates.

---

### Step 3: Making Bills (Invoices) Only for Verified Work
A bill is made **only after work is finished and confirmed by the farmer**—never from rough estimates or disputed jobs.

**Real Example — One Combined Bill for a Farmer:**
| Service Done | Actual Confirmed Work | Agreed Price | Amount |
|---|---|---:|---:|
| Tractor + Rotavator | 4 approved hours *(not 5 raw engine hours)* | ₹1,000 / hour | ₹4,000 |
| Seed Drill | 3 confirmed acres *(not 3.5 estimated)* | ₹900 / acre | ₹2,700 |
| Combine Harvester | 3 confirmed acres | ₹2,000 / acre | ₹6,000 |
| **Total Bill** | | | **₹12,700** |

**Protections built in:**
- The same finished job can **never be billed twice**.
- Tax (GST) is configurable separately for farm machine hire, small tools, and extra charges—only the owner can override or waive tax.
- Once a bill is issued, it cannot be quietly overwritten. Any correction is added as a separate **Credit Note** (reduces bill) or **Debit Note** (increases bill) with a clear reason.
- Unpaid bills past their due date automatically show an **OVERDUE** badge.
- Every bill has a clean **Print / Save as PDF** button.

---

### Step 4: Taking Payments & Marking Bills as Paid
You can collect money in **two easy ways**:
1. **Right inside the Bill (fastest way):**
   - Open the pending bill → click **Record Payment** → choose Cash, UPI (enter the bank reference number), or Bank Transfer → check the amount → click **Confirm & Mark Paid**.
2. **From the Payments & Advances page:**
   - Click **Record Payment**, pick the farmer, choose the method, and pick which open bill to apply it to.

**What happens for every type of payment:**
- **Full payment:** Bill immediately changes to **Paid** (₹0 pending).
- **Partial payment:** Example: ₹12,700 bill, farmer pays **₹5,000** → bill becomes **Partially Paid**, **₹7,700** remains pending.
- **Advance / Extra payment:** Money not tied to a bill yet is kept safely as **Advance / Credit** for that farmer.
- **Credit after crop sale:** Saved as **Pending** until the farmer sells the crop at the mandi. When the money arrives, click **Confirm Paid** on that row to complete it and apply it to their bill.
- **No duplicate payments:** The same UPI reference number can never be entered twice.
- **Safe mistake handling:** A wrong payment can be **Reversed** with an approved reason—it never disappears silently, and the farmer's pending bill opens back up automatically.

---

### Step 5: Digital Khata (Replacing the Paper Credit Book)
Every farmer gets an automatic running account calculated straight from real bills and confirmed payments:
- **Example:** ₹12,700 bill − ₹5,000 cash paid = **₹7,700 still pending**.
- Nobody can type a fake balance—it always matches the bills and payments.
- **Village-Wise Pending Money:** See how much each village owes, when the last payment came in, and how old the dues are in 5 clear groups:
  1. Not yet due
  2. 1–30 days overdue
  3. 31–60 days overdue
  4. 61–90 days overdue
  5. More than 90 days overdue
- **Printable Farmer Statement:** Open any farmer's full Khata page and print or save as PDF.
- **Simple Hindi Payment Reminders:** Click one button to send a polite Hindi reminder mentioning the exact pending amount (and automatically skips farmers who owe ₹0).

---

### Step 6: Small Tool Rentals & Refundable Security Deposits
A security deposit is **the farmer's own money held safely—it is NOT rental income**.

**Real Example — Battery Sprayer Returned Late & Damaged:**
- Farmer rents sprayer for 2 days at ₹300/day = **₹600 normal rent**.
- Returned 3 days late at ₹300/day = **₹900 late charge**.
- Approved tank damage = **₹400**.
- Total charges = **₹1,900**.
- Deposit already held = **₹1,000**.
  - **₹400** is cut from the deposit for the damage *(counted only once—never charged twice)*.
  - **₹600** stays pending to be returned to the farmer until finance actually hands it back and clicks **Confirm Refund**.
  - **₹1,500** (`₹600 + ₹900`) remains payable as rental charges.

**What if damage is bigger than the deposit?**
- Approved damage **₹1,400** on a **₹1,000** deposit → full **₹1,000** deposit kept, **₹0** refund, and extra **₹400** added to the farmer's bill.

---

### Step 7: Business Expenses (Fuel, Repairs, Insurance & More)
Track every rupee spent running the business across clear categories:
- Diesel, Lubricants, Maintenance, Repairs, Spare Parts, Operator Wages, Transportation, **Insurance**, Loan Interest, Administrative, and Other Operating Costs.
- **Example:** Tractor fills **25 litres of diesel at ₹95/litre = ₹2,375**. Once synced from the fuel log, the exact same slip can **never be added twice**.
- **Spare parts are never counted twice:** Buying spare parts adds to shop stock; the expense is counted once when a part is actually used on a repair.
- **Big purchases kept separate:** Buying a new tractor or harvester is marked as a **Capital Purchase**, not mixed with daily running costs.
- **Approve / Reject / Void:** Every correction keeps the numbers on the dashboard and reports completely accurate.

---

### Step 8: Operator Salaries (Payroll)
- **Example:** An operator has **180 approved working hours** at **₹120/hour** = **₹21,600** (plus any approved overtime or allowances, minus approved deductions).
- **Important fairness rule:** Machine engine hours and farmer billed hours are **never** blindly copied as operator pay—only manager-approved working hours are used.
- The system blocks paying the same operator twice for overlapping dates.
- Marking payroll as paid records the salary expense automatically and lets you print the salary slip.

---

### Step 9: Tractor Loans & Monthly EMIs
- Add a loan with Lender, Machine, Loan Amount, Interest Rate, **Start Date**, and **Number of Months (Tenure)**.
- The **End Date is calculated automatically** from Start Date + Number of Months.
- The system creates the complete monthly payment schedule breaking every EMI into two separate parts:
  1. **Interest** → counted as a daily running expense.
  2. **Principal (loan amount)** → lowers what you owe the bank *(NOT counted as a running expense)*.
- Upcoming and overdue EMIs appear right on the owner and accountant dashboards.

---

### Step 10: Government Subsidy on New Harvester
- **Example:** New combine harvester eligible cost **₹25,00,000** × **40% subsidy** = **₹10,00,000 expected subsidy**.
- Tracks every step clearly: *Draft → Submitted → Under Review → Approved → Partially Received → Received* (or *Rejected*).
- **Honest accounting rule:** Expected or approved subsidy money is **never shown as cash already earned** until the money is actually received (even if it arrives in parts).

---

### Step 11: Owner Dashboard, Profit Check & Reports
The owner gets one complete control center with filters for **Today, Yesterday, This Week, This Month, This Season, This Year, or Custom Dates**:
- **Business Health:** Total revenue earned, total money collected (Cash / UPI / Bank), pending dues, daily expenses, operating surplus, pending salaries, upcoming EMIs, deposits held, and subsidy status.
- **Live Farm Operations:** Farmers, villages, inquiries, active/waitlisted bookings, available vs busy vs broken machines, active operators, overdue small tools, and low spare parts.
- **10 Visual Charts:** Revenue vs expenses, seasonal performance, revenue trend, payment trend, machine earnings vs costs, machine usage %, village dues, service share, fuel cost trend, and expense breakdown.
- **Machine Profit Check (No Double-Counting):** If a tractor + rotavator earns **₹4,000**, the system splits it fairly (**60% tractor = ₹2,400** / **40% rotavator = ₹1,600**) so the total always equals ₹4,000—never ₹8,000.
- **Soybean vs Wheat Comparison:** Compare both seasons side by side.
- **12-Point Safety Check (Reconciliation):** One page that automatically spots anything unfinished—verified jobs without bills, pending payments, tools waiting for refund, unposted fuel/repair slips, unpaid operator hours, overdue EMIs, approved subsidies waiting for payout, or failed alerts.
- **29 Ready Reports:** Every report can be filtered, searched, printed (or saved as PDF), and downloaded as a spreadsheet file.

---

### Step 12: Notifications & Reminders
- Built-in **Hindi and English message templates** covering bookings, rain rescheduling, breakdowns, tool returns, overdue payments, payment receipts, low spare parts, servicing, EMIs, payroll, and subsidies.
- When sending a message, the screen automatically shows simple input boxes for the missing details (like Farmer Name or Amount) and a live preview before sending.
- Every reminder tracks read/unread status and lets you retry if something failed.

---

## 5. Honest Notes to Mention During Presentation

- **WhatsApp / SMS Reminders:** Currently run in **practice (simulated) mode** so no real messages are sent until a live messaging provider is connected. The app clearly marks them as *Simulated*—it never pretends a message was actually delivered.
- **UPI Payments:** Currently use **manual verification** (the accountant checks the bank/UPI receipt and types the unique reference number).
- **PDF Printing:** Bills, farmer statements, receipts, and reports print cleanly straight to PDF from the browser.
- **Farmer Login:** Deferred for a future phase; today, all 7 staff roles work end-to-end inside the app.
